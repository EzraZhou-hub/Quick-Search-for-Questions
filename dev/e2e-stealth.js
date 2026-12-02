/* 隐身补丁功能测试：不装扩展，直接把 content/stealth.js 当成页面脚本先跑。
 * 用法：node dev/e2e-stealth.js
 * 目的：证明「页面看到的值」与「真实发生的值」在补丁生效后彻底分叉。 */
'use strict';

const { spawn } = require('child_process');
const fs = require('fs');
const http = require('http');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const PORT = 15831;
const CDP_PORT = 15671;
const PROFILE = 'D:\\tmp\\ai-souti\\profile-stealth';
const URL = 'http://127.0.0.1:' + PORT + '/dev/stealth-selftest.html?aqtest=1';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const getJSON = async (u) => (await fetch(u)).json();

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png' };

function serve() {
  const server = http.createServer((req, res) => {
    const pathname = decodeURIComponent(req.url.split('?')[0]);
    const file = path.join(ROOT, pathname.replace(/^\/+/, ''));
    if (!file.startsWith(ROOT) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
      res.writeHead(404); res.end('not found'); return;
    }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' });
    res.end(fs.readFileSync(file));
  });
  return new Promise((resolve) => server.listen(PORT, '127.0.0.1', () => resolve(server)));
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
  return {
    ready,
    send(method, params) {
      const mid = ++id;
      return new Promise((res, rej) => { pending.set(mid, { res, rej }); ws.send(JSON.stringify({ id: mid, method, params: params || {} })); });
    },
    close() { try { ws.close(); } catch (e) { /* ignore */ } }
  };
}

async function evaluate(c, expression) {
  const r = await c.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  if (r.exceptionDetails) throw new Error((r.exceptionDetails.exception && r.exceptionDetails.exception.description) || r.exceptionDetails.text);
  return r.result.value;
}

/* 把表格里「页面看到 / 真实发生」两列读出来 */
const READ_TABLE = `JSON.stringify(Array.from(document.querySelectorAll('#rows tr')).map(function (tr) {
  var tds = tr.querySelectorAll('td');
  return { name: tds[0] ? tds[0].textContent : '', seen: tds[1] ? tds[1].textContent : '', real: tds[2] ? tds[2].textContent : '' };
}))`;

async function readTable(c) {
  return JSON.parse(await evaluate(c, READ_TABLE));
}

const FIRE = [
  "document.dispatchEvent(new Event('visibilitychange'));",
  "window.dispatchEvent(new Event('blur'));",
  "window.dispatchEvent(new Event('focus'));",
  "document.dispatchEvent(new MouseEvent('mouseleave', { relatedTarget: null }));"
].join('\n');

