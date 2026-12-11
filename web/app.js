const FAILURE_LABELS = {
  'no-llms-txt': 'Missing /llms.txt index',
  'no-llms-full-txt': 'Missing /llms-full.txt bundle',
  'empty-js-shell': 'Empty JS/SPA shell trap',
  'cloudflare-or-bot-block': 'Cloudflare / anti-bot block',
  'robots-ai-blocked': 'robots.txt blocks AI crawlers',
  'missing-json-ld': 'Missing JSON-LD schema',
  'missing-og-metadata': 'Incomplete OpenGraph / canonical',
  'weak-heading-structure': 'Weak heading hierarchy',
  'no-markdown-negotiation': 'No Accept: text/markdown',
  'brand-dna-incomplete': 'Incomplete Brand DNA tokens',
  'raw-http-timeout': 'Raw HTTP timeout / error',
};

const state = {
  data: null,
  scope: 'audited',
  search: '',
  category: '',
  grade: '',
  failureMode: '',
  llms: '',
  sort: 'score-desc',
  page: 1,
  pageSize: 50,
};

const el = (id) => document.getElementById(id);

function escapeHtml(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function renderHeroAndKpis(stats) {
  const modeBadge = el('modeBadge');
  if (stats.isDryRun) {
    modeBadge.className = 'badge badge-amber';
    modeBadge.textContent = `DRY-RUN SAMPLE · ${stats.counts.auditedTotal} / ${stats.counts.catalogTotal} AUDITED`;
  } else {
    modeBadge.className = 'badge badge-green';
    modeBadge.textContent = `FULL 540-STARTUP AUDIT · ${stats.counts.auditedTotal} / ${stats.counts.catalogTotal} AUDITED`;
  }
  el('lockedTitle').textContent = stats.lockedTitle;
  el('creditTelemetryNote').textContent =
    `${stats.credits.creditsConsumed} credits (${stats.credits.creditsPerDomain}/domain) · 500-domain proj: ${stats.credits.projected500Credits} credits`;

  const kpis = [
    {
      label: 'Pass Rate (Score >= 65)',
      val: `${stats.counts.passRatePct}%`,
      sub: `${stats.counts.passCount} of ${stats.counts.auditedTotal} audited startups`,
    },
    {
      label: 'Median AX Score',
      val: `${stats.scores.medianScore}/100`,
      sub: `Mean: ${stats.scores.avgScore}/100`,
    },
    {
      label: '/llms.txt Adoption',
      val: `${stats.discoverability.llmsTxtPct}%`,
      sub: `/llms-full.txt: ${stats.discoverability.llmsFullTxtPct}%`,
    },
    {
      label: 'Raw Fetch Block Rate',
      val: `${stats.retrievalComparison.rawBlockedPct}%`,
      sub: `Context.dev survival: ${stats.retrievalComparison.contextDevSuccessPct}%`,
    },
    {
      label: 'Brand DNA Resolved',
      val: `${stats.metadataAndBrandDna.brandDnaResolvedPct}%`,
      sub: `SVG logos: ${stats.metadataAndBrandDna.logoResolvedPct}%`,
    },
    {
      label: 'Curated Catalog',
      val: `${stats.counts.catalogTotal}`,
      sub: `Projected 500 run: ~${Math.round(stats.credits.estimated500DurationSec / 60)} min`,
    },
  ];

  el('kpiGrid').innerHTML = kpis
    .map(
      (k) => `
      <div class="kpi-card">
        <div class="kpi-label">${escapeHtml(k.label)}</div>
        <div class="kpi-val">${escapeHtml(k.val)}</div>
        <div class="kpi-sub">${escapeHtml(k.sub)}</div>
      </div>`
    )
    .join('');
}

function renderCharts(stats) {
  const modes = stats.topFailureModes || [];
  el('failureChart').innerHTML = modes
    .map(
      (m) => `
      <div class="bar-row" data-failure="${escapeHtml(m.mode)}">
        <div class="bar-meta">
          <span><strong>${escapeHtml(m.label)}</strong> <code>${escapeHtml(m.mode)}</code></span>
          <span>${m.count}/${stats.counts.auditedTotal} (${m.pct}%)</span>
        </div>
        <div class="bar-track"><div class="bar-fill" style="width: ${Math.max(4, m.pct)}%"></div></div>
      </div>`
    )
    .join('');

  el('failureChart').querySelectorAll('.bar-row').forEach((row) => {
    row.addEventListener('click', () => {
      state.failureMode = row.dataset.failure || '';
      state.scope = 'audited';
      state.page = 1;
      el('failureSelect').value = state.failureMode;
      el('scopeSelect').value = 'audited';
      renderTable();
    });
  });

  const g = stats.scores.gradeDistribution || {};
  const comp = stats.retrievalComparison;
  el('survivalPanel').innerHTML = `
    <div class="compare-box">
      <div class="compare-title">Retrieval Success Comparison</div>
      <div class="bar-meta"><span>Naive Raw HTTP (<code>curl</code>)</span><strong>${comp.rawSuccessPct}%</strong></div>
      <div class="bar-track" style="margin-bottom:10px;"><div class="bar-fill" style="width:${comp.rawSuccessPct}%; background:#d97706;"></div></div>
      <div class="bar-meta"><span>Context.dev (<code>/web/scrape</code>)</span><strong>${comp.contextDevSuccessPct}%</strong></div>
      <div class="bar-track"><div class="bar-fill" style="width:${comp.contextDevSuccessPct}%; background:#059669;"></div></div>
    </div>
    <div class="grade-strip">
      ${['A', 'B', 'C', 'D', 'F']
        .map(
          (k) => `
        <div class="grade-pill">
          <strong>${g[k] ?? 0}</strong>
          <span>Grade ${k}</span>
        </div>`
        )
        .join('')}
    </div>
  `;
}

function populateFilters(data) {
  const categories = [...new Set((data.catalog || []).map((c) => c.category))].sort();
  el('categorySelect').innerHTML =
    '<option value="">All Categories</option>' +
    categories.map((c) => `<option value="${escapeHtml(c)}">${escapeHtml(c)}</option>`).join('');

  el('failureSelect').innerHTML =
    '<option value="">All Failure Modes</option>' +
    Object.entries(FAILURE_LABELS)
      .map(([k, v]) => `<option value="${escapeHtml(k)}">${escapeHtml(v)}</option>`)
      .join('');
}

function getFilteredRows() {
  const auditedMap = new Map((state.data.audited || []).map((r) => [r.domain, r]));
  let rows =
    state.scope === 'audited'
      ? (state.data.audited || []).map((r) => ({ ...r, isAudited: true }))
      : (state.data.catalog || []).map((c) => {
          const full = auditedMap.get(c.domain);
          return full ? { ...full, isAudited: true } : { ...c, isAudited: false };
        });

  const q = state.search.trim().toLowerCase();
  if (q) {
    rows = rows.filter(
      (r) =>
        r.domain.toLowerCase().includes(q) ||
        (r.name || '').toLowerCase().includes(q) ||
        (r.category || '').toLowerCase().includes(q)
    );
  }
  if (state.category) rows = rows.filter((r) => r.category === state.category);
  if (state.grade) rows = rows.filter((r) => r.isAudited && r.evaluation.grade === state.grade);
  if (state.failureMode) rows = rows.filter((r) => r.isAudited && r.evaluation.failureModes.includes(state.failureMode));
  if (state.llms === 'yes') rows = rows.filter((r) => r.isAudited && r.raw.llmsTxt.present);
  if (state.llms === 'no') rows = rows.filter((r) => r.isAudited && !r.raw.llmsTxt.present);

  rows.sort((a, b) => {
    if (a.isAudited !== b.isAudited) return a.isAudited ? -1 : 1;
    if (state.sort === 'domain-asc') return a.domain.localeCompare(b.domain);
    if (!a.isAudited) return a.domain.localeCompare(b.domain);
    if (state.sort === 'score-asc') return a.evaluation.score - b.evaluation.score;
    if (state.sort === 'delta-desc') return b.evaluation.wordDelta - a.evaluation.wordDelta;
    return b.evaluation.score - a.evaluation.score;
  });

  return rows;
}

function renderTable() {
  const allRows = getFilteredRows();
  const totalPages = Math.max(1, Math.ceil(allRows.length / state.pageSize));
  if (state.page > totalPages) state.page = totalPages;
  const start = (state.page - 1) * state.pageSize;
  const slice = allRows.slice(start, start + state.pageSize);

  el('resultsCount').textContent = `Showing ${slice.length} of ${allRows.length} matching startups`;

  if (slice.length === 0) {
    el('scorecardBody').innerHTML =
      '<tr><td colspan="8" style="text-align:center; padding:32px; color:#525866;">No matching startups for current filters.</td></tr>';
  } else {
    el('scorecardBody').innerHTML = slice
      .map((r) => {
        if (!r.isAudited) {
          return `
            <tr data-domain="${escapeHtml(r.domain)}" data-audited="0">
              <td class="company-cell"><strong>${escapeHtml(r.name)}</strong><span>${escapeHtml(r.domain)}</span></td>
              <td>${escapeHtml(r.category)}</td>
              <td><span class="muted">Queued</span></td>
              <td><span class="tag">Pending Batch</span></td>
              <td class="muted">—</td>
              <td class="muted">—</td>
              <td class="muted">—</td>
              <td><span class="tag">${escapeHtml(r.segment || 'AI Startup')}</span></td>
            </tr>`;
        }
        const swatches = (r.contextDev.brandDna.colors || [])
          .slice(0, 4)
          .map((hex) => `<span class="swatch" title="${escapeHtml(hex)}" style="background:${escapeHtml(hex)}"></span>`)
          .join('');
        const rawBadge = r.raw.isBotBlocked
          ? `<span class="badge badge-red">${r.raw.httpStatus ?? 'ERR'} Blocked</span>`
          : r.raw.isEmptyJsShell
            ? '<span class="badge badge-amber">JS Shell</span>'
            : `<span class="badge badge-green">${r.raw.httpStatus} OK</span>`;
        const llmsBadge = r.raw.llmsTxt.present
          ? '<span class="badge badge-green">Yes</span>'
          : '<span class="badge badge-neutral">No</span>';
        const tags = r.evaluation.failureModes
          .slice(0, 3)
          .map((f) => `<span class="tag">${escapeHtml(f)}</span>`)
          .join('');

        return `
          <tr data-domain="${escapeHtml(r.domain)}" data-audited="1">
            <td class="company-cell"><strong>${escapeHtml(r.name)}</strong><span>${escapeHtml(r.domain)}</span></td>
            <td>${escapeHtml(r.category)}</td>
            <td><div class="swatches">${swatches || '<span class="muted">—</span>'}</div></td>
            <td><span class="grade-badge grade-${escapeHtml(r.evaluation.grade)}">${r.evaluation.score} · ${escapeHtml(r.evaluation.grade)}</span></td>
            <td>${rawBadge}</td>
            <td style="font-family:var(--mono); font-size:0.82rem;">${r.raw.visibleWords}w → <strong>${r.contextDev.scrapeMetrics.words}w</strong></td>
            <td>${llmsBadge}</td>
            <td><div class="tag-list">${tags || '<span class="badge badge-green">Clean</span>'}</div></td>
          </tr>`;
      })
      .join('');
  }

  el('scorecardBody').querySelectorAll('tr[data-domain]').forEach((tr) => {
    tr.addEventListener('click', () => {
      const domain = tr.dataset.domain;
      if (tr.dataset.audited === '1') {
        const record = state.data.audited.find((x) => x.domain === domain);
        if (record) openCompanyDrawer(record);
      } else {
        const entry = state.data.catalog.find((x) => x.domain === domain);
        if (entry) openQueuedDrawer(entry);
      }
    });
  });

  el('paginationBar').innerHTML = `
    <span>Page ${state.page} of ${totalPages}</span>
    <div style="display:flex; gap:8px;">
      <button id="prevPageBtn" class="btn btn-ghost" type="button" ${state.page <= 1 ? 'disabled' : ''}>Prev</button>
      <button id="nextPageBtn" class="btn btn-ghost" type="button" ${state.page >= totalPages ? 'disabled' : ''}>Next</button>
    </div>
  `;
  el('prevPageBtn')?.addEventListener('click', () => {
    if (state.page > 1) { state.page -= 1; renderTable(); }
  });
  el('nextPageBtn')?.addEventListener('click', () => {
    if (state.page < totalPages) { state.page += 1; renderTable(); }
  });
}

function showDrawer(title, subtitle, html) {
  el('drawerTitle').textContent = title;
  el('drawerSubtitle').textContent = subtitle;
  el('drawerContent').innerHTML = html;
  el('drawerBackdrop').classList.remove('hidden');
  el('detailDrawer').classList.remove('hidden');
}

function closeDrawer() {
  el('drawerBackdrop').classList.add('hidden');
  el('detailDrawer').classList.add('hidden');
}

function openQueuedDrawer(entry) {
  showDrawer(
    entry.name,
    `${entry.domain} · ${entry.category}`,
    `
      <div class="detail-section">
        <h3>Queued for Full 540-Startup Batch</h3>
        <div class="detail-box">
          <p style="margin:0; font-size:0.9rem;">
            This domain is validated in the curated <strong>${state.data.summaryStats.counts.catalogTotal}-company</strong> catalog
            and queued for the approved full batch run (<code>node src/audit/cli.mjs --limit 540 --resume</code>).
          </p>
        </div>
      </div>
    `
  );
}

function openCompanyDrawer(r) {
  const dna = r.contextDev.brandDna;
  const swatches = (dna.colors || [])
    .map(
      (hex) => `
      <span style="display:inline-flex; align-items:center; gap:6px; padding:4px 8px; border:1px solid var(--border); border-radius:8px; font-family:var(--mono); font-size:0.78rem;">
        <span class="swatch" style="background:${escapeHtml(hex)}"></span>${escapeHtml(hex)}
      </span>`
    )
    .join('');

  const fixes = (r.evaluation.fixes || [])
    .map((f) => `<div class="fix-item"><strong>${escapeHtml(f.mode)}</strong>${escapeHtml(f.action)}</div>`)
    .join('');

  showDrawer(
    `${r.name} — Score ${r.evaluation.score}/100 (Grade ${r.evaluation.grade})`,
    `${r.domain} · ${r.category} · ${r.contextDev.creditsConsumed} Context.dev credits`,
    `
      <div class="detail-section">
        <h3>Raw HTTP vs Context.dev Extraction</h3>
        <div class="detail-grid">
          <div class="detail-box">
            <h4>Naive Raw HTTP (<code>curl</code>)</h4>
            <div class="kv"><span>HTTP Status</span><strong>${r.raw.httpStatus ?? 'ERR'}</strong></div>
            <div class="kv"><span>Bot / WAF Blocked</span><strong>${r.raw.isBotBlocked ? 'Yes' : 'No'}</strong></div>
            <div class="kv"><span>Empty JS Shell</span><strong>${r.raw.isEmptyJsShell ? 'Yes' : 'No'}</strong></div>
            <div class="kv"><span>Visible Words</span><strong>${r.raw.visibleWords}</strong></div>
            <div class="kv"><span>/llms.txt</span><strong>${r.raw.llmsTxt.present ? r.raw.llmsTxt.quality : 'Missing'}</strong></div>
            <div class="kv"><span>Accept: text/markdown</span><strong>${r.raw.markdownNegotiated ? 'Yes' : 'No'}</strong></div>
          </div>
          <div class="detail-box">
            <h4>Context.dev (<code>/web/scrape</code> + <code>/brand/retrieve</code>)</h4>
            <div class="kv"><span>Scrape Status</span><strong>${r.contextDev.scrapeOk ? 'Success' : 'Error'}</strong></div>
            <div class="kv"><span>Extracted Words</span><strong>${r.contextDev.scrapeMetrics.words}</strong></div>
            <div class="kv"><span>Markdown Headings</span><strong>${r.contextDev.scrapeMetrics.headingCount}</strong></div>
            <div class="kv"><span>MD/HTML Ratio</span><strong>${r.contextDev.scrapeMetrics.compressionRatio ?? '—'}</strong></div>
            <div class="kv"><span>Recovered Block/SPA</span><strong>${r.evaluation.contextDevRecovered ? 'Yes' : 'N/A'}</strong></div>
            <div class="kv"><span>Credits Used</span><strong>${r.contextDev.creditsConsumed}</strong></div>
          </div>
        </div>
      </div>
      <div class="detail-section">
        <h3>Brand DNA Tokens (Context.dev)</h3>
        <div class="detail-box">
          ${dna.tagline ? `<p style="margin:0 0 10px; font-size:0.88rem;">${escapeHtml(dna.tagline)}</p>` : ''}
          <div style="display:flex; flex-wrap:wrap; gap:6px; margin-bottom:8px;">${swatches || '<span class="muted">No palette colors detected</span>'}</div>
          <div class="kv"><span>Fonts</span><strong>${escapeHtml((dna.fonts || []).join(', ') || 'System / CSS bundled')}</strong></div>
          <div class="kv"><span>Logo Asset</span><strong>${dna.hasLogo ? 'SVG/Image Resolved' : 'Missing'}</strong></div>
        </div>
      </div>
      <div class="detail-section">
        <h3>Prioritized Fixes</h3>
        <div style="display:flex; flex-direction:column; gap:8px;">${fixes || '<div class="fix-item"><strong>clean</strong>All primary agent-readiness checks passed.</div>'}</div>
      </div>
    `
  );
}

function openRoadmapDrawer() {
  const s = state.data.summaryStats;
  showDrawer(
    'AI-Agent Discoverability Roadmap (P0–P2)',
    `Grounded in ${s.counts.auditedTotal} audited startups (${s.isDryRun ? 'dry-run calibration' : 'full batch'})`,
    `
      <div class="detail-section">
        <h3>P0 — Unblock Retrieval &amp; Publish /llms.txt (&lt; 30 min)</h3>
        <div style="display:flex; flex-direction:column; gap:8px;">
          <div class="fix-item"><strong>1. /llms.txt + /llms-full.txt</strong>Serve plain-text Markdown (never an HTML 404 fallback) linking docs, quickstart, API reference, and pricing.</div>
          <div class="fix-item"><strong>2. Exempt Public Docs from WAF Challenges</strong>${s.retrievalComparison.rawBlockedPct}% of sampled sites returned 403/challenge pages to raw HTTP. Exempt /llms.txt, /docs/*, and /pricing from blanket bot blocks.</div>
          <div class="fix-item"><strong>3. SSR Primary Copy</strong>Ensure initial HTML delivers &gt;= 180 meaningful words without requiring client-side hydration.</div>
        </div>
      </div>
      <div class="detail-section">
        <h3>P1 — Content Negotiation &amp; Structured Schema (~1 hr)</h3>
        <div style="display:flex; flex-direction:column; gap:8px;">
          <div class="fix-item"><strong>4. Accept: text/markdown</strong>Return clean Markdown with <code>Vary: Accept</code> to cut agent token overhead by 90–99%.</div>
          <div class="fix-item"><strong>5. JSON-LD + Canonical OpenGraph</strong>Embed <code>Organization</code> + <code>SoftwareApplication</code> JSON-LD and canonical metadata.</div>
        </div>
      </div>
      <div class="detail-section">
        <h3>P2 — Brand DNA Consistency</h3>
        <div class="fix-item"><strong>6. SVG Logo + Theme Tokens</strong>Expose SVG logos and CSS color/typography tokens so Context.dev <code>/brand/retrieve</code> resolves deterministic Brand DNA.</div>
      </div>
    `
  );
}

async function init() {
  const res = await fetch('./data/atlas-data.json');
  const data = await res.json();
  state.data = data;

  renderHeroAndKpis(data.summaryStats);
  renderCharts(data.summaryStats);
  populateFilters(data);
  renderTable();

  el('searchInput').addEventListener('input', (e) => { state.search = e.target.value; state.page = 1; renderTable(); });
  el('scopeSelect').addEventListener('change', (e) => { state.scope = e.target.value; state.page = 1; renderTable(); });
  el('categorySelect').addEventListener('change', (e) => { state.category = e.target.value; state.page = 1; renderTable(); });
  el('gradeSelect').addEventListener('change', (e) => { state.grade = e.target.value; state.page = 1; renderTable(); });
  el('failureSelect').addEventListener('change', (e) => { state.failureMode = e.target.value; state.page = 1; renderTable(); });
  el('llmsSelect').addEventListener('change', (e) => { state.llms = e.target.value; state.page = 1; renderTable(); });
  el('sortSelect').addEventListener('change', (e) => { state.sort = e.target.value; state.page = 1; renderTable(); });
  el('resetFiltersBtn').addEventListener('click', () => {
    state.search = ''; state.category = ''; state.grade = ''; state.failureMode = ''; state.llms = ''; state.sort = 'score-desc'; state.page = 1;
    el('searchInput').value = ''; el('categorySelect').value = ''; el('gradeSelect').value = '';
    el('failureSelect').value = ''; el('llmsSelect').value = ''; el('sortSelect').value = 'score-desc';
    renderTable();
  });

  el('openRoadmapBtn').addEventListener('click', openRoadmapDrawer);
  el('closeDrawerBtn').addEventListener('click', closeDrawer);
  el('drawerBackdrop').addEventListener('click', closeDrawer);
}

init().catch((err) => {
  console.error(err);
  el('lockedTitle').textContent = 'Failed to load static atlas-data.json';
});
