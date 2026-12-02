/* 真·装机验证 #2：隐身就绪检查（AI_SOUTI_STEALTH_ENSURE）
 *
 * 场景：页面在「隐身模式」打开之前就已经加载完 —— 注册式 document_start 补丁赶不上。
 * 期望：ensure 能发现没补丁、就地补一针（late patch），并如实报告。
 * 同时验证 late patch 的边界：补丁前注册的监听器吞不掉，补丁后的能吞。
 *
 * 用法：node dev/e2e-ensure.js
 */
'use strict';

const { spawn } = require('child_process');
const fs = require('fs');
const http = require('http');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const PORT = 15817;
const CDP_PORT = 15661;
const TEMP_EXT = 'D:\\tmp\\ai-souti\\ext-ensure-test';
const PROFILE = 'D:\\tmp\\ai-souti\\profile-ensure';
const PAGE_URL = 'http://127.0.0.1:' + PORT + '/dev/ensure-test.html';
const NL = String.fromCharCode(10);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const getJSON = async (u) => (await fetch(u)).json();
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png' };

function serve() {
  const server = http.createServer((req, res) => {
    const p = decodeURIComponent(req.url.split('?')[0]);
    const file = path.join(ROOT, p.replace(/^\/+/, ''));
    if (!file.startsWith(ROOT) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); res.end('nf'); return; }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' });
    res.end(fs.readFileSync(file));
  });
  return new Promise((r) => server.listen(PORT, '127.0.0.1', () => r(server)));
}

function connect(url) {
  const ws = new WebSocket(url);
  let id = 0;
  const pending = new Map();
  const ready = new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) {
      const p = pending.get(m.id); pending.delete(m.id);
      m.error ? p.rej(new Error(JSON.stringify(m.error))) : p.res(m.result);
    }
  };
  return { ready, send(method, params) { const mid = ++id; return new Promise((res, rej) => { pending.set(mid, { res, rej }); ws.send(JSON.stringify({ id: mid, method, params: params || {} })); }); } };
}

async function evaluate(c, expression) {
  const r = await c.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  if (r.exceptionDetails) throw new Error((r.exceptionDetails.exception && r.exceptionDetails.exception.description) || r.exceptionDetails.text);
  return r.result.value;
}

const BRIDGE = [
  "(function () {",
  "  window.addEventListener('message', async function (e) {",
  "    if (!e.data || typeof e.data !== 'object') return;",
  "    if (e.data.__ensure) {",
  "      var r;",
  "      try { r = await chrome.runtime.sendMessage({ type: 'AI_SOUTI_STEALTH_ENSURE' }); }",
  "      catch (err) { r = { ok: false, error: String((err && err.message) || err) }; }",
  "      window.postMessage({ __ensureResult: r }, '*');",
  "    }",
  "  });",
  '})();'
].join(NL);

function stage() {
  fs.rmSync(TEMP_EXT, { recursive: true, force: true });
  fs.mkdirSync(TEMP_EXT, { recursive: true });
  for (const name of ['manifest.json', 'background.js', 'options.html', 'options.css', 'options.js']) {
    fs.copyFileSync(path.join(ROOT, name), path.join(TEMP_EXT, name));
  }
  for (const dir of ['content', 'icons']) {
    fs.cpSync(path.join(ROOT, dir), path.join(TEMP_EXT, dir), { recursive: true });
  }
  fs.writeFileSync(path.join(TEMP_EXT, 'test-bridge.js'), BRIDGE);

  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'manifest.json'), 'utf8'));
  manifest.host_permissions = Array.from(new Set([].concat(manifest.host_permissions || [], ['*://*/*'])));
  manifest.content_scripts = [
    { matches: ['http://127.0.0.1:' + PORT + '/*'], js: ['test-bridge.js'], run_at: 'document_start', all_frames: false }
  ];
  fs.writeFileSync(path.join(TEMP_EXT, 'manifest.json'), JSON.stringify(manifest, null, 2));

  // 刻意不打开隐身开关：模拟「页面先加载、隐身后开」
}

