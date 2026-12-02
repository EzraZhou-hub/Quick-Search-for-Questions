
import time
from playwright.sync_api import sync_playwright
CHROME = r"C:\Program Files\Google\Chrome\Application\chrome.exe"
with sync_playwright() as p:
    b = p.chromium.launch(executable_path=CHROME, headless=True, args=["--no-sandbox"])
    pg = b.new_page(viewport={"width": 1000, "height": 800})
    errs = []
    pg.on("pageerror", lambda e: errs.append(str(e)))
    pg.goto("file:///D:/zhou/Desktop/zhuyao/11/dev/watch-test.html")
    pg.wait_for_timeout(400)

    # 第一次：模拟按 Alt+Y
    pg.evaluate("window.__aisAuto.runAll({}).then(() => window.__aisAuto.startWatch())")
    pg.wait_for_timeout(2500)
    print("第 1 屏:", pg.evaluate("window.__snap()"))

    # 用户自己点"下一题"
    pg.click("#next")
    pg.wait_for_timeout(2600)
    print("第 2 屏:", pg.evaluate("window.__snap()"))

    pg.click("#next")
    pg.wait_for_timeout(2800)
    print("第 3 屏:", pg.evaluate("window.__snap()"))

    # 停止守护
    pg.evaluate("window.__aisAuto.stopWatch()")
    pg.click("#next") if False else None
    print("errors:", errs)
    b.close()
