
import json, struct, subprocess, sys, os
BAT = r"D:\zhou\Desktop\zhuyao\11\native\uictl-host.bat"
data = json.dumps({"id":1,"kind":"ping"}).encode()
frame = struct.pack("<I", len(data)) + data
try:
    p = subprocess.Popen([BAT], stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    out, err = p.communicate(frame, timeout=8)
    n = struct.unpack("<I", out[:4])[0] if len(out) >= 4 else -1
    print("direct Popen(.bat) OK, resp:", out[4:4+n].decode("utf-8", "replace") if n > 0 else out[:120])
except Exception as e:
    print("direct Popen(.bat) FAILED:", type(e).__name__, getattr(e, "winerror", ""), e)

# csc 是否存在（用来编译一个真正可被 CreateProcess 直接启动的 exe 壳）
for c in [r"C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe",
          r"C:\Windows\Microsoft.NET\Framework\v4.0.30319\csc.exe"]:
    print("csc:", c, os.path.exists(c))
