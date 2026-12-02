// bridge.js — service worker：连接本地桥，转发 chrome.debugger 命令
const PORT = 9444;
let ws = null;
let tabId = null;

function send(o) { if (ws && ws.readyState === 1) ws.send(JSON.stringify(o)); }

function connect() {
  if (ws && (ws.readyState === 0 || ws.readyState === 1)) return;
  try { ws = new WebSocket('ws://127.0.0.1:' + PORT); } catch (e) { setTimeout(connect, 1500); return; }
  ws.onopen = () => send({ type: 'hello' });
  ws.onmessage = async (ev) => {
    let m; try { m = JSON.parse(ev.data); } catch { return; }
    if (m.type === 'ping') return send({ type: 'pong' });
    if (m.type !== 'cmd') return;
    try { send({ id: m.id, ok: true, result: await handle(m) }); }
    catch (e) { send({ id: m.id, ok: false, error: String((e && e.message) || e) }); }
  };
  ws.onclose = () => { ws = null; setTimeout(connect, 1200); };
  ws.onerror = () => {};
}

async function handle(m) {
  const p = m.params || {};
  if (m.method === 'tabs') {
    const t = await chrome.tabs.query({});
    return t.map(x => ({ id: x.id, url: x.url || '', title: x.title || '', active: !!x.active }));
  }
  if (m.method === 'attach') {
    const all = await chrome.tabs.query({});
    const cand = all.filter(t => t.url && /^(https?|file):/i.test(t.url));
    let t = null;
    if (p.match) t = cand.find(x => (x.url || '').includes(p.match) || (x.title || '').includes(p.match));
    if (!t) t = cand.find(x => x.active) || cand[0];
    if (!t) throw new Error('没有可接管的标签页（先打开答题页）');
    if (tabId !== null) { try { await chrome.debugger.detach({ tabId }); } catch (e) {} }
    await chrome.debugger.attach({ tabId: t.id }, '1.3');
    tabId = t.id;
    return { tabId, url: t.url, title: t.title };
  }
  if (m.method === 'detach') {
    if (tabId !== null) { try { await chrome.debugger.detach({ tabId }); } catch (e) {} tabId = null; }
    return true;
  }
  if (tabId === null) throw new Error('未接管标签页，先执行 attach');
  if (m.method === 'eval') {
    const r = await chrome.debugger.sendCommand({ tabId }, 'Runtime.evaluate', {
      expression: p.expression, returnByValue: true, awaitPromise: true, userGesture: true
    });
    if (r && r.exceptionDetails) throw new Error(r.exceptionDetails.text + ' ' + ((r.exceptionDetails.exception || {}).description || ''));
    return r && r.result ? r.result.value : null;
  }
  if (m.method === 'send') return await chrome.debugger.sendCommand({ tabId }, p.cdpMethod, p.cdpParams || {});
  throw new Error('unknown method ' + m.method);
}

chrome.runtime.onInstalled.addListener(connect);
chrome.runtime.onStartup.addListener(connect);
chrome.alarms.create('ka', { periodInMinutes: 0.5 });
chrome.alarms.onAlarm.addListener(() => { if (!ws || ws.readyState !== 1) connect(); });
chrome.debugger.onDetach.addListener((src) => { if (src.tabId === tabId) tabId = null; });
connect();
