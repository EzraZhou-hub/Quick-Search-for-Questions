
from playwright.sync_api import sync_playwright
CHROME = r"C:\Program Files\Google\Chrome\Application\chrome.exe"
URL = "file:///D:/zhou/Desktop/zhuyao/11/dev/mock-harness.html"

with sync_playwright() as p:
    b = p.chromium.launch(executable_path=CHROME, headless=True, args=["--no-sandbox"])
    pg = b.new_page(viewport={"width": 1100, "height": 800})
    logs = []
    pg.on("console", lambda m: logs.append(m.type + ": " + m.text))
    pg.on("pageerror", lambda e: logs.append("PAGEERROR: " + str(e)))
    pg.goto(URL); pg.wait_for_timeout(500)
    print("listeners registered:", pg.evaluate("(window.__mockListeners||[]).length"))

    # 1) preview 命令
    r = pg.evaluate("""async () => { window.__mockSend({type:'AI_SOUTI_AUTO_CMD', cmd:'preview'}); await new Promise(r=>setTimeout(r,300)); return 'ok'; }""")
    print("preview ->", r)

    # 2) stop 命令
    print("stop -> ", pg.evaluate("() => { window.__mockSend({type:'AI_SOUTI_AUTO_CMD', cmd:'stop'}); return window.__aisAuto.state.stop; }"))

    # 3) run 命令：面板应被收起
    pg.evaluate("window.__aiSouti.show()"); pg.wait_for_timeout(200)
    print("面板打开:", pg.evaluate("window.__aiSouti.isOpen()"))
    pg.evaluate("window.__mockSend({type:'AI_SOUTI_AUTO_CMD', cmd:'run'})")
    pg.wait_for_timeout(700)
    print("run 后面板:", pg.evaluate("window.__aiSouti.isOpen()"))

    errs = [l for l in logs if l.startswith("PAGEERROR")]
    print("errors:", errs)
    print("tail logs:", [l for l in logs if "auto" in l][-3:])
    b.close()
