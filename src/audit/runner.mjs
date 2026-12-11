import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { probeDomainRaw } from './raw-probe.mjs';
import { auditViaContextDev } from './contextdev.mjs';
import { scoreAudit, FAILURE_MODE_LABELS } from './scoring.mjs';
import { normalizeDomain } from './ssrf.mjs';

export function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function auditSingleCompany(entry, { apiKey, probeOptions = {}, fetchImpl = fetch } = {}) {
  const domain = normalizeDomain(entry.domain);
  const startedAt = new Date().toISOString();
  const [raw, contextDev] = await Promise.all([
    probeDomainRaw(domain, probeOptions),
    auditViaContextDev(domain, { apiKey, fetchImpl }),
  ]);
  const evaluation = scoreAudit({ raw, contextDev });

  return {
    domain,
    name: entry.name || domain,
    category: entry.category || 'Uncategorized',
    segment: entry.segment || 'AI Startup',
    tier: entry.tier || 'standard',
    auditedAt: startedAt,
    raw: {
      httpStatus: raw.httpStatus,
      latencyMs: raw.latencyMs,
      htmlBytes: raw.htmlBytes,
      visibleWords: raw.visibleWords,
      visibleChars: raw.visibleChars,
      headingCount: raw.headingCount,
      isBotBlocked: raw.isBotBlocked,
      isEmptyJsShell: raw.isEmptyJsShell,
      timedOut: raw.timedOut,
      error: raw.error,
      markdownNegotiated: raw.markdownNegotiated,
      validJsonLdCount: raw.validJsonLdCount,
      hasOgTitle: raw.hasOgTitle,
      hasOgDescription: raw.hasOgDescription,
      hasOgImage: raw.hasOgImage,
      hasCanonical: raw.hasCanonical,
      llmsTxt: raw.llmsTxt,
      llmsFullTxt: raw.llmsFullTxt,
      robotsTxt: raw.robotsTxt,
    },
    contextDev: {
      scrapeOk: contextDev.scrapeOk,
      scrapeError: contextDev.scrapeError,
      scrapeLatencyMs: contextDev.scrapeMeta.latencyMs,
      brandOk: contextDev.brandOk,
      brandError: contextDev.brandError,
      brandLatencyMs: contextDev.brandMeta.latencyMs,
      creditsConsumed: contextDev.creditsConsumed,
      creditsRemaining: contextDev.creditsRemaining,
      scrapeMetrics: contextDev.scrapeMetrics,
      brandDna: contextDev.brandDna,
    },
    evaluation,
  };
}

export function computeSummary(results, totalCatalogCount = 500, elapsedMs = 0) {
  const n = results.length;
  if (n === 0) {
    return {
      auditedCount: 0,
      catalogCount: totalCatalogCount,
      avgScore: 0,
      medianScore: 0,
      llmsTxtCount: 0,
      llmsTxtPct: 0,
      llmsFullTxtCount: 0,
      llmsFullTxtPct: 0,
      rawBlockedCount: 0,
      rawBlockedPct: 0,
      emptyJsShellCount: 0,
      emptyJsShellPct: 0,
      rawFailedCount: 0,
      rawFailedPct: 0,
      contextDevRecoveredCount: 0,
      markdownNegotiatedCount: 0,
      brandDnaResolvedCount: 0,
      creditsConsumed: 0,
      creditsPerDomain: 0,
      projected500Credits: 0,
      projectedCatalogCredits: 0,
      elapsedMs,
      estimated500DurationSec: 0,
      gradeDistribution: { A: 0, B: 0, C: 0, D: 0, F: 0 },
      failureModeCounts: {},
      categoryStats: [],
    };
  }

  const scores = results.map((r) => r.evaluation.score).sort((a, b) => a - b);
  const mid = Math.floor(scores.length / 2);
  const medianScore = scores.length % 2 === 1 ? scores[mid] : Math.round(((scores[mid - 1] + scores[mid]) / 2) * 10) / 10;
  const avgScore = Math.round((scores.reduce((s, x) => s + x, 0) / n) * 10) / 10;

  const llmsTxtCount = results.filter((r) => r.raw.llmsTxt.present).length;
  const llmsFullTxtCount = results.filter((r) => r.raw.llmsFullTxt.present).length;
  const rawBlockedCount = results.filter((r) => r.raw.isBotBlocked).length;
  const emptyJsShellCount = results.filter((r) => r.raw.isEmptyJsShell).length;
  const rawFailedCount = results.filter((r) => r.raw.isBotBlocked || r.raw.isEmptyJsShell || r.raw.timedOut || !r.raw.httpStatus || r.raw.httpStatus >= 400).length;
  const contextDevRecoveredCount = results.filter((r) => r.evaluation.contextDevRecovered).length;
  const markdownNegotiatedCount = results.filter((r) => r.raw.markdownNegotiated).length;
  const brandDnaResolvedCount = results.filter((r) => r.contextDev.brandDna.resolved).length;

  const creditsConsumed = results.reduce((s, r) => s + (r.contextDev.creditsConsumed || 0), 0);
  const creditsPerDomain = Math.round((creditsConsumed / n) * 100) / 100;
  const projected500Credits = Math.round(creditsPerDomain * 500);
  const projectedCatalogCredits = Math.round(creditsPerDomain * totalCatalogCount);
  const msPerDomain = elapsedMs > 0 ? elapsedMs / n : 4000;
  const estimated500DurationSec = Math.round((msPerDomain * 500) / 1000);

  const gradeDistribution = { A: 0, B: 0, C: 0, D: 0, F: 0 };
  const failureModeCounts = {};
  for (const key of Object.keys(FAILURE_MODE_LABELS)) failureModeCounts[key] = 0;

  const byCat = new Map();
  for (const r of results) {
    gradeDistribution[r.evaluation.grade] = (gradeDistribution[r.evaluation.grade] || 0) + 1;
    for (const fm of r.evaluation.failureModes) {
      failureModeCounts[fm] = (failureModeCounts[fm] || 0) + 1;
    }
    if (!byCat.has(r.category)) byCat.set(r.category, { category: r.category, count: 0, scoreSum: 0, llmsCount: 0, rawFailCount: 0 });
    const c = byCat.get(r.category);
    c.count += 1;
    c.scoreSum += r.evaluation.score;
    if (r.raw.llmsTxt.present) c.llmsCount += 1;
    if (r.raw.isBotBlocked || r.raw.isEmptyJsShell || r.raw.timedOut) c.rawFailCount += 1;
  }

  const categoryStats = [...byCat.values()]
    .map((c) => ({
      category: c.category,
      count: c.count,
      avgScore: Math.round((c.scoreSum / c.count) * 10) / 10,
      llmsTxtPct: Math.round((c.llmsCount / c.count) * 1000) / 10,
      rawFailPct: Math.round((c.rawFailCount / c.count) * 1000) / 10,
    }))
    .sort((a, b) => b.avgScore - a.avgScore);

  const pct = (count) => Math.round((count / n) * 1000) / 10;

  return {
    auditedCount: n,
    catalogCount: totalCatalogCount,
    avgScore,
    medianScore,
    llmsTxtCount,
    llmsTxtPct: pct(llmsTxtCount),
    llmsFullTxtCount,
    llmsFullTxtPct: pct(llmsFullTxtCount),
    rawBlockedCount,
    rawBlockedPct: pct(rawBlockedCount),
    emptyJsShellCount,
    emptyJsShellPct: pct(emptyJsShellCount),
    rawFailedCount,
    rawFailedPct: pct(rawFailedCount),
    contextDevRecoveredCount,
    markdownNegotiatedCount,
    brandDnaResolvedCount,
    creditsConsumed,
    creditsPerDomain,
    projected500Credits,
    projectedCatalogCredits,
    elapsedMs,
    estimated500DurationSec,
    gradeDistribution,
    failureModeCounts,
    categoryStats,
  };
}

