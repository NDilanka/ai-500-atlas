import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { FAILURE_MODE_LABELS } from '../src/audit/scoring.mjs';

const PASS_THRESHOLD = 65; // Grade A (>=80) or B (>=65)

function sanitizeFontList(fonts) {
  return (Array.isArray(fonts) ? fonts : []).filter(
    (f) => typeof f === 'string' && f.length > 0 && f.length <= 36 && !/[\[\](){}:;<>]/.test(f)
  );
}

const catalogRaw = JSON.parse(readFileSync('data/domains-500.json', 'utf8'));
const catalog = Array.isArray(catalogRaw) ? catalogRaw : catalogRaw.companies || [];

const sourceFile = existsSync('data/audit-500.json') ? 'data/audit-500.json' : 'data/dry-run-sample.json';
const auditRaw = JSON.parse(readFileSync(sourceFile, 'utf8'));
const results = (auditRaw.results || []).map((r) => ({
  ...r,
  contextDev: {
    ...r.contextDev,
    scrapeMetrics: {
      ...r.contextDev.scrapeMetrics,
      detectedFonts: sanitizeFontList(r.contextDev.scrapeMetrics?.detectedFonts),
    },
    brandDna: {
      ...r.contextDev.brandDna,
      fonts: sanitizeFontList(r.contextDev.brandDna?.fonts),
    },
  },
}));

const n = results.length;
const isFullBatch = n >= 100;
const mode = isFullBatch ? 'full_batch' : 'dry_run';

const passCount = results.filter((r) => r.evaluation.score >= PASS_THRESHOLD).length;
const passRatePct = n > 0 ? Math.round((passCount / n) * 1000) / 10 : 0;
const passRateWhole = Math.round(passRatePct);

const summary = auditRaw.summary || {};
const totalCatalog = catalog.length;

const metadataCoverage = {
  jsonLdCount: results.filter((r) => r.raw.validJsonLdCount > 0).length,
  jsonLdPct: n > 0 ? Math.round((results.filter((r) => r.raw.validJsonLdCount > 0).length / n) * 1000) / 10 : 0,
  ogCompleteCount: results.filter((r) => r.raw.hasOgTitle && r.raw.hasOgDescription && r.raw.hasOgImage).length,
  ogCompletePct: n > 0 ? Math.round((results.filter((r) => r.raw.hasOgTitle && r.raw.hasOgDescription && r.raw.hasOgImage).length / n) * 1000) / 10 : 0,
  canonicalCount: results.filter((r) => r.raw.hasCanonical).length,
  canonicalPct: n > 0 ? Math.round((results.filter((r) => r.raw.hasCanonical).length / n) * 1000) / 10 : 0,
  brandDnaResolvedCount: results.filter((r) => r.contextDev.brandDna.resolved).length,
  brandDnaResolvedPct: n > 0 ? Math.round((results.filter((r) => r.contextDev.brandDna.resolved).length / n) * 1000) / 10 : 0,
  logoResolvedCount: results.filter((r) => r.contextDev.brandDna.hasLogo).length,
  logoResolvedPct: n > 0 ? Math.round((results.filter((r) => r.contextDev.brandDna.hasLogo).length / n) * 1000) / 10 : 0,
};

const rawSuccessCount = results.filter(
  (r) => r.raw.httpStatus >= 200 && r.raw.httpStatus < 300 && !r.raw.isBotBlocked && !r.raw.isEmptyJsShell && !r.raw.timedOut
).length;
const contextDevSuccessCount = results.filter(
  (r) => r.contextDev.scrapeOk && (r.contextDev.scrapeMetrics?.words || 0) >= 80
).length;

const failureCounts = summary.failureModeCounts || {};
const topFailureModes = Object.entries(failureCounts)
  .map(([modeKey, count]) => ({
    mode: modeKey,
    label: FAILURE_MODE_LABELS[modeKey] || modeKey,
    count,
    pct: n > 0 ? Math.round((count / n) * 1000) / 10 : 0,
  }))
  .filter((x) => x.count > 0)
  .sort((a, b) => b.count - a.count || a.mode.localeCompare(b.mode));

const lockedTitle = `I tested 500+ AI & YC startups to see if AI agents can read their sites. Only ${passRateWhole}% pass. (+ atlas & fix roadmap)`;

