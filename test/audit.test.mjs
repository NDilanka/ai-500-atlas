import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  HostError,
  normalizeDomain,
  validatePublicDomain,
  isPrivateAddress,
  resolvePublicHost,
} from '../src/audit/ssrf.mjs';
import {
  ProbeError,
  guardedGet,
  readCapped,
  extractVisibleText,
  countWords,
  analyzeHtmlDocument,
  analyzeLlmsTxt,
  analyzeRobotsTxt,
  probeDomainRaw,
} from '../src/audit/raw-probe.mjs';
import {
  extractMarkdownMetrics,
  extractBrandDna,
  auditViaContextDev,
} from '../src/audit/contextdev.mjs';
import { gradeForScore, scoreAudit, FAILURE_MODE_LABELS } from '../src/audit/scoring.mjs';
import { auditSingleCompany, computeSummary, runBatchAudit } from '../src/audit/runner.mjs';

/* ---------------------------------------------------------------- helpers */

const PUBLIC = '93.184.216.34';
const publicLookup = async () => [{ address: PUBLIC, family: 4 }];

const RICH_TEXT = Array.from(
  { length: 40 },
  (_, i) => `Section ${i} explains the platform capabilities pricing docs and integration workflow in detail.`,
).join(' ');

function richHtml() {
  return `<!doctype html><html><head>
    <title>Acme Platform</title>
    <meta property="og:title" content="Acme">
    <meta property="og:description" content="Acme does things">
    <meta property="og:image" content="https://openai.com/og.png">
    <meta name="description" content="Acme description">
    <link rel="canonical" href="https://openai.com/">
    <script type="application/ld+json">{"@type":"Organization","name":"Acme"}</script>
    <script src="/app.js"></script><script src="/vendor.js"></script>
  </head><body>
    <h1>Acme Platform</h1><h2>Capabilities</h2><h3>Pricing</h3><h3>Docs</h3>
    <p>${RICH_TEXT}</p>
  </body></html>`;
}

function jsShellHtml() {
  return `<!doctype html><html><head><title>App</title>
    <script src="/main.js"></script><script src="/chunk.js"></script></head>
    <body><div id="root"></div></body></html>`;
}

const WELL_STRUCTURED_LLMS = `# Acme Docs

Acme is a platform for building products. See https://openai.com/docs and
https://openai.com/pricing and https://openai.com/api for complete details about
every capability, integration, and deployment option available to customers
today including extensive guides, examples, tutorials, and reference material
for developers evaluating the service for production workloads of any size.

## Guides
- https://openai.com/guides/getting-started
`;

/** Mock transport routing by path + Accept header. Records every call. */
function makeTransport({ markdown = true, redirectHtmlOnce = false, throwTimeout = false } = {}) {
  const calls = [];
  let htmlRootCalls = 0;
  const transport = async ({ url, address, family, headers }) => {
    calls.push({ path: url.pathname, host: url.hostname, accept: headers.Accept, address, family });
    if (throwTimeout && url.pathname === '/') {
      throw Object.assign(new Error('Timed out after 8000ms'), { name: 'TimeoutError' });
    }
    if (url.pathname === '/') {
      if (headers.Accept.includes('text/markdown')) {
        if (!markdown) {
          return {
            status: 200,
            headers: { 'content-type': 'text/html' },
            body: '<!doctype html><html><body>not markdown</body></html>',
            bytes: 55,
            truncated: false,
          };
        }
        return {
          status: 200,
          headers: { 'content-type': 'text/markdown; charset=utf-8' },
          body: '# Acme\n\nMarkdown body with pricing and docs.',
          bytes: 44,
          truncated: false,
        };
      }
      htmlRootCalls += 1;
      if (redirectHtmlOnce && htmlRootCalls === 1) {
        return { status: 301, headers: { location: '/landing' }, body: '', bytes: 0, truncated: false };
      }
      const body = richHtml();
      return {
        status: 200,
        headers: { 'content-type': 'text/html; charset=utf-8' },
        body,
        bytes: Buffer.byteLength(body),
        truncated: false,
      };
    }
    if (url.pathname === '/landing') {
      const body = richHtml();
      return {
        status: 200,
        headers: { 'content-type': 'text/html' },
        body,
        bytes: Buffer.byteLength(body),
        truncated: false,
      };
    }
    if (url.pathname === '/llms.txt') {
      return {
        status: 200,
        headers: { 'content-type': 'text/plain' },
        body: WELL_STRUCTURED_LLMS,
        bytes: Buffer.byteLength(WELL_STRUCTURED_LLMS),
        truncated: false,
      };
    }
    if (url.pathname === '/llms-full.txt') {
      return {
        status: 404,
        headers: { 'content-type': 'text/plain' },
        body: 'Not Found',
        bytes: 9,
        truncated: false,
      };
    }
    if (url.pathname === '/robots.txt') {
      const body = 'User-agent: *\nAllow: /\n';
      return {
        status: 200,
        headers: { 'content-type': 'text/plain' },
        body,
        bytes: Buffer.byteLength(body),
        truncated: false,
      };
    }
    return { status: 404, headers: {}, body: 'Not Found', bytes: 9, truncated: false };
  };
  return { transport, calls };
}

function makeFetchMock({ scrapeCredits = 2, brandCredits = 3, remaining = 87 } = {}) {
  const calls = [];
  const md = `# Acme\n\n## Pricing\nPlans from $12 per month. Read the docs and API reference quickstart SDK.\n\n${'word '.repeat(150)}`;
  const fetchImpl = async (url, options) => {
    calls.push({ url: String(url), method: options?.method, body: options?.body ? JSON.parse(options.body) : null });
    if (String(url).includes('/web/scrape')) {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          markdown: { data: md },
          html: {
            data:
              '<html><head><link href="https://fonts.googleapis.com/css2?family=Inter:wght@400&display=swap" rel="stylesheet">' +
              "<style>body{font-family:'Roboto',sans-serif}</style></head><body></body></html>",
          },
          key_metadata: { credits_consumed: scrapeCredits, credits_remaining: remaining },
        }),
      };
    }
    if (String(url).includes('/brand/retrieve')) {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          brand: {
            title: 'Acme',
            colors: ['#111111', '#222222'],
            logos: { primary: 'https://openai.com/logo.svg' },
          },
          key_metadata: { credits_consumed: brandCredits, credits_remaining: remaining },
        }),
      };
    }
    throw new Error(`Unexpected URL ${url}`);
  };
  return { fetchImpl, calls };
}

/* ------------------------------------------------------------------ SSRF */

test('normalizeDomain: trims, lowercases, strips www and trailing dot', () => {
  assert.equal(normalizeDomain('  OpenAI.COM  '), 'openai.com');
  assert.equal(normalizeDomain('www.openai.com'), 'openai.com');
  assert.equal(normalizeDomain('WWW.DeepMind.Google.'), 'deepmind.google');
  assert.equal(normalizeDomain('openai.com.'), 'openai.com');
  assert.equal(normalizeDomain('sub.domain.example.co.uk'), 'sub.domain.example.co.uk');
});