export async function runBatchAudit({
  catalog,
  outputPath,
  checkpointPath,
  limit = 5,
  offset = 0,
  resume = false,
  concurrency = 2,
  delayMs = 250,
  maxCredits = 100,
  apiKey,
  probeOptions = {},
  fetchImpl = fetch,
  onProgress,
}) {
  const started = Date.now();
  const existingMap = new Map();
  if (resume && checkpointPath && existsSync(checkpointPath)) {
    const prev = JSON.parse(readFileSync(checkpointPath, 'utf8'));
    for (const item of prev.results || []) {
      existingMap.set(item.domain, item);
    }
  }

  const slice = catalog.slice(offset, limit > 0 ? offset + limit : undefined);
  const queue = slice.filter((entry) => !existingMap.has(normalizeDomain(entry.domain)));
  const results = [...existingMap.values()];
  let spentThisRun = 0;
  let stoppedForBudget = false;
  let cursor = 0;

  const persist = () => {
    const payload = {
      schemaVersion: 'ai-500-atlas.v1',
      generatedAt: new Date().toISOString(),
      mode: results.length < 100 ? 'dry-run-sample' : 'full-batch',
      budgetGuard: { maxCredits, spentThisRun, stoppedForBudget },
      summary: computeSummary(results, catalog.length, Date.now() - started),
      results,
    };
    if (checkpointPath) {
      mkdirSync(dirname(checkpointPath), { recursive: true });
      writeFileSync(checkpointPath, JSON.stringify(payload, null, 2) + '\n', 'utf8');
    }
    if (outputPath) {
      mkdirSync(dirname(outputPath), { recursive: true });
      writeFileSync(outputPath, JSON.stringify(payload, null, 2) + '\n', 'utf8');
    }
    return payload;
  };

  async function worker() {
    while (cursor < queue.length && !stoppedForBudget) {
      if (maxCredits > 0 && spentThisRun >= maxCredits) {
        stoppedForBudget = true;
        break;
      }
      const idx = cursor++;
      const entry = queue[idx];
      const record = await auditSingleCompany(entry, { apiKey, probeOptions, fetchImpl });
      spentThisRun += record.contextDev.creditsConsumed || 0;
      results.push(record);
      persist();
      if (onProgress) onProgress({ index: results.length, total: slice.length, record, spentThisRun });
      if (maxCredits > 0 && spentThisRun >= maxCredits) {
        stoppedForBudget = true;
        break;
      }
      if (delayMs > 0 && cursor < queue.length) await sleep(delayMs);
    }
  }

  const workerCount = Math.max(1, Math.min(concurrency, queue.length || 1));
  await Promise.all(Array.from({ length: workerCount }, () => worker()));
  return persist();
}
