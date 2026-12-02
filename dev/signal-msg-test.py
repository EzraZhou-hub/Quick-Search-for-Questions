
from playwright.sync_api import sync_playwright
CHROME = r"C:\Program Files\Google\Chrome\Application\chrome.exe"
URL = "file:///D:/zhou/Desktop/zhuyao/11/dev/mock-harness.html"
with sync_playwright() as p:
    b = p.chromium.launch(executable_path=CHROME, headless=True, args=["--no-sandbox"])
    pg = b.new_page(viewport={"width": 900, "height": 700})
    logs = []
    pg.on("console", lambda m: logs.append(m.type + ": " + m.text))
    pg.on("pageerror", lambda e: logs.append("PAGEERROR: " + str(e)))
    pg.goto(URL); pg.wait_for_timeout(400)

    r = pg.evaluate("""async () => {
      await window.__aisAuto.signal('start');
      await window.__aisAuto.signal('done');
      await window.__aisAuto.signal('error');
      await window.__aisAuto.signal('stop');
      return (window.__mockSent || []).filter(m => m.type === 'AI_SOUTI_AUTO_STATE').map(m => m.state);
    }""")
    print("徽标状态消息:", r)
    print("errors:", [l for l in logs if l.startswith("PAGEERROR")])

    # 关掉信号
    st = pg.evaluate("() => { window.__aisAuto.state.signal = 'none'; return window.__aisAuto.state.signal; }")
    print("signal 开关:", st)
    pg.evaluate("() => window.__aisAuto.signal('start')")
    print("关掉后新增消息数:", pg.evaluate("(window.__mockSent||[]).filter(m=>m.type==='AI_SOUTI_AUTO_STATE').length"))
    b.close()
