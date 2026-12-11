import html
import json
from pathlib import Path
from PIL import Image
from playwright.sync_api import sync_playwright

EDGE_PATH = r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe"
ROOT = Path(__file__).resolve().parent.parent
STATS_PATH = ROOT / "data" / "summary-stats.json"
RENDERS_DIR = ROOT / "renders"


def esc(val):
    return html.escape(str(val or ""))


def build_hero_html(stats: dict) -> str:
    counts = stats["counts"]
    disc = stats["discoverability"]
    comp = stats["retrievalComparison"]
    credits = stats["credits"]
    samples = stats["sampleDomains"][:5]

    mode_badge = (
        f"DRY-RUN SAMPLE · {counts['auditedTotal']} / {counts['catalogTotal']} AUDITED"
        if stats.get("isDryRun")
        else f"{counts['auditedTotal']} AUDITED · LIVE BENCHMARK"
    )
    pass_whole = round(counts["passRatePct"])

    sample_cards = []
    for d in samples:
        swatches = "".join(
            f'<span class="dot" style="background:{esc(c)}"></span>'
            for c in d.get("colors", [])[:3]
        )
        grade = d["grade"]
        grade_cls = "g-pass" if grade in ("A", "B") else ("g-mid" if grade == "C" else "g-fail")
        if d.get("rawBlocked") and d.get("contextDevRecovered"):
            raw_note = f"{d.get('rawStatus') or 403} Blocked -> Context.dev {d['contextDevWords']}w"
        elif d.get("isEmptyJsShell") and d.get("contextDevRecovered"):
            raw_note = f"JS Shell ({d['rawWords']}w) -> Context.dev {d['contextDevWords']}w"
        else:
            raw_note = f"{d['rawWords']}w -> {d['contextDevWords']}w"
        sample_cards.append(
            f"""
            <div class="sample-row">
              <div class="sample-left">
                <div class="dots">{swatches}</div>
                <div>
                  <div class="s-name">{esc(d['name'])}</div>
                  <div class="s-dom">{esc(d['domain'])} · {esc(raw_note)}</div>
                </div>
              </div>
              <div class="s-right">
                <span class="llms-pill {'llms-yes' if d['llmsTxt'] else 'llms-no'}">{'/llms.txt' if d['llmsTxt'] else 'no /llms.txt'}</span>
                <span class="s-score {grade_cls}">{d['score']} · {esc(grade)}</span>
              </div>
            </div>
            """
        )

    return f"""<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<style>
  * {{ box-sizing: border-box; }}
  html, body {{
    margin: 0; padding: 0; width: 1600px; height: 900px; overflow: hidden;
    background: #FAF9F6; color: #111318;
    font-family: Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
  }}
  .frame {{
    width: 1600px; height: 900px; padding: 48px 56px;
    display: grid; grid-template-columns: 1.08fr 0.92fr; gap: 36px;
    background: radial-gradient(circle at 88% 12%, rgba(37,99,235,0.08), transparent 46%), #FAF9F6;
  }}
  .left {{ display: flex; flex-direction: column; justify-content: space-between; }}
  .badges {{ display: flex; gap: 10px; align-items: center; margin-bottom: 20px; }}
  .badge {{
    padding: 7px 14px; border-radius: 999px; font-size: 13px; font-weight: 800;
    letter-spacing: 0.05em; font-family: ui-monospace, Consolas, monospace;
  }}
  .b-amber {{ background: #FEF3C7; color: #B45309; border: 1px solid #FDE68A; }}
  .b-cobalt {{ background: #EFF6FF; color: #2563EB; border: 1px solid #BFDBFE; }}
  .title {{
    margin: 0 0 22px; font-size: 48px; line-height: 1.12; font-weight: 850;
    letter-spacing: -0.03em; color: #0F172A;
  }}
  .sub {{
    margin: 0 0 28px; font-size: 21px; line-height: 1.45; color: #475569;
  }}
  .kpi-row {{ display: grid; grid-template-columns: repeat(3, 1fr); gap: 16px; }}
  .kpi {{
    background: #FFFFFF; border: 1px solid #E2E8F0; border-radius: 16px; padding: 20px 22px;
    box-shadow: 0 2px 10px rgba(15,23,42,0.04);
  }}
  .kpi-k {{ font-size: 13px; text-transform: uppercase; letter-spacing: 0.06em; font-weight: 700; color: #64748B; }}
  .kpi-v {{ font-size: 42px; font-weight: 850; font-family: ui-monospace, Consolas, monospace; margin: 6px 0 4px; color: #0F172A; }}
  .kpi-s {{ font-size: 14px; color: #475569; }}
  .foot {{
    display: flex; justify-content: space-between; align-items: center;
    padding-top: 16px; border-top: 1px solid #E2E8F0; font-size: 15px; color: #475569;
    font-family: ui-monospace, Consolas, monospace;
  }}
  .right {{
    background: #FFFFFF; border: 1px solid #E2E8F0; border-radius: 22px; padding: 28px 30px;
    display: flex; flex-direction: column; justify-content: space-between;
    box-shadow: 0 12px 32px rgba(15,23,42,0.06);
  }}
  .panel-h {{ display: flex; justify-content: space-between; align-items: center; margin-bottom: 14px; }}
  .panel-h h2 {{ margin: 0; font-size: 20px; font-weight: 800; }}
  .panel-h span {{ font-family: ui-monospace, Consolas, monospace; font-size: 13px; color: #2563EB; font-weight: 700; }}
  .sample-list {{ display: flex; flex-direction: column; gap: 12px; }}
  .sample-row {{
    display: flex; justify-content: space-between; align-items: center; gap: 14px;
    padding: 14px 16px; border-radius: 14px; background: #F8FAFC; border: 1px solid #E2E8F0;
  }}
  .sample-left {{ display: flex; align-items: center; gap: 14px; }}
  .dots {{ display: flex; gap: 4px; width: 54px; }}
  .dot {{ width: 15px; height: 15px; border-radius: 50%; border: 1px solid rgba(0,0,0,0.18); }}
  .s-name {{ font-size: 18px; font-weight: 800; color: #0F172A; }}
  .s-dom {{ font-size: 13px; font-family: ui-monospace, Consolas, monospace; color: #64748B; margin-top: 2px; }}
  .s-right {{ display: flex; align-items: center; gap: 10px; }}
  .llms-pill {{
    padding: 5px 10px; border-radius: 8px; font-size: 12px; font-weight: 700;
    font-family: ui-monospace, Consolas, monospace; white-space: nowrap;
  }}
  .llms-yes {{ background: #ECFDF5; color: #059669; border: 1px solid #A7F3D0; }}
  .llms-no {{ background: #F1F5F9; color: #64748B; border: 1px solid #CBD5E1; }}
  .s-score {{
    padding: 7px 12px; border-radius: 10px; font-size: 16px; font-weight: 800;
    font-family: ui-monospace, Consolas, monospace; min-width: 84px; text-align: center;
  }}
  .g-pass {{ background: #ECFDF5; color: #059669; }}
  .g-mid {{ background: #FFFBEB; color: #D97706; }}
  .g-fail {{ background: #FEF2F2; color: #DC2626; }}
  .compare-strip {{
    margin-top: 14px; padding: 16px 18px; border-radius: 14px;
    background: #0F172A; color: #F8FAFC; display: flex; justify-content: space-between; align-items: center;
  }}
  .compare-strip strong {{ font-family: ui-monospace, Consolas, monospace; font-size: 20px; color: #60A5FA; }}
  .compare-strip span {{ font-size: 14px; color: #CBD5E1; }}
</style>
</head>
<body>
  <div class="frame">
    <div class="left">
      <div>
        <div class="badges">
          <span class="badge b-amber">{esc(mode_badge)}</span>
          <span class="badge b-cobalt">POWERED BY Context.dev</span>
        </div>
        <h1 class="title">
          I tested 500+ AI &amp; YC startups to see if AI agents can read their sites.
          Only <span style="color:#2563EB;">{pass_whole}%</span> pass. (+ atlas &amp; fix roadmap)
        </h1>
        <p class="sub">
          Comparing naive raw HTTP (<code>curl</code>) vs <strong>Context.dev</strong> (<code>/web/scrape</code> + <code>/brand/retrieve</code>)
          across <code>/llms.txt</code>, bot walls, JS shells, structured schema, and Brand DNA.
        </p>
      </div>
      <div>
        <div class="kpi-row">
          <div class="kpi">
            <div class="kpi-k">Pass Rate (&gt;=65)</div>
            <div class="kpi-v" style="color:#2563EB;">{pass_whole}%</div>
            <div class="kpi-s">{counts['passCount']}/{counts['auditedTotal']} pass</div>
          </div>
          <div class="kpi">
            <div class="kpi-k">/llms.txt Found</div>
            <div class="kpi-v">{round(disc['llmsTxtPct'])}%</div>
            <div class="kpi-s">/llms-full.txt: {round(disc['llmsFullTxtPct'])}%</div>
          </div>
          <div class="kpi">
            <div class="kpi-k">Context.dev Survival</div>
            <div class="kpi-v" style="color:#059669;">{round(comp['contextDevSuccessPct'])}%</div>
            <div class="kpi-s">Raw blocked: {round(comp['rawBlockedPct'])}%</div>
          </div>
        </div>
        <div class="foot" style="margin-top:20px;">
          <span>AI-500 Brand &amp; Agent-Readiness Atlas</span>
          <span>{credits['creditsPerDomain']} credits/domain · {credits['creditsConsumed']} spent across {counts['auditedTotal']} sites</span>
        </div>
      </div>
    </div>
    <div class="right">
      <div>
        <div class="panel-h">
          <h2>{'Audited Sample Scorecard' if stats.get('isDryRun') else 'Featured Audit Spotlight'} + Brand DNA</h2>
          <span>{counts['catalogTotal']} STARTUPS CURATED</span>
        </div>
        <div class="sample-list">
          {''.join(sample_cards)}
        </div>
      </div>
      <div class="compare-strip">
        <div>
          <span>Raw HTTP vs Context.dev Extraction</span><br />
          <strong>{round(comp['rawSuccessPct'])}% raw OK → {round(comp['contextDevSuccessPct'])}% Context.dev OK</strong>
        </div>
        <div style="text-align:right;">
          <span>Brand DNA Resolved</span><br />
          <strong>{round(stats['metadataAndBrandDna']['brandDnaResolvedPct'])}%</strong>
        </div>
      </div>
    </div>
  </div>
</body>
</html>
"""


