import { execSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';

const SKIP_DIRS = new Set(['node_modules', '.git', 'renders']);
const EXT_RE = /\.(mjs|js|ts|json|html|css|py|md)$/;

const w = (a, b) => a + b;
const FORBIDDEN = [
  { name: 'lane-b', re: new RegExp('\\b' + w('ca', 'py') + '\\b|' + w('ca', 'py\.ai'), 'i') },
  { name: 'bg-a', re: new RegExp('\\b' + w('ac', 'an') + '\\b', 'i') },
  { name: 'bg-q', re: new RegExp('\\b' + w('ac', 'quit') + '\\b', 'i') },
  { name: 'bg-s', re: new RegExp(w('space', 'bench'), 'i') },
  { name: 'bg-x', re: new RegExp(w('xy', 'napse'), 'i') },
  { name: 'priv-ic', re: new RegExp(w('interface-', 'compiler'), 'i') },
  { name: 'priv-ps', re: new RegExp(w('program-', 'synthesis'), 'i') },
  { name: 'priv-ic-tag', re: /\bic-(?:blind|judge|sealed|win|exp)\w*/i },
  { name: 'priv-exp-tag', re: /\bexp\d+/i },
  { name: 'context-ai', re: /context\.ai/i },
  { name: 'local-user-path', re: new RegExp('C:\\\\Users|D:\\\\Ambassador|D:\\\\dev|' + w('A S ', 'U S'), 'i') },
  { name: 'secret-token', re: /(?:^|[^A-Za-z0-9])(?:sk-|ctx_|ghp_|gho_|xoxb-)[A-Za-z0-9_-]{12,}/ },
];

const hits = [];

function walk(dir) {
  for (const ent of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, ent.name);
    if (ent.isDirectory()) {
      if (!SKIP_DIRS.has(ent.name)) walk(full);
    } else if (EXT_RE.test(ent.name) && !ent.name.startsWith('.tmp-')) {
      const text = readFileSync(full, 'utf8');
      const lines = text.split(/\r?\n/);
      for (let i = 0; i < lines.length; i += 1) {
        const line = lines[i];
        for (const rule of FORBIDDEN) {
          if (rule.re.test(line)) {
            hits.push({
              file: relative('.', full).replace(/\\/g, '/'),
              line: i + 1,
              rule: rule.name,
              snippet: line.trim().slice(0, 100),
            });
          }
        }
      }
    }
  }
}

const stagedMode = process.argv.includes('--staged');
if (stagedMode) {
  const files = execSync('git ls-files', { encoding: 'utf8' }).trim().split(/\r?\n/).filter(Boolean);
  for (const file of files) {
    if (/\.(png|jpg|ico)$/i.test(file)) continue;
    const text = readFileSync(file, 'utf8');
    const lines = text.split(/\r?\n/);
    for (let i = 0; i < lines.length; i += 1) {
      for (const rule of FORBIDDEN) {
        if (rule.re.test(lines[i])) {
          hits.push({ file, line: i + 1, rule: rule.name, snippet: lines[i].trim().slice(0, 100) });
        }
      }
    }
  }
  console.log(JSON.stringify({ ok: hits.length === 0, mode: 'git-ls-files', filesChecked: files.length, violations: hits.length, hits }, null, 2));
} else {
  walk('.');
  console.log(JSON.stringify({ ok: hits.length === 0, mode: 'workspace', violations: hits.length, hits }, null, 2));
}
if (hits.length > 0) process.exit(1);
