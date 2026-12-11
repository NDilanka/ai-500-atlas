export const FAILURE_MODE_LABELS = {
  'no-llms-txt': 'Missing /llms.txt index',
  'no-llms-full-txt': 'Missing /llms-full.txt bundle',
  'empty-js-shell': 'Empty JS/SPA shell trap',
  'cloudflare-or-bot-block': 'Cloudflare or anti-bot block (403/429/503)',
  'robots-ai-blocked': 'robots.txt blocks major AI crawlers',
  'missing-json-ld': 'Missing valid JSON-LD schema',
  'missing-og-metadata': 'Incomplete OpenGraph/canonical tags',
  'weak-heading-structure': 'Weak semantic heading hierarchy',
  'no-markdown-negotiation': 'No Accept: text/markdown support',
  'brand-dna-incomplete': 'Incomplete Brand DNA tokens',
  'raw-http-timeout': 'Raw HTTP fetch timed out or errored',
};

const REMEDIATION_PLAYBOOK = {
  'no-llms-txt': 'Publish a concise /llms.txt (1-4 KB) with H1 product summary, canonical docs, pricing, and API links.',
  'no-llms-full-txt': 'Serve /llms-full.txt concatenating core architecture, SDK quickstarts, and pricing in clean Markdown.',
  'empty-js-shell': 'Pre-render or SSR primary marketing, pricing, and docs routes so raw HTTP GET returns >= 150 readable words.',
  'cloudflare-or-bot-block': 'Allowlist verified AI retrieval agents and avoid blanket WAF challenge pages on public /docs, /pricing, and /llms.txt.',
  'robots-ai-blocked': 'Review /robots.txt directives for GPTBot, ClaudeBot, PerplexityBot, and OAI-SearchBot so public docs stay indexable.',
  'missing-json-ld': 'Embed valid application/ld+json (Organization + SoftwareApplication) on the root landing page.',
  'missing-og-metadata': 'Add og:title, og:description, og:image, and <link rel="canonical"> in static <head>.',
  'weak-heading-structure': 'Use one clear <h1> and structured <h2>/<h3> sections for capabilities, pricing, and developer docs.',
  'no-markdown-negotiation': 'Return Content-Type: text/markdown when requests include Accept: text/markdown.',
  'brand-dna-incomplete': 'Expose consistent SVG logo, favicon, theme-color, and webfont CSS variables for Brand DNA extraction.',
  'raw-http-timeout': 'Reduce TTFB below 1.5s at the CDN edge so agent fetches do not time out before content arrives.',
};

export function gradeForScore(score) {
  if (score >= 80) return 'A';
  if (score >= 65) return 'B';
  if (score >= 50) return 'C';
  if (score >= 35) return 'D';
  return 'F';
}

