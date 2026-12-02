
from playwright.sync_api import sync_playwright
try:
    from PIL import Image
    HAS_PIL = True
except Exception:
    HAS_PIL = False

CHROME = r"C:\Program Files\Google\Chrome\Application\chrome.exe"
URL = "file:///D:/zhou/Desktop/zhuyao/11/dev/auto-selftest.html"
BOX = {"x": 0, "y": 60, "width": 620, "height": 190}

with sync_playwright() as p:
    b = p.chromium.launch(executable_path=CHROME, headless=True, args=["--no-sandbox"])
    # 1x = 扩展 captureVisibleTab 拿到的量级（CSS px）
    p1 = b.new_page(viewport={"width": 1280, "height": 860}, device_scale_factor=1)
    p1.goto(URL); p1.wait_for_timeout(400)
    p1.screenshot(path=r"D:\zhou\Desktop\zhuyao\11\dev\q-1x.png", clip=BOX)
    # 2x = 高 DPI 屏 / 页面缩放到 200% 的效果
    p2 = b.new_page(viewport={"width": 1280, "height": 860}, device_scale_factor=2)
    p2.goto(URL); p2.wait_for_timeout(400)
    p2.screenshot(path=r"D:\zhou\Desktop\zhuyao\11\dev\q-2x.png", clip=BOX)
    b.close()

if HAS_PIL:
    im = Image.open(r"D:\zhou\Desktop\zhuyao\11\dev\q-1x.png")
    print("1x size:", im.size)
    im.resize((im.width * 2, im.height * 2), Image.LANCZOS).save(r"D:\zhou\Desktop\zhuyao\11\dev\q-1x-up2x.png")
    print("upscaled ->", im.width * 2, im.height * 2)
else:
    print("no PIL")
