
import json
from playwright.sync_api import sync_playwright

CHROME = r"C:\Program Files\Google\Chrome\Application\chrome.exe"
PAGES = [
    ("basic",   "file:///D:/zhou/Desktop/zhuyao/11/dev/auto-selftest.html"),
    ("hostile", "file:///D:/zhou/Desktop/zhuyao/11/dev/auto-selftest2.html"),
    ("noise",   "file:///D:/zhou/Desktop/zhuyao/11/dev/noise-exam.html"),
]

with sync_playwright() as p:
    b = p.chromium.launch(executable_path=CHROME, headless=True, args=["--no-sandbox"])
    for name, url in PAGES:
        pg = b.new_page(viewport={"width": 900, "height": 1200})
        logs = []
        pg.on("console", lambda m: logs.append(m.type + ": " + m.text))
        pg.on("pageerror", lambda e: logs.append("PAGEERROR: " + str(e)))
        pg.goto(url)
        pg.wait_for_function("document.title === 'DONE'", timeout=60000)
        res = pg.evaluate("window.__result")
        print("=" * 20, name, "=" * 20)
        plan = res.get("plan") or res["run"].get("plan")
        print("plan:", plan)
        for q in res["rows"]:
            print("  Q:", q["stem"][:44], "|", q["mode"], "|", q["opts"])
        print("  solved:", res["run"]["solved"], "failed:", res["run"]["failed"])
        for k in ("checked", "picked", "aria", "ta"):
            if k in res:
                print("  " + k + ":", res[k])
        errors = [l for l in logs if l.startswith("PAGEERROR")]
        if errors:
            print("  errors:", errors)
        pg.screenshot(path=r"D:\zhou\Desktop\zhuyao\11\dev\shot-" + name + ".png", full_page=True)
        pg.close()
    b.close()
