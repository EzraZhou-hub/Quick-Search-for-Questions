"""切屏保险自测：
1) 扩展侧（隔离世界在普通页面里等价于普通世界）焦点监听真的能数到 blur / hidden；
2) 隐身补丁装好之后，页面自己注册的 visibilitychange / blur 监听器一次都收不到。
"""
import json
import pathlib
from playwright.sync_api import sync_playwright

CHROME = r"C:\Program Files\Google\Chrome\Application\chrome.exe"
ROOT = pathlib.Path(r"D:\zhou\Desktop\zhuyao\11")
STEALTH = (ROOT / "content" / "stealth.js").read_text(encoding="utf-8")
PAGE = "file:///D:/zhou/Desktop/zhuyao/11/dev/auto-selftest.html"

COUNTER = """
window.__seen = { vis: 0, blur: 0, focus: 0 };
document.addEventListener('visibilitychange', () => { window.__seen.vis += 1; });
window.addEventListener('blur', () => { window.__seen.blur += 1; });
window.addEventListener('focus', () => { window.__seen.focus += 1; });
"""

with sync_playwright() as p:
    b = p.chromium.launch(executable_path=CHROME, headless=True, args=["--no-sandbox"])

    # 1) 没有补丁：扩展侧监听必须能数到真实事件
    pg = b.new_page()
    pg.goto(PAGE)
    pg.wait_for_function("document.title === 'DONE'", timeout=60000)
    focus = pg.evaluate(
        """() => {
      const A = window.__aisAuto;
      A.startFocusWatch();
      window.dispatchEvent(new Event('blur'));
      const rep1 = A.focusReport();
      A.stopFocusWatch();
      window.dispatchEvent(new Event('blur'));
      return { after: rep1.lost, afterStop: A.focusReport().lost };
    }"""
    )
    print("focus watch (no patch):", json.dumps(focus))
    pg.close()

    # 2) 装了补丁：页面自己注册的监听器应全部收不到
    ctx = b.new_context()
    pg2 = ctx.new_page()
    pg2.add_init_script(STEALTH)
    pg2.add_init_script(COUNTER)
    pg2.goto(PAGE)
    pg2.wait_for_function("document.title === 'DONE'", timeout=60000)
    seen = pg2.evaluate(
        """() => {
      document.dispatchEvent(new Event('visibilitychange'));
      window.dispatchEvent(new Event('blur'));
      window.dispatchEvent(new Event('focus'));
      return {
        seen: window.__seen,
        hasMark: Object.prototype.hasOwnProperty.call(window, Symbol.for('aq.stealth.v1')),
        hidden: document.hidden,
        visibilityState: document.visibilityState,
        hasFocus: document.hasFocus()
      };
    }"""
    )
    print("stealth patch:", json.dumps(seen, ensure_ascii=False))
    pg2.close()
    ctx.close()
    b.close()
