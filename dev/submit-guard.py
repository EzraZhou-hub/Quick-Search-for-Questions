
from playwright.sync_api import sync_playwright
CHROME = r"C:\Program Files\Google\Chrome\Application\chrome.exe"
URL = "file:///D:/zhou/Desktop/zhuyao/11/dev/submit-guard.html"
with sync_playwright() as p:
    b = p.chromium.launch(executable_path=CHROME, headless=True, args=["--no-sandbox"])
    pg = b.new_page(viewport={"width": 900, "height": 700})
    logs = []
    pg.on("console", lambda m: logs.append(m.type + ": " + m.text))
    pg.on("pageerror", lambda e: logs.append("PAGEERROR: " + str(e)))
    pg.goto(URL)
    pg.wait_for_function("document.title === 'DONE'", timeout=60000)
    r = pg.evaluate("window.__result")
    print("按钮判定 isSubmitControl:")
    for k, v in r["verdict"].items():
        print("   ", k, "->", "提交类(拒绝)" if v else "可点")
    print("实际被点到的按钮:", r["clicked"])
    print("solved:", r["solved"], "failed:", r["failed"])
    print("console tail:", [l for l in logs if "[auto]" in l][-3:])
    b.close()
