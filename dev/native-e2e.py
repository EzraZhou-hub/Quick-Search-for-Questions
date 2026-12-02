
import json, struct, subprocess, time
from playwright.sync_api import sync_playwright

CHROME = r"C:\Program Files\Google\Chrome\Application\chrome.exe"
HOST = r"D:\zhou\Desktop\zhuyao\11\native\uictl-host.bat"

def host_call(msg):
    data = json.dumps(msg).encode()
    frame = struct.pack("<I", len(data)) + data
    p = subprocess.run(["cmd", "/c", HOST], input=frame, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, timeout=30)
    n = struct.unpack("<I", p.stdout[:4])[0]
    return json.loads(p.stdout[4:4+n].decode("utf-8"))

ping = host_call({"kind": "ping"})
print("host ping:", ping)

with sync_playwright() as pw:
    b = pw.chromium.launch(executable_path=CHROME, headless=False, args=["--no-sandbox", "--window-size=1200,900", "--window-position=100,60"])
    pg = b.new_page(viewport=None)
    pg.set_content("<button id=b style='position:absolute;left:200px;top:150px;width:160px;height:70px;font-size:22px'>CLICK ME</button>"
                   "<script>window.__last=null;addEventListener('click',e=>{window.__last={x:e.clientX,y:e.clientY,t:e.target.id}})</script>")
    pg.wait_for_timeout(600)
    info = pg.evaluate("""() => {
      const r = document.getElementById('b').getBoundingClientRect();
      const bw = (outerWidth - innerWidth)/2, th = (outerHeight - innerHeight) - bw;
      return {screenX, screenY, outerW: outerWidth, innerW: innerWidth, outerH: outerHeight, innerH: innerHeight,
              dpr: devicePixelRatio, cssScreenW: screen.width, cssScreenH: screen.height,
              rect: {x: r.left + r.width/2, y: r.top + r.height/2},
              contentOrigin: {x: screenX + bw, y: screenY + th}};
    }""")
    print("page:", info)
    scale = ping["screen"]["w"] / info["cssScreenW"]
    print("detected scale:", scale, "=> 2560 panel /", info["cssScreenW"], "css-px")
    tx = round((info["contentOrigin"]["x"] + info["rect"]["x"]) * scale)
    ty = round((info["contentOrigin"]["y"] + info["rect"]["y"]) * scale)
    print("computed physical click point:", tx, ty)
    res = host_call({"kind": "click", "x": tx, "y": ty})
    print("host click:", res)
    pg.wait_for_timeout(500)
    print("page saw click:", pg.evaluate("window.__last"))
    b.close()
