import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { isIP } from 'node:net';
import { HostError, resolvePublicHost, validatePublicDomain } from './ssrf.mjs';

export const PROBE_TIMEOUT_MS = 8_000;
export const PROBE_MAX_BYTES = 2 * 1024 * 1024;
const MAX_REDIRECTS = 4;
const DEFAULT_PORTS = new Set(['', '80', '443']);
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
const BLOCKED_STATUSES = new Set([401, 403, 406, 429, 503]);

const USER_AGENT =
  'Mozilla/5.0 (compatible; AI500AtlasProbe/1.0; +https://github.com/NDilanka/ai-500-atlas)';
const HTML_ACCEPT = 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8';
const MARKDOWN_ACCEPT = 'text/markdown, text/plain;q=0.5';
const TEXT_ACCEPT = 'text/plain, text/markdown;q=0.9, */*;q=0.1';

const AI_CRAWLERS = ['GPTBot', 'ClaudeBot', 'CCBot', 'OAI-SearchBot', 'PerplexityBot', 'Google-Extended'];

export class ProbeError extends Error {}

function flattenHeaders(headers) {
  const flat = {};
  for (const [k, v] of Object.entries(headers || {})) {
    if (v === undefined) continue;
    flat[k.toLowerCase()] = Array.isArray(v) ? v.join(', ') : String(v);
  }
  return flat;
}

export async function readCapped(chunks, maxBytes) {
  const parts = [];
  let total = 0;
  for await (const chunk of chunks) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    if (total + buf.length > maxBytes) {
      parts.push(buf.subarray(0, maxBytes - total));
      return { body: Buffer.concat(parts), bytes: maxBytes, truncated: true };
    }
    parts.push(buf);
    total += buf.length;
  }
  return { body: Buffer.concat(parts), bytes: total, truncated: false };
}

export const nodeTransport = ({ url, address, family, headers, timeoutMs, maxBytes }) =>
  new Promise((resolve, reject) => {
    const pinned = (_host, options, callback) => {
      if (options && options.all) callback(null, [{ address, family }]);
      else callback(null, address, family);
    };
    const opts = { method: 'GET', headers, lookup: pinned };
    const onRes = (res) => {
      readCapped(res, maxBytes).then(
        ({ body, bytes, truncated }) => {
          clearTimeout(timer);
          resolve({
            status: res.statusCode ?? 0,
            headers: flattenHeaders(res.headers),
            body: body.toString('utf8'),
            bytes,
            truncated,
          });
        },
        (err) => {
          clearTimeout(timer);
          reject(err);
        }
      );
    };
    const req = url.protocol === 'https:' ? httpsRequest(url, opts, onRes) : httpRequest(url, opts, onRes);
    const timer = setTimeout(() => {
      req.destroy(Object.assign(new Error(`Timed out after ${timeoutMs}ms`), { name: 'TimeoutError' }));
    }, timeoutMs);
    req.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
    req.end();
  });

async function checkTarget(url, lookupFn) {
  if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new ProbeError('Only HTTP/HTTPS supported.');
  if (url.username || url.password) throw new ProbeError('URL credentials disallowed.');
  if (!DEFAULT_PORTS.has(url.port)) throw new ProbeError('Non-standard port disallowed.');
  const host = url.hostname.toLowerCase();
  if (isIP(host) || host.startsWith('[')) throw new HostError('IP literals disallowed.');
  const err = validatePublicDomain(host);
  if (err) throw new HostError(err);
  return resolvePublicHost(host, lookupFn);
}

export async function guardedGet(startUrl, accept, options = {}) {
  const transport = options.transport ?? nodeTransport;
  const timeoutMs = options.timeoutMs ?? PROBE_TIMEOUT_MS;
  const maxBytes = options.maxBytes ?? PROBE_MAX_BYTES;
  let current = new URL(startUrl);
  for (let hop = 0; ; hop += 1) {
    const [address] = await checkTarget(current, options.lookup);
    const res = await transport({
      url: current,
      address,
      family: isIP(address) === 6 ? 6 : 4,
      headers: {
        'User-Agent': USER_AGENT,
        Accept: accept,
        'Accept-Language': 'en-US,en;q=0.9',
        'Accept-Encoding': 'identity',
      },
      timeoutMs,
      maxBytes,
    });
    const loc = res.headers.location;
    if (!REDIRECT_STATUSES.has(res.status) || !loc) {
      return { ...res, finalUrl: current.toString(), redirects: hop };
    }
    if (hop >= MAX_REDIRECTS) throw new ProbeError(`Exceeded ${MAX_REDIRECTS} redirects.`);
    current = new URL(loc, current);
  }
}

export function extractVisibleText(html) {
  return String(html || '')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style|noscript|template|svg)\b[\s\S]*?<\/\1\s*>/gi, ' ')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&[a-z#0-9]+;/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function countWords(text) {
  const clean = String(text || '').trim();
  if (!clean) return 0;
  return clean.split(/\s+/).length;
}