test('normalizeDomain: accepts full http/https URLs and uses hostname', () => {
  assert.equal(normalizeDomain('https://www.OpenAI.com/pricing?plan=pro#top'), 'openai.com');
  assert.equal(normalizeDomain('http://anthropic.com/'), 'anthropic.com');
});

test('normalizeDomain: rejects credentials in URL', () => {
  assert.throws(() => normalizeDomain('https://user:pass@openai.com'), HostError);
  assert.throws(() => normalizeDomain('https://user@openai.com'), /Credentials/);
});

test('normalizeDomain: rejects non-string and empty input', () => {
  for (const bad of [undefined, null, 42, {}, [], true]) {
    assert.throws(() => normalizeDomain(bad), HostError);
  }
  assert.throws(() => normalizeDomain(''), /empty/);
  assert.throws(() => normalizeDomain('   '), /empty/);
});

test('normalizeDomain: rejects paths, query, fragment, and bare ports', () => {
  assert.throws(() => normalizeDomain('openai.com/pricing'), /Malformed/);
  assert.throws(() => normalizeDomain('openai.com?x=1'), /Malformed/);
  assert.throws(() => normalizeDomain('openai.com#top'), /Malformed/);
  assert.throws(() => normalizeDomain('openai.com:443'), /Malformed/);
});

test('normalizeDomain: rejects reserved and invalid domains via validation', () => {
  assert.throws(() => normalizeDomain('localhost'), HostError);
  assert.throws(() => normalizeDomain('example.com'), HostError);
  assert.throws(() => normalizeDomain('192.168.1.1'), HostError);
  assert.throws(() => normalizeDomain('nodot'), HostError);
});

test('validatePublicDomain: returns null for valid public domains', () => {
  for (const d of ['openai.com', 'x.ai', 'deepmind.google', 'a-b.example.co.uk', 'sub.domain.io']) {
    assert.equal(validatePublicDomain(d), null, d);
  }
});

test('validatePublicDomain: rejects empty, non-string, and overlong domains', () => {
  assert.match(validatePublicDomain(''), /empty/);
  assert.match(validatePublicDomain(undefined), /empty/);
  assert.match(validatePublicDomain(null), /empty/);
  const long = `${'a'.repeat(63)}.${'b'.repeat(63)}.${'c'.repeat(63)}.${'d'.repeat(63)}.com`;
  assert.ok(long.length > 253);
  assert.match(validatePublicDomain(long), /253/);
});

test('validatePublicDomain: rejects bare IP addresses and single-label hosts', () => {
  assert.match(validatePublicDomain('8.8.8.8'), /Bare IP/);
  assert.match(validatePublicDomain('203.0.113.10'), /Bare IP/);
  assert.match(validatePublicDomain('nodot'), /at least one dot/);
  assert.match(validatePublicDomain('localhost'), /reserved/);
});

test('validatePublicDomain: rejects reserved domains and reserved TLDs', () => {
  for (const d of ['example.com', 'example.org', 'example.net']) {
    assert.match(validatePublicDomain(d), /reserved/, d);
  }
  for (const tld of ['local', 'internal', 'localhost', 'invalid', 'test', 'example', 'arpa']) {
    assert.match(validatePublicDomain(`service.${tld}`), /Reserved TLD/, tld);
  }
});

test('validatePublicDomain: rejects invalid labels and TLDs', () => {
  assert.match(validatePublicDomain('-openai.com'), /Invalid hostname label/);
  assert.match(validatePublicDomain('openai-.com'), /Invalid hostname label/);
  assert.match(validatePublicDomain('op_enai.com'), /Invalid hostname label/);
  assert.match(validatePublicDomain('openai..com'), /Invalid hostname label/);
  assert.match(validatePublicDomain('openai.c'), /Invalid TLD/);
  assert.match(validatePublicDomain('openai.c0m'), /Invalid TLD/);
  assert.match(validatePublicDomain(`openai.${'a'.repeat(25)}`), /Invalid TLD/);
});

test('isPrivateAddress: flags private/reserved IPv4 ranges', () => {
  const priv = [
    '10.0.0.1', '10.255.255.255', '172.16.0.1', '172.31.255.255', '192.168.1.1',
    '127.0.0.1', '127.5.0.9', '169.254.1.1', '100.64.0.1', '100.127.255.255',
    '0.0.0.0', '0.1.2.3', '224.0.0.1', '239.1.1.1', '255.255.255.255',
    '192.0.0.1', '192.0.2.1', '198.18.0.1', '198.19.255.255',
  ];
  for (const ip of priv) assert.equal(isPrivateAddress(ip), true, ip);
});

test('isPrivateAddress: allows public IPv4 outside private ranges', () => {
  const pub = [
    '8.8.8.8', '1.1.1.1', '93.184.216.34', '172.15.0.1', '172.32.0.1',
    '100.63.0.1', '100.128.0.1', '192.167.1.1', '192.1.0.1', '198.20.0.1', '11.0.0.1',
  ];
  for (const ip of pub) assert.equal(isPrivateAddress(ip), false, ip);
});

test('isPrivateAddress: flags private/reserved IPv6 and allows public IPv6', () => {
  const priv = ['::1', '::', 'fe80::1', 'febf::1', 'fc00::1', 'fd12:3456::1', 'ff02::1', '2001:db8::1', '::ffff:10.0.0.1', '::ffff:192.168.0.1'];
  for (const ip of priv) assert.equal(isPrivateAddress(ip), true, ip);
  const pub = ['2606:4700:4700::1111', '2001:4860:4860::8888', '::ffff:8.8.8.8'];
  for (const ip of pub) assert.equal(isPrivateAddress(ip), false, ip);
});

test('isPrivateAddress: treats non-IP input as private (fail closed)', () => {
  for (const bad of ['', 'not-an-ip', '999.1.1.1', 'openai.com', undefined, null]) {
    assert.equal(isPrivateAddress(bad), true, String(bad));
  }
});

test('resolvePublicHost: returns addresses for public hosts via mocked lookup', async () => {
  let seenHost = null;
  const lookupFn = async (host) => {
    seenHost = host;
    return [
      { address: '93.184.216.34', family: 4 },
      { address: '2606:4700:4700::1111', family: 6 },
    ];
  };
  const addrs = await resolvePublicHost('WWW.OpenAI.com.', lookupFn);
  assert.equal(seenHost, 'openai.com');
  assert.deepEqual(addrs, ['93.184.216.34', '2606:4700:4700::1111']);
});

test('resolvePublicHost: rejects when any resolved address is private', async () => {
  const lookupFn = async () => [
    { address: '93.184.216.34', family: 4 },
    { address: '10.0.0.5', family: 4 },
  ];
  await assert.rejects(() => resolvePublicHost('openai.com', lookupFn), /private or reserved/);
});