async function main() {
  stage();
  fs.rmSync(PROFILE, { recursive: true, force: true });
  const server = await serve();
  const browser = spawn(EDGE, [
    '--disable-gpu', '--no-first-run', '--window-position=-2400,0',
    '--remote-debugging-port=' + CDP_PORT,
    '--user-data-dir=' + PROFILE,
    '--load-extension=' + TEMP_EXT,
    '--disable-extensions-except=' + TEMP_EXT,
    PAGE_URL
  ], { stdio: 'ignore' });

  let failures = 0;
  const check = (ok, label, extra) => {
    if (!ok) failures += 1;
    console.log((ok ? '[ok]   ' : '[FAIL] ') + label + (extra !== undefined ? '  -> ' + JSON.stringify(extra) : ''));
  };

  try {
    for (let i = 0; i < 60; i += 1) {
      try { await getJSON('http://127.0.0.1:' + CDP_PORT + '/json/version'); break; } catch (e) { await sleep(300); }
    }
    await sleep(2500);

    const list = await getJSON('http://127.0.0.1:' + CDP_PORT + '/json/list');
    const page = list.find((t) => t.type === 'page' && (t.url || '').indexOf('ensure-test') >= 0);
    check(!!page, 'E1 测试页已打开', page && page.url);
    if (!page) throw new Error('no page');

    const c = connect(page.webSocketDebuggerUrl);
    await c.ready;
    await c.send('Runtime.enable');
    await c.send('Page.enable');
    await sleep(1200);

    const before = await evaluate(c, 'Boolean(Object.prototype.hasOwnProperty.call(window, Symbol.for("aq.stealth.v1")))');
    check(before === false, 'E2 初始状态：页面没有补丁（隐身开关没开）', before);

    const ensured = await evaluate(c, 'window.askEnsure()');
    check(ensured && ensured.ok === true, 'E3 ensure 返回就绪', ensured);
    check(ensured && ensured.latePatched > 0, 'E4 识别为「晚补」并就地补了一针', assuredExtra(ensured));
    check(ensured && ensured.frames && ensured.frames.every((f) => f.patched), 'E5 所有 frame 都打上了补丁', ensured && ensured.frames);

    const after = await evaluate(c, 'Boolean(Object.prototype.hasOwnProperty.call(window, Symbol.for("aq.stealth.v1")))');
    check(after === true, 'E6 主世界确实能探到补丁标记', after);

    await evaluate(c, 'window.registerLate()');
    const shot = await evaluate(c, [
      'document.dispatchEvent(new Event("visibilitychange"));',
      'window.dispatchEvent(new Event("blur"));',
      'JSON.stringify({ pre: window.__pre, post: window.__post, hidden: document.hidden, focus: document.hasFocus() })'
    ].join(NL));
    const probe = JSON.parse(shot);
    check(probe.post.vis === 0 && probe.post.blur === 0, 'E7 补丁后注册的监听器全部收不到事件', probe.post);
    check(probe.pre.vis > 0 || probe.pre.blur > 0, 'E8 补丁前注册的监听器仍会触发（late patch 的边界，如实暴露）', probe.pre);
    check(probe.hidden === false && probe.focus === true, 'E9 查询类 API 已被接管', probe);
  } finally {
    try { browser.kill(); } catch (e) { /* ignore */ }
    server.close();
  }

  console.log(failures ? NL + failures + ' 项未通过' : NL + '全部通过');
  process.exit(failures ? 1 : 0);
}

function assuredExtra(x) {
  if (!x) return x;
  return { latePatched: x.latePatched, total: x.total, unpatched: x.unpatched, registered: x.registered, granted: x.granted };
}

main().catch((e) => { console.error(e); process.exit(1); });
