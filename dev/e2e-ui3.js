const { spawn } = require('child_process');
const fs = require('fs');
const CHROME = 'C://Program Files\\Google\\Chrome\\Application\\chrome.exe';
const PORT = 9544;
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const getJSON = async (u) => (await fetch(u)).json();
const PAGE = 'file:///D:/zhou/Desktop/zhuyao/11/dev/mock-harness.html';
function connect(url) {
  const ws = new WebSocket(url);
  let id = 0; const pending = new Map(); const listeners = [];
  const ready = new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  ws.onmessage = (ev) => { const m = JSON.parse(ev.data); if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); m.error ? p.rej(new Error(JSON.stringify(m.error))) : p.res(m.result); return; } listeners.forEach(fn => fn(m)); };
  return { ready, send(method, params) { const mid = ++id; return new Promise((res, rej) => { pending.set(mid, { res, rej }); ws.send(JSON.stringify({ id: mid, method, params: params || {} })); }); }, on(fn) { listeners.push(fn); }, close() { try { ws.close(); } catch (e) {} } };
}
(async () => {
  const profile = 'D://tmp//ai-souti//profile-ui3';
  fs.rmSync(profile, { recursive: true, force: true });
  const chrome = spawn(CHROME, ['--headless=new','--disable-gpu','--no-first-run','--hide-scrollbars','--remote-debugging-port='+PORT,'--user-data-dir='+profile,'--window-size=1400,1000','--force-device-scale-factor=1', PAGE], { stdio: 'ignore' });
  try {
    for (let i = 0; i < 50; i++) { try { await getJSON('http://127.0.0.1:'+PORT+'/json/version'); break; } catch (e) { await sleep(300); } }
    await sleep(1500);
    const list = await getJSON('http://127.0.0.1:'+PORT+'/json/list');
    const c = connect(list.find(t => t.type === 'page').webSocketDebuggerUrl);
    await c.ready;
    await c.send('Runtime.enable');
    await c.send('Page.enable');
    const errors = [];
    c.on(m => { if (m.method === 'Runtime.exceptionThrown') { const d = m.params.exceptionDetails; errors.push((d.exception && d.exception.description) || d.text); } });

    const info = JSON.parse((await c.send('Runtime.evaluate', { expression: 'JSON.stringify({w:innerWidth,h:innerHeight})', returnByValue: true })).result.value);
    const panelW = 332, panelH = Math.min(info.h * 0.58, 470), panelTop = 64, left = info.w - 14 - panelW;

    // 0) 先按 Esc 取消自动弹出的框选状态
    await c.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 27 });
    await c.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 27 });
    await sleep(400);

    // 0) 先按 Esc 取消自动弹出的框选状态
    await c.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 27 });
    await c.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 27 });
    await sleep(400);

    // 1) 划词：拖动选中题目文字
    await c.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: 56, y: 128, button: 'left', buttons: 1, clickCount: 1 });
    for (let s = 1; s <= 8; s++) {
      await c.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 56 + Math.round(680*s/8), y: 128, button: 'left', buttons: 1 });
      await sleep(20);
    }
    await c.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: 736, y: 128, button: 'left', buttons: 0, clickCount: 1 });
    await sleep(700);

    const selText = (await c.send('Runtime.evaluate', { expression: 'String(window.getSelection())', returnByValue: true })).result.value;
    console.log('[ok] 选中文字:', JSON.stringify(selText).slice(0, 90));

    const shotBubble = await c.send('Page.captureScreenshot', { format: 'png', clip: { x: 240, y: 100, width: 480, height: 120, scale: 2 } });
    fs.writeFileSync('D://tmp//ai-souti//ui-bubble.png', Buffer.from(shotBubble.data, 'base64'));
    console.log('[ok] 气泡截图 ui-bubble.png');

    // 2) 点气泡
    const rectInfo = JSON.parse((await c.send('Runtime.evaluate', { expression: '(() => { const r = window.getSelection().getRangeAt(0).getBoundingClientRect(); return JSON.stringify({ right: r.right, bottom: r.bottom }); })()', returnByValue: true })).result.value);
    const bx = rectInfo.right - 10;
    const by = rectInfo.bottom + 24;
    console.log('[ok] 气泡点击点:', bx, by);
    await c.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: bx, y: by, button: 'left', buttons: 1, clickCount: 1 });
    await c.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: bx, y: by, button: 'left', buttons: 0, clickCount: 1 });
    await sleep(4200);

    const p1 = JSON.parse((await c.send('Runtime.evaluate', { expression: 'JSON.stringify({hasImage: !!(window.__lastPayload&&window.__lastPayload.image), text: (window.__lastPayload&&window.__lastPayload.text||"").slice(0,30), followUp: !!(window.__lastPayload&&window.__lastPayload.followUp)})', returnByValue: true })).result.value);
    console.log('[ok] 划词请求:', JSON.stringify(p1));

    const shotText = await c.send('Page.captureScreenshot', { format: 'png', clip: { x: left, y: panelTop, width: panelW, height: panelH, scale: 2 } });
    fs.writeFileSync('D://tmp//ai-souti//ui-text.png', Buffer.from(shotText.data, 'base64'));
    console.log('[ok] 划词面板截图 ui-text.png');

    // 3) 历史抽屉（history 图标：面板右侧第 2 个）
    await c.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: left + panelW - 97, y: panelTop + 20, button: 'left', buttons: 1, clickCount: 1 });
    await c.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: left + panelW - 97, y: panelTop + 20, button: 'left', buttons: 0, clickCount: 1 });
    await sleep(900);
    const shotHis = await c.send('Page.captureScreenshot', { format: 'png', clip: { x: left, y: panelTop, width: panelW, height: panelH, scale: 2 } });
    fs.writeFileSync('D://tmp//ai-souti//ui-history2.png', Buffer.from(shotHis.data, 'base64'));
    console.log('[ok] 历史截图 ui-history2.png');

    // 4) 点第一条历史
    await c.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: left + 200, y: panelTop + 120, button: 'left', buttons: 1, clickCount: 1 });
    await c.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: left + 200, y: panelTop + 120, button: 'left', buttons: 0, clickCount: 1 });
    await sleep(800);
    const shotHisOpen = await c.send('Page.captureScreenshot', { format: 'png', clip: { x: left, y: panelTop, width: panelW, height: panelH, scale: 2 } });
    fs.writeFileSync('D://tmp//ai-souti//ui-history-open.png', Buffer.from(shotHisOpen.data, 'base64'));
    console.log('[ok] 历史详情截图 ui-history-open.png');

    console.log(errors.length ? '\n[!] 错误:\n  ' + errors.join('\n  ') : '\n[ok] 无运行时错误');
    c.close();
  } catch (e) { console.log('[fail]', e.message); }
  finally { try { chrome.kill(); } catch (e) {} setTimeout(() => process.exit(0), 300); }
})();
