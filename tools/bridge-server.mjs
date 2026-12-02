// bridge-server.mjs — 本地桥：扩展(WS 9444) <-> 命令行(HTTP 9445)
import http from 'node:http';
import { createWsServer } from './ws-server.mjs';

let ext = null;
let seq = 0;
const waits = new Map();

createWsServer({
  port: 9444,
  onConnection(conn) {
    if (ext && ext !== conn) { try { ext.close(); } catch {} }
    ext = conn;
    console.error('[bridge] 扩展已连接');
    conn.on('message', (txt) => {
      let m; try { m = JSON.parse(txt); } catch { return; }
      if (m.type === 'pong') return;
      if (m.id && waits.has(m.id)) {
        const w = waits.get(m.id); waits.delete(m.id);
        m.ok ? w.res(m.result) : w.rej(new Error(m.error || 'ext error'));
      }
    });
    conn.on('close', () => { if (ext === conn) { ext = null; console.error('[bridge] 扩展断开'); } });
  }
});

function call(method, params, timeout = 40000) {
  return new Promise((res, rej) => {
    if (!ext) return rej(new Error('扩展未连接，请在 chrome://extensions 加载 ext 目录'));
    const id = ++seq;
    waits.set(id, { res, rej });
    ext.send(JSON.stringify({ id, type: 'cmd', method, params }));
    setTimeout(() => { if (waits.has(id)) { waits.delete(id); rej(new Error('timeout ' + method)); } }, timeout);
  });
}

http.createServer(async (req, res) => {
  const send = (code, obj) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(obj)); };
  if (req.url === '/health') return send(200, { ext: !!ext });
  if (req.url !== '/cmd' || req.method !== 'POST') return send(404, { error: 'not found' });
  let body = '';
  for await (const c of req) body += c;
  try {
    const { method, params } = JSON.parse(body || '{}');
    send(200, { ok: true, result: await call(method, params) });
  } catch (e) { send(200, { ok: false, error: String(e.message || e) }); }
}).listen(9445, '127.0.0.1', () => console.error('[bridge] HTTP 9445 ready'));
