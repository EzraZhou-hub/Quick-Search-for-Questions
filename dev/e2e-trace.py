import json
from playwright.sync_api import sync_playwright

CHROME = r"C:\Program Files\Google\Chrome\Application\chrome.exe"
URL = "file:///D:/zhou/Desktop/zhuyao/11/dev/trace-exam.html"

# 期望：只允许 click（radio）+ input/change，绝不出现指针序列
FORBIDDEN = ["pointerover", "mouseover", "pointerdown", "mousedown", "pointerup", "mouseup", "keydown", "touchstart"]

with sync_playwright() as p:
    b = p.chromium.launch(executable_path=CHROME, headless=True, args=["--no-sandbox"])
    pg = b.new_page(viewport={"width": 900, "height": 900})
    errs = []
    pg.on("pageerror", lambda e: errs.append(str(e)))
    pg.goto(URL)
    pg.wait_for_function("document.title === 'DONE'", timeout=60000)
    res = pg.evaluate("window.__result")
    print(json.dumps(res, ensure_ascii=False, indent=2))

    counts = res["trace"]["counts"]
    bad = {k: v for k, v in counts.items() if k in FORBIDDEN}
    assert not bad, "出现了指针/键盘事件: " + json.dumps(bad, ensure_ascii=False)
    assert res["run"]["solved"] == 4, res["run"]
    assert "q1=B" in res["checked"], res["checked"]
    assert "q2=B" in res["checked"], res["checked"]
    assert res["picked"] and res["picked"][0].endswith("H2O"), res["picked"]
    assert res["ta"] == "12", res["ta"]
    print("事件面检查通过：无 pointer/mouse/key 序列；click=%d，input=%d，change=%d" % (
        counts.get("click", 0), counts.get("input", 0), counts.get("change", 0)))
    print("errors:", errs)
    b.close()
