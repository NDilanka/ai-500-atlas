import { readFileSync } from 'node:fs';
import { loadApiKey } from './contextdev.mjs';
import { runBatchAudit } from './runner.mjs';

function parseArgs(argv) {
  const args = {
    input: 'data/domains-500.json',
    out: 'data/dry-run-sample.json',
    checkpoint: 'data/.audit-checkpoint.json',
    limit: 5,
    offset: 0,
    resume: false,
    concurrency: 2,
    delayMs: 250,
    maxCredits: 50,
    envFile: '',
    domains: '',
  };
  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i];
    const next = () => argv[++i];
    if (flag === '--input') args.input = next();
    else if (flag === '--out') args.out = next();
    else if (flag === '--checkpoint') args.checkpoint = next();
    else if (flag === '--limit') args.limit = Number(next());
    else if (flag === '--offset') args.offset = Number(next());
    else if (flag === '--resume') args.resume = true;
    else if (flag === '--concurrency') args.concurrency = Number(next());
    else if (flag === '--delay-ms') args.delayMs = Number(next());
    else if (flag === '--max-credits') args.maxCredits = Number(next());
    else if (flag === '--env-file') args.envFile = next();
    else if (flag === '--domains') args.domains = next();
  }
  return args;
}

const args = parseArgs(process.argv.slice(2));
const apiKey = loadApiKey({ envFile: args.envFile });
if (!apiKey) {
  console.error('Missing CONTEXT_DEV_API_KEY (pass --env-file or set env var).');
  process.exit(1);
}

const rawCatalog = JSON.parse(readFileSync(args.input, 'utf8'));
let catalog = Array.isArray(rawCatalog) ? rawCatalog : rawCatalog.companies || [];
if (args.domains) {
  const wanted = new Set(args.domains.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean));
  catalog = catalog.filter((c) => wanted.has(c.domain));
  for (const d of wanted) {
    if (!catalog.some((c) => c.domain === d)) {
      catalog.push({ domain: d, name: d, category: 'Sample', segment: 'Dry-Run' });
    }
  }
}

const payload = await runBatchAudit({
  catalog,
  outputPath: args.out,
  checkpointPath: args.checkpoint,
  limit: args.limit,
  offset: args.offset,
  resume: args.resume,
  concurrency: args.concurrency,
  delayMs: args.delayMs,
  maxCredits: args.maxCredits,
  apiKey,
  onProgress: ({ index, total, record, spentThisRun }) => {
    console.log(
      JSON.stringify({
        progress: `${index}/${total}`,
        domain: record.domain,
        score: record.evaluation.score,
        grade: record.evaluation.grade,
        creditsConsumed: record.contextDev.creditsConsumed,
        creditsRemaining: record.contextDev.creditsRemaining,
        spentThisRun,
      })
    );
  },
});

console.log(JSON.stringify({ done: true, summary: payload.summary }, null, 2));