const summaryStats = {
  schemaVersion: 'ai-500-summary-stats.v1',
  generatedAt: new Date().toISOString(),
  sourceAuditFile: sourceFile,
  mode,
  isDryRun: !isFullBatch,
  lockedTitle,
  passRule: `Agent-Readiness Score >= ${PASS_THRESHOLD} (Grade A or B)`,
  counts: {
    catalogTotal: totalCatalog,
    auditedTotal: n,
    passCount,
    failCount: n - passCount,
    passRatePct,
  },
  scores: {
    avgScore: summary.avgScore ?? 0,
    medianScore: summary.medianScore ?? 0,
    gradeDistribution: summary.gradeDistribution ?? { A: 0, B: 0, C: 0, D: 0, F: 0 },
  },
  discoverability: {
    llmsTxtCount: summary.llmsTxtCount ?? 0,
    llmsTxtPct: summary.llmsTxtPct ?? 0,
    llmsFullTxtCount: summary.llmsFullTxtCount ?? 0,
    llmsFullTxtPct: summary.llmsFullTxtPct ?? 0,
    markdownNegotiatedCount: summary.markdownNegotiatedCount ?? 0,
    markdownNegotiatedPct: n > 0 ? Math.round(((summary.markdownNegotiatedCount ?? 0) / n) * 1000) / 10 : 0,
  },
  retrievalComparison: {
    rawSuccessCount,
    rawSuccessPct: n > 0 ? Math.round((rawSuccessCount / n) * 1000) / 10 : 0,
    rawBlockedCount: summary.rawBlockedCount ?? 0,
    rawBlockedPct: summary.rawBlockedPct ?? 0,
    emptyJsShellCount: summary.emptyJsShellCount ?? 0,
    emptyJsShellPct: summary.emptyJsShellPct ?? 0,
    contextDevSuccessCount,
    contextDevSuccessPct: n > 0 ? Math.round((contextDevSuccessCount / n) * 1000) / 10 : 0,
    contextDevRecoveredCount: summary.contextDevRecoveredCount ?? 0,
  },
  metadataAndBrandDna: metadataCoverage,
  topFailureModes,
  categoryStats: summary.categoryStats ?? [],
  credits: {
    creditsConsumed: summary.creditsConsumed ?? 0,
    creditsPerDomain: summary.creditsPerDomain ?? 0,
    creditsRemaining: [...results].reverse().find((r) => typeof r.contextDev?.creditsRemaining === 'number')?.contextDev?.creditsRemaining ?? null,
    projected500Credits: summary.projected500Credits ?? 0,
    projectedCatalogCredits: Math.round((summary.creditsPerDomain ?? 0) * totalCatalog),
    elapsedMs: summary.elapsedMs ?? 0,
    estimated500DurationSec: summary.estimated500DurationSec ?? 0,
    estimatedCatalogDurationSec: Math.round(((summary.estimated500DurationSec ?? 0) / 500) * totalCatalog),
  },
  sampleDomains: (() => {
    const compact = (r) => ({
      domain: r.domain,
      name: r.name,
      category: r.category,
      score: r.evaluation.score,
      grade: r.evaluation.grade,
      llmsTxt: r.raw.llmsTxt.present,
      llmsFullTxt: r.raw.llmsFullTxt.present,
      rawStatus: r.raw.httpStatus,
      rawWords: r.raw.visibleWords,
      contextDevWords: r.contextDev.scrapeMetrics.words,
      rawBlocked: r.raw.isBotBlocked,
      isEmptyJsShell: r.raw.isEmptyJsShell,
      contextDevRecovered: r.evaluation.contextDevRecovered,
      colors: r.contextDev.brandDna.colors,
      failureModes: r.evaluation.failureModes,
    });
    if (results.length <= 20) return results.map(compact);
    const byScoreDesc = [...results].sort((a, b) => b.evaluation.score - a.evaluation.score);
    const topPassers = byScoreDesc.filter((r) => r.evaluation.score >= 85 && r.contextDev.brandDna.colors.length >= 2).slice(0, 5);
    const blockedRecovered = results
      .filter((r) => r.raw.isBotBlocked && r.evaluation.contextDevRecovered)
      .sort((a, b) => b.contextDev.scrapeMetrics.words - a.contextDev.scrapeMetrics.words)
      .slice(0, 4);
    const jsShellRecovered = results
      .filter((r) => r.raw.isEmptyJsShell && r.evaluation.contextDevRecovered)
      .sort((a, b) => b.contextDev.scrapeMetrics.words - a.contextDev.scrapeMetrics.words)
      .slice(0, 3);
    const midTier = byScoreDesc.filter((r) => r.evaluation.score >= 55 && r.evaluation.score <= 78).slice(0, 3);
    const chosen = new Map();
    for (const r of [...topPassers.slice(0, 3), ...blockedRecovered.slice(0, 2), ...jsShellRecovered.slice(0, 2), ...midTier, ...topPassers.slice(3), ...blockedRecovered.slice(2)]) {
      if (!chosen.has(r.domain)) chosen.set(r.domain, compact(r));
    }
    return [...chosen.values()].slice(0, 12);
  })(),
};

mkdirSync(dirname('data/summary-stats.json'), { recursive: true });
writeFileSync('data/summary-stats.json', JSON.stringify(summaryStats, null, 2) + '\n', 'utf8');

const auditedByDomain = new Map(results.map((r) => [r.domain, r]));
const catalogWithStatus = catalog.map((c) => {
  const audited = auditedByDomain.get(c.domain);
  return {
    ...c,
    audited: Boolean(audited),
    score: audited ? audited.evaluation.score : null,
    grade: audited ? audited.evaluation.grade : null,
  };
});

const atlasPayload = {
  schemaVersion: 'ai-500-atlas-web.v1',
  generatedAt: summaryStats.generatedAt,
  mode,
  summaryStats,
  audited: results,
  catalog: catalogWithStatus,
};

mkdirSync(dirname('web/data/atlas-data.json'), { recursive: true });
writeFileSync('web/data/atlas-data.json', JSON.stringify(atlasPayload, null, 2) + '\n', 'utf8');
console.log(JSON.stringify({ ok: true, mode, audited: n, catalog: totalCatalog, passRatePct, lockedTitle }));
