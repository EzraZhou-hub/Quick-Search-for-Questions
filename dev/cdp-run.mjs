// dev/cdp-run.mjs — 用 CDP 跑一个本地页面，等它自己把结果写到 window.__result
// 不需要 playwright，只依赖 node 22 自带的 WebSocket。
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const CHROME = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';

function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

async function waitJson(port, ms) {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    try {
      const r = await fetch('http://127.0.0.1:' + port + '/json/list');
      const list = (await r.json()).filter((t) => t.type === 'page');
      if (list.length) return list;
    } catch (e) { /* 还没起来 */ }
    await sleep(150);
  }
  throw new Error('CDP 端口没起来: ' + port);
}

export async function runPage({ url, waitTitle = 'DONE', timeout = 180000, port, keep = false }) {
  const p = port || 9500 + Math.floor(Math.random() * 400);
  const dir = mkdtempSync(join(tmpdir(), 'aq-'));
  const child = spawn(CHROME, [
    '--headless=new',
    '--disable-gpu',
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-extensions',
    '--allow-file-access-from-files',
    '--remote-debugging-port=' + p,
    '--user-data-dir=' + dir,
    url
  ], { stdio: 'ignore', windowsHide: true });

  const logs = [];
  let ws;
  try {
    const list = await waitJson(p, 20000);
    const target = list.find((t) => (t.url || '').includes(url.split('/').pop())) || list[0];
    ws = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((res, rej) => { ws.onopen = res; ws.onerror = () => rej(new Error('ws fail')); });

    let id = 0;
    const pending = new Map();
    ws.onmessage = (ev) => {
      let m;
      try { m = JSON.parse(ev.data); } catch (e) { return; }
      if (m.id && pending.has(m.id)) {
        const { res, rej } = pending.get(m.id);
        pending.delete(m.id);
        if (m.error) rej(new Error(m.error.message));
        else res(m.result);
        return;
      }
      if (m.method === 'Runtime.exceptionThrown') {
        const d = m.params.exceptionDetails;
        logs.push('PAGEERROR: ' + (d.exception && d.exception.description ? d.exception.description : d.text));
      }
      if (m.method === 'Runtime.consoleAPICalled' && (m.params.type === 'error' || m.params.type === 'warning')) {
        logs.push(m.params.type + ': ' + m.params.args.map((a) => a.value != null ? a.value : a.description || '').join(' '));
      }
    };
    const send = (method, params) => new Promise((res, rej) => {
      const mid = ++id;
      pending.set(mid, { res, rej });
      ws.send(JSON.stringify({ id: mid, method, params: params || {} }));
      setTimeout(() => { if (pending.has(mid)) { pending.delete(mid); rej(new Error('timeout ' + method)); } }, 30000);
    });
    const evalJs = async (expr) => {
      const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true, userGesture: true });
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.text + ' ' + (r.exceptionDetails.exception && r.exceptionDetails.exception.description || ''));
      return r.result ? r.result.value : undefined;
    };

    await send('Runtime.enable').catch(() => {});
    await send('Page.enable').catch(() => {});

    const until = Date.now() + timeout;
    while (Date.now() < until) {
      const t = await evalJs('document.title').catch(() => '');
      if (t === waitTitle) break;
      await sleep(200);
    }
    const title = await evalJs('document.title').catch(() => '');
    const result = await evalJs('JSON.stringify(window.__result || null)').catch(() => 'null');
    return { ok: title === waitTitle, title, result: JSON.parse(result || 'null'), logs };
  } finally {
    try { ws && ws.close(); } catch (e) { /* ignore */ }
    try { child.kill(); } catch (e) { /* ignore */ }
    if (!keep) { try { rmSync(dir, { recursive: true, force: true }); } catch (e) { /* ignore */ } }
  }
}

export { sleep };
