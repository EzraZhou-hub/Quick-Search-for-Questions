/* AI 搜题助手 · 隐身补丁（MAIN world / document_start / 所有 frame）
 *
 * 由 background 在「隐身模式」开启后通过 chrome.scripting.registerContentScripts
 * 以 world: 'MAIN' 注入，执行时机早于页面自身的任何脚本。
 *
 * 目标：让页面「看不见」下面这些信号
 *   1. 切屏：visibilitychange / webkitvisibilitychange / blur / focus / pagehide / pageshow
 *   2. 鼠标离开窗口：document|window 上的 mouseleave / mouseout / pointerleave / pointerout（relatedTarget 为空时）
 *   3. 状态：document.hidden / visibilityState / hasFocus() / activeElement
 *   4. 注入痕迹：MutationObserver 里新增/删除的扩展节点、elementFromPoint 命中扩展遮罩
 *
 * 所有被替换的函数都做了 toString 伪装（看起来仍是 native code）。
 * 页面若用 Object.getOwnPropertyDescriptor 检查，拿到的 getter 也是伪装过的。
 */
(function () {
  'use strict';

  const HOST_ATTR = 'data-aq';       // 与 content/overlay.js 共用的宿主标记
  const DEBUG = /[?&]aqtest=1/.test(location.search);

  // 单次注入守卫：用 Symbol key，避免在 window 上留下可枚举字段
  const SEEN = Symbol.for('aq.stealth.v1');
  if (Object.prototype.hasOwnProperty.call(window, SEEN)) return;
  try {
    Object.defineProperty(window, SEEN, { value: 1, enumerable: false, configurable: false, writable: false });
  } catch (e) {
    return;
  }

  const win = window;
  const doc = document;

  let rawActiveGetter = null;   // 自测钩子要用真正原生的 getter
  let rawObserverCtor = null;
  let rawElementFromPoint = null;
  let rawHiddenGetter = null;
  let rawStateGetter = null;
  let rawFullscreenGetter = null;

  /* ---------------- 基础工具 ---------------- */

  const rawToString = Function.prototype.toString;
  const stamped = new WeakSet();

  function stamp(fn) {
    try { stamped.add(fn); } catch (e) { /* ignore */ }
    return fn;
  }

  /** 已经认领的扩展节点：属性会被摘掉，靠这张表继续认得出来 */
  const ours = new WeakSet();

  /**
   * 认领：把宿主上的 data-aq 摘掉并记进 WeakSet。
   * 摘属性的原因很直接 —— 页面一行 `document.querySelectorAll('[data-aq]')`
   * 就能把插件点出来；摘掉之后节点就是一个没有任何特征的空 div。
   */
  function adopt(node) {
    if (!node || node.nodeType !== 1) return false;
    try {
      if (node.hasAttribute && node.hasAttribute(HOST_ATTR)) {
        ours.add(node);
        node.removeAttribute(HOST_ATTR);
        return true;
      }
    } catch (e) { /* ignore */ }
    return false;
  }

  function isOurs(node) {
    if (!node || node.nodeType !== 1) return false;
    try {
      let n = node;
      while (n && n.nodeType === 1) {
        if (ours.has(n)) return true;
        if (n.hasAttribute && n.hasAttribute(HOST_ATTR)) { ours.add(n); n.removeAttribute(HOST_ATTR); return true; }
        n = n.parentNode;
      }
      // 面板在 closed shadow 里：拿到 shadowRoot 的 host 再认一次
      const root = node.getRootNode ? node.getRootNode() : null;
      if (root && root.host) return isOurs(root.host);
      return false;
    } catch (e) {
      return false;
    }
  }

  function isDocOrWin(target) {
    return target === win || target === doc || target === doc.documentElement || target === doc.body;
  }

  /* ---------------- 1. 事件屏蔽 ---------------- */

  const rawAdd = EventTarget.prototype.addEventListener;
  const rawRemove = EventTarget.prototype.removeEventListener;

  // listener -> target -> type -> wrapper
  const guards = new WeakMap();

  function remember(listener, target, type, wrapper) {
    let byTarget = guards.get(listener);
    if (!byTarget) { byTarget = new WeakMap(); guards.set(listener, byTarget); }
    let byType = byTarget.get(target);
    if (!byType) { byType = new Map(); byTarget.set(target, byType); }
    byType.set(type, wrapper);
  }

  function recall(listener, target, type) {
    const byTarget = guards.get(listener);
    if (!byTarget) return null;
    const byType = byTarget.get(target);
    if (!byType) return null;
    return byType.get(type) || null;
  }

  const EXIT_TYPES = { mouseleave: 1, mouseout: 1, pointerleave: 1, pointerout: 1 };

  try {
    rawFullscreenGetter = Object.getOwnPropertyDescriptor(Document.prototype, 'fullscreenElement').get;
  } catch (e) { /* ignore */ }

  /**
   * 真实失焦发生的时间点。窗口一失焦，当前聚焦元素会收到一次冒泡的 focusout，
   * 检测脚本只要在 document 上监听 focusout 就能绕开 blur/focus 的屏蔽。
   * 所以这里自己记一笔（用原生 addEventListener，页面看不见），
   * 只在这之后的 600ms 内吞掉 focusout/focusin —— 页内正常换焦点照常放行。
   */
  let realBlurAt = 0;

  function needsGuard(type, target) {
    if (type === 'visibilitychange' || type === 'webkitvisibilitychange') return true;
    if (type === 'pagehide' || type === 'pageshow' || type === 'freeze' || type === 'resume') return true;
    if (type === 'fullscreenchange' || type === 'webkitfullscreenchange') return true;
    if (type === 'blur' || type === 'focus') return isDocOrWin(target);
    // 窗口失焦时，当前聚焦的元素还会收到一次冒泡的 focusout；不少检测就靠这个绕开 blur
    if (type === 'focusout' || type === 'focusin') return isDocOrWin(target);
    if (EXIT_TYPES[type]) return isDocOrWin(target);
    return false;
  }

  function makeWrapper(type, listener) {
    const invoke = function (self, event) {
      if (typeof listener === 'function') return listener.call(self, event);
      if (listener && typeof listener.handleEvent === 'function') return listener.handleEvent(event);
      return undefined;
    };
    const exitLike = !!EXIT_TYPES[type];

    const focusExitLike = (type === 'focusout' || type === 'focusin');
    const fsLike = (type === 'fullscreenchange' || type === 'webkitfullscreenchange');

    return function (event) {
      // 退出全屏：照吞。进入全屏：放行，页面自己的按钮状态才不会坏
      if (fsLike) {
        let cur = null;
        try { cur = rawFullscreenGetter ? rawFullscreenGetter.call(doc) : null; } catch (e) { cur = null; }
        if (cur) return invoke(this, event);
        return undefined;
      }
      // 鼠标在页面内部移动（relatedTarget 非空）时照常放行，只吞掉「移出窗口」
      if (exitLike && event && event.relatedTarget) return invoke(this, event);
      // 只有在"真失焦刚发生"的窗口期内才吞；平时页内换焦点必须放行，
      // 否则表单校验、下拉收合这类正常逻辑会坏掉
      if (focusExitLike) {
        if (Date.now() - realBlurAt < 600) return undefined;
        return invoke(this, event);
      }
      return undefined;
    };
  }

  /**
   * 浏览器自己会因为 Permissions Policy 拒绝的事件：
   * 现在的 Chrome 里 unload 就是其中之一（"Permissions policy violation: unload is not allowed"）。
   * 原生调用会照常拒绝、但会打一条 violation —— 而这条日志的调用栈最内层是原生、
   * 下一层是我们的包装函数，于是告警被算到 stealth.js 头上，看着像扩展的 bug。
   * 既然注册本来就无效，直接不转发：行为等价，日志也不再误伤。
   */
  const POLICY_TYPES = { unload: 1 };

  /**
   * 只在这一类事件"确实被策略禁止"时才跳过。
   * document.featurePolicy.allowsFeature('unload') 能直接问出来：
   *   普通页面 → true（照常注册，页面自己的 unload 不受影响）
   *   设了 Permissions-Policy: unload=() 的站点（deepseek 就是）→ false（注册本就无效）
   */
  function policyBlocks(type) {
    if (!POLICY_TYPES[type]) return false;
    try {
      const fp = document.featurePolicy;
      if (fp && typeof fp.allowsFeature === 'function') return fp.allowsFeature(type) === false;
    } catch (e) { /* ignore */ }
    return false;
  }

  EventTarget.prototype.addEventListener = stamp(function addEventListener(type, listener, options) {
    if (policyBlocks(type)) return undefined;
    try {
      if (listener && needsGuard(type, this)) {
        const cached = recall(listener, this, type);
        if (cached) return rawAdd.call(this, type, cached, options);
        const wrapper = makeWrapper(type, listener);
        remember(listener, this, type, wrapper);
        return rawAdd.call(this, type, wrapper, options);
      }
    } catch (e) { /* 出错就按原逻辑走 */ }
    return rawAdd.call(this, type, listener, options);
  });

  EventTarget.prototype.removeEventListener = stamp(function removeEventListener(type, listener, options) {
    try {
      const cached = recall(listener, this, type);
      if (cached) return rawRemove.call(this, type, cached, options);
    } catch (e) { /* ignore */ }
    return rawRemove.call(this, type, listener, options);
  });

  // 内部记录：真实 blur / 真实隐藏。用 rawAdd 绕开自己的包装，页面看不到这两个监听器
  try {
    rawAdd.call(win, 'blur', function () { realBlurAt = Date.now(); }, true);
    rawAdd.call(doc, 'visibilitychange', function () {
      if (rawHiddenGetter && rawHiddenGetter.call(doc)) realBlurAt = Date.now();
    }, true);
  } catch (e) { /* ignore */ }

  /* ---------------- 2. onX 属性槽位 ---------------- */

  const slots = new WeakMap();

  function guardSlot(target, prop) {
    try {
      const d = Object.getOwnPropertyDescriptor(target, prop);
      if (d && d.configurable === false) return;
      Object.defineProperty(target, prop, {
        configurable: true,
        enumerable: d ? !!d.enumerable : true,
        get: stamp(function () { return (slots.get(this) || {})[prop] || null; }),
        set: stamp(function (value) {
          const bag = slots.get(this) || {};
          bag[prop] = value;
          slots.set(this, bag);
          // 不注册真实处理器：页面拿得到引用，收不到事件
        })
      });
    } catch (e) { /* ignore */ }
  }

  // 注意：window 上的 onblur / onfocus 是 window 自己的属性（不是 Window.prototype 上的），
  // 改 prototype 会被实例字段遮住，所以直接改实例。
  ['onblur', 'onfocus', 'onpagehide', 'onpageshow'].forEach((p) => guardSlot(win, p));
  ['onvisibilitychange', 'onwebkitvisibilitychange', 'onmouseleave', 'onmouseout',
   'onfocusin', 'onfocusout', 'onfullscreenchange', 'onwebkitfullscreenchange',
   'onfreeze', 'onresume'].forEach((p) => guardSlot(doc, p));
  ['onfocusin', 'onfocusout'].forEach((p) => guardSlot(win, p));

  /* ---------------- 3. 状态伪造 ---------------- */

  function fakeGetter(proto, prop, getter) {
    try {
      const d = Object.getOwnPropertyDescriptor(proto, prop);
      if (d && !d.configurable) return;
      Object.defineProperty(proto, prop, {
        configurable: true,
        enumerable: d ? !!d.enumerable : true,
        get: stamp(getter)
      });
    } catch (e) { /* ignore */ }
  }

  try {
    rawHiddenGetter = Object.getOwnPropertyDescriptor(Document.prototype, 'hidden').get;
    rawStateGetter = Object.getOwnPropertyDescriptor(Document.prototype, 'visibilityState').get;
  } catch (e) { /* ignore */ }

  fakeGetter(Document.prototype, 'hidden', function () { return false; });
  fakeGetter(Document.prototype, 'visibilityState', function () { return 'visible'; });
  fakeGetter(Document.prototype, 'webkitHidden', function () { return false; });
  fakeGetter(Document.prototype, 'webkitVisibilityState', function () { return 'visible'; });

  const rawHasFocus = Document.prototype.hasFocus;
  Document.prototype.hasFocus = stamp(function hasFocus() { return true; });

  try {
    const rawActive = Object.getOwnPropertyDescriptor(Document.prototype, 'activeElement').get;
    rawActiveGetter = rawActive;
    fakeGetter(Document.prototype, 'activeElement', function () {
      const el = rawActive.call(this);
      if (isOurs(el)) return this.body || this.documentElement;
      return el;
    });
  } catch (e) { /* ignore */ }

  /* ---------------- 3.1 屏幕数量伪造 ---------------- */

  // 副屏/虚拟屏方案要防一手：新版 Chrome 有 screen.isExtended 和 getScreenDetails()，
  // 平台可以拿它判断「考生是不是接了第二块屏」。这里统一报成单屏。
  try {
    const screenProto = Object.getPrototypeOf(window.screen) || Screen.prototype;
    fakeGetter(screenProto, 'isExtended', function () { return false; });
  } catch (e) { /* ignore */ }

  try {
    if (typeof window.getScreenDetails === 'function') {
      window.getScreenDetails = stamp(function getScreenDetails() {
        return Promise.resolve({ screens: [window.screen], currentScreen: window.screen });
      });
    }
  } catch (e) { /* ignore */ }

  /* ---------------- 3.3 全屏状态伪造 ----------------
   * 很多考试系统强制全屏，再监听 fullscreenchange 判断「考生是不是按 Esc 退出了」。
   * 退出后 document.fullscreenElement 变成 null，这是最直接的证据。
   * 这里：一旦进过全屏，之后读到的永远不是 null（看起来还在全屏）。
   */
  try {
    if (rawFullscreenGetter) {
      let everFull = false;
      rawAdd.call(doc, 'fullscreenchange', function () {
        try { if (rawFullscreenGetter.call(doc)) everFull = true; } catch (e) { /* ignore */ }
      }, true);
      fakeGetter(Document.prototype, 'fullscreenElement', function () {
        const el = rawFullscreenGetter.call(this);
        if (el) return el;
        return everFull ? this.documentElement : null;
      });
    }
  } catch (e) { /* ignore */ }

  /* ---------------- 4. MutationObserver 过滤 ---------------- */

  let StealthObserver = null;
  try {
    const Raw = window.MutationObserver;
    rawObserverCtor = Raw;
    const touchesOurs = function (record) {
      if (!record) return false;
      adopt(record.target);
      if (record.type === 'attributes') return isOurs(record.target);
      if (isOurs(record.target)) return true;
      const lists = [record.addedNodes, record.removedNodes];
      for (const list of lists) {
        if (!list) continue;
        for (let i = 0; i < list.length; i += 1) {
          adopt(list[i]);
          if (isOurs(list[i])) return true;
        }
      }
      return false;
    };

    StealthObserver = class MutationObserver extends Raw {
      constructor(callback) {
        super(function (records, observer) {
          const kept = [];
          for (const record of records) {
            if (!touchesOurs(record)) kept.push(record);
          }
          if (!kept.length) return;
          return callback(kept, observer);
        });
        stamp(this.observe);
        stamp(this.disconnect);
        stamp(this.takeRecords);
      }
    };
    stamp(StealthObserver);
    window.MutationObserver = StealthObserver;
  } catch (e) { /* ignore */ }

  /* ---------------- 5. 命中测试 ---------------- */

  try {
    const rawEFF = Document.prototype.elementFromPoint;
    const rawEFP = Document.prototype.elementsFromPoint;
    rawElementFromPoint = rawEFF;

    Document.prototype.elementFromPoint = stamp(function elementFromPoint(x, y) {
      const hit = rawEFF.call(this, x, y);
      if (!isOurs(hit)) return hit;
      try {
        const list = rawEFP.call(this, x, y);
        for (const node of list) {
          if (!isOurs(node)) return node;
        }
      } catch (e) { /* ignore */ }
      return this.documentElement;
    });

    Document.prototype.elementsFromPoint = stamp(function elementsFromPoint(x, y) {
      const list = rawEFP.call(this, x, y);
      return Array.prototype.filter.call(list, (node) => !isOurs(node));
    });
  } catch (e) { /* ignore */ }

  /* ---------------- 6. toString 伪装 ---------------- */

  const fakeToString = stamp(function toString() {
    if (stamped.has(this)) {
      const name = (this && this.name) || '';
      return 'function ' + name + '() { [native code] }';
    }
    return rawToString.call(this);
  });

  try {
    Object.defineProperty(Function.prototype, 'toString', {
      configurable: true,
      writable: true,
      value: fakeToString
    });
  } catch (e) { /* ignore */ }

  /* ---------------- 7. 自测钩子（仅 ?aqtest=1 时暴露） ---------------- */

  if (DEBUG) {
    try {
      Object.defineProperty(window, '__AQ_RAW__', {
        enumerable: false,
        configurable: true,
        value: {
          addEventListener: rawAdd,
          removeEventListener: rawRemove,
          hasFocus: rawHasFocus,
          activeElement: rawActiveGetter,
          MutationObserver: rawObserverCtor,
          elementFromPoint: rawElementFromPoint,
          hidden: rawHiddenGetter,
          visibilityState: rawStateGetter
        }
      });
    } catch (e) { /* ignore */ }
  }
})();
