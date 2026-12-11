import { readFileSync, existsSync } from 'node:fs';
import { countWords } from './raw-probe.mjs';

export const CONTEXT_DEV_API_BASE = 'https://api.context.dev/v1';
export const CONTEXT_TIMEOUT_MS = 25_000;

export function loadApiKey({ envFile } = {}) {
  if (process.env.CONTEXT_DEV_API_KEY) return process.env.CONTEXT_DEV_API_KEY.trim();
  if (envFile && existsSync(envFile)) {
    const raw = readFileSync(envFile, 'utf8');
    for (const line of raw.split(/\r?\n/)) {
      const m = line.match(/^\s*CONTEXT_DEV_API_KEY\s*=\s*(.+)\s*$/);
      if (m) {
        return m[1].trim().replace(/^['"]|['"]$/g, '');
      }
    }
  }
  return '';
}

function num(v) {
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

export async function callContextDev({ endpoint, path, method = 'POST', body, apiKey, fetchImpl = fetch, timeoutMs = CONTEXT_TIMEOUT_MS }) {
  if (!apiKey) {
    return {
      ok: false,
      error: 'Missing CONTEXT_DEV_API_KEY',
      meta: { endpoint, httpStatus: null, latencyMs: 0, creditsConsumed: 0, creditsRemaining: null, requestId: null, cacheStatus: null },
      json: null,
    };
  }
  const url = `${CONTEXT_DEV_API_BASE}${path}`;
  const started = performance.now();
  let res;
  try {
    res = await fetchImpl(url, {
      method,
      headers: {
        Authorization: `Bearer ${apiKey}`,
        Accept: 'application/json',
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (err) {
    const timedOut = err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError');
    return {
      ok: false,
      error: timedOut ? `Context.dev timed out after ${timeoutMs}ms` : (err instanceof Error ? err.message : 'Network error'),
      meta: { endpoint, httpStatus: null, latencyMs: Math.round(performance.now() - started), creditsConsumed: 0, creditsRemaining: null, requestId: null, cacheStatus: null },
      json: null,
    };
  }

  const latencyMs = Math.round(performance.now() - started);
  let json = null;
  try {
    json = await res.json();
  } catch {
    json = null;
  }

  const keyMeta = json?.key_metadata ?? {};
  const meta = {
    endpoint,
    httpStatus: res.status,
    latencyMs,
    creditsConsumed: num(keyMeta.credits_consumed) ?? 0,
    creditsRemaining: num(keyMeta.credits_remaining),
    requestId: typeof json?.request_id === 'string' ? json.request_id : null,
    cacheStatus: typeof json?.cache_metadata?.status === 'string' ? json.cache_metadata.status : null,
  };

  if (!res.ok) {
    const msg = json?.error?.message ?? json?.message ?? `HTTP ${res.status}`;
    return { ok: false, error: String(msg).slice(0, 240), meta, json };
  }
  return { ok: true, error: null, meta, json };
}

function extractFontsFromHtml(html) {
  const fonts = [];
  const push = (name) => {
    const clean = String(name || '').replace(/['"]/g, '').trim();
    if (!clean || clean.length > 36 || /[\[\](){}:;<>]/.test(clean) || /^__/.test(clean)) return;
    if (/^(inherit|initial|unset|sans-serif|serif|monospace|system-ui|-apple-system|blinkmacsystemfont|segoe ui|arial|helvetica|ui-sans-serif|ui-monospace|var|theme)/i.test(clean)) return;
    if (!fonts.includes(clean)) fonts.push(clean);
  };
  for (const m of String(html || '').matchAll(/fonts\.googleapis\.com\/css2?\?[^"'\s>]*family=([^"'&\s>]+)/gi)) {
    const raw = decodeURIComponent(m[1]).split(':')[0].replace(/\+/g, ' ');
    push(raw);
  }
  for (const m of String(html || '').matchAll(/font-family\s*:\s*([^;}{"']+)/gi)) {
    const first = m[1].split(',')[0];
    push(first);
  }
  return fonts.slice(0, 6);
}

export function extractMarkdownMetrics(scrapeJson) {
  const payload = scrapeJson?.data ?? scrapeJson ?? {};
  const markdown =
    typeof scrapeJson?.markdown?.data === 'string'
      ? scrapeJson.markdown.data
      : typeof payload.markdown?.data === 'string'
        ? payload.markdown.data
        : typeof payload.markdown === 'string'
          ? payload.markdown
          : '';
  const html =
    typeof scrapeJson?.html?.data === 'string'
      ? scrapeJson.html.data
      : typeof payload.html?.data === 'string'
        ? payload.html.data
        : typeof payload.html === 'string'
          ? payload.html
          : '';
  const mdChars = markdown.length;
  const htmlChars = html.length;
  const words = countWords(markdown);
  const headings = markdown
    .split(/\r?\n/)
    .filter((l) => /^#{1,4}\s+/.test(l.trim()))
    .map((l) => l.trim().replace(/^#{1,4}\s+/, '').slice(0, 100));
  const lower = markdown.toLowerCase();
  const hasPricingSignal = /\b(pricing|plans?|per month|\$\d+|enterprise|free tier)\b/i.test(lower);
  const hasDocsSignal = /\b(docs|documentation|api reference|quickstart|sdk|getting started)\b/i.test(lower);
  const compressionRatio = htmlChars > 0 ? Math.round((mdChars / htmlChars) * 10000) / 10000 : null;
  const detectedFonts = extractFontsFromHtml(html);

  return {
    markdownChars: mdChars,
    htmlChars,
    words,
    headingCount: headings.length,
    sampleHeadings: headings.slice(0, 6),
    compressionRatio,
    hasPricingSignal,
    hasDocsSignal,
    detectedFonts,
    excerpt: markdown.slice(0, 320).replace(/\s+/g, ' ').trim(),
  };
}

function collectColors(brand) {
  const out = [];
  const pushHex = (val) => {
    if (typeof val === 'string' && /^#[0-9a-fA-F]{3,8}$/.test(val.trim())) {
      const hex = val.trim().toUpperCase();
      if (!out.includes(hex)) out.push(hex);
    }
  };
  const colors = brand?.colors ?? brand?.palette ?? {};
  if (Array.isArray(colors)) {
    for (const c of colors) pushHex(typeof c === 'string' ? c : c?.hex ?? c?.value);
  } else if (colors && typeof colors === 'object') {
    for (const v of Object.values(colors)) {
      if (typeof v === 'string') pushHex(v);
      else if (Array.isArray(v)) v.forEach((x) => pushHex(typeof x === 'string' ? x : x?.hex));
      else if (v && typeof v === 'object') pushHex(v.hex ?? v.value);
    }
  }
  return out.slice(0, 8);
}

function collectFonts(brand) {
  const out = [];
  const pushFont = (val) => {
    if (typeof val === 'string' && val.trim() && !out.includes(val.trim())) out.push(val.trim());
  };
  const fonts = brand?.fonts ?? brand?.typography?.fonts ?? brand?.typography ?? {};
  if (Array.isArray(fonts)) {
    for (const f of fonts) pushFont(typeof f === 'string' ? f : f?.family ?? f?.name);
  } else if (fonts && typeof fonts === 'object') {
    for (const v of Object.values(fonts)) {
      if (typeof v === 'string') pushFont(v);
      else if (Array.isArray(v)) v.forEach((x) => pushFont(typeof x === 'string' ? x : x?.family ?? x?.name));
      else if (v && typeof v === 'object') pushFont(v.family ?? v.name);
    }
  }
  return out.slice(0, 6);
}

export function extractBrandDna(brandJson) {
  const brand = brandJson?.brand ?? brandJson?.data?.brand ?? brandJson?.data ?? brandJson ?? {};
  const colors = collectColors(brand);
  const fonts = collectFonts(brand);
  const logoUrl =
    brand?.logos?.primary ??
    brand?.logos?.logo ??
    brand?.logo?.url ??
    (typeof brand?.logo === 'string' ? brand.logo : null) ??
    (Array.isArray(brand?.logos) ? brand.logos[0]?.url ?? brand.logos[0] : null) ??
    null;
  const brandName = typeof brand?.title === 'string' ? brand.title : (typeof brand?.name === 'string' ? brand.name : null);
  const tagline = typeof brand?.slogan === 'string' && brand.slogan.trim()
    ? brand.slogan.trim()
    : (typeof brand?.tagline === 'string' ? brand.tagline : (typeof brand?.description === 'string' ? brand.description.slice(0, 180) : null));

  return {
    resolved: colors.length > 0 || fonts.length > 0 || Boolean(brandName) || Boolean(logoUrl),
    brandName,
    tagline,
    colors,
    fonts,
    hasLogo: Boolean(logoUrl),
    logoUrl: typeof logoUrl === 'string' ? logoUrl : null,
  };
}

export async function auditViaContextDev(domain, { apiKey, fetchImpl = fetch } = {}) {
  const targetUrl = `https://${domain}/`;
  const [scrapeRes, brandRes] = await Promise.all([
    callContextDev({
      endpoint: 'POST /v1/web/scrape',
      path: '/web/scrape',
      method: 'POST',
      body: { url: targetUrl, formats: { markdown: true, html: true } },
      apiKey,
      fetchImpl,
    }),
    callContextDev({
      endpoint: 'POST /v1/brand/retrieve',
      path: '/brand/retrieve',
      method: 'POST',
      body: { type: 'by_domain', domain },
      apiKey,
      fetchImpl,
    }),
  ]);

  const creditsConsumed = (scrapeRes.meta.creditsConsumed ?? 0) + (brandRes.meta.creditsConsumed ?? 0);
  const creditsRemaining = brandRes.meta.creditsRemaining ?? scrapeRes.meta.creditsRemaining ?? null;

  const scrapeMetrics = scrapeRes.ok ? extractMarkdownMetrics(scrapeRes.json) : {
    markdownChars: 0,
    htmlChars: 0,
    words: 0,
    headingCount: 0,
    sampleHeadings: [],
    compressionRatio: null,
    hasPricingSignal: false,
    hasDocsSignal: false,
    excerpt: '',
  };

  const brandDna = brandRes.ok ? extractBrandDna(brandRes.json) : {
    resolved: false,
    brandName: null,
    tagline: null,
    colors: [],
    fonts: [],
    hasLogo: false,
    logoUrl: null,
  };
  if (brandDna.fonts.length === 0 && scrapeMetrics.detectedFonts?.length > 0) {
    brandDna.fonts = [...scrapeMetrics.detectedFonts];
  }

  return {
    scrapeOk: scrapeRes.ok,
    scrapeError: scrapeRes.error,
    scrapeMeta: scrapeRes.meta,
    scrapeMetrics,
    brandOk: brandRes.ok,
    brandError: brandRes.error,
    brandMeta: brandRes.meta,
    brandDna,
    creditsConsumed,
    creditsRemaining,
  };
}
