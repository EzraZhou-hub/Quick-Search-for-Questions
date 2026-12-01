const { spawn } = require('child_process');
const fs = require('fs');
const CHROME = 'C://Program Files\\Google\\Chrome\\Application\\chrome.exe';
const PORT = 9533;
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const getJSON = async (u) => (await fetch(u)).json();
const PAGE = 'file:///D:/zhou/Desktop/zhuyao/11/dev/mock-harness.html';
const DARK = process.env.DARK === '1';
function connect(url) {
  const ws = new WebSocket(url);
  let id = 0; const pending = new Map(); const listeners = [];
  const ready = new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  ws.onmessage = (ev) => { const m = JSON.parse(ev.data); if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); m.error ? p.rej(new Error(JSON.stringify(m.error))) : p.res(m.result); return; } listeners.forEach(fn => fn(m)); };
  return { ready, send(method, params) { const mid = ++id; return new Promise((res, rej) => { pending.set(mid, { res, rej }); ws.send(JSON.stringify({ id: mid, method, params: params || {} })); }); }, on(fn) { listeners.push(fn); }, close() { try { ws.close(); } catch (e) {} } };
}
(async () => {
  const profile = 'D://tmp//ai-souti//profile-ui2';
  fs.rmSync(profile, { recursive: true, force: true });
  const chrome = spawn(CHROME, ['--headless=new','--disable-gpu','--no-first-run','--hide-scrollbars','--remote-debugging-port='+PORT,'--user-data-dir='+profile,'--window-size=1400,1000','--force-device-scale-factor=1', ...(DARK ? ['--force-dark-mode'] : []), PAGE], { stdio: 'ignore' });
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

    const info = await c.send('Runtime.evaluate', { expression: 'JSON.stringify({w:innerWidth,h:innerHeight,dpr:devicePixelRatio})', returnByValue: true });
    const vp = JSON.parse(info.result.value);
    console.log('[ok] viewport', vp);

    // 框选
    await c.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: 60, y: 110, button: 'left', buttons: 1, clickCount: 1 });
    for (let s = 1; s <= 8; s++) {
      await c.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 60 + Math.round(700*s/8), y: 110 + Math.round(150*s/8), button: 'left', buttons: 1 });
      await sleep(16);
    }
    await c.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: 760, y: 260, button: 'left', buttons: 0, clickCount: 1 });
    await sleep(4200);

    // 面板区域放大截图，检查缩略图
    const panelW = 286;
    const panelH = Math.min(vp.h * 0.42, 330);
    const panelTop = 56;
    const left = vp.w - 10 - panelW;
    const clip = { x: left, y: panelTop, width: panelW, height: Math.min(panelH, 300), scale: 2 };
    const shot = await c.send('Page.captureScreenshot', { format: 'png', clip });
    fs.writeFileSync('D://tmp//ai-souti//ui-clip.png', Buffer.from(shot.data, 'base64'));
    console.log('[ok] 面板放大截图 ui-clip.png');

    // 追问：输入框在面板底部
    const tx = left + 150;
    const ty = panelTop + panelH - 22;
    await c.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: tx, y: ty, button: 'left', buttons: 1, clickCount: 1 });
    await c.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: tx, y: ty, button: 'left', buttons: 0, clickCount: 1 });
    await sleep(250);
    const focused = await c.send('Runtime.evaluate', { expression: 'document.activeElement ? document.activeElement.tagName : "none"', returnByValue: true });
    console.log('[ok] 焦点元素:', focused.result.value);
    await c.send('Input.insertText', { text: '为什么不是端点值 0？' });
    await sleep(150);
    await c.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 });
    await c.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 });
    await sleep(3500);

    const payload2 = await c.send('Runtime.evaluate', { expression: 'JSON.stringify({followUp: window.__lastPayload && window.__lastPayload.followUp, history: (window.__lastPayload && window.__lastPayload.history || []).length, text: window.__lastPayload && window.__lastPayload.text || ""})', returnByValue: true });
    console.log('[ok] 追问请求:', payload2.result.value);

    const shot2 = await c.send('Page.captureScreenshot', { format: 'png', clip: { x: left, y: panelTop, width: panelW, height: panelH, scale: 2 } });
    fs.writeFileSync('D://tmp//ai-souti//ui-followup.png', Buffer.from(shot2.data, 'base64'));
    console.log('[ok] 追问截图 ui-followup.png');

    // 打开历史（标题栏第 2 个图标）
    await c.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: left + panelW - 85, y: panelTop + 17, button: 'left', buttons: 1, clickCount: 1 });
    await c.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: left + panelW - 85, y: panelTop + 17, button: 'left', buttons: 0, clickCount: 1 });
    await sleep(1200);
    const shot3 = await c.send('Page.captureScreenshot', { format: 'png', clip: { x: left, y: panelTop, width: panelW, height: panelH, scale: 2 } });
    fs.writeFileSync('D://tmp//ai-souti//ui-history.png', Buffer.from(shot3.data, 'base64'));
    console.log('[ok] 历史截图 ui-history.png');

    // 页内快捷键 Alt+S：应重新进入框选状态
    await c.send('Input.dispatchKeyEvent', {
      type: 'keyDown', key: 's', code: 'KeyS', modifiers: 1,
      windowsVirtualKeyCode: 83, nativeVirtualKeyCode: 83
    });
    await c.send('Input.dispatchKeyEvent', {
      type: 'keyUp', key: 's', code: 'KeyS', modifiers: 1,
      windowsVirtualKeyCode: 83, nativeVirtualKeyCode: 83
    });
    await sleep(500);
    const shotHk = await c.send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync('D://tmp//ai-souti//ui-hotkey.png', Buffer.from(shotHk.data, 'base64'));
    console.log('[ok] Alt+S 快捷键截图 ui-hotkey.png');

    // Esc 退出框选
    await c.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 27 });
    await c.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 27 });
    await sleep(300);

    // Alt+V：一键隐藏面板（用面板自己暴露的 isPanelOpen 判定，closed shadow 外层查不到）
    await c.send('Runtime.evaluate', { expression: 'window.__AI_SOUTI__.askText("已知函数 f(x)=x²-4x+3，求最小值。")' });
    await sleep(900);
    const openBefore = await c.send('Runtime.evaluate', { expression: 'window.__AI_SOUTI__ && window.__AI_SOUTI__.isPanelOpen()', returnByValue: true });
    console.log('[ok] Alt+V 前面板是否打开:', openBefore.result.value);
    await c.send('Input.dispatchKeyEvent', {
      type: 'keyDown', key: 'v', code: 'KeyV', modifiers: 1,
      windowsVirtualKeyCode: 86, nativeVirtualKeyCode: 86
    });
    await c.send('Input.dispatchKeyEvent', {
      type: 'keyUp', key: 'v', code: 'KeyV', modifiers: 1,
      windowsVirtualKeyCode: 86, nativeVirtualKeyCode: 86
    });
    await sleep(400);
    const openAfter = await c.send('Runtime.evaluate', { expression: 'window.__AI_SOUTI__ && window.__AI_SOUTI__.isPanelOpen()', returnByValue: true });
    console.log(openAfter.result.value === false ? '[ok] Alt+V 隐藏面板生效' : '[fail] Alt+V 隐藏面板无效: ' + openAfter.result.value);

    console.log(errors.length ? '\n[!] 错误:\n  ' + errors.join('\n  ') : '\n[ok] 无运行时错误');
    c.close();
  } catch (e) { console.log('[fail]', e.message); }
  finally { try { chrome.kill(); } catch (e) {} setTimeout(() => process.exit(0), 300); }
})();
