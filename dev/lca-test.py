
import json
from playwright.sync_api import sync_playwright
CHROME = r"C:\Program Files\Google\Chrome\Application\chrome.exe"
with sync_playwright() as p:
    b = p.chromium.launch(executable_path=CHROME, headless=True, args=["--no-sandbox"])
    pg = b.new_page(viewport={"width": 1000, "height": 900})
    errs = []
    pg.on("pageerror", lambda e: errs.append(str(e)))
    pg.goto("file:///D:/zhou/Desktop/zhuyao/11/dev/lca-test.html")
    pg.wait_for_function("document.title === 'DONE'", timeout=60000)
    r = pg.evaluate("window.__result")
    print("识别到题目数:", len(r["detected"]))
    for q in r["detected"]:
        print("   ", q)
    print("solved:", r["solved"], "failed:", r["failed"])
    print("checked:", r["checked"])
    print("errors:", errs)
    b.close()