export function analyzeHtmlDocument(html, status = 200, headers = {}) {
  const source = String(html || '');
  const lower = source.toLowerCase();
  const visibleText = extractVisibleText(source);
  const visibleChars = visibleText.length;
  const visibleWords = countWords(visibleText);

  const headings = [...source.matchAll(/<h([1-3])\b[^>]*>([\s\S]*?)<\/h\1>/gi)].map((m) =>
    m[2].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()
  ).filter(Boolean);
  const h1Count = (source.match(/<h1\b/gi) || []).length;
  const scriptTags = (source.match(/<script\b/gi) || []).length;

  const jsonLdBlocks = [...source.matchAll(/<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)];
  let validJsonLdCount = 0;
  for (const m of jsonLdBlocks) {
    try {
      JSON.parse(m[1].trim());
      validJsonLdCount += 1;
    } catch {
      // invalid JSON-LD block
    }
  }

  const hasOgTitle = /<meta[^>]+property=["']og:title["']/i.test(source);
  const hasOgDescription = /<meta[^>]+property=["']og:description["']/i.test(source);
  const hasOgImage = /<meta[^>]+property=["']og:image["']/i.test(source);
  const hasCanonical = /<link[^>]+rel=["']canonical["']/i.test(source);
  const hasMetaDescription = /<meta[^>]+name=["']description["']/i.test(source);
  const titleMatch = source.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i);
  const title = titleMatch ? titleMatch[1].replace(/\s+/g, ' ').trim().slice(0, 140) : null;

  const cfMitigated = String(headers['cf-mitigated'] || '').toLowerCase().includes('challenge');
  const challengeMarkers =
    lower.includes('just a moment...') ||
    lower.includes('attention required! | cloudflare') ||
    lower.includes('enable javascript and cookies to continue') ||
    lower.includes('/cdn-cgi/challenge-platform') ||
    lower.includes('px-captcha') ||
    lower.includes('datadome');

  const isBotBlocked = BLOCKED_STATUSES.has(status) || cfMitigated || challengeMarkers;

  const spaRoots =
    /<div\s+id=["'](?:root|app|__next)["'][^>]*>\s*<\/div>/i.test(source) ||
    lower.includes('__next_f.push') && visibleWords < 60 ||
    lower.includes('window.__nuxt__') && visibleWords < 60;

  const isEmptyJsShell =
    !isBotBlocked &&
    status >= 200 &&
    status < 300 &&
    ((visibleWords < 55 && scriptTags >= 2) || (spaRoots && visibleWords < 90));

  return {
    title,
    visibleChars,
    visibleWords,
    headingCount: headings.length,
    h1Count,
    scriptTags,
    jsonLdCount: jsonLdBlocks.length,
    validJsonLdCount,
    hasOgTitle,
    hasOgDescription,
    hasOgImage,
    hasCanonical,
    hasMetaDescription,
    isBotBlocked,
    isEmptyJsShell,
    challengeDetected: cfMitigated || challengeMarkers,
  };
}

export function analyzeLlmsTxt(res) {
  if (!res || !res.ok) {
    return {
      present: false,
      status: res?.status ?? null,
      bytes: 0,
      lineCount: 0,
      linkCount: 0,
      headingCount: 0,
      quality: 'missing',
      error: res?.error ?? null,
    };
  }
  const { status, headers, body } = res.value;
  const contentType = String(headers['content-type'] || '').toLowerCase();
  const trimmed = String(body || '').trim();
  const looksHtml =
    contentType.includes('text/html') ||
    trimmed.toLowerCase().startsWith('<!doctype html') ||
    trimmed.toLowerCase().startsWith('<html');
  const valid = status >= 200 && status < 300 && !looksHtml && trimmed.length >= 20;
  if (!valid) {
    return {
      present: false,
      status,
      bytes: Buffer.byteLength(trimmed, 'utf8'),
      lineCount: 0,
      linkCount: 0,
      headingCount: 0,
      quality: 'missing',
      error: looksHtml ? 'Returned HTML fallback instead of plain text/markdown' : `HTTP ${status}`,
    };
  }
  const lines = trimmed.split(/\r?\n/).filter((l) => l.trim().length > 0);
  const linkCount = (trimmed.match(/https?:\/\/[^\s)]+/g) || []).length + (trimmed.match(/\]\([^)]+\)/g) || []).length;
  const headingCount = lines.filter((l) => /^#{1,3}\s+/.test(l.trim())).length;
  const quality = headingCount >= 1 && linkCount >= 3 && trimmed.length >= 160 ? 'well-structured' : 'stub';
  return {
    present: true,
    status,
    bytes: Buffer.byteLength(trimmed, 'utf8'),
    lineCount: lines.length,
    linkCount,
    headingCount,
    quality,
    error: null,
  };
}

export function analyzeRobotsTxt(res) {
  if (!res || !res.ok || res.value.status < 200 || res.value.status >= 300) {
    return { present: false, status: res?.ok ? res.value.status : null, blockedCrawlers: [], allowedCrawlers: [], blocksAllAi: false };
  }
  const body = String(res.value.body || '');
  const lines = body.split(/\r?\n/).map((l) => l.replace(/#.*$/, '').trim()).filter(Boolean);
  let activeAgents = [];
  let sawRule = false;
  const rules = new Map();
  for (const line of lines) {
    const uaMatch = line.match(/^user-agent:\s*(.+)$/i);
    if (uaMatch) {
      if (sawRule) {
        activeAgents = [];
        sawRule = false;
      }
      activeAgents.push(uaMatch[1].trim());
      continue;
    }
    const disMatch = line.match(/^disallow:\s*(.*)$/i);
    const allowMatch = line.match(/^allow:\s*(.*)$/i);
    if (disMatch || allowMatch) {
      sawRule = true;
      for (const agent of activeAgents) {
        if (!rules.has(agent.toLowerCase())) rules.set(agent.toLowerCase(), { disallowRoot: false, allowRoot: false });
        const entry = rules.get(agent.toLowerCase());
        if (disMatch && disMatch[1].trim() === '/') entry.disallowRoot = true;
        if (allowMatch && allowMatch[1].trim() === '/') entry.allowRoot = true;
      }
    }
  }
  const wildcardDisallow = rules.get('*')?.disallowRoot === true && !rules.get('*')?.allowRoot;
  const blockedCrawlers = [];
  const allowedCrawlers = [];
  for (const bot of AI_CRAWLERS) {
    const entry = rules.get(bot.toLowerCase());
    if (entry?.disallowRoot && !entry?.allowRoot) blockedCrawlers.push(bot);
    else if (entry?.allowRoot || (entry && !entry.disallowRoot)) allowedCrawlers.push(bot);
    else if (wildcardDisallow) blockedCrawlers.push(bot);
  }
  return {
    present: true,
    status: res.value.status,
    blockedCrawlers,
    allowedCrawlers,
    blocksAllAi: blockedCrawlers.length >= 3,
  };
}

function settle(promise) {
  return promise.then(
    (value) => ({ ok: true, value }),
    (err) => ({
      ok: false,
      error: err instanceof Error ? err.message : String(err),
      timedOut: err instanceof Error && err.name === 'TimeoutError',
    })
  );
}

export async function probeDomainRaw(domain, options = {}) {
  const origin = `https://${domain}`;
  const started = performance.now();

  const [htmlRes, mdRes, llmsRes, llmsFullRes, robotsRes] = await Promise.all([
    settle(guardedGet(`${origin}/`, HTML_ACCEPT, options)),
    settle(guardedGet(`${origin}/`, MARKDOWN_ACCEPT, options)),
    settle(guardedGet(`${origin}/llms.txt`, TEXT_ACCEPT, options)),
    settle(guardedGet(`${origin}/llms-full.txt`, TEXT_ACCEPT, options)),
    settle(guardedGet(`${origin}/robots.txt`, TEXT_ACCEPT, options)),
  ]);

  const latencyMs = Math.round(performance.now() - started);
  const htmlAnalysis = htmlRes.ok
    ? analyzeHtmlDocument(htmlRes.value.body, htmlRes.value.status, htmlRes.value.headers)
    : analyzeHtmlDocument('', 0, {});

  const mdContentType = mdRes.ok ? String(mdRes.value.headers['content-type'] || '').toLowerCase() : '';
  const mdBody = mdRes.ok ? String(mdRes.value.body || '').trim() : '';
  const markdownNegotiated =
    mdRes.ok &&
    mdRes.value.status >= 200 &&
    mdRes.value.status < 300 &&
    (mdContentType.includes('text/markdown') || mdContentType.includes('text/x-markdown')) &&
    mdBody.length > 0 &&
    !mdBody.toLowerCase().startsWith('<!doctype html');

  return {
    origin,
    latencyMs,
    httpStatus: htmlRes.ok ? htmlRes.value.status : null,
    finalUrl: htmlRes.ok ? htmlRes.value.finalUrl : origin,
    htmlBytes: htmlRes.ok ? htmlRes.value.bytes : 0,
    timedOut: !htmlRes.ok && htmlRes.timedOut === true,
    error: htmlRes.ok ? null : htmlRes.error,
    markdownNegotiated,
    markdownContentType: mdContentType || null,
    ...htmlAnalysis,
    llmsTxt: analyzeLlmsTxt(llmsRes),
    llmsFullTxt: analyzeLlmsTxt(llmsFullRes),
    robotsTxt: analyzeRobotsTxt(robotsRes),
  };
}
