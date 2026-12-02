
from playwright.sync_api import sync_playwright
CHROME = r"C:\Program Files\Google\Chrome\Application\chrome.exe"
URL = "file:///D:/zhou/Desktop/zhuyao/11/dev/mock-harness.html"

with sync_playwright() as p:
    b = p.chromium.launch(executable_path=CHROME, headless=True, args=["--no-sandbox"])
    pg = b.new_page(viewport={"width": 1000, "height": 780})
    errs = []
    pg.on("pageerror", lambda e: errs.append(str(e)))
    pg.goto(URL); pg.wait_for_timeout(500)

    print("1. 初始是否在框选:", pg.evaluate("window.__aiSouti.selecting()"))

    # 模拟"二次注入 overlay.js"（以前这一下就会弹出框选）
    pg.evaluate("""() => new Promise((res) => {
      const s = document.createElement('script');
      s.src = '../content/overlay.js';
      s.onload = () => setTimeout(res, 150);
      document.body.appendChild(s);
    })""")
    pg.wait_for_timeout(300)
    print("2. 二次注入后是否在框选:", pg.evaluate("window.__aiSouti.selecting()"), " ← 必须是 False")

    # 显式消息应能正常进入框选
    pg.evaluate("window.__mockSend({type:'AI_SOUTI_START_SELECT'})")
    pg.wait_for_timeout(250)
    print("3. 收到 AI_SOUTI_START_SELECT 后:", pg.evaluate("window.__aiSouti.selecting()"), " ← 必须是 True")

    pg.keyboard.press("Escape")
    pg.wait_for_timeout(250)
    print("4. Esc 之后:", pg.evaluate("window.__aiSouti.selecting()"))
    print("errors:", errs)
    b.close()
