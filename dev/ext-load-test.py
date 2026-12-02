
import time, json, tempfile, os
from playwright.sync_api import sync_playwright

CHROME = r"C:\Program Files\Google\Chrome\Application\chrome.exe"
EXT = r"D:\zhou\Desktop\zhuyao\11"
ud = tempfile.mkdtemp(prefix="dsh-ext-")

with sync_playwright() as p:
    ctx = p.chromium.launch_persistent_context(
        ud, executable_path=CHROME, headless=False,
        args=[f"--disable-extensions-except={EXT}", f"--load-extension={EXT}", "--no-first-run"])
    # 等 service worker
    sw = None
    for _ in range(40):
        if ctx.service_workers:
            sw = ctx.service_workers[0]
            break
        time.sleep(0.25)
    print("service worker:", bool(sw))
    if sw:
        try:
            cmds = sw.evaluate("async () => { const c = await chrome.commands.getAll(); return c.map(x => x.name + '=' + (x.shortcut||'(none)')); }")
            print("commands:", cmds)
        except Exception as e:
            print("getAll failed:", e)

        pg = ctx.new_page()
        pg.goto("file:///D:/zhou/Desktop/zhuyao/11/dev/auto-selftest.html")
        pg.wait_for_timeout(900)

        r = sw.evaluate("""async () => {
          const [tab] = await chrome.tabs.query({active:true, lastFocusedWindow:true});
          const probe = await chrome.scripting.executeScript({ target:{tabId: tab.id},
            func: () => ({ overlay: Boolean(window.__AI_SOUTI__), auto: Boolean(window.__aisAuto) }) });
          return { url: tab.url.slice(-30), probe: probe[0].result };
        }""")
        print("probe:", r)

        # 真的有引擎吗？从 SW 侧检查 auto 的存在
        print("engine ready:", r["probe"])
    ctx.close()
