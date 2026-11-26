/* 真·装机验证：把扩展复制一份临时副本，喂上全站权限 + 默认打开隐身，
 * 在 Edge（Chrome 137+ 品牌版禁止 --load-extension）里加载，然后看页面里补丁有没有生效。
 * 用法：node dev/e2e-install.js
 * 验证链路：manifest 合法 → background 真的执行 → registerContentScripts(world:MAIN)
 *           → document_start 注入 → 切屏信号对页面不可见 */
'use strict';

const { spawn } = require('child_process');
const fs = require('fs');
const http = require('http');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const PORT = 9615;
const CDP_PORT = 9557;
const TEMP_EXT = 'D:\\tmp\\ai-souti\\ext-stealth-test';
const PROFILE = 'D:\\tmp\\ai-souti\\profile-install';
const PAGE_URL = 'http://127.0.0.1:' + PORT + '/dev/stealth-selftest.html?aqtest=1';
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

/* 现场挂两套监听器：一套用页面可见的 API，一套用补丁前保存的原生 API。
 * 页面侧计数必须是 0，原生侧必须全中，才算真的屏蔽住了。 */
const PROBE = [
  '(function () {',
  '  var seen = 0; var real = 0;',
  "  document.addEventListener('visibilitychange', function () { seen += 1; });",
  "  window.addEventListener('blur', function () { seen += 10; });",
  "  window.addEventListener('focus', function () { seen += 100; });",
  "  document.addEventListener('mouseleave', function (e) { if (!e.relatedTarget) seen += 1000; });",
  "  __AQ_RAW__.addEventListener.call(document, 'visibilitychange', function () { real += 1; });",
  "  __AQ_RAW__.addEventListener.call(window, 'blur', function () { real += 10; });",
  "  __AQ_RAW__.addEventListener.call(window, 'focus', function () { real += 100; });",
  "  __AQ_RAW__.addEventListener.call(document, 'mouseleave', function (e) { if (!e.relatedTarget) real += 1000; });",
  "  document.dispatchEvent(new Event('visibilitychange'));",
  "  window.dispatchEvent(new Event('blur'));",
  "  window.dispatchEvent(new Event('focus'));",
  "  document.dispatchEvent(new MouseEvent('mouseleave', { relatedTarget: null }));",
  '  return JSON.stringify({ seen: seen, real: real });',
  '})()'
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

  // 测试副本才有的两处改动：预先授权全站 + 安装后自动打开隐身开关
  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'manifest.json'), 'utf8'));
  manifest.host_permissions = Array.from(new Set([].concat(manifest.host_permissions || [], ['*://*/*'])));
  fs.writeFileSync(path.join(TEMP_EXT, 'manifest.json'), JSON.stringify(manifest, null, 2));

  fs.appendFileSync(
    path.join(TEMP_EXT, 'background.js'),
    NL + 'chrome.runtime.onInstalled.addListener(() => { chrome.storage.local.set({ stealth: { enabled: true } }); });' + NL
  );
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
    const page = list.find((t) => t.type === 'page' && (t.url || '').indexOf('stealth-selftest') >= 0);
    check(!!page, 'I1 测试页已打开', page && page.url);
    if (!page) throw new Error('no page');

    const c = connect(page.webSocketDebuggerUrl);
    await c.ready;
    await c.send('Runtime.enable');
    await c.send('Page.enable');

    // 页面是随浏览器一起打开的，那时扩展可能还没装完 —— 刷新一次，让 document_start 注入生效
    await sleep(1200);
    await c.send('Page.reload', { ignoreCache: true });
    await sleep(1800);

    const hasRaw = await evaluate(c, 'Boolean(window.__AQ_RAW__)');
    check(hasRaw === true, 'I2 隐身补丁真的注入到了页面（manifest + background + registerContentScripts 全通）');

    if (hasRaw) {
      const shot = JSON.parse(await evaluate(c, PROBE));
      check(shot.seen === 0 && shot.real === 1111,
        'I3 切屏四件套：页面侧一个都收不到，原生侧全部收到', shot);

      const tab = await c.send('Target.createTarget', { url: 'about:blank' });
      await c.send('Target.activateTarget', { targetId: tab.targetId });
      await sleep(500);
      const truth = JSON.parse(await evaluate(c, [
        'JSON.stringify({',
        '  rawHidden: __AQ_RAW__.hidden.call(document),',
        '  seenHidden: document.hidden,',
        '  rawFocus: __AQ_RAW__.hasFocus.call(document),',
        '  seenFocus: document.hasFocus()',
        '})'
      ].join(NL)));
      check(truth.rawHidden === true && truth.seenHidden === false, 'I4 真切到后台，页面读到的 hidden 仍是 false', truth);
      check(truth.rawFocus === false && truth.seenFocus === true, 'I5 真失焦，hasFocus() 仍返回 true', truth);

      const disguised = JSON.parse(await evaluate(c, [
        'JSON.stringify({',
        '  add: Function.prototype.toString.call(EventTarget.prototype.addEventListener),',
        '  get: Function.prototype.toString.call(Object.getOwnPropertyDescriptor(Document.prototype, "hidden").get)',
        '})'
      ].join(NL)));
      check(disguised.add.indexOf('[native code]') >= 0 && disguised.get.indexOf('[native code]') >= 0,
        'I6 被替换的 API 仍伪装成 native', disguised.add);
      await c.send('Target.closeTarget', { targetId: tab.targetId });
    } else {
      console.log('—— 补丁没注入，后续断言跳过 ——');
    }
  } finally {
    try { browser.kill(); } catch (e) { /* ignore */ }
    server.close();
  }

  console.log(failures ? NL + failures + ' 项未通过' : NL + '全部通过');
  process.exit(failures ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