test('resolvePublicHost: rejects on DNS failure, empty and malformed records', async () => {
  await assert.rejects(
    () => resolvePublicHost('openai.com', async () => { throw new Error('ENOTFOUND'); }),
    (e) => e instanceof HostError && /failed DNS resolution/.test(e.message),
  );
  await assert.rejects(() => resolvePublicHost('openai.com', async () => []), /no DNS records/);
  await assert.rejects(() => resolvePublicHost('openai.com', async () => null), /no DNS records/);
  await assert.rejects(() => resolvePublicHost('openai.com', async () => [{ family: 4 }]), /private or reserved/);
  await assert.rejects(() => resolvePublicHost('localhost', publicLookup), HostError);
});

/* --------------------------------------------------------------- raw probe */

test('extractVisibleText / countWords strip markup, scripts, styles, comments, entities', () => {
  const html = `<html><head><style>.x{color:red}</style><script>var secret=1;</script></head>
    <body><!-- hidden comment --><p>Hello &amp; welcome</p><noscript>no js text</noscript></body></html>`;
  const text = extractVisibleText(html);
  assert.equal(text, 'Hello welcome');
  assert.equal(countWords(text), 2);
  assert.equal(countWords(''), 0);
  assert.equal(countWords('   '), 0);
  assert.equal(countWords('one  two\tthree\nfour'), 4);
  assert.equal(extractVisibleText(''), '');
  assert.equal(extractVisibleText(null), '');
});

test('readCapped: concatenates under cap and truncates over cap', async () => {
  async function* chunks(list) {
    for (const c of list) yield c;
  }
  const under = await readCapped(chunks([Buffer.from('ab'), 'cd']), 10);
  assert.equal(under.body.toString(), 'abcd');
  assert.equal(under.bytes, 4);
  assert.equal(under.truncated, false);

  const over = await readCapped(chunks([Buffer.from('abcdef'), Buffer.from('ghij')]), 4);
  assert.equal(over.body.toString(), 'abcd');
  assert.equal(over.bytes, 4);
  assert.equal(over.truncated, true);

  const exact = await readCapped(chunks([Buffer.from('abcd')]), 4);
  assert.equal(exact.truncated, false);
  assert.equal(exact.bytes, 4);
});

test('analyzeHtmlDocument: rich SSR page scores headings, metadata, valid JSON-LD', () => {
  const a = analyzeHtmlDocument(richHtml(), 200, { 'content-type': 'text/html' });
  assert.equal(a.title, 'Acme Platform');
  assert.equal(a.h1Count, 1);
  assert.equal(a.headingCount, 4);
  assert.equal(a.jsonLdCount, 1);
  assert.equal(a.validJsonLdCount, 1);
  assert.equal(a.hasOgTitle, true);
  assert.equal(a.hasOgDescription, true);
  assert.equal(a.hasOgImage, true);
  assert.equal(a.hasCanonical, true);
  assert.equal(a.hasMetaDescription, true);
  assert.equal(a.isBotBlocked, false);
  assert.equal(a.isEmptyJsShell, false);
  assert.equal(a.challengeDetected, false);
  assert.ok(a.visibleWords >= 300, `visibleWords=${a.visibleWords}`);
  assert.ok(a.visibleChars > a.visibleWords);
});

test('analyzeHtmlDocument: ignores invalid JSON-LD blocks', () => {
  const html = `<html><body><h1>Hi</h1>
    <script type="application/ld+json">{not json}</script>
    <script type="application/ld+json">{"ok":true}</script></body></html>`;
  const a = analyzeHtmlDocument(html, 200, {});
  assert.equal(a.jsonLdCount, 2);
  assert.equal(a.validJsonLdCount, 1);
});

test('analyzeHtmlDocument: detects empty JS shell (root div, __next, __nuxt)', () => {
  const shell = analyzeHtmlDocument(jsShellHtml(), 200, {});
  assert.equal(shell.isEmptyJsShell, true);
  assert.equal(shell.isBotBlocked, false);
  assert.ok(shell.visibleWords < 55);
  assert.ok(shell.scriptTags >= 2);

  const nextShell = analyzeHtmlDocument(
    '<html><body><div id="__next"></div><script>self.__next_f.push([1])</script><script src="/x.js"></script></body></html>',
    200,
    {},
  );
  assert.equal(nextShell.isEmptyJsShell, true);

  const nuxtShell = analyzeHtmlDocument(
    '<html><body><div id="app"></div><script>window.__NUXT__={}</script><script src="/x.js"></script></body></html>',
    200,
    {},
  );
  assert.equal(nuxtShell.isEmptyJsShell, true);
});

test('analyzeHtmlDocument: SSR page with scripts but real content is not a JS shell', () => {
  const a = analyzeHtmlDocument(richHtml(), 200, {});
  assert.ok(a.scriptTags >= 2);
  assert.equal(a.isEmptyJsShell, false);
  // Non-2xx is never classified as empty shell.
  const err = analyzeHtmlDocument(jsShellHtml(), 500, {});
  assert.equal(err.isEmptyJsShell, false);
});

test('analyzeHtmlDocument: detects Cloudflare / bot blocks by status, header, and markers', () => {
  for (const status of [401, 403, 406, 429, 503]) {
    const a = analyzeHtmlDocument(richHtml(), status, {});
    assert.equal(a.isBotBlocked, true, `status ${status}`);
    assert.equal(a.isEmptyJsShell, false);
  }
  const cfHeader = analyzeHtmlDocument(richHtml(), 200, { 'cf-mitigated': 'challenge' });
  assert.equal(cfHeader.isBotBlocked, true);
  assert.equal(cfHeader.challengeDetected, true);

  for (const marker of [
    '<title>Just a moment...</title><p>please wait</p>',
    '<title>Attention Required! | Cloudflare</title>',
    '<p>Enable JavaScript and cookies to continue</p>',
    '<script src="/cdn-cgi/challenge-platform/h/g"></script>',
    '<div id="px-captcha"></div>',
    '<script src="https://geo.captcha-delivery.com/datadome.js"></script>',
  ]) {
    const a = analyzeHtmlDocument(`<html><body>${marker}</body></html>`, 200, {});
    assert.equal(a.isBotBlocked, true, marker);
    assert.equal(a.challengeDetected, true, marker);
  }
  // 404/500 without markers are not bot blocks.
  assert.equal(analyzeHtmlDocument(richHtml(), 404, {}).isBotBlocked, false);
  assert.equal(analyzeHtmlDocument(richHtml(), 500, {}).isBotBlocked, false);
});

test('analyzeHtmlDocument: empty input yields zeroed analysis without throwing', () => {
  const a = analyzeHtmlDocument('', 0, {});
  assert.equal(a.title, null);
  assert.equal(a.visibleWords, 0);
  assert.equal(a.headingCount, 0);
  assert.equal(a.validJsonLdCount, 0);
  assert.equal(a.hasOgTitle, false);
  assert.equal(a.hasCanonical, false);
});