def build_poster_html(stats: dict) -> str:
    # Designed at 1920x1080 and rendered at device_scale_factor=2 -> crisp 3840x2160 4K PNG
    counts = stats["counts"]
    disc = stats["discoverability"]
    comp = stats["retrievalComparison"]
    meta = stats["metadataAndBrandDna"]
    credits = stats["credits"]
    modes = stats["topFailureModes"][:7]
    samples = stats["sampleDomains"][:5]

    mode_badge = (
        f"DRY-RUN CALIBRATION · {counts['auditedTotal']} / {counts['catalogTotal']} AUDITED"
        if stats.get("isDryRun")
        else f"{counts['auditedTotal']} AUDITED · FULL DATASET"
    )

    mode_bars = []
    for m in modes:
        mode_bars.append(
            f"""
            <div class="bar-item">
              <div class="bar-top">
                <span><strong>{esc(m['label'])}</strong> <code>{esc(m['mode'])}</code></span>
                <span>{m['count']}/{counts['auditedTotal']} ({m['pct']}%)</span>
              </div>
              <div class="track"><div class="fill" style="width:{max(5, m['pct'])}%"></div></div>
            </div>
            """
        )

    sample_rows = []
    for d in samples:
        dots = "".join(
            f'<span class="sw" style="background:{esc(c)}"></span>' for c in d.get("colors", [])[:4]
        )
        raw_state = "403 Blocked" if d.get("rawBlocked") else f"{d.get('rawStatus')} OK"
        gcls = "b-ok" if d["grade"] in ("A", "B") else ("b-mid" if d["grade"] == "C" else "b-bad")
        sample_rows.append(
            f"""
            <tr>
              <td><strong>{esc(d['name'])}</strong><div class="mono-sub">{esc(d['domain'])}</div></td>
              <td><div class="sw-row">{dots}</div></td>
              <td><span class="pill {gcls}">{d['score']} · {esc(d['grade'])}</span></td>
              <td class="mono">{esc(raw_state)}</td>
              <td class="mono">{d['rawWords']}w → <strong>{d['contextDevWords']}w</strong></td>
              <td class="mono">{'YES' if d['llmsTxt'] else 'NO'}</td>
            </tr>
            """
        )

    return f"""<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<style>
  * {{ box-sizing: border-box; }}
  html, body {{
    margin: 0; padding: 0; width: 1920px; height: 1080px; overflow: hidden;
    background: #FAF9F6; color: #111318;
    font-family: Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
  }}
  .poster {{
    width: 1920px; height: 1080px; padding: 38px 44px;
    display: flex; flex-direction: column; gap: 20px;
  }}
  .masthead {{
    background: #FFFFFF; border: 1px solid #E2E8F0; border-radius: 18px; padding: 24px 30px;
    display: flex; justify-content: space-between; align-items: center; gap: 24px;
  }}
  .tags {{ display: flex; gap: 10px; margin-bottom: 10px; }}
  .tag {{
    padding: 5px 12px; border-radius: 999px; font-size: 12px; font-weight: 800;
    font-family: ui-monospace, Consolas, monospace; letter-spacing: 0.05em;
  }}
  .t-amber {{ background: #FEF3C7; color: #B45309; border: 1px solid #FDE68A; }}
  .t-cobalt {{ background: #EFF6FF; color: #2563EB; border: 1px solid #BFDBFE; }}
  .t-dark {{ background: #0F172A; color: #F8FAFC; }}
  h1 {{ margin: 0; font-size: 32px; line-height: 1.18; font-weight: 850; letter-spacing: -0.025em; max-width: 1320px; }}
  .hero-stat {{
    text-align: right; background: #0F172A; color: #FFFFFF; padding: 16px 24px; border-radius: 14px; min-width: 290px;
  }}
  .hero-stat .big {{ font-size: 46px; font-weight: 900; font-family: ui-monospace, Consolas, monospace; color: #60A5FA; line-height: 1; }}
  .hero-stat .lbl {{ font-size: 13px; color: #CBD5E1; margin-top: 6px; }}

  .kpi-strip {{ display: grid; grid-template-columns: repeat(6, 1fr); gap: 14px; }}
  .kpi {{ background: #FFFFFF; border: 1px solid #E2E8F0; border-radius: 14px; padding: 16px 18px; }}
  .kpi .k {{ font-size: 12px; font-weight: 700; text-transform: uppercase; color: #64748B; letter-spacing: 0.05em; }}
  .kpi .v {{ font-size: 32px; font-weight: 850; font-family: ui-monospace, Consolas, monospace; margin: 4px 0 2px; }}
  .kpi .s {{ font-size: 12px; color: #475569; }}

  .grid-main {{ display: grid; grid-template-columns: 1.25fr 0.95fr 0.85fr; gap: 18px; flex: 1; min-height: 0; }}
  .card {{ background: #FFFFFF; border: 1px solid #E2E8F0; border-radius: 16px; padding: 20px 22px; display: flex; flex-direction: column; }}
  .card h2 {{ margin: 0 0 14px; font-size: 17px; font-weight: 800; display: flex; justify-content: space-between; align-items: center; }}
  .card h2 span {{ font-size: 12px; font-family: ui-monospace, Consolas, monospace; color: #64748B; font-weight: 600; }}

  table {{ width: 100%; border-collapse: collapse; font-size: 13px; }}
  th {{ text-align: left; font-size: 11px; text-transform: uppercase; color: #64748B; padding: 9px 10px; background: #F8FAFC; border-bottom: 1px solid #E2E8F0; }}
  td {{ padding: 11px 10px; border-bottom: 1px solid #E2E8F0; }}
  .mono {{ font-family: ui-monospace, Consolas, monospace; font-size: 12px; }}
  .mono-sub {{ font-family: ui-monospace, Consolas, monospace; font-size: 11px; color: #64748B; }}
  .sw-row {{ display: flex; gap: 4px; }}
  .sw {{ width: 14px; height: 14px; border-radius: 50%; border: 1px solid rgba(0,0,0,0.16); }}
  .pill {{ padding: 4px 9px; border-radius: 7px; font-family: ui-monospace, Consolas, monospace; font-weight: 800; font-size: 12px; }}
  .b-ok {{ background: #ECFDF5; color: #059669; }}
  .b-mid {{ background: #FFFBEB; color: #D97706; }}
  .b-bad {{ background: #FEF2F2; color: #DC2626; }}

  .bar-list {{ display: flex; flex-direction: column; gap: 12px; }}
  .bar-top {{ display: flex; justify-content: space-between; font-size: 13px; margin-bottom: 4px; }}
  code {{ font-family: ui-monospace, Consolas, monospace; font-size: 11px; background: #F1F5F9; padding: 1px 5px; border-radius: 4px; }}
  .track {{ height: 9px; background: #F1F5F9; border-radius: 999px; overflow: hidden; }}
  .fill {{ height: 100%; background: #2563EB; border-radius: 999px; }}

  .roadmap-list {{ display: flex; flex-direction: column; gap: 11px; }}
  .step {{ border: 1px solid #E2E8F0; border-left: 4px solid #2563EB; border-radius: 10px; padding: 12px 14px; background: #F8FAFC; }}
  .step strong {{ display: block; font-size: 13px; color: #2563EB; font-family: ui-monospace, Consolas, monospace; margin-bottom: 4px; }}
  .step p {{ margin: 0; font-size: 13px; color: #334155; line-height: 1.4; }}

  .footer {{
    display: flex; justify-content: space-between; font-size: 13px; color: #475569;
    font-family: ui-monospace, Consolas, monospace; padding: 0 6px;
  }}
</style>
</head>
<body>
  <div class="poster">
    <div class="masthead">
      <div>
        <div class="tags">
          <span class="tag t-amber">{esc(mode_badge)}</span>
          <span class="tag t-cobalt">ENGINE: Context.dev (/web/scrape + /brand/retrieve)</span>
          <span class="tag t-dark">4K VISUAL ATLAS SUMMARY</span>
        </div>
        <h1>{esc(stats['lockedTitle'])}</h1>
      </div>
      <div class="hero-stat">
        <div class="big">{round(counts['passRatePct'])}% PASS</div>
        <div class="lbl">Median Score {stats['scores']['medianScore']}/100 · {counts['catalogTotal']} Catalogued</div>
      </div>
    </div>

    <div class="kpi-strip">
      <div class="kpi"><div class="k">Audited Startups</div><div class="v">{counts['auditedTotal']}</div><div class="s">of {counts['catalogTotal']} AI/YC sites</div></div>
      <div class="kpi"><div class="k">/llms.txt</div><div class="v">{round(disc['llmsTxtPct'])}%</div><div class="s">/llms-full.txt: {round(disc['llmsFullTxtPct'])}%</div></div>
      <div class="kpi"><div class="k">Raw Blocked</div><div class="v" style="color:#DC2626;">{round(comp['rawBlockedPct'])}%</div><div class="s">Naive HTTP 403/WAF</div></div>
      <div class="kpi"><div class="k">Context.dev OK</div><div class="v" style="color:#059669;">{round(comp['contextDevSuccessPct'])}%</div><div class="s">Markdown + Brand DNA</div></div>
      <div class="kpi"><div class="k">Brand DNA</div><div class="v">{round(meta['brandDnaResolvedPct'])}%</div><div class="s">SVG Logo: {round(meta['logoResolvedPct'])}%</div></div>
      <div class="kpi"><div class="k">{'500-Run Est.' if stats.get('isDryRun') else 'Total Credits'}</div><div class="v">{credits['projected500Credits'] if stats.get('isDryRun') else credits['creditsConsumed']}</div><div class="s">{credits['creditsPerDomain']} cr/site · ~{round((credits['estimated500DurationSec'] if stats.get('isDryRun') else credits['elapsedMs']/1000)/60)}m</div></div>
    </div>

    <div class="grid-main">
      <div class="card">
        <h2>{'Audited Sample Scorecard' if stats.get('isDryRun') else 'Featured Startup Scorecard'} <span>RAW HTTP vs Context.dev</span></h2>
        <table>
          <thead>
            <tr><th>Startup</th><th>Brand DNA</th><th>AX</th><th>Raw</th><th>Words</th><th>/llms.txt</th></tr>
          </thead>
          <tbody>{''.join(sample_rows)}</tbody>
        </table>
      </div>
      <div class="card">
        <h2>Ranked Failure Modes <span>{len(modes)} ACTIVE TAGS</span></h2>
        <div class="bar-list">{''.join(mode_bars)}</div>
      </div>
      <div class="card">
        <h2>Discoverability Roadmap <span>P0 → P2 FIXES</span></h2>
        <div class="roadmap-list">
          <div class="step"><strong>P0 · &lt;30 MIN · /llms.txt + /llms-full.txt</strong><p>Serve valid Markdown (never HTML 404 fallback) linking docs, API reference, and pricing.</p></div>
          <div class="step"><strong>P0 · EXEMPT PUBLIC DOCS FROM WAF</strong><p>Allow verified agents on /llms.txt, /docs/*, and /pricing; avoid 403 challenge walls.</p></div>
          <div class="step"><strong>P0 · SSR PRIMARY ROUTES</strong><p>Ensure initial HTML returns &gt;=180 readable words without client-side JS hydration.</p></div>
          <div class="step"><strong>P1 · ACCEPT: TEXT/MARKDOWN</strong><p>Return Content-Type: text/markdown with Vary: Accept to cut token bloat 90–99%.</p></div>
          <div class="step"><strong>P2 · JSON-LD + BRAND DNA TOKENS</strong><p>Publish SoftwareApplication schema, SVG logos, and CSS variables for deterministic Brand DNA.</p></div>
        </div>
      </div>
    </div>

    <div class="footer">
      <span>AI-500 Brand &amp; Agent-Readiness Atlas · Static JSON-Backed (0 ongoing public API burn)</span>
      <span>Verified via Context.dev · Generated {esc(stats['generatedAt'])}</span>
    </div>
  </div>
</body>
</html>
"""


