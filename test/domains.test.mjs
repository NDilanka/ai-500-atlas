import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

import { normalizeDomain, validatePublicDomain } from '../src/audit/ssrf.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const catalogPath = join(here, '..', 'data', 'domains-500.json');
const rawText = readFileSync(catalogPath, 'utf8');
const catalog = JSON.parse(rawText);
const companies = catalog.companies ?? [];

const FORBIDDEN = [
  ['Ca', 'py'].join(''),
  ['ca', 'py.ai'].join(''),
  ['Ac', 'an'].join(''),
  ['Ac', 'quit'].join(''),
  ['Space', 'Bench'].join(''),
  ['Xy', 'napse'].join(''),
  ['interface-', 'compiler'].join(''),
  ['program-', 'synthesis'].join(''),
];

test('domains catalog: has at least 500 companies and count field agrees', () => {
  assert.ok(Array.isArray(companies), 'companies must be an array');
  assert.ok(companies.length >= 500, `expected >= 500 companies, got ${companies.length}`);
  assert.equal(catalog.count, companies.length);
});

test('domains catalog: every entry has a valid domain string', () => {
  assert.ok(companies.length >= 500);
  for (const [i, c] of companies.entries()) {
    assert.equal(typeof c.domain, 'string', `entry ${i} domain must be a string`);
    assert.ok(c.domain.trim().length > 0, `entry ${i} domain must be non-empty`);
    assert.equal(validatePublicDomain(c.domain), null, `entry ${i} invalid domain: ${c.domain}`);
  }
});

test('domains catalog: every domain is already in normalized form', () => {
  for (const [i, c] of companies.entries()) {
    let normalized;
    assert.doesNotThrow(() => { normalized = normalizeDomain(c.domain); }, `entry ${i}: ${c.domain}`);
    assert.equal(normalized, c.domain, `entry ${i} not normalized: ${c.domain} -> ${normalized}`);
  }
});

test('domains catalog: zero duplicates (exact and normalized)', () => {
  const raw = companies.map((c) => c.domain);
  assert.equal(new Set(raw).size, raw.length, 'duplicate raw domain found');
  const normalized = companies.map((c) => normalizeDomain(c.domain));
  assert.equal(new Set(normalized).size, normalized.length, 'duplicate normalized domain found');
  assert.ok(new Set(normalized).size >= 500);
});

test('domains catalog: every entry has non-empty name, category, and segment', () => {
  for (const [i, c] of companies.entries()) {
    for (const field of ['name', 'category', 'segment']) {
      assert.equal(typeof c[field], 'string', `entry ${i} (${c.domain}) missing string ${field}`);
      assert.ok(c[field].trim().length > 0, `entry ${i} (${c.domain}) empty ${field}`);
    }
  }
});

test('domains catalog: categories are from the known controlled vocabulary', () => {
  const EXPECTED_CATEGORIES = new Set([
    'Foundation Models & Labs',
    'AI Coding & Agents',
    'AI Infrastructure & Inference',
    'Vector, Data & RAG',
    'Voice, Video & Multimodal',
    'Eval, Safety & Observability',
    'Developer Tools & Cloud',
    'YC & Vertical AI Apps',
  ]);
  for (const c of companies) {
    assert.ok(EXPECTED_CATEGORIES.has(c.category), `unknown category: ${c.category} (${c.domain})`);
  }
  // Every declared category is actually represented.
  const present = new Set(companies.map((c) => c.category));
  assert.deepEqual([...present].sort(), [...EXPECTED_CATEGORIES].sort());
});

test('domains catalog: segments are from the known controlled vocabulary', () => {
  const EXPECTED_SEGMENTS = new Set([
    'AI Labs',
    'Coding & Agentic',
    'AI Infra',
    'AI Data & Search',
    'Multimodal AI',
    'AI Evals & Guardrails',
    'Modern DevTools',
    'YC 2024-2026 & Vertical',
  ]);
  for (const c of companies) {
    assert.ok(EXPECTED_SEGMENTS.has(c.segment), `unknown segment: ${c.segment} (${c.domain})`);
  }
  const present = new Set(companies.map((c) => c.segment));
  assert.deepEqual([...present].sort(), [...EXPECTED_SEGMENTS].sort());
});

test('domains catalog: category/segment/tier pairing is internally consistent', () => {
  const EXPECTED_PAIRS = new Set([
    'Foundation Models & Labs|AI Labs',
    'AI Coding & Agents|Coding & Agentic',
    'AI Infrastructure & Inference|AI Infra',
    'Vector, Data & RAG|AI Data & Search',
    'Voice, Video & Multimodal|Multimodal AI',
    'Eval, Safety & Observability|AI Evals & Guardrails',
    'Developer Tools & Cloud|Modern DevTools',
    'YC & Vertical AI Apps|YC 2024-2026 & Vertical',
  ]);
  for (const c of companies) {
    assert.ok(
      EXPECTED_PAIRS.has(`${c.category}|${c.segment}`),
      `inconsistent category/segment pair: ${c.category} | ${c.segment} (${c.domain})`,
    );
  }
  const ALLOWED_TIERS = new Set(['flagship', 'infra', 'vertical-ai', 'devtools', 'yc-recent']);
  for (const c of companies) {
    assert.ok(ALLOWED_TIERS.has(c.tier), `unknown tier: ${c.tier} (${c.domain})`);
  }
});

test('domains catalog: zero compliance violations (forbidden terms absent, case-insensitive)', () => {
  const lower = rawText.toLowerCase();
  for (const term of FORBIDDEN) {
    assert.equal(
      lower.includes(term.toLowerCase()),
      false,
      `forbidden term present in domains-500.json: ${term}`,
    );
  }
  // Belt and braces: scan parsed string fields too, so a future
  // re-serialization cannot smuggle a term past the raw-text scan.
  const joined = companies
    .flatMap((c) => [c.domain, c.name, c.category, c.segment, c.tier])
    .join('\n')
    .toLowerCase();
  for (const term of FORBIDDEN) {
    assert.equal(joined.includes(term.toLowerCase()), false, `forbidden term in parsed fields: ${term}`);
  }
});