test('analyzeLlmsTxt: missing, failed, HTML-fallback, and error statuses', () => {
  assert.deepEqual(analyzeLlmsTxt(null), {
    present: false, status: null, bytes: 0, lineCount: 0, linkCount: 0, headingCount: 0, quality: 'missing', error: null,
  });
  const failed = analyzeLlmsTxt({ ok: false, error: 'boom' });
  assert.equal(failed.present, false);
  assert.equal(failed.error, 'boom');
  assert.equal(failed.quality, 'missing');

  const notFound = analyzeLlmsTxt({ ok: true, value: { status: 404, headers: { 'content-type': 'text/plain' }, body: 'Not Found' } });
  assert.equal(notFound.present, false);
  assert.equal(notFound.error, 'HTTP 404');

  const htmlCt = analyzeLlmsTxt({ ok: true, value: { status: 200, headers: { 'content-type': 'text/html' }, body: WELL_STRUCTURED_LLMS } });
  assert.equal(htmlCt.present, false);
  assert.match(htmlCt.error, /HTML fallback/);

  const doctype = analyzeLlmsTxt({ ok: true, value: { status: 200, headers: { 'content-type': 'text/plain' }, body: '<!doctype html><html>fallback</html>' } });
  assert.equal(doctype.present, false);
  assert.match(doctype.error, /HTML fallback/);
});

test('analyzeLlmsTxt: well-structured vs stub classification', () => {
  const good = analyzeLlmsTxt({ ok: true, value: { status: 200, headers: { 'content-type': 'text/plain' }, body: WELL_STRUCTURED_LLMS } });
  assert.equal(good.present, true);
  assert.equal(good.quality, 'well-structured');
  assert.ok(good.headingCount >= 1);
  assert.ok(good.linkCount >= 3);
  assert.ok(good.bytes >= 160);

  const stubBody = '# Acme\nShort stub with https://openai.com/one link only.';
  const stub = analyzeLlmsTxt({ ok: true, value: { status: 200, headers: { 'content-type': 'text/markdown' }, body: stubBody } });
  assert.equal(stub.present, true);
  assert.equal(stub.quality, 'stub');

  const tiny = analyzeLlmsTxt({ ok: true, value: { status: 200, headers: { 'content-type': 'text/plain' }, body: 'short' } });
  assert.equal(tiny.present, false);
});

test('analyzeRobotsTxt: missing and non-2xx responses', () => {
  assert.deepEqual(analyzeRobotsTxt(null), {
    present: false, status: null, blockedCrawlers: [], allowedCrawlers: [], blocksAllAi: false,
  });
  const nf = analyzeRobotsTxt({ ok: true, value: { status: 404, headers: {}, body: '' } });
  assert.equal(nf.present, false);
  assert.equal(nf.status, 404);
});

test('analyzeRobotsTxt: wildcard disallow blocks all AI crawlers', () => {
  const r = analyzeRobotsTxt({ ok: true, value: { status: 200, headers: {}, body: 'User-agent: *\nDisallow: /\n' } });
  assert.equal(r.present, true);
  assert.equal(r.blockedCrawlers.length, 6);
  assert.equal(r.blocksAllAi, true);
  assert.deepEqual(r.allowedCrawlers, []);
});

test('analyzeRobotsTxt: per-bot rules, allow-overrides, comments, and empty disallow', () => {
  const body = [
    '# comment line',
    'User-agent: GPTBot',
    'Disallow: / # blocked root',
    '',
    'User-agent: ClaudeBot',
    'Allow: /',
    '',
    'User-agent: PerplexityBot',
    'Disallow:',
  ].join('\n');
  const r = analyzeRobotsTxt({ ok: true, value: { status: 200, headers: {}, body } });
  assert.deepEqual(r.blockedCrawlers, ['GPTBot']);
  assert.ok(r.allowedCrawlers.includes('ClaudeBot'));
  assert.ok(r.allowedCrawlers.includes('PerplexityBot'));
  assert.equal(r.blocksAllAi, false);

  const partial = analyzeRobotsTxt({
    ok: true,
    value: { status: 200, headers: {}, body: 'User-agent: GPTBot\nDisallow: /\nUser-agent: ClaudeBot\nDisallow: /\nUser-agent: CCBot\nDisallow: /\n' },
  });
  assert.equal(partial.blockedCrawlers.length, 3);
  assert.equal(partial.blocksAllAi, true);

  const open = analyzeRobotsTxt({ ok: true, value: { status: 200, headers: {}, body: 'User-agent: *\nAllow: /\n' } });
  assert.deepEqual(open.blockedCrawlers, []);
  assert.equal(open.blocksAllAi, false);
});

test('guardedGet: follows redirects with re-validation and reports hop count', async () => {
  let landingCalls = 0;
  const transport = async ({ url }) => {
    if (url.pathname === '/' && landingCalls === 0) {
      landingCalls += 1;
      return { status: 302, headers: { location: '/landing' }, body: '', bytes: 0, truncated: false };
    }
    return { status: 200, headers: { 'content-type': 'text/html' }, body: richHtml(), bytes: 10, truncated: false };
  };
  const res = await guardedGet('https://openai.com/', 'text/html', { transport, lookup: publicLookup });
  assert.equal(res.status, 200);
  assert.equal(res.redirects, 1);
  assert.equal(res.finalUrl, 'https://openai.com/landing');
});

test('guardedGet: rejects redirect loops beyond the limit', async () => {
  let calls = 0;
  const transport = async () => {
    calls += 1;
    return { status: 301, headers: { location: '/loop' }, body: '', bytes: 0, truncated: false };
  };
  await assert.rejects(
    () => guardedGet('https://openai.com/', 'text/html', { transport, lookup: publicLookup }),
    (e) => e instanceof ProbeError && /redirects/.test(e.message),
  );
  assert.equal(calls, 5);
});

test('guardedGet: re-checks DNS on redirect and blocks private targets', async () => {
  const transport = async ({ url }) => {
    if (url.pathname === '/') {
      return { status: 302, headers: { location: 'https://evil.example.com/' }, body: '', bytes: 0, truncated: false };
    }
    return { status: 200, headers: {}, body: 'ok', bytes: 2, truncated: false };
  };
  const lookupFn = async (host) =>
    host === 'evil.example.com' ? [{ address: '10.0.0.5', family: 4 }] : [{ address: PUBLIC, family: 4 }];
  await assert.rejects(
    () => guardedGet('https://openai.com/', 'text/html', { transport, lookup: lookupFn }),
    /private or reserved/,
  );
});

