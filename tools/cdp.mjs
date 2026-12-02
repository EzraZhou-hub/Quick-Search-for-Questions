// cdp.mjs — 零焦点 CDP 客户端（不切屏 / 不抢前台）
// 用法见 exam.mjs
export const PORT = process.env.CDP_PORT || '9333';

export async function listPages() {
  const r = await fetch('http://127.0.0.1:' + PORT + '/json/list');
  return (await r.json()).filter(t => t.type === 'page');
}

export async function pickPage(match) {
  const pages = await listPages();
  if (!pages.length) throw new Error('没有可用的 page target');
  if (!match) return pages[0];
  const hit = pages.find(p => (p.url || '').includes(match) || (p.title || '').includes(match));
  return hit || pages[0];
}

export class Cdp {
  constructor(ws) { this.ws = ws; this.id = 0; this.pending = new Map(); }
  static async open(wsUrl) {
    const ws = new WebSocket(wsUrl);
    await new Promise((res, rej) => { ws.onopen = res; ws.onerror = e => rej(new Error('ws error')); });
    const c = new Cdp(ws);
    ws.onmessage = ev => {
      let m; try { m = JSON.parse(ev.data); } catch { return; }
      if (m.id && c.pending.has(m.id)) {
        const { res, rej } = c.pending.get(m.id); c.pending.delete(m.id);
        m.error ? rej(new Error(m.error.message)) : res(m.result);
      }
    };
    return c;
  }
  send(method, params = {}) {
    const id = ++this.id;
    return new Promise((res, rej) => {
      this.pending.set(id, { res, rej });
      this.ws.send(JSON.stringify({ id, method, params }));
      setTimeout(() => { if (this.pending.has(id)) { this.pending.delete(id); rej(new Error('timeout ' + method)); } }, 30000);
    });
  }
  // 关键：让页面始终“看起来处于前台/可见”，否则 hasFocus()/visibilityState 会露馅
  async harden() {
    await this.send('Page.enable').catch(() => {});
    await this.send('Runtime.enable').catch(() => {});
    await this.send('Emulation.setFocusEmulationEnabled', { enabled: true }).catch(() => {});
    await this.send('Page.setWebLifecycleState', { state: 'active' }).catch(() => {});
    await this.send('Emulation.setIdleOverride', { isUserActive: true, isScreenUnlocked: true }).catch(() => {});
  }
  async eval(expr) {
    const r = await this.send('Runtime.evaluate', {
      expression: expr, returnByValue: true, awaitPromise: true, userGesture: true,
    });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.text + ' ' + (r.exceptionDetails.exception?.description || ''));
    return r.result?.value;
  }
  async shot(file) {
    const r = await this.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
    const fs = await import('node:fs');
    fs.writeFileSync(file, Buffer.from(r.data, 'base64'));
    return file;
  }
  close() { try { this.ws.close(); } catch {} }
}

export async function connect(match) {
  const t = await pickPage(match);
  const c = await Cdp.open(t.webSocketDebuggerUrl);
  await c.harden();
  return { cdp: c, target: t };
}
