import { readFileSync } from 'node:fs';
import { normalizeDomain, validatePublicDomain } from '../src/audit/ssrf.mjs';

const raw = JSON.parse(readFileSync('data/domains-500.json', 'utf8'));
const companies = Array.isArray(raw) ? raw : raw.companies || [];
const seen = new Set();
const errors = [];

for (const [i, item] of companies.entries()) {
  if (!item || typeof item !== 'object') {
    errors.push(`Row ${i}: not an object`);
    continue;
  }
  if (!item.name || typeof item.name !== 'string') errors.push(`Row ${i}: missing name`);
  if (!item.category || typeof item.category !== 'string') errors.push(`Row ${i}: missing category`);
  if (!item.segment || typeof item.segment !== 'string') errors.push(`Row ${i}: missing segment`);
  try {
    const norm = normalizeDomain(item.domain);
    if (norm !== item.domain) errors.push(`Row ${i}: domain not normalized (${item.domain} -> ${norm})`);
    const vErr = validatePublicDomain(norm);
    if (vErr) errors.push(`Row ${i}: ${vErr}`);
    if (seen.has(norm)) errors.push(`Row ${i}: duplicate domain ${norm}`);
    seen.add(norm);
  } catch (err) {
    errors.push(`Row ${i}: ${err.message}`);
  }
}

if (companies.length < 500) {
  errors.push(`Dataset has ${companies.length} companies; requires >= 500.`);
}

if (errors.length > 0) {
  console.error(errors.join('\n'));
  process.exit(1);
}

console.log(JSON.stringify({ ok: true, count: companies.length, unique: seen.size }));