test('guardedGet: blocks IP literals, credentials, non-standard ports, and non-http schemes', async () => {
  const transport = async () => { throw new Error('transport must not be called'); };
  await assert.rejects(() => guardedGet('https://8.8.8.8/', 'text/html', { transport, lookup: publicLookup }), /IP literals/);
  await assert.rejects(() => guardedGet('https://user:pass@openai.com/', 'text/html', { transport, lookup: publicLookup }), ProbeError);
  await assert.rejects(() => guardedGet('https://openai.com:8443/', 'text/html', { transport, lookup: publicLookup }), /Non-standard port/);
  await assert.rejects(() => guardedGet('ftp://openai.com/', 'text/html', { transport, lookup: publicLookup }), /Only HTTP\/HTTPS/);
  await assert.rejects(() => guardedGet('https://localhost/', 'text/html', { transport, lookup: publicLookup }), HostError);
});

test('probeDomainRaw: mocked probe negotiates markdown and analyzes all artifacts', async () => {
  const { transport, calls } = makeTransport();
  const result = await probeDomainRaw('openai.com', { transport, lookup: publicLookup });

  assert.equal(result.origin, 'https://openai.com');
  assert.equal(result.httpStatus, 200);
  assert.equal(result.finalUrl, 'https://openai.com/');
  assert.ok(typeof result.latencyMs === 'number' && result.latencyMs >= 0);
  assert.equal(result.markdownNegotiated, true);
  assert.match(result.markdownContentType, /text\/markdown/);
  assert.equal(result.isBotBlocked, false);
  assert.equal(result.isEmptyJsShell, false);
  assert.equal(result.llmsTxt.present, true);
  assert.equal(result.llmsTxt.quality, 'well-structured');
  assert.equal(result.llmsFullTxt.present, false);
  assert.equal(result.robotsTxt.present, true);
  assert.equal(result.robotsTxt.blocksAllAi, false);

  // Accept: text/markdown was actually sent on the negotiation request.
  const mdCall = calls.filter((c) => c.path === '/');
  assert.ok(mdCall.some((c) => c.accept === 'text/markdown, text/plain;q=0.5'));
  assert.ok(mdCall.some((c) => c.accept.startsWith('text/html')));
  assert.ok(calls.some((c) => c.path === '/llms.txt'));
  assert.ok(calls.some((c) => c.path === '/robots.txt'));
  // DNS pinning: every transport call received the resolved public address.
  assert.ok(calls.every((c) => c.address === PUBLIC && c.family === 4));
});

test('probeDomainRaw: markdownNegotiated is false when server returns HTML for Accept: text/markdown', async () => {
  const { transport } = makeTransport({ markdown: false });
  const result = await probeDomainRaw('openai.com', { transport, lookup: publicLookup });
  assert.equal(result.markdownNegotiated, false);
  assert.equal(result.markdownContentType, 'text/html');
  assert.equal(result.httpStatus, 200);
});

test('probeDomainRaw: follows HTML redirect and reports final URL', async () => {
  const { transport } = makeTransport({ redirectHtmlOnce: true });
  const result = await probeDomainRaw('openai.com', { transport, lookup: publicLookup });
  assert.equal(result.httpStatus, 200);
  assert.equal(result.finalUrl, 'https://openai.com/landing');
});

test('probeDomainRaw: timeout on homepage yields timedOut, null status, and error string', async () => {
  const { transport } = makeTransport({ throwTimeout: true });
  const result = await probeDomainRaw('openai.com', { transport, lookup: publicLookup });
  assert.equal(result.httpStatus, null);
  assert.equal(result.timedOut, true);
  assert.match(result.error, /Timed out/);
  assert.equal(result.markdownNegotiated, false);
  assert.equal(result.visibleWords, 0);
});

test('probeDomainRaw: private DNS resolution fails closed without calling transport', async () => {
  let transportCalls = 0;
  const transport = async () => {
    transportCalls += 1;
    return { status: 200, headers: {}, body: 'x', bytes: 1, truncated: false };
  };
  const lookupFn = async () => [{ address: '192.168.1.1', family: 4 }];
  const result = await probeDomainRaw('openai.com', { transport, lookup: lookupFn });
  assert.equal(result.httpStatus, null);
  assert.match(result.error, /private or reserved/);
  assert.equal(transportCalls, 0);
  assert.equal(result.llmsTxt.present, false);
});

/* -------------------------------------------------------------- contextdev */

test('extractMarkdownMetrics: parses nested markdown/html payloads', () => {
  const md = '# Title\n\n## Pricing\nPlans $12.\n\n### Docs\nSDK quickstart.\n\n#### API\nword word word';
  const html = '<html><head><link href="https://fonts.googleapis.com/css2?family=Inter:wght@400&display=swap"></head></html>';
  const m = extractMarkdownMetrics({ markdown: { data: md }, html: { data: html } });
  assert.equal(m.markdownChars, md.length);
  assert.equal(m.htmlChars, html.length);
  assert.equal(m.words, countWords(md));
  assert.equal(m.headingCount, 4);
  assert.deepEqual(m.sampleHeadings, ['Title', 'Pricing', 'Docs', 'API']);
  assert.equal(m.hasPricingSignal, true);
  assert.equal(m.hasDocsSignal, true);
  assert.equal(m.compressionRatio, Math.round((md.length / html.length) * 10000) / 10000);
  assert.deepEqual(m.detectedFonts, ['Inter']);
  assert.ok(m.excerpt.length <= 320);
  assert.ok(m.excerpt.startsWith('# Title'));
});

test('extractMarkdownMetrics: accepts data-wrapped string payloads', () => {
  const m = extractMarkdownMetrics({ data: { markdown: '# Hi\nfree tier enterprise', html: '<p>x</p>' } });
  assert.equal(m.headingCount, 1);
  assert.equal(m.hasPricingSignal, true);
  assert.equal(m.hasDocsSignal, false);
});

test('extractMarkdownMetrics: empty input yields zeroed metrics', () => {
  for (const input of [null, undefined, {}, { data: null }]) {
    const m = extractMarkdownMetrics(input);
    assert.equal(m.markdownChars, 0);
    assert.equal(m.htmlChars, 0);
    assert.equal(m.words, 0);
    assert.equal(m.headingCount, 0);
    assert.deepEqual(m.sampleHeadings, []);
    assert.equal(m.compressionRatio, null);
    assert.equal(m.hasPricingSignal, false);
    assert.equal(m.hasDocsSignal, false);
    assert.deepEqual(m.detectedFonts, []);
    assert.equal(m.excerpt, '');
  }
});

test('extractMarkdownMetrics: font detection filters generic and internal names', () => {
  const html = `<style>
    body{font-family:'Site Font',sans-serif}
    p{font-family:Arial,sans-serif}
    code{font-family:var(--code-font)}
    .x{font-family:__Inter_Fallback}
    .y{font-family:Site Font,sans-serif}
  </style><link href="https://fonts.googleapis.com/css?family=Roboto+Mono:400">`;
  const m = extractMarkdownMetrics({ markdown: { data: 'hello world' }, html: { data: html } });
  assert.ok(m.detectedFonts.includes('Site Font'));
  assert.ok(m.detectedFonts.includes('Roboto Mono'));
  assert.ok(!m.detectedFonts.includes('Arial'));
  assert.ok(!m.detectedFonts.some((f) => f.startsWith('__')));
});

