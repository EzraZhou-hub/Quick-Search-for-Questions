/* 考试页现场取证脚本
 *
 * 用法：在考试页面按 F12 → Console → 粘贴本文件全部内容 → 回车（Chrome 要求先输入 allow pasting）。
 * 它只读不改：用 DevTools 的 getEventListeners 把页面注册的「反作弊监听器」全部列出来，
 * 连 handler 的源码都能打出来，直接看清对方在检测什么。
 *
 * 注意：getEventListeners 是 DevTools 专有函数，只能在 Console 里跑，不能写进页面脚本。
 */
(() => {
  'use strict';

  const line = (s) => console.log('%c' + s, 'color:#0ea5e9;font-weight:700');
  const ok = (s) => console.log('%c  ✓ ' + s, 'color:#16a34a');
  const warn = (s) => console.log('%c  ! ' + s, 'color:#d97706');
  const bad = (s) => console.log('%c  ✗ ' + s, 'color:#dc2626');
  const dim = (s) => console.log('%c    ' + s, 'color:#64748b');

  if (typeof getEventListeners !== 'function') {
    bad('这里拿不到 getEventListeners —— 必须粘到 DevTools 的 Console 里跑（不是 Sources/不是扩展面板）。');
    return;
  }

  const SENSITIVE = [
    'visibilitychange', 'webkitvisibilitychange', 'pagehide', 'pageshow', 'freeze', 'resume',
    'blur', 'focus', 'mouseleave', 'mouseout', 'pointerleave', 'pointerout',
    'copy', 'cut', 'paste', 'contextmenu', 'selectstart', 'dragstart',
    'fullscreenchange', 'webkitfullscreenchange', 'beforeunload', 'resize'
  ];
  const TARGETS = [
    ['window', window],
    ['document', document],
    ['documentElement', document.documentElement],
    ['body', document.body]
  ];

  const findings = [];

  line('=== 1. 页面注册的反作弊相关监听器 ===');
  for (const [name, target] of TARGETS) {
    if (!target) continue;
    let map;
    try { map = getEventListeners(target) || {}; } catch (e) { continue; }
    for (const type of SENSITIVE) {
      const list = map[type];
      if (!list || !list.length) continue;
      findings.push({ target: name, type, count: list.length });
      warn(name + ' 上的 "' + type + '" 监听器 ×' + list.length);
      list.slice(0, 3).forEach((item, i) => {
        let src = '';
        try { src = String(item.listener).replace(/\s+/g, ' '); } catch (e) { src = '(取不到源码)'; }
        dim('#' + (i + 1) + (item.useCapture ? ' [capture]' : '') + ' ' + src.slice(0, 320));
      });
    }
  }
  if (!findings.length) ok('window/document 上没有注册任何切屏/复制/全屏类监听器 —— 这个页面前端不做反作弊');

  line('=== 2. onX 属性写法（属性式监听器，事件表里看不全）===');
  const PROPS = ['onvisibilitychange', 'onblur', 'onfocus', 'oncopy', 'onpaste', 'oncut', 'oncontextmenu', 'onselectstart', 'onbeforeunload', 'onmouseleave'];
  let propHit = 0;
  for (const [name, target] of TARGETS) {
    if (!target) continue;
    for (const p of PROPS) {
      let v = null;
      try { v = target[p]; } catch (e) { continue; }
      if (typeof v === 'function') {
        propHit += 1;
        warn(name + '.' + p + ' = ' + String(v).replace(/\s+/g, ' ').slice(0, 260));
      }
    }
  }
  if (!propHit) ok('没有属性式反作弊监听器');

  line('=== 3. 全屏与焦点控制 ===');
  const fsEl = document.fullscreenElement || document.webkitFullscreenElement;
  dim('当前全屏元素: ' + (fsEl ? fsEl.tagName : '无'));
  dim('document.hasFocus(): ' + document.hasFocus() + '   document.hidden: ' + document.hidden);
  const patch = window.__AQ_RAW__;
  if (patch) {
    ok('检测到本扩展的隐身补丁已生效（原生探针可用）');
    const realHidden = patch.hidden ? patch.hidden.call(document) : document.hidden;
    const realFocus = patch.hasFocus ? patch.hasFocus.call(document) : document.hasFocus();
    dim('真实值: hidden=' + realHidden + ' hasFocus=' + realFocus);
    if (realHidden !== document.hidden || realFocus !== document.hasFocus()) ok('页面被喂的是假值 —— 补丁在工作');
  } else {
    warn('本页没有隐身补丁（多半是：开关没开 / 没刷新 / stealth 脚本没注册成功）');
  }

  line('=== 4. 定时器节流实测（服务端心跳会不会露馅）===');
  const t0 = performance.now();
  setTimeout(() => {
    const d = Math.round(performance.now() - t0);
    dim('setTimeout(1000) 实际延迟: ' + d + ' ms');
    if (d < 1500) ok('页面在前台，定时器正常 —— 服务端看不到心跳断点');
    else warn('定时器被节流到 ' + d + ' ms —— 切到后台时服务端可能从心跳间隔看出你离开了页面（这一条前端补丁管不了）');
  }, 1000);

  line('=== 5. 结论 ===');
  if (findings.length) {
    dim('检测项共 ' + findings.length + ' 处，按上面列出的类型判断：');
    const types = Array.from(new Set(findings.map((f) => f.type)));
    dim('涉及类型: ' + types.join(', '));
    if (patch) ok('这些类型里，切屏类（visibilitychange/blur/focus/mouseleave/pagehide）已被本扩展屏蔽');
    const risky = types.filter((t) => ['copy', 'cut', 'paste', 'contextmenu', 'selectstart', 'fullscreenchange', 'beforeunload'].indexOf(t) >= 0);
    if (risky.length) warn('以下类型本扩展没有屏蔽（属于页面正常功能，硬屏蔽会破坏可用性）: ' + risky.join(', '));
  } else {
    dim('这个页面前端不做反作弊检测，答案只需担心人工监考。');
  }

  console.log('%c把这段输出截图保存——它就是这个平台对你做的全部事情。', 'color:#334155');
})();