export function scoreAudit({ raw, contextDev }) {
  const breakdown = {
    rawAccess: 0,
    jsResilience: 0,
    llmsDiscoverability: 0,
    semanticReadability: 0,
    structuredMetadata: 0,
    brandDnaCompleteness: 0,
  };

  // 1. Raw HTTP Accessibility (25 pts)
  const rawOk = raw.httpStatus !== null && raw.httpStatus >= 200 && raw.httpStatus < 300 && !raw.isBotBlocked && !raw.timedOut;
  if (rawOk) breakdown.rawAccess = 25;
  else if (raw.httpStatus !== null && raw.httpStatus < 400 && !raw.isBotBlocked) breakdown.rawAccess = 12;

  // 2. JS-Shell / Hydration Resilience (20 pts)
  if (rawOk && !raw.isEmptyJsShell) {
    if (raw.visibleWords >= 180) breakdown.jsResilience = 20;
    else if (raw.visibleWords >= 80) breakdown.jsResilience = 14;
    else breakdown.jsResilience = 6;
  } else if (contextDev.scrapeOk && contextDev.scrapeMetrics.words >= 120) {
    // Raw failed/empty, Context.dev recovered it, but raw hydration still fails naive agents
    breakdown.jsResilience = 4;
  }

  // 3. /llms.txt & /llms-full.txt (20 pts)
  if (raw.llmsTxt.present) {
    breakdown.llmsDiscoverability += raw.llmsTxt.quality === 'well-structured' ? 15 : 10;
  }
  if (raw.llmsFullTxt.present) {
    breakdown.llmsDiscoverability += 5;
  }

  // 4. Semantic Readability & Markdown Yield (15 pts)
  const bestWords = Math.max(raw.visibleWords || 0, contextDev.scrapeMetrics?.words || 0);
  const bestHeadings = Math.max(raw.headingCount || 0, contextDev.scrapeMetrics?.headingCount || 0);
  if (bestWords >= 250) breakdown.semanticReadability += 6;
  else if (bestWords >= 100) breakdown.semanticReadability += 3;
  if (bestHeadings >= 4) breakdown.semanticReadability += 4;
  else if (bestHeadings >= 2) breakdown.semanticReadability += 2;
  if (raw.markdownNegotiated) breakdown.semanticReadability += 3;
  if (contextDev.scrapeMetrics?.hasPricingSignal || contextDev.scrapeMetrics?.hasDocsSignal) {
    breakdown.semanticReadability += 2;
  }
  breakdown.semanticReadability = Math.min(15, breakdown.semanticReadability);

  // 5. Structured Metadata & Crawler Policy (10 pts)
  if (raw.validJsonLdCount > 0) breakdown.structuredMetadata += 4;
  if (raw.hasOgTitle && raw.hasOgDescription && raw.hasOgImage) breakdown.structuredMetadata += 3;
  else if (raw.hasOgTitle || raw.hasMetaDescription) breakdown.structuredMetadata += 1;
  if (raw.hasCanonical) breakdown.structuredMetadata += 1;
  if (!raw.robotsTxt.blocksAllAi) breakdown.structuredMetadata += 2;
  breakdown.structuredMetadata = Math.min(10, breakdown.structuredMetadata);

  // 6. Brand DNA Completeness (10 pts)
  const dna = contextDev.brandDna;
  if (dna.colors.length >= 2) breakdown.brandDnaCompleteness += 4;
  else if (dna.colors.length === 1) breakdown.brandDnaCompleteness += 2;
  if (dna.fonts.length >= 1) breakdown.brandDnaCompleteness += 3;
  if (dna.hasLogo) breakdown.brandDnaCompleteness += 3;
  breakdown.brandDnaCompleteness = Math.min(10, breakdown.brandDnaCompleteness);

  const score = Object.values(breakdown).reduce((sum, n) => sum + n, 0);
  const grade = gradeForScore(score);

  // Failure modes
  const failureModes = [];
  if (raw.timedOut || raw.httpStatus === null) failureModes.push('raw-http-timeout');
  if (raw.isBotBlocked) failureModes.push('cloudflare-or-bot-block');
  if (raw.isEmptyJsShell) failureModes.push('empty-js-shell');
  if (!raw.llmsTxt.present) failureModes.push('no-llms-txt');
  if (!raw.llmsFullTxt.present) failureModes.push('no-llms-full-txt');
  if (raw.robotsTxt.blocksAllAi || raw.robotsTxt.blockedCrawlers.length > 0) failureModes.push('robots-ai-blocked');
  if (raw.validJsonLdCount === 0) failureModes.push('missing-json-ld');
  if (!raw.hasOgTitle || !raw.hasOgDescription || !raw.hasCanonical) failureModes.push('missing-og-metadata');
  if (bestHeadings < 3) failureModes.push('weak-heading-structure');
  if (!raw.markdownNegotiated) failureModes.push('no-markdown-negotiation');
  if (!dna.resolved || dna.colors.length === 0 || !dna.hasLogo) failureModes.push('brand-dna-incomplete');

  const fixes = failureModes.slice(0, 5).map((mode) => ({
    mode,
    action: REMEDIATION_PLAYBOOK[mode],
  }));

  const contextDevRecovered =
    (!rawOk || raw.isEmptyJsShell || raw.visibleWords < 60) &&
    contextDev.scrapeOk &&
    contextDev.scrapeMetrics.words >= 80;

  return {
    score,
    grade,
    breakdown,
    failureModes,
    fixes,
    contextDevRecovered,
    wordDelta: (contextDev.scrapeMetrics?.words || 0) - (raw.visibleWords || 0),
  };
}