test('extractBrandDna: array colors/fonts, logo, name, and slogan variants', () => {
  const dna = extractBrandDna({
    brand: {
      title: 'Acme',
      slogan: 'Build faster',
      colors: [{ hex: '#aabbcc' }, { value: '#112233' }, '#AABBCC', 'not-a-color', 42],
      fonts: [{ family: 'Inter' }, { name: 'Roboto' }, 'Fraunces'],
      logos: { primary: 'https://openai.com/logo.svg' },
    },
  });
  assert.equal(dna.resolved, true);
  assert.equal(dna.brandName, 'Acme');
  assert.equal(dna.tagline, 'Build faster');
  assert.deepEqual(dna.colors, ['#AABBCC', '#112233']);
  assert.deepEqual(dna.fonts, ['Inter', 'Roboto', 'Fraunces']);
  assert.equal(dna.hasLogo, true);
  assert.equal(dna.logoUrl, 'https://openai.com/logo.svg');
});

test('extractBrandDna: object palettes, typography objects, nested data, logo arrays', () => {
  const dna = extractBrandDna({
    data: {
      name: 'Beta',
      description: 'Beta description text',
      colors: {
        primary: '#ff0000',
        nested: { hex: '#00ff00' },
        scale: ['#0000ff', { hex: '#ffff00' }],
      },
      typography: { fonts: { heading: { family: 'Fraunces' }, body: ['Inter'] } },
      logos: [{ url: 'https://example.dev/mark.png' }],
    },
  });
  assert.equal(dna.brandName, 'Beta');
  assert.equal(dna.tagline, 'Beta description text');
  assert.deepEqual(dna.colors, ['#FF0000', '#00FF00', '#0000FF', '#FFFF00']);
  assert.deepEqual(dna.fonts, ['Fraunces', 'Inter']);
  assert.equal(dna.logoUrl, 'https://example.dev/mark.png');

  const stringLogo = extractBrandDna({ brand: { logo: 'https://x.dev/logo.png' } });
  assert.equal(stringLogo.logoUrl, 'https://x.dev/logo.png');
  assert.equal(stringLogo.hasLogo, true);
});

test('extractBrandDna: caps collections, truncates description tagline, empty is unresolved', () => {
  const colors = Array.from({ length: 12 }, (_, i) => `#${String(i).padStart(6, '0')}`);
  const fonts = Array.from({ length: 10 }, (_, i) => `Font${i}`);
  const dna = extractBrandDna({ brand: { colors, fonts, description: 'd'.repeat(300) } });
  assert.equal(dna.colors.length, 8);
  assert.equal(dna.fonts.length, 6);
  assert.equal(dna.tagline.length, 180);

  const empty = extractBrandDna({});
  assert.deepEqual(empty, {
    resolved: false, brandName: null, tagline: null, colors: [], fonts: [], hasLogo: false, logoUrl: null,
  });
  assert.equal(extractBrandDna(null).resolved, false);
});

test('auditViaContextDev: aggregates credits and falls back to scraped fonts', async () => {
  const { fetchImpl, calls } = makeFetchMock();
  const r = await auditViaContextDev('openai.com', { apiKey: 'test-key', fetchImpl });
  assert.equal(r.scrapeOk, true);
  assert.equal(r.brandOk, true);
  assert.equal(r.creditsConsumed, 5);
  assert.equal(r.creditsRemaining, 87);
  assert.equal(r.brandDna.hasLogo, true);
  assert.deepEqual(r.brandDna.colors, ['#111111', '#222222']);
  // Brand payload had no fonts; scraped HTML fonts fill in.
  assert.ok(r.scrapeMetrics.detectedFonts.includes('Inter'));
  assert.ok(r.brandDna.fonts.includes('Inter'));
  assert.ok(r.scrapeMetrics.words >= 100);
  assert.equal(calls.length, 2);
  assert.ok(calls.some((c) => c.url.includes('/web/scrape')));
  assert.ok(calls.some((c) => c.url.includes('/brand/retrieve')));
});

test('auditViaContextDev: missing API key fails without network calls', async () => {
  let called = 0;
  const fetchImpl = async () => { called += 1; throw new Error('must not be called'); };
  const r = await auditViaContextDev('openai.com', { apiKey: '', fetchImpl });
  assert.equal(called, 0);
  assert.equal(r.scrapeOk, false);
  assert.equal(r.brandOk, false);
  assert.equal(r.creditsConsumed, 0);
  assert.match(r.scrapeError, /Missing CONTEXT_DEV_API_KEY/);
  assert.deepEqual(r.brandDna.colors, []);
});

test('auditViaContextDev: HTTP errors surface message and zero metrics', async () => {
  const fetchImpl = async () => ({
    ok: false,
    status: 429,
    json: async () => ({ error: { message: 'rate limited' }, key_metadata: { credits_consumed: 0 } }),
  });
  const r = await auditViaContextDev('openai.com', { apiKey: 'k', fetchImpl });
  assert.equal(r.scrapeOk, false);
  assert.equal(r.brandOk, false);
  assert.match(r.scrapeError, /rate limited/);
  assert.equal(r.scrapeMetrics.words, 0);
  assert.equal(r.creditsConsumed, 0);
});

/* ----------------------------------------------------------------- scoring */

function makeRaw(overrides = {}) {
  return {
    httpStatus: 200,
    timedOut: false,
    isBotBlocked: false,
    isEmptyJsShell: false,
    visibleWords: 300,
    headingCount: 5,
    markdownNegotiated: true,
    validJsonLdCount: 1,
    hasOgTitle: true,
    hasOgDescription: true,
    hasOgImage: true,
    hasMetaDescription: true,
    hasCanonical: true,
    llmsTxt: { present: true, quality: 'well-structured', status: 200, bytes: 500, lineCount: 10, linkCount: 5, headingCount: 2, error: null },
    llmsFullTxt: { present: true, quality: 'well-structured', status: 200, bytes: 900, lineCount: 20, linkCount: 8, headingCount: 3, error: null },
    robotsTxt: { present: true, status: 200, blockedCrawlers: [], allowedCrawlers: ['GPTBot'], blocksAllAi: false },
    error: null,
    ...overrides,
  };
}

function makeCtx(overrides = {}) {
  return {
    scrapeOk: true,
    scrapeMetrics: {
      markdownChars: 5000, htmlChars: 9000, words: 300, headingCount: 5,
      sampleHeadings: [], compressionRatio: 0.55, hasPricingSignal: true, hasDocsSignal: true, excerpt: '',
    },
    brandDna: {
      resolved: true, brandName: 'Acme', tagline: 'x',
      colors: ['#111111', '#222222'], fonts: ['Inter'], hasLogo: true, logoUrl: 'https://openai.com/logo.svg',
    },
    ...overrides,
  };
}