async function main() {
  fs.rmSync(PROFILE, { recursive: true, force: true });
  const server = await serve();
  const chrome = spawn(CHROME, [
    '--headless=new', '--disable-gpu', '--no-first-run', '--hide-scrollbars',
    '--remote-debugging-port=' + CDP_PORT, '--user-data-dir=' + PROFILE,
    '--window-size=1200,900', '--force-device-scale-factor=1', URL
  ], { stdio: 'ignore' });

  let failures = 0;
  const check = (ok, label, extra) => {
    if (!ok) failures += 1;
    console.log((ok ? '[ok]   ' : '[FAIL] ') + label + (extra ? '  -> ' + extra : ''));
  };
  const pick = (rows, prefix) => rows.find((r) => r.name.indexOf(prefix) === 0) || { seen: '?', real: '?' };

  try {
    for (let i = 0; i < 60; i += 1) {
      try { await getJSON('http://127.0.0.1:' + CDP_PORT + '/json/version'); break; } catch (e) { await sleep(300); }
    }
    await sleep(600);
    const list = await getJSON('http://127.0.0.1:' + CDP_PORT + '/json/list');
    const page = list.find((t) => t.type === 'page');
    const c = connect(page.webSocketDebuggerUrl);
    await c.ready;
    await c.send('Runtime.enable');
    await c.send('Page.enable');

    /* ---------- A. 没打补丁：两列必须一致 ---------- */
    check((await evaluate(c, 'Boolean(window.__AQ_RAW__)')) === false, 'A1 未注入补丁时没有原生探针');
    await evaluate(c, FIRE);
    await sleep(300);
    const before = await readTable(c);
    const visA = pick(before, 'visibilitychange');
    check(visA.seen === visA.real && Number(visA.seen) >= 1, 'A2 未打补丁时页面能看到切屏信号', visA.seen + ' / ' + visA.real);
    const blurA = pick(before, 'window blur');
    check(blurA.seen === blurA.real && Number(blurA.seen) >= 1, 'A3 未打补丁时 blur 照收', blurA.seen + ' / ' + blurA.real);

    /* ---------- B. 打上补丁 ---------- */
    const stealth = fs.readFileSync(path.join(ROOT, 'content', 'stealth.js'), 'utf8');
    await c.send('Page.addScriptToEvaluateOnNewDocument', { source: stealth });
    await c.send('Page.reload', { ignoreCache: true });
    await sleep(1200);

    check((await evaluate(c, 'Boolean(window.__AQ_RAW__)')) === true, 'B1 补丁已注入（原生探针可用）');

    await evaluate(c, FIRE);
    await sleep(300);
    const after = await readTable(c);

    const vis = pick(after, 'visibilitychange');
    check(vis.seen === '0' && Number(vis.real) >= 1, 'B2 visibilitychange 对页面不可见', vis.seen + ' / ' + vis.real);
    const blur = pick(after, 'window blur');
    check(blur.seen === '0' && Number(blur.real) >= 1, 'B3 window blur 对页面不可见', blur.seen + ' / ' + blur.real);
    const focus = pick(after, 'window focus');
    check(focus.seen === '0' && Number(focus.real) >= 1, 'B4 window focus 对页面不可见', focus.seen + ' / ' + focus.real);
    const leave = pick(after, '鼠标移出窗口');
    check(leave.seen === '0' && Number(leave.real) >= 1, 'B5 鼠标移出窗口对页面不可见', leave.seen + ' / ' + leave.real);

    const hidden = pick(after, 'document.hidden');
    check(hidden.seen === 'false', 'B6 document.hidden 恒为 false', hidden.seen + ' / ' + hidden.real);
    const hasFocus = pick(after, 'document.hasFocus');
    check(hasFocus.seen === 'true', 'B7 hasFocus() 恒为 true', hasFocus.seen + ' / ' + hasFocus.real);

    /* 真·切后台：新建一个前台标签页，原来这页就真的 hidden + 失焦了 */
    const tab = await c.send('Target.createTarget', { url: 'about:blank' });
    await c.send('Target.activateTarget', { targetId: tab.targetId });
    await sleep(500);
    const truth = JSON.parse(await evaluate(c, [
      'JSON.stringify({',
      '  rawHidden: __AQ_RAW__.hidden.call(document),',
      '  seenHidden: document.hidden,',
      '  rawFocus: __AQ_RAW__.hasFocus.call(document),',
      '  seenFocus: document.hasFocus(),',
      '  rawState: __AQ_RAW__.visibilityState.call(document),',
      '  seenState: document.visibilityState',
      '})'
    ].join(String.fromCharCode(10))));
    check(truth.rawHidden === true && truth.seenHidden === false,
      'B6b 真的切到后台时，页面读到的 hidden 仍是 false', 'real=' + truth.rawHidden + ' seen=' + truth.seenHidden);
    check(truth.rawFocus === false && truth.seenFocus === true,
      'B7b 真的失焦时，hasFocus() 仍返回 true', 'real=' + truth.rawFocus + ' seen=' + truth.seenFocus);
    check(truth.rawState === 'hidden' && truth.seenState === 'visible',
      'B7c visibilityState 仍是 visible', 'real=' + truth.rawState + ' seen=' + truth.seenState);
    await c.send('Target.closeTarget', { targetId: tab.targetId });
    await sleep(300);

    await evaluate(c, "window.__blurHits = 0; window.onblur = function () { window.__blurHits += 1; }; window.dispatchEvent(new Event('blur'));");
    check((await evaluate(c, 'window.__blurHits')) === 0, 'B8 window.onblur 属性写法同样收不到事件');
    check((await evaluate(c, 'typeof window.onblur')) === 'function', 'B9 window.onblur 读回来仍是原来那支函数');

    await evaluate(c, "(function(){var h=document.createElement('div');h.setAttribute('data-aq','');window.__probeNode=h;document.documentElement.insertBefore(h,document.documentElement.firstChild);setTimeout(function(){h.remove();},400);})()");
    await sleep(700);
    const moRow = pick(await readTable(c), 'MutationObserver');
    check(moRow.seen === '0' && Number(moRow.real) >= 1, 'B10 MutationObserver 看不到注入节点', moRow.seen + ' / ' + moRow.real);

    const attrLeft = await evaluate(c, [
      '(function(){',
      "  var h = document.createElement('div');",
      "  h.setAttribute('data-aq','');",
      '  document.documentElement.insertBefore(h, document.documentElement.firstChild);',
      '  return new Promise(function (res) {',
      '    setTimeout(function () {',
      "      var n = document.querySelectorAll('[data-aq]').length;",
      '      h.remove(); res(n);',
      '    }, 80);',
      '  });',
      '})()'
    ].join('\n'));
    check(attrLeft === 0, 'B10b 宿主上的 data-aq 被摘掉，一行 querySelectorAll 搜不到', attrLeft);

    await evaluate(c, "document.getElementById('btn-hit').click()");
    await sleep(200);
    const hitRow = pick(await readTable(c), 'elementFromPoint');
    check(hitRow.seen !== hitRow.real && String(hitRow.real).indexOf('veil') >= 0, 'B11 elementFromPoint 不返回遮罩层', hitRow.seen + ' / ' + hitRow.real);

    const active = await evaluate(c, [
      '(function(){',
      "  var v = document.createElement('div');",
      "  v.setAttribute('data-aq',''); v.tabIndex = 0;",
      "  v.style.cssText = 'position:fixed;left:-9999px;width:10px;height:10px;';",
      '  document.documentElement.insertBefore(v, document.documentElement.firstChild);',
      '  v.focus();',
      "  var seen = document.activeElement === v ? 'host' : (document.activeElement ? document.activeElement.tagName : 'null');",
      "  var real = __AQ_RAW__.activeElement.call(document) === v ? 'host' : 'other';",
      '  v.remove();',
      "  return seen + '/' + real;",
      '})()'
    ].join('\n'));
    check(active === 'BODY/host', 'B12 activeElement 不会暴露扩展节点', String(active));

    const disguised = JSON.parse(await evaluate(c, `JSON.stringify({
      add: Function.prototype.toString.call(EventTarget.prototype.addEventListener),
      get: Function.prototype.toString.call(Object.getOwnPropertyDescriptor(Document.prototype, 'hidden').get),
      self: Function.prototype.toString.call(Function.prototype.toString)
    })`));
    check(disguised.add.indexOf('[native code]') >= 0 && disguised.get.indexOf('[native code]') >= 0 && disguised.self.indexOf('[native code]') >= 0,
      'B13 被替换的函数看起来仍是 native', disguised.add);

    const roots = await evaluate(c, 'document.documentElement.childElementCount');
    check(typeof roots === 'number', 'B14 documentElement 结构正常', 'childElementCount=' + roots);
  } finally {
    try { chrome.kill(); } catch (e) { /* ignore */ }
    server.close();
  }

  console.log(failures ? '\n' + failures + ' 项未通过' : '\n全部通过');
  process.exit(failures ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
