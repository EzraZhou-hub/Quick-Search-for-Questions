
from playwright.sync_api import sync_playwright
CHROME = r"C:\Program Files\Google\Chrome\Application\chrome.exe"
URL = "file:///D:/zhou/Desktop/zhuyao/11/dev/mock-harness.html"

with sync_playwright() as p:
    b = p.chromium.launch(executable_path=CHROME, headless=True, args=["--no-sandbox"])
    pg = b.new_page(viewport={"width": 1100, "height": 800})
    logs = []
    pg.on("console", lambda m: logs.append(m.type + ": " + m.text))
    pg.on("pageerror", lambda e: logs.append("PAGEERROR: " + str(e)))
    pg.goto(URL); pg.wait_for_timeout(600)

    print("API 就位:", pg.evaluate("!!window.__aiSouti && !!window.__aisAuto"))

    # 1. 打开面板（模拟 Alt+X 截图后弹出答案窗口）
    pg.evaluate("window.__aiSouti.show()")
    pg.wait_for_timeout(300)
    print("面板已打开:", pg.evaluate("window.__aiSouti.isOpen()"))

    # 2. 截图搜题路径仍然工作：走 harness 的假 capture + 假模型流
    pg.evaluate("chrome.runtime.sendMessage({type:'AI_SOUTI_CAPTURE'}, () => {})")
    pg.wait_for_timeout(200)

    # 3. 触发自动答题（本页没有选项，run 会抛错，但面板必须在开跑前就被收掉）
    r = pg.evaluate("""async () => {
      try { await window.__aisAuto.run({ how: 'dom', pace: [0, 0] }); return 'ran'; }
      catch (e) { return 'threw: ' + e.message; }
    }""")
    print("run 结果:", r)
    pg.wait_for_timeout(400)
    print("开跑后面板是否仍打开:", pg.evaluate("window.__aiSouti.isOpen()"))
    print("宿主节点是否还在 DOM:", pg.evaluate("!!document.querySelector('ai-souti-root, [data-ai], #ai-souti')"))
    pg.screenshot(path=r"D:\zhou\Desktop\zhuyao\11\dev\panel-hidden.png")

    # 4. Alt+V 显隐快捷键仍在（这里直接调 API 等价验证）
    pg.evaluate("window.__aiSouti.show()"); pg.wait_for_timeout(200)
    print("重新显示:", pg.evaluate("window.__aiSouti.isOpen()"))

    pg.wait_for_timeout(22000)   # 等 20s 卸载定时器
    print("20 秒后宿主是否卸载:", pg.evaluate("document.documentElement.children.length"))
    errs = [l for l in logs if l.startswith("PAGEERROR")]
    print("page errors:", errs)
    b.close()
