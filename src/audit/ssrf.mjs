import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';

export class HostError extends Error {}

const HOST_LABEL_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const RESERVED_TLDS = new Set(['local', 'internal', 'localhost', 'invalid', 'test', 'example', 'arpa']);
const RESERVED_DOMAINS = new Set(['localhost', 'example.com', 'example.org', 'example.net']);

export function normalizeDomain(input) {
  if (typeof input !== 'string') throw new HostError('Domain must be a string.');
  let raw = input.trim().toLowerCase();
  if (!raw) throw new HostError('Domain cannot be empty.');
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(raw)) {
    const parsed = new URL(raw);
    if (parsed.username || parsed.password) throw new HostError('Credentials in domain are disallowed.');
    raw = parsed.hostname.toLowerCase();
  }
  raw = raw.replace(/\.$/, '');
  if (raw.startsWith('www.')) raw = raw.slice(4);
  if (raw.includes('/') || raw.includes('?') || raw.includes('#') || raw.includes(':')) {
    throw new HostError(`Malformed domain: ${input}`);
  }
  const err = validatePublicDomain(raw);
  if (err) throw new HostError(err);
  return raw;
}

export function validatePublicDomain(domain) {
  if (typeof domain !== 'string' || !domain) return 'Domain is empty.';
  if (domain.length > 253) return 'Domain exceeds 253 characters.';
  if (isIP(domain) !== 0) return 'Bare IP addresses are not allowed.';
  if (RESERVED_DOMAINS.has(domain)) return `${domain} is reserved.`;
  const labels = domain.split('.');
  if (labels.length < 2) return 'Domain must include at least one dot.';
  for (const label of labels) {
    if (!HOST_LABEL_RE.test(label)) return `Invalid hostname label: ${label}`;
  }
  const tld = labels[labels.length - 1];
  if (!/^[a-z]{2,24}$/.test(tld)) return `Invalid TLD: ${tld}`;
  if (RESERVED_TLDS.has(tld)) return `Reserved TLD: .${tld}`;
  return null;
}

function isPrivateV4(address) {
  const parts = address.split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return true;
  const [a, b] = parts;
  if (a === 0 || a === 10 || a === 127 || a >= 224) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && (b === 0 || b === 168)) return true;
  if (a === 198 && (b === 18 || b === 19)) return true;
  return false;
}

function isPrivateV6(address) {
  const lower = address.toLowerCase();
  if (lower.startsWith('::ffff:')) {
    const tail = lower.slice(7);
    return isIP(tail) === 4 ? isPrivateV4(tail) : true;
  }
  if (lower === '::' || lower === '::1' || lower.startsWith('::')) return true;
  const head = parseInt(lower.split(':')[0] || '0', 16);
  if ((head & 0xfe00) === 0xfc00) return true;
  if ((head & 0xffc0) === 0xfe80) return true;
  if ((head & 0xff00) === 0xff00) return true;
  if (lower.startsWith('2001:db8')) return true;
  return false;
}

export function isPrivateAddress(address) {
  const version = isIP(address);
  if (version === 4) return isPrivateV4(address);
  if (version === 6) return isPrivateV6(address);
  return true;
}

const systemLookup = (host) => lookup(host, { all: true, verbatim: true });

export async function resolvePublicHost(domain, lookupFn = systemLookup) {
  const clean = normalizeDomain(domain);
  let records;
  try {
    records = await lookupFn(clean);
  } catch {
    throw new HostError(`${clean} failed DNS resolution.`);
  }
  if (!Array.isArray(records) || records.length === 0) {
    throw new HostError(`${clean} returned no DNS records.`);
  }
  const addresses = records.map((r) => r.address).filter(Boolean);
  if (addresses.length === 0 || addresses.some(isPrivateAddress)) {
    throw new HostError(`${clean} resolves to a private or reserved IP address.`);
  }
  return addresses;
}
