
import json, struct, subprocess, time
from playwright.sync_api import sync_playwright

CHROME = r"C:\Program Files\Google\Chrome\Application\chrome.exe"
HOST = r"D:\zhou\Desktop\zhuyao\11\native\uictl-host.bat"

def host_call(msg):
    data = json.dumps(msg).encode()
    p = subprocess.run(["cmd", "/c", HOST], input=struct.pack("<I", len(data)) + data,
                       stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, timeout=30)
    n = struct.unpack("<I", p.stdout[:4])[0]
    return json.loads(p.stdout[4:4+n].decode("utf-8"))

HTML = """
<style>body{margin:0;font:16px system-ui}
.row{padding:14px 20px;border-bottom:1px solid #ddd;cursor:pointer}
.row:hover{background:#e0ecff}
#q{font-weight:600;padding:14px 20px}
</style>
<div id=q>1. 2 + 3 = ?</div>
<div class=row id=oA>A. 4</div>
<div class=row id=oB>B. 5</div>
<div class=row id=oC>C. 6</div>
<div class=row id=oD>D. 7</div>
<script>
window.__clicks = [];
document.addEventListener('click', function (e) {
  var t = e.target.closest ? e.target.closest('.row') : null;
  window.__clicks.push({ id: t ? t.id : e.target.id, trusted: e.isTrusted, x: e.clientX, y: e.clientY });
}, true);
</script>
"""

with sync_playwright() as pw:
    b = pw.chromium.launch(executable_path=CHROME, headless=False,
                           args=["--no-sandbox", "--window-size=1000,760", "--window-position=80,40"])
    pg = b.new_page(viewport=None)
    pg.set_content(HTML)
    pg.wait_for_timeout(700)

    info = pg.evaluate("""() => {
      const el = document.getElementById('oB');
      const r = el.getBoundingClientRect();
      const bw = (outerWidth - innerWidth) / 2, th = (outerHeight - innerHeight) - bw;
      return { rect: { left: r.left, top: r.top, w: r.width, h: r.height },
               screenX, screenY, bw, th, dpr: devicePixelRatio,
               origin: { x: screenX + bw, y: screenY + th },
               cssScreenW: screen.width };
    }""")
    ogx, ogy = info["origin"]["x"], info["origin"]["y"]
    cx = info["rect"]["left"] + info["rect"]["w"] / 2
    cy = info["rect"]["top"] + info["rect"]["h"] / 2
    print("window origin:", ogx, ogy, "| target center in page:", cx, cy, "| dpr:", info["dpr"])

    def try_scale(s):
        x, y = round((ogx + cx) * s), round((ogy + cy) * s)
        host_call({"kind": "move", "x": x, "y": y})
        time.sleep(0.09)
        hover = pg.evaluate("() => [...document.querySelectorAll(':hover')].map(e => e.id || e.tagName)")
        return x, y, hover

    print("\n-- 先用错误缩放比 2.0（模拟公式算错）--")
    x, y, hover = try_scale(2.0)
    print("  move ->", x, y, "| :hover =", hover, "| 命中 oB?", "oB" in hover)

    print("\n-- 自适应校准（逐个候选试 :hover 探针）--")
    locked = None
    for s in [2.0, 1.5, 1.25, 1.0, 0.75]:
        x, y, hover = try_scale(s)
        hit = "oB" in hover
        print("  scale", s, "->", x, y, "| hover:", hover, "| HIT" if hit else "")
        if hit:
            locked = (s, x, y)
            break

    if not locked:
        print("校准失败")
    else:
        s, x, y = locked
        print("\n锁定 scale =", s)
        r = host_call({"kind": "click", "x": x, "y": y})
        print("click ->", r)
        time.sleep(0.3)
        print("page saw:", pg.evaluate("window.__clicks"))

        print("\n-- 再点 A / C 验证稳定性 --")
        for oid in ("oA", "oC"):
            r2 = pg.evaluate("""(id) => { const r = document.getElementById(id).getBoundingClientRect();
                 return { x: r.left + r.width/2, y: r.top + r.height/2 }; }""", oid)
            hx, hy = round((ogx + r2["x"]) * s), round((ogy + r2["y"]) * s)
            host_call({"kind": "click", "x": hx, "y": hy})
            time.sleep(0.25)
        print("page saw:", pg.evaluate("window.__clicks"))

    pg.screenshot(path=r"D:\zhou\Desktop\zhuyao\11\dev\aim-e2e.png")
    b.close()
