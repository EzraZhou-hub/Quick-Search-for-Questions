
from playwright.sync_api import sync_playwright
CHROME = r"C:\Program Files\Google\Chrome\Application\chrome.exe"
with sync_playwright() as p:
    b = p.chromium.launch(executable_path=CHROME, headless=True, args=["--no-sandbox"])
    pg = b.new_page(viewport={"width": 900, "height": 600})
    errs = []
    pg.on("pageerror", lambda e: errs.append(str(e)))
    pg.goto("file:///D:/zhou/Desktop/zhuyao/11/dev/fallback-test.html")
    pg.wait_for_function("document.title === 'DONE'", timeout=60000)
    print(pg.evaluate("window.__result"))
    print("errors:", errs)
    b.close()
