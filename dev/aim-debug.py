
import ctypes, ctypes.wintypes as wt, json, struct, subprocess, time
from playwright.sync_api import sync_playwright

CHROME = r"C:\Program Files\Google\Chrome\Application\chrome.exe"
HOST = r"D:\zhou\Desktop\zhuyao\11\native\uictl-host.bat"
u32 = ctypes.windll.user32

def host_call(msg):
    data = json.dumps(msg).encode()
    p = subprocess.run(["cmd", "/c", HOST], input=struct.pack("<I", len(data)) + data,
                       stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, timeout=30)
    n = struct.unpack("<I", p.stdout[:4])[0]
    return json.loads(p.stdout[4:4+n].decode("utf-8"))

def find_window(pid):
    found = []
    @ctypes.WINFUNCTYPE(wt.BOOL, wt.HWND, wt.LPARAM)
    def cb(hwnd, _):
        p = wt.DWORD(); u32.GetWindowThreadProcessId(hwnd, ctypes.byref(p))
        if p.value == pid and u32.IsWindowVisible(hwnd):
            r = wt.RECT(); u32.GetWindowRect(hwnd, ctypes.byref(r))
            if r.right-r.left > 200: found.append((hwnd, r.left, r.top, r.right-r.left, r.bottom-r.top))
        return True
    u32.EnumWindows(cb, 0); return found

HTML = """
<style>body{margin:0;font:16px system-ui}
.row{padding:14px 20px;border:2px solid transparent}
.row:hover{background:#e0ecff;border-color:#2563eb}</style>
<div id=q style="padding:14px 20px;font-weight:600">1. 2 + 3 = ?</div>
<div class=row id=oA>A. 4</div><div class=row id=oB>B. 5</div>
<div class=row id=oC>C. 6</div>
<script>
window.__mm = [];
addEventListener('mousemove', e => { window.__mm.push([e.clientX, e.clientY]); window.__last = [e.clientX, e.clientY]; }, true);
</script>
"""

with sync_playwright() as pw:
    b = pw.chromium.launch(executable_path=CHROME, headless=False, args=["--no-sandbox","--window-size=1000,760"])
    pg = b.new_page(viewport=None)
    pg.set_content(HTML); pg.wait_for_timeout(600)
    pid = int(subprocess.run(["powershell","-NoProfile","-Command",
        "(Get-Process chrome | Where-Object {$_.MainWindowHandle -ne 0} | Sort-Object StartTime -Descending | Select-Object -First 1).Id"],
        capture_output=True, text=True).stdout.strip())
    hwnd, wx, wy, ww, wh = find_window(pid)[0]
    print("window:", wx, wy, ww, wh)

    host_call({"kind":"click","x":wx+ww//2,"y":wy+6}); time.sleep(0.4)
    print("foreground==chrome:", u32.GetForegroundWindow()==hwnd)

    before = pg.evaluate("window.__mm.length")
    msgs = []
    for i, (x, y) in enumerate([(wx+300, wy+200), (wx+400, wy+260), (wx+500, wy+320)]):
        host_call({"kind":"move","x":x,"y":y}); time.sleep(0.25)
        msgs.append((x, y, pg.evaluate("window.__mm.length"), pg.evaluate("window.__last || null")))
    print("mousemove events before:", before)
    for m in msgs: print("  move", m)
    print("hover chain:", pg.evaluate("() => [...document.querySelectorAll(':hover')].map(e=>e.id||e.tagName)"))

    # 由 mousemove 的 clientX/Y 反推屏幕原点，这是最准的校准方式
    if pg.evaluate("window.__last"):
        lx, ly = pg.evaluate("window.__last")
        print("derived origin (cursor - client):", msgs[-1][0]-lx, msgs[-1][1]-ly)
    pg.screenshot(path=r"D:\zhou\Desktop\zhuyao\11\dev\hover-debug.png")
    b.close()
