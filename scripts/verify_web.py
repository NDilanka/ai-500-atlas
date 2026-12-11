import functools
import http.server
import json
import socketserver
import threading
from pathlib import Path
from playwright.sync_api import sync_playwright

EDGE_PATH = r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe"
ROOT = Path(__file__).resolve().parent.parent
WEB_DIR = ROOT / "web"
RENDERS_DIR = ROOT / "renders"


class QuietHandler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, format, *args):
        pass


def main():
    handler = functools.partial(QuietHandler, directory=str(WEB_DIR))
    with socketserver.TCPServer(("127.0.0.1", 0), handler) as httpd:
        port = httpd.server_address[1]
        t = threading.Thread(target=httpd.serve_forever, daemon=True)
        t.start()
        url = f"http://127.0.0.1:{port}/index.html"

        console_errors = []
        page_errors = []
        failed_requests = []

        with sync_playwright() as p:
            browser = p.chromium.launch(executable_path=EDGE_PATH, headless=True)

            # Desktop check
            page = browser.new_page(viewport={"width": 1440, "height": 900})
            page.on("console", lambda m: console_errors.append(m.text) if m.type == "error" else None)
            page.on("pageerror", lambda e: page_errors.append(str(e)))
            page.on("requestfailed", lambda r: failed_requests.append(r.url))

            page.goto(url, wait_until="networkidle")
            page.wait_for_selector("#scorecardBody tr[data-domain]")

            title_text = page.locator("#lockedTitle").inner_text()
            results_initial = page.locator("#resultsCount").inner_text()
            row_count = page.locator("#scorecardBody tr[data-domain]").count()
            assert "500+" in title_text and "Only" in title_text, f"Unexpected title: {title_text}"
            assert row_count >= 5, f"Expected >= 5 audited rows initially, got {row_count}"

            # Test search filter
            page.fill("#searchInput", "cursor")
            filtered_count = page.locator("#scorecardBody tr[data-domain]").count()
            assert filtered_count >= 1, "Search for cursor returned 0 rows"
            page.click("#resetFiltersBtn")

            # Test drawer interaction
            page.locator("#scorecardBody tr[data-domain]").first.click()
            page.wait_for_selector("#detailDrawer:not(.hidden)")
            drawer_title = page.locator("#drawerTitle").inner_text()
            page.locator("#closeDrawerBtn").click()
            page.wait_for_selector("#detailDrawer", state="hidden")

            # Test full 540 catalog scope
            page.select_option("#scopeSelect", "all")
            results_meta = page.locator("#resultsCount").inner_text()
            assert "540" in results_meta, f"Expected 540 catalog rows, got: {results_meta}"
            page.select_option("#scopeSelect", "audited")
            page.evaluate("window.scrollTo(0, 0)")

            desktop_shot = RENDERS_DIR / "atlas-web-desktop-1440x900.png"
            page.screenshot(path=str(desktop_shot), full_page=False)
            page.close()

            # Mobile check
            mpage = browser.new_page(viewport={"width": 390, "height": 844})
            mpage.on("console", lambda m: console_errors.append(m.text) if m.type == "error" else None)
            mpage.on("pageerror", lambda e: page_errors.append(str(e)))
            mpage.goto(url, wait_until="networkidle")
            mpage.wait_for_selector("#scorecardBody tr[data-domain]")
            mobile_shot = RENDERS_DIR / "atlas-web-mobile-390x844.png"
            mpage.screenshot(path=str(mobile_shot), full_page=False)
            mpage.close()

            browser.close()

        httpd.shutdown()

    assert len(console_errors) == 0, f"Console errors: {console_errors}"
    assert len(page_errors) == 0, f"Page errors: {page_errors}"
    assert len(failed_requests) == 0, f"Failed requests: {failed_requests}"

    print(json.dumps({
        "ok": True,
        "titleText": title_text,
        "initialAuditedRows": row_count,
        "drawerOpenedTitle": drawer_title,
        "catalogMeta": results_meta,
        "consoleErrors": len(console_errors),
        "pageErrors": len(page_errors),
        "failedRequests": len(failed_requests),
    }))


if __name__ == "__main__":
    main()
