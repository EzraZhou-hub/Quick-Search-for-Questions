
from playwright.sync_api import sync_playwright
CHROME = r"C:\Program Files\Google\Chrome\Application\chrome.exe"
URL = "file:///D:/zhou/Desktop/zhuyao/11/dev/pageloop-test.html"

with sync_playwright() as p:
    b = p.chromium.launch(executable_path=CHROME, headless=True, args=["--no-sandbox"])
    pg = b.new_page(viewport={"width": 900, "height": 800})
    errs = []
    pg.on("pageerror", lambda e: errs.append(str(e)))
    pg.goto(URL); pg.wait_for_timeout(400)

    # 1) 三页连答
    r = pg.evaluate("""async () => {
      const res = await window.__aisAuto.run({ how: 'dom', pace: [0, 0], signal: 'off' });
      const picked = [...document.querySelectorAll('input:checked')].map(i => i.name + '=' + i.value);
      return { res, picked, clicks: window.__clicks.slice(), page: document.getElementById('bar').textContent };
    }""")
    print("== 多页连答 ==")
    print("  solved:", r["res"]["solved"], "failed:", r["res"]["failed"], "pages:", r["res"]["pages"])
    print("  最后停在第几页:", r["page"])
    print("  按钮点击序列:", r["clicks"])
    print("  最后一页选中:", r["picked"])

    # 2) 急停：开跑后 600ms 按停
    pg.reload(); pg.wait_for_timeout(400)
    r2 = pg.evaluate("""async () => {
      const t0 = Date.now();
      const p = window.__aisAuto.run({ how: 'dom', pace: [0, 3], signal: 'off' });
      setTimeout(() => window.__aisAuto.stop(), 600);
      const res = await p;
      return { res, ms: Date.now() - t0, stop: window.__aisAuto.state.stop };
    }""")
    print("== 急停 ==")
    print("  stop 标志:", r2["stop"], "| 用时:", r2["ms"], "ms | solved:", r2["res"]["solved"], "| 点了下一题吗:", "next" in r2["res"] and False)
    print("  errors:", errs)
    b.close()