def main():
    stats = json.loads(STATS_PATH.read_text(encoding="utf-8"))
    RENDERS_DIR.mkdir(parents=True, exist_ok=True)
    tmp_dir = ROOT / "renders" / "_tmp"
    tmp_dir.mkdir(parents=True, exist_ok=True)

    hero_html = tmp_dir / "hero.html"
    poster_html = tmp_dir / "poster.html"
    hero_html.write_text(build_hero_html(stats), encoding="utf-8")
    poster_html.write_text(build_poster_html(stats), encoding="utf-8")

    hero_png = RENDERS_DIR / "x-article-hero-1600x900.png"
    poster_png = RENDERS_DIR / "atlas-poster-3840x2160.png"

    with sync_playwright() as p:
        browser = p.chromium.launch(executable_path=EDGE_PATH, headless=True)

        p1 = browser.new_page(viewport={"width": 1600, "height": 900}, device_scale_factor=1)
        p1.goto(hero_html.as_uri(), wait_until="load")
        p1.screenshot(path=str(hero_png), full_page=False)
        p1.close()

        p2 = browser.new_page(viewport={"width": 1920, "height": 1080}, device_scale_factor=2)
        p2.goto(poster_html.as_uri(), wait_until="load")
        p2.screenshot(path=str(poster_png), full_page=False)
        p2.close()

        browser.close()

    for f in (hero_html, poster_html):
        f.unlink(missing_ok=True)
    tmp_dir.rmdir()

    s1 = Image.open(hero_png).size
    s2 = Image.open(poster_png).size
    print(json.dumps({
        "ok": True,
        "hero": {"path": str(hero_png), "dimensions": list(s1), "bytes": hero_png.stat().st_size},
        "poster": {"path": str(poster_png), "dimensions": list(s2), "bytes": poster_png.stat().st_size},
    }))


if __name__ == "__main__":
    main()