test('gradeForScore: boundary mapping', () => {
  assert.equal(gradeForScore(100), 'A');
  assert.equal(gradeForScore(80), 'A');
  assert.equal(gradeForScore(79), 'B');
  assert.equal(gradeForScore(65), 'B');
  assert.equal(gradeForScore(64), 'C');
  assert.equal(gradeForScore(50), 'C');
  assert.equal(gradeForScore(49), 'D');
  assert.equal(gradeForScore(35), 'D');
  assert.equal(gradeForScore(34), 'F');
  assert.equal(gradeForScore(0), 'F');
});

test('scoreAudit: perfect audit scores 100/A with no failure modes', () => {
  const r = scoreAudit({ raw: makeRaw(), contextDev: makeCtx() });
  assert.equal(r.score, 100);
  assert.equal(r.grade, 'A');
  assert.deepEqual(r.breakdown, {
    rawAccess: 25, jsResilience: 20, llmsDiscoverability: 20,
    semanticReadability: 15, structuredMetadata: 10, brandDnaCompleteness: 10,
  });
  assert.deepEqual(r.failureModes, []);
  assert.deepEqual(r.fixes, []);
  assert.equal(r.contextDevRecovered, false);
  assert.equal(r.wordDelta, 0);
});

test('scoreAudit: totally failed audit scores 0/F with capped fixes', () => {
  const raw = makeRaw({
    httpStatus: null,
    timedOut: true,
    visibleWords: 0,
    headingCount: 0,
    markdownNegotiated: false,
    validJsonLdCount: 0,
    hasOgTitle: false,
    hasOgDescription: false,
    hasOgImage: false,
    hasMetaDescription: false,
    hasCanonical: false,
    llmsTxt: { present: false, quality: 'missing' },
    llmsFullTxt: { present: false, quality: 'missing' },
    robotsTxt: { present: true, status: 200, blockedCrawlers: ['GPTBot', 'ClaudeBot', 'CCBot'], allowedCrawlers: [], blocksAllAi: true },
  });
  const ctx = {
    scrapeOk: false,
    scrapeMetrics: { words: 0, headingCount: 0, hasPricingSignal: false, hasDocsSignal: false },
    brandDna: { resolved: false, colors: [], fonts: [], hasLogo: false },
  };
  const r = scoreAudit({ raw, contextDev: ctx });
  assert.equal(r.score, 0);
  assert.equal(r.grade, 'F');
  for (const mode of ['raw-http-timeout', 'no-llms-txt', 'no-llms-full-txt', 'robots-ai-blocked', 'missing-json-ld', 'missing-og-metadata', 'weak-heading-structure', 'no-markdown-negotiation', 'brand-dna-incomplete']) {
    assert.ok(r.failureModes.includes(mode), mode);
  }
  assert.ok(r.failureModes.every((m) => m in FAILURE_MODE_LABELS));
  assert.equal(r.fixes.length, 5);
  assert.ok(r.fixes.every((f) => typeof f.action === 'string' && f.action.length > 10));
  assert.equal(r.wordDelta, 0);
});

test('scoreAudit: JS resilience tiers and Context.dev recovery', () => {
  // rawOk with mid content -> 14 pts
  const mid = scoreAudit({ raw: makeRaw({ visibleWords: 100 }), contextDev: makeCtx() });
  assert.equal(mid.breakdown.jsResilience, 14);

  // rawOk with thin content -> 6 pts
  const thin = scoreAudit({ raw: makeRaw({ visibleWords: 10 }), contextDev: makeCtx() });
  assert.equal(thin.breakdown.jsResilience, 6);

  // Bot-blocked raw but scrape recovered >=120 words -> 4 pts + recovered flag
  const blockedRaw = makeRaw({ httpStatus: 403, isBotBlocked: true, visibleWords: 5, headingCount: 0 });
  const blocked = scoreAudit({ raw: blockedRaw, contextDev: makeCtx() });
  assert.equal(blocked.breakdown.rawAccess, 0);
  assert.equal(blocked.breakdown.jsResilience, 4);
  assert.equal(blocked.contextDevRecovered, true);
  assert.ok(blocked.failureModes.includes('cloudflare-or-bot-block'));
  assert.equal(blocked.wordDelta, 300 - 5);

  // Empty JS shell recovered by scrape -> recovered flag + failure mode
  const shell = scoreAudit({ raw: makeRaw({ isEmptyJsShell: true, visibleWords: 3 }), contextDev: makeCtx() });
  assert.equal(shell.contextDevRecovered, true);
  assert.ok(shell.failureModes.includes('empty-js-shell'));
});

test('scoreAudit: llms stub, structured-metadata partial credit, and brand partial credit', () => {
  const raw = makeRaw({
    llmsTxt: { present: true, quality: 'stub' },
    llmsFullTxt: { present: false, quality: 'missing' },
    validJsonLdCount: 0,
    hasOgTitle: true,
    hasOgDescription: false,
    hasOgImage: false,
    hasMetaDescription: false,
    hasCanonical: false,
  });
  const ctx = makeCtx({
    brandDna: { resolved: true, colors: ['#111111'], fonts: [], hasLogo: false },
  });
  const r = scoreAudit({ raw, contextDev: ctx });
  assert.equal(r.breakdown.llmsDiscoverability, 10);
  // ogTitle-only partial (+1) + robots-not-blocking (+2); no json-ld, no canonical.
  assert.equal(r.breakdown.structuredMetadata, 3);
  // single color (+2), no fonts, no logo.
  assert.equal(r.breakdown.brandDnaCompleteness, 2);
  assert.ok(r.failureModes.includes('missing-json-ld'));
  assert.ok(r.failureModes.includes('brand-dna-incomplete'));
});

test('scoreAudit: non-2xx partial raw access and semantic caps', () => {
  const redirectRaw = makeRaw({ httpStatus: 301, visibleWords: 0, headingCount: 0, markdownNegotiated: false });
  const ctx = {
    scrapeOk: false,
    scrapeMetrics: { words: 0, headingCount: 0, hasPricingSignal: false, hasDocsSignal: false },
    brandDna: { resolved: false, colors: [], fonts: [], hasLogo: false },
  };
  const r = scoreAudit({ raw: redirectRaw, contextDev: ctx });
  assert.equal(r.breakdown.rawAccess, 12);
  assert.ok(r.breakdown.semanticReadability <= 15);
  assert.equal(r.breakdown.semanticReadability, 0);
});

/* ------------------------------------------------------------------ runner */

