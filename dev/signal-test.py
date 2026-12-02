
import json, struct, subprocess, math
HOST = r"D:\zhou\Desktop\zhuyao\11\native\uictl-host.bat"

def host_call(msg):
    data = json.dumps(msg).encode()
    p = subprocess.run(["cmd", "/c", HOST], input=struct.pack("<I", len(data)) + data,
                       stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, timeout=30)
    n = struct.unpack("<I", p.stdout[:4])[0]
    return json.loads(p.stdout[4:4+n].decode("utf-8"))

p0 = host_call({"kind":"ping"})
x0, y0 = p0["cursor"]["x"], p0["cursor"]["y"]
print("start cursor:", x0, y0)

# 复刻 auto.js 的 signal('start')：半径 13 的小圈
pts = []
N = 12
for i in range(N + 1):
    a = i / N * math.pi * 2
    pts.append((round(x0 + math.cos(a) * 13), round(y0 + math.sin(a) * 13)))

radii = []
for (x, y) in pts:
    r = host_call({"kind":"move","x":x,"y":y,"steps":3})
    cx, cy = r["at"]["x"], r["at"]["y"]
    radii.append(round(math.hypot(cx - x0, cy - y0), 1))
host_call({"kind":"move","x":x0,"y":y0,"steps":3})
back = host_call({"kind":"ping"})["cursor"]

print("circle radii sampled:", radii)
print("radius range:", min(radii), "-", max(radii))
print("returned to origin:", (back["x"], back["y"]), "== ", (x0, y0), "->", (back["x"], back["y"]) == (x0, y0))
