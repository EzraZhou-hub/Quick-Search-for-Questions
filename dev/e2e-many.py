import json
from playwright.sync_api import sync_playwright

CHROME = r"C:\Program Files\Google\Chrome\Application\chrome.exe"
URL = "file:///D:/zhou/Desktop/zhuyao/11/dev/many-questions.html"

with sync_playwright() as p:
    b = p.chromium.launch(executable_path=CHROME, headless=True, args=["--no-sandbox"])
    pg = b.new_page(viewport={"width": 1000, "height": 900})
    errs = []
    pg.on("pageerror", lambda e: errs.append(str(e)))
    pg.goto(URL)
    pg.wait_for_function("document.title === 'DONE'", timeout=30000)
    print(json.dumps(pg.evaluate("window.__result"), ensure_ascii=False, indent=2))
    print("errors:", errs)
    b.close()