test('auditSingleCompany: applies entry defaults and normalizes domain', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'atlas-audit-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const { transport } = makeTransport();
  const { fetchImpl } = makeFetchMock();
  const record = await auditSingleCompany(
    { domain: 'WWW.OpenAI.com.' },
    { apiKey: 'test-key', probeOptions: { transport, lookup: publicLookup }, fetchImpl },
  );
  assert.equal(record.domain, 'openai.com');
  assert.equal(record.name, 'openai.com');
  assert.equal(record.category, 'Uncategorized');
  assert.equal(record.segment, 'AI Startup');
  assert.equal(record.tier, 'standard');
  assert.equal(record.raw.httpStatus, 200);
  assert.equal(record.contextDev.scrapeOk, true);
  assert.equal(record.contextDev.creditsConsumed, 5);
  assert.ok(record.evaluation.score > 0);
  assert.ok(typeof record.auditedAt === 'string' && record.auditedAt.length > 0);
});

test('computeSummary: empty results and aggregate statistics', () => {
  const empty = computeSummary([], 540, 0);
  assert.equal(empty.auditedCount, 0);
  assert.equal(empty.avgScore, 0);
  assert.deepEqual(empty.gradeDistribution, { A: 0, B: 0, C: 0, D: 0, F: 0 });

  const mk = (score, grade, fm, credits, cat) => ({
    category: cat,
    evaluation: { score, grade, failureModes: fm, contextDevRecovered: false },
    raw: {
      llmsTxt: { present: true }, llmsFullTxt: { present: false },
      isBotBlocked: false, isEmptyJsShell: false, timedOut: false,
      httpStatus: 200, markdownNegotiated: true,
    },
    contextDev: { creditsConsumed: credits, brandDna: { resolved: true } },
  });
  const s = computeSummary([mk(90, 'A', [], 2, 'Cat1'), mk(50, 'C', ['no-llms-full-txt'], 4, 'Cat2')], 540, 8000);
  assert.equal(s.auditedCount, 2);
  assert.equal(s.avgScore, 70);
  assert.equal(s.medianScore, 70);
  assert.equal(s.llmsTxtPct, 100);
  assert.equal(s.gradeDistribution.A, 1);
  assert.equal(s.gradeDistribution.C, 1);
  assert.equal(s.failureModeCounts['no-llms-full-txt'], 1);
  assert.equal(s.creditsConsumed, 6);
  assert.equal(s.creditsPerDomain, 3);
  assert.equal(s.projected500Credits, 1500);
  assert.equal(s.categoryStats.length, 2);
  assert.equal(s.categoryStats[0].category, 'Cat1');
});

const CATALOG = [
  { domain: 'openai.com', name: 'OpenAI', category: 'Foundation Models & Labs', segment: 'AI Labs', tier: 'flagship' },
  { domain: 'anthropic.com', name: 'Anthropic', category: 'Foundation Models & Labs', segment: 'AI Labs', tier: 'flagship' },
  { domain: 'mistral.ai', name: 'Mistral', category: 'Foundation Models & Labs', segment: 'AI Labs', tier: 'flagship' },
  { domain: 'cohere.com', name: 'Cohere', category: 'Foundation Models & Labs', segment: 'AI Labs', tier: 'flagship' },
];

function runnerOptions(extra = {}) {
  const { transport } = makeTransport();
  const { fetchImpl, calls } = makeFetchMock({ scrapeCredits: 1, brandCredits: 1, remaining: 98 });
  return {
    opts: {
      apiKey: 'test-key',
      probeOptions: { transport, lookup: publicLookup },
      fetchImpl,
      concurrency: 1,
      delayMs: 0,
      ...extra,
    },
    calls,
  };
}

test('runBatchAudit: maxCredits budget ceiling stops after crossing domain', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'atlas-budget-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const checkpointPath = join(dir, 'checkpoint.json');
  const outputPath = join(dir, 'out.json');
  const { opts, calls } = runnerOptions({ maxCredits: 2 });

  const payload = await runBatchAudit({
    catalog: CATALOG, checkpointPath, outputPath, limit: 4, ...opts,
  });

  // Each domain costs 2 credits (1 scrape + 1 brand); ceiling 2 stops after domain #1.
  assert.equal(payload.results.length, 1);
  assert.equal(payload.budgetGuard.maxCredits, 2);
  assert.equal(payload.budgetGuard.spentThisRun, 2);
  assert.equal(payload.budgetGuard.stoppedForBudget, true);
  assert.equal(calls.filter((c) => c.url.includes('/web/scrape')).length, 1);
  assert.ok(existsSync(checkpointPath));
  assert.ok(existsSync(outputPath));
  const onDisk = JSON.parse(readFileSync(checkpointPath, 'utf8'));
  assert.equal(onDisk.results.length, 1);
  assert.equal(onDisk.schemaVersion, 'ai-500-atlas.v1');
  assert.equal(onDisk.summary.auditedCount, 1);
});

test('runBatchAudit: checkpoint resume skips completed domains and preserves records', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'atlas-resume-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const checkpointPath = join(dir, 'checkpoint.json');

  // First run: budget allows exactly one domain.
  const first = runnerOptions({ maxCredits: 2 });
  const run1 = await runBatchAudit({
    catalog: CATALOG, checkpointPath, limit: 4, ...first.opts,
  });
  assert.equal(run1.results.length, 1);
  const firstRecord = run1.results[0];

  // Resume with generous budget: only the remaining three domains are audited.
  const second = runnerOptions({ maxCredits: 100 });
  const progress = [];
  const run2 = await runBatchAudit({
    catalog: CATALOG,
    checkpointPath,
    limit: 4,
    resume: true,
    onProgress: (p) => progress.push(p),
    ...second.opts,
  });
  assert.equal(run2.results.length, 4);
  assert.equal(run2.summary.auditedCount, 4);
  assert.equal(second.calls.filter((c) => c.url.includes('/web/scrape')).length, 3);
  assert.equal(progress.length, 3);

  const preserved = run2.results.find((r) => r.domain === firstRecord.domain);
  assert.equal(preserved.auditedAt, firstRecord.auditedAt);
  assert.equal(preserved.name, firstRecord.name);
  assert.deepEqual(
    run2.results.map((r) => r.domain).sort(),
    CATALOG.map((c) => c.domain).sort(),
  );

  // Third run with everything checkpointed performs no new audits.
  const third = runnerOptions({ maxCredits: 100 });
  const run3 = await runBatchAudit({
    catalog: CATALOG, checkpointPath, limit: 4, resume: true, ...third.opts,
  });
  assert.equal(run3.results.length, 4);
  assert.equal(third.calls.length, 0);
});

test('runBatchAudit: resume without an existing checkpoint behaves like a fresh run', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'atlas-fresh-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const { opts, calls } = runnerOptions({ maxCredits: 100 });
  const payload = await runBatchAudit({
    catalog: CATALOG.slice(0, 2),
    checkpointPath: join(dir, 'missing-checkpoint.json'),
    limit: 2,
    resume: true,
    ...opts,
  });
  assert.equal(payload.results.length, 2);
  assert.equal(calls.filter((c) => c.url.includes('/web/scrape')).length, 2);
  assert.equal(payload.results[0].category, 'Foundation Models & Labs');
});
