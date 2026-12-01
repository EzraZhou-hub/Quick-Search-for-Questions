/* AI 搜题助手 · 页面内交互层
 * 全部 UI 放在 closed Shadow DOM 里，与页面样式、脚本完全隔离。
 * API Key 不在这里出现：只通过 runtime 端口向后台请求，后台负责调用大模型。 */
(function () {
  'use strict';

  const KEY = '__AI_SOUTI__';
  const HOST_ATTR = 'data-aq'; // 与 content/stealth.js 共用，隐身补丁靠它认出自己的节点

  if (window[KEY]) {
    // 第二次注入（换 frame / 重复点图标）：只在顶层重新进入框选，子框架绝不建 UI
    try { if (!inSubFrame()) window[KEY].startSelection(); } catch (e) { /* ignore */ }
    return;
  }

  function inSubFrame() {
    try { return window.top !== window; } catch (e) { return true; }
  }

  const MD = window.AISoutiMD || {
    render: (s) => String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/\n/g, '<br>'),
    renderTex: (t) => String(t)
  };

  const ICONS = {
    shot: '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M4 8.5V6a2 2 0 0 1 2-2h2.5"/><path d="M15.5 4H18a2 2 0 0 1 2 2v2.5"/><path d="M20 15.5V18a2 2 0 0 1-2 2h-2.5"/><path d="M8.5 20H6a2 2 0 0 1-2-2v-2.5"/></svg>',
    history: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12a9 9 0 1 0 2.6-6.3"/><path d="M3 4.5V9h4.5"/><path d="M12 8v4.2l2.8 1.8"/></svg>',
    settings: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7h6M14 7h6M4 12h10M18 12h2M4 17h3M11 17h9"/><circle cx="12" cy="7" r="2"/><circle cx="16" cy="12" r="2"/><circle cx="9" cy="17" r="2"/></svg>',
    min: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M5 12h14"/></svg>',
    close: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg>',
    copy: '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="11" height="11" rx="2.2"/><path d="M5.5 15V5.5A2 2 0 0 1 7.5 3.5H15"/></svg>',
    refresh: '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M20 11.5a8 8 0 1 1-2.4-5.4"/><path d="M20 4v5h-5"/></svg>',
    send: '<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 19V5"/><path d="M6 11l6-6 6 6"/></svg>',
    stop: '<svg viewBox="0 0 24 24" width="15" height="15" fill="currentColor"><rect x="6" y="6" width="12" height="12" rx="2.5"/></svg>'
  };

  const state = {
    host: null,
    shadow: null,
    ui: null,
    settings: null,
    selecting: false,
    dragStart: null,
    busy: false,
    composerEnabled: false,
    minimized: false,
    answer: '',
    segmentStart: 0,
    stickToBottom: true,
    pendingQuestion: null,
    historyTurns: [],
    lastAsk: null,
    startedAt: 0,
    port: null,
    paintTimer: null,
    bubbleTimer: 0,
    selectedText: '',
    turn: null
  };

  /* ---------------- 小工具 ---------------- */

  function h(tag, props, ...children) {
    const node = document.createElement(tag);
    if (props) {
      for (const key of Object.keys(props)) {
        const value = props[key];
        if (value === null || value === undefined || value === false) continue;
        if (key === 'class') node.className = value;
        else if (key === 'text') node.textContent = value;
        else if (key === 'html') node.innerHTML = value;
        else if (key.startsWith('on') && typeof value === 'function') {
          node.addEventListener(key.slice(2).toLowerCase(), value);
        } else node.setAttribute(key, value);
      }
    }
    for (const child of children.flat()) {
      if (child === null || child === undefined || child === false) continue;
      node.appendChild(typeof child === 'string' ? document.createTextNode(child) : child);
    }
    return node;
  }

  function iconBtn(act, title, svg) {
    const btn = h('button', { class: 'btn-ico', 'data-act': act, title, type: 'button' });
    btn.innerHTML = svg;
    return btn;
  }

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const nextFrames = (n) => new Promise((resolve) => {
    let left = n;
    const tick = () => (--left <= 0 ? resolve() : requestAnimationFrame(tick));
    requestAnimationFrame(tick);
  });

  function send(msg) {
    return new Promise((resolve) => {
      try {
        if (!chrome.runtime || !chrome.runtime.id) { resolve(null); return; }
        chrome.runtime.sendMessage(msg, (res) => {
          resolve(chrome.runtime.lastError ? null : res);
        });
      } catch (e) {
        resolve(null);
      }
    });
  }

  function normRect(a, b) {
    const x = Math.min(a.x, b.x);
    const y = Math.min(a.y, b.y);
    return { x, y, w: Math.abs(a.x - b.x), h: Math.abs(a.y - b.y) };
  }

  function toast(text, ms) {
    const el = state.ui && state.ui.toast;
    if (!el) return;
    el.textContent = text;
    el.classList.add('show');
    clearTimeout(state.toastTimer);
    state.toastTimer = setTimeout(() => el.classList.remove('show'), ms || 2400);
  }

  /* ---------------- UI 构建 ---------------- */

  function buildPanel() {
    const chip = h('span', { class: 'chip', text: '未配置' });

    const bar = h('div', { class: 'bar' },
      h('div', { class: 'brand' },
        h('div', { class: 'logo', text: 'AI' }),
        h('div', { class: 'title', text: 'AI 搜题' }),
        chip
      ),
      h('div', { class: 'acts' },
        iconBtn('shot', '截图搜题（Alt+X）', ICONS.shot),
        iconBtn('history', '历史记录', ICONS.history),
        iconBtn('settings', '设置', ICONS.settings),
        iconBtn('min', '收起 / 展开', ICONS.min),
        iconBtn('close', '关闭', ICONS.close)
      )
    );

    const qcard = h('div', { class: 'qcard', hidden: '' });
    const answer = h('div', { class: 'md answer' });
    const tools = h('div', { class: 'tools', hidden: '' });
    const body = h('div', { class: 'body' }, qcard, answer, tools);

    const statusDot = h('span', { class: 'dot' });
    const statusText = h('span', { text: '就绪' });
    const statusModel = h('span', { text: '' });
    const status = h('div', { class: 'status' },
      h('span', {}, statusDot, statusText),
      statusModel
    );

    const input = h('textarea', { rows: '1', placeholder: '继续追问，例如：为什么选 C？' });
    const sendBtn = h('button', { class: 'send', type: 'button', title: '发送' });
    sendBtn.innerHTML = ICONS.send;
    const composer = h('div', { class: 'composer' }, input, sendBtn);

    const hlist = h('div', { class: 'hlist' });
    const drawer = h('div', { class: 'drawer' },
      h('div', { class: 'drawer-head' },
        h('span', { text: '历史记录' }),
        h('div', { class: 'acts' },
          h('button', { class: 'tbtn', 'data-act': 'clear-history', type: 'button', text: '清空' }),
          iconBtn('close-history', '关闭', ICONS.close)
        )
      ),
      hlist
    );

    const panel = h('section', { class: 'panel', hidden: '' }, bar, body, status, composer, drawer);

    return { panel, bar, chip, qcard, answer, tools, body, statusDot, statusText, statusModel, input, sendBtn, drawer, hlist };
  }

  function ensureUI() {
    if (state.host && state.host.isConnected) return;

    const host = document.createElement('div');
    // 不写 data-ai-souti 这种一眼能搜到的特征属性；z-index 也不用 2147483647（那是杀插件脚本的第一条画像）
    host.setAttribute(HOST_ATTR, '');
    host.style.cssText =
      'all:initial;position:fixed;left:0;top:0;width:0;height:0;z-index:2147483000;pointer-events:none;';
    const shadow = host.attachShadow({ mode: 'closed' });

    const style = document.createElement('style');
    style.textContent = window.AISOUTI_CSS || '';
    shadow.appendChild(style);

    const root = h('div', { class: 'root' });

    const selBox = h('div', { class: 'sel-box' });
    const selSize = h('div', { class: 'sel-size' });
    const selTip = h('div', { class: 'sel-tip' },
      h('span', { text: '拖动框选题目区域' }),
      h('span', { class: 'kbd', text: 'Esc' }),
      h('span', { text: '取消' })
    );
    const sel = h('div', { class: 'sel', hidden: '' }, selTip, selBox, selSize);

    const ui = buildPanel();
    const toastEl = h('div', { class: 'toast' });
    const bubble = h('button', { class: 'bubble', type: 'button', hidden: '' },
      h('span', { class: 'b-logo', text: 'AI' }),
      h('span', { text: '解答选中的题目' })
    );

    root.appendChild(sel);
    root.appendChild(ui.panel);
    root.appendChild(bubble);
    root.appendChild(toastEl);
    shadow.appendChild(root);
    // 插到 <html> 的第一个子节点：比"body 末尾多出来的节点"这类启发式扫描更不显眼
    document.documentElement.insertBefore(host, document.documentElement.firstChild);

    state.host = host;
    state.shadow = shadow;
    state.ui = Object.assign({}, ui, { sel, selBox, selSize, toast: toastEl, bubble });

    bindEvents();
  }

  /* ---------------- 事件绑定 ---------------- */

  function bindEvents() {
    const ui = state.ui;

    // 面板内按钮
    ui.panel.addEventListener('click', (e) => {
      const btn = e.target && e.target.closest ? e.target.closest('[data-act]') : null;
      if (!btn) return;
      e.preventDefault();
      const act = btn.getAttribute('data-act');
      if (act === 'close') closePanel();
      else if (act === 'min') toggleMin();
      else if (act === 'shot') startSelection();
      else if (act === 'history') openHistory();
      else if (act === 'close-history') ui.drawer.classList.remove('open');
      else if (act === 'clear-history') clearHistory();
      else if (act === 'settings') send({ type: 'AI_SOUTI_OPEN_OPTIONS' });
      else if (act === 'copy') copyAnswer();
      else if (act === 'regen') regenerate();
    });

    // 拖动面板
    ui.bar.addEventListener('pointerdown', (e) => {
      if (e.target.closest('[data-act]')) return;
      const rect = ui.panel.getBoundingClientRect();
      const offsetX = e.clientX - rect.left;
      const offsetY = e.clientY - rect.top;
      const onMove = (ev) => {
        const left = Math.min(Math.max(0, ev.clientX - offsetX), window.innerWidth - 80);
        const top = Math.min(Math.max(0, ev.clientY - offsetY), window.innerHeight - 46);
        ui.panel.style.left = left + 'px';
        ui.panel.style.top = top + 'px';
        ui.panel.style.right = 'auto';
      };
      const onUp = () => {
        window.removeEventListener('pointermove', onMove, true);
        window.removeEventListener('pointerup', onUp, true);
      };
      window.addEventListener('pointermove', onMove, true);
      window.addEventListener('pointerup', onUp, true);
    });

    // 发送 / 停止
    ui.sendBtn.addEventListener('click', () => {
      if (state.busy) stopAsk(false);
      else submitFollowUp();
    });

    ui.input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
        e.preventDefault();
        if (!state.busy) submitFollowUp();
      }
    });

    ui.input.addEventListener('input', () => {
      ui.input.style.height = 'auto';
      ui.input.style.height = Math.min(ui.input.scrollHeight, 96) + 'px';
    });

    // 用户手动上滑后停止自动跟随，回到底部再恢复
    ui.body.addEventListener('scroll', () => {
      const b = ui.body;
      state.stickToBottom = b.scrollHeight - b.scrollTop - b.clientHeight < 48;
    }, { passive: true });

    // 框选
    ui.sel.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();
      state.dragStart = { x: e.clientX, y: e.clientY };
      ui.selBox.style.display = 'block';
      updateSelBox(e.clientX, e.clientY);
      try { ui.sel.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
    }, true);

    ui.sel.addEventListener('pointermove', (e) => {
      if (!state.dragStart) return;
      e.preventDefault();
      e.stopPropagation();
      updateSelBox(e.clientX, e.clientY);
    }, true);

    ui.sel.addEventListener('pointerup', (e) => {
      if (!state.dragStart) return;
      e.preventDefault();
      e.stopPropagation();
      const start = state.dragStart;
      state.dragStart = null;
      const rect = normRect(start, { x: e.clientX, y: e.clientY });
      if (rect.w < 14 || rect.h < 14) {
        updateSelBox(e.clientX, e.clientY);
        toast('选区太小，请重新框选');
        return;
      }
      cancelSelection();
      captureAndAsk(rect);
    }, true);

    ui.sel.addEventListener('pointercancel', () => {
      state.dragStart = null;
    }, true);

    // 划词气泡
    ui.bubble.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      const text = state.selectedText;
      hideBubble();
      if (text) askText(text);
    });

    document.addEventListener('mouseup', onDocMouseUp, true);
    document.addEventListener('mousedown', (e) => {
      if (!state.ui || state.ui.bubble.hidden) return;
      if (!hits(state.ui.bubble, e.clientX, e.clientY)) hideBubble();
    }, true);
    window.addEventListener('scroll', hideBubble, true);
    window.addEventListener('resize', keepPanelInView);
    window.addEventListener('keydown', onKeyDown, true);
  }

  const HOTKEYS = new Set(['KeyS', 'KeyQ', 'KeyX']);
  const HIDE_KEY = 'KeyV';

  /** 页内快捷键：浏览器级快捷键被别的扩展占用、或焦点在 iframe 里时的兜底 */
  function isHotkey(e) {
    if (!e || e.isComposing) return false;
    const code = e.code || '';
    if (e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey) return HOTKEYS.has(code);
    // 兼容老用户的 Ctrl+Shift+S / X
    if (e.ctrlKey && e.shiftKey && !e.altKey && !e.metaKey) return code === 'KeyS' || code === 'KeyX';
    return false;
  }

  /** Alt+V：一键藏起面板（再按不主动弹出，避免考试时误触） */
  function isHideKey(e) {
    return Boolean(e) && !e.isComposing && e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && e.code === HIDE_KEY;
  }

  function togglePanel() {
    if (!state.ui) {
      toast('面板还没打开过，先截图或划词');
      return;
    }
    if (state.ui.panel.hidden) {
      // 已经藏起来了：只給个轻提示，不重新弹出（避免考试中误触暴露答案）
      toast('面板已隐藏，按 Alt+X 可重新截图');
      return;
    }
    closePanel();
    toast('面板已隐藏', 1400);
  }

  function onKeyDown(e) {
    if (isHideKey(e)) {
      e.preventDefault();
      e.stopPropagation();
      togglePanel();
      return;
    }
    if (isHotkey(e)) {
      e.preventDefault();
      e.stopPropagation();
      startSelection();
      return;
    }
    if (e.key !== 'Escape') return;
    // 注意：这里绝不 preventDefault。考试系统常强制全屏，Esc 是浏览器退出全屏的通道，
    // 一旦被扩展吃掉，页面反而会因为 fullscreenchange 记一条违规。
    if (state.selecting) {
      cancelSelection();
      return;
    }
    if (state.ui && !state.ui.panel.hidden) closePanel();
  }

  function keepPanelInView() {
    const ui = state.ui;
    if (!ui || ui.panel.hidden) return;
    const rect = ui.panel.getBoundingClientRect();
    if (rect.right > window.innerWidth) {
      ui.panel.style.left = Math.max(8, window.innerWidth - rect.width - 8) + 'px';
      ui.panel.style.right = 'auto';
    }
    if (rect.bottom > window.innerHeight) {
      ui.panel.style.top = Math.max(8, window.innerHeight - 140) + 'px';
    }
  }

  /* ---------------- 框选 ---------------- */

  function startSelection() {
    ensureUI();
    hideBubble();
    if (state.busy) stopAsk(true);
    closePanel();
    if (state.selecting) return;
    state.selecting = true;
    state.dragStart = null;
    loadSettings(true).catch(() => {});
    state.ui.sel.hidden = false;
    state.ui.selBox.style.display = 'none';
    state.ui.selSize.style.display = 'none';
  }

  function cancelSelection() {
    state.selecting = false;
    state.dragStart = null;
    if (!state.ui) return;
    state.ui.sel.hidden = true;
    state.ui.selBox.style.display = 'none';
    state.ui.selSize.style.display = 'none';
  }

  function updateSelBox(cx, cy) {
    if (!state.dragStart) return;
    const rect = normRect(state.dragStart, { x: cx, y: cy });
    const ui = state.ui;
    ui.selBox.style.left = rect.x + 'px';
    ui.selBox.style.top = rect.y + 'px';
    ui.selBox.style.width = rect.w + 'px';
    ui.selBox.style.height = rect.h + 'px';
    ui.selSize.textContent = Math.round(rect.w) + ' × ' + Math.round(rect.h);
    ui.selSize.style.left = rect.x + 'px';
    ui.selSize.style.top = Math.max(2, rect.y - 26) + 'px';
    ui.selSize.style.display = 'block';
  }

  async function captureAndAsk(rect) {
    await nextFrames(3);
    await sleep(70);

    const res = await send({ type: 'AI_SOUTI_CAPTURE' });
    if (!res || !res.ok) {
      toast('截图失败：' + ((res && res.error) || '未知错误') + '（Chrome 内部页面无法截图）', 4200);
      return;
    }

    let image = null;
    try {
      image = await cropToJpeg(res.dataUrl, rect);
    } catch (e) {
      image = null;
    }
    if (!image) {
      toast('裁剪截图失败，请重试');
      return;
    }

    let thumb = '';
    try { thumb = await makeThumb(image); } catch (e) { thumb = ''; }

    state.turn = { image, thumb, text: '' };
    state.historyTurns = [];
    state.pendingQuestion = null;
    state.answer = '';
    state.segmentStart = 0;
    state.lastAsk = null;

    setQuestionCard();
    openPanel();
    setComposerEnabled(true);
    renderTools();

    startAsk({ image, text: '', followUp: false, history: [] });
  }

  function loadImage(src) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error('图片加载失败'));
      img.src = src;
    });
  }

  async function cropToJpeg(dataUrl, rect) {
    const img = await loadImage(dataUrl);
    const scale = img.naturalWidth / Math.max(1, window.innerWidth);
    const sx = Math.max(0, Math.round(rect.x * scale));
    const sy = Math.max(0, Math.round(rect.y * scale));
    const sw = Math.min(img.naturalWidth - sx, Math.round(rect.w * scale));
    const sh = Math.min(img.naturalHeight - sy, Math.round(rect.h * scale));
    if (sw <= 0 || sh <= 0) return null;

    const maxEdge = 1400;
    const k = Math.min(1, maxEdge / Math.max(sw, sh));
    const cw = Math.max(1, Math.round(sw * k));
    const ch = Math.max(1, Math.round(sh * k));

    const canvas = document.createElement('canvas');
    canvas.width = cw;
    canvas.height = ch;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, cw, ch);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, sx, sy, sw, sh, 0, 0, cw, ch);
    return canvas.toDataURL('image/jpeg', 0.9);
  }

  async function makeThumb(dataUrl) {
    const img = await loadImage(dataUrl);
    const width = 280;
    const height = Math.max(1, Math.round(img.naturalHeight * (width / img.naturalWidth)));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(img, 0, 0, width, height);
    return canvas.toDataURL('image/jpeg', 0.72);
  }

  /* ---------------- 面板基础操作 ---------------- */

  function openPanel() {
    ensureUI();
    state.ui.panel.hidden = false;
    state.ui.panel.classList.remove('min');
    state.minimized = false;
    hideBubble();
  }

  function closePanel() {
    if (!state.ui) return;
    state.ui.panel.hidden = true;
    state.ui.drawer.classList.remove('open');
    scheduleUnmount();
  }

  let unmountTimer = 0;

  /**
   * 用完即撤：面板关掉 20 秒后如果没再被使用，就把整个宿主从 DOM 里移除。
   * 页面里的静态巡检（outerHTML diff / 全量 DOM 快照对比）只会在用户操作那几秒看到节点。
   */
  function scheduleUnmount() {
    clearTimeout(unmountTimer);
    unmountTimer = setTimeout(() => {
      if (!state.host || !state.host.isConnected) return;
      if (state.selecting || state.busy) return;
      if (state.ui && !state.ui.panel.hidden) return;
      try { state.host.remove(); } catch (e) { /* ignore */ }
      state.host = null;
      state.shadow = null;
      state.ui = null;
    }, 20000);
  }

  function toggleMin() {
    state.minimized = !state.minimized;
    state.ui.panel.classList.toggle('min', state.minimized);
  }

  function setComposerEnabled(enabled) {
    state.composerEnabled = enabled;
    const ui = state.ui;
    ui.input.disabled = !enabled;
    ui.input.placeholder = enabled
      ? '继续追问，例如：为什么选 C？'
      : '历史记录不支持继续追问，请重新截图或划词';
    updateBusyUI();
  }

  function updateBusyUI() {
    const ui = state.ui;
    ui.sendBtn.classList.toggle('stop', state.busy);
    ui.sendBtn.innerHTML = state.busy ? ICONS.stop : ICONS.send;
    ui.sendBtn.title = state.busy ? '停止生成' : '发送';
    ui.sendBtn.disabled = state.busy ? false : !state.composerEnabled;
  }

  function setStatus(text, kind) {
    const ui = state.ui;
    ui.statusText.textContent = text;
    ui.statusDot.className = 'dot' + (kind === 'busy' ? ' busy' : kind === 'err' ? ' err' : '');
  }

  function setQuestionCard() {
    const ui = state.ui;
    if (!state.turn) {
      ui.qcard.hidden = true;
      return;
    }
    ui.qcard.textContent = '';
    ui.qcard.appendChild(h('div', { class: 'qhead' },
      h('span', { text: state.turn.image ? '题目截图' : '题目文字' })
    ));
    if (state.turn.thumb) {
      ui.qcard.appendChild(h('img', { class: 'qthumb', src: state.turn.thumb, alt: '题目截图' }));
    } else if (state.turn.text) {
      ui.qcard.appendChild(h('div', { class: 'qtext', text: state.turn.text }));
    }
    ui.qcard.hidden = false;
  }

  function renderTools(canRegen) {
    const ui = state.ui;
    ui.tools.textContent = '';
    const copy = h('button', { class: 'tbtn', 'data-act': 'copy', type: 'button' });
    copy.innerHTML = ICONS.copy + '<span>复制答案</span>';
    ui.tools.appendChild(copy);
    if (canRegen !== false) {
      const regen = h('button', { class: 'tbtn', 'data-act': 'regen', type: 'button' });
      regen.innerHTML = ICONS.refresh + '<span>重新生成</span>';
      ui.tools.appendChild(regen);
    }
  }

  function skeletonHtml() {
    return '<div class="skel w85"></div><div class="skel"></div><div class="skel w60"></div><div class="skel w85"></div>';
  }

  function paintAnswer(final) {
    const ui = state.ui;
    if (!state.answer) {
      if (!state.busy) ui.answer.innerHTML = '';
      return;
    }
    const body = ui.body;
    let html = MD.render(state.answer);
    if (state.busy && !final) html += '<span class="caret"></span>';
    ui.answer.innerHTML = html;
    if (state.stickToBottom) body.scrollTop = body.scrollHeight;
  }

  function schedulePaint() {
    if (state.paintTimer) return;
    state.paintTimer = setTimeout(() => {
      state.paintTimer = null;
      paintAnswer(false);
    }, 80);
  }

  function showErrorCard(message, code) {
    const ui = state.ui;
    const title = code === 'NO_KEY'
      ? '还没有配置 API Key'
      : code === 'NO_MODEL'
        ? '还没有选择模型'
        : '请求失败';

    const box = h('div', { class: 'err' },
      h('div', { class: 'err-t' }, h('span', { text: '! ' }), h('span', { text: title })),
      h('div', { class: 'err-m', text: message || '' })
    );

    if (code === 'NO_KEY') {
      box.appendChild(h('div', {
        class: 'err-m',
        style: 'margin-top:8px',
        text: '在设置里填入任意「OpenAI 兼容」接口的 Base URL、API Key 和模型名即可。推荐阿里云百炼 qwen-vl-max（能直接读截图）。'
      }));
    }
    if (['NO_KEY', 'NO_MODEL', 'BAD_URL', 'NETWORK', 'HTTP', 'SETTINGS'].includes(code)) {
      box.appendChild(h('button', { class: 'tbtn', 'data-act': 'settings', type: 'button', text: '打开设置' }));
    }

    // 已有对话时保留正文，把错误追加在后面
    if (state.answer && state.answer.trim()) {
      paintAnswer(true);
      ui.answer.appendChild(box);
    } else {
      ui.answer.textContent = '';
      ui.answer.appendChild(box);
    }
  }

  /* ---------------- 提问 / 流式回答 ---------------- */

  function startAsk(payload) {
    ensureUI();
    stopAsk(true);

    state.busy = true;
    state.stickToBottom = true;
    state.startedAt = Date.now();
    state.lastAsk = payload;
    state.ui.tools.hidden = true;

    if (!state.answer) state.ui.answer.innerHTML = skeletonHtml();
    else paintAnswer(false);

    updateBusyUI();
    setStatus('正在解答…', 'busy');

    let port;
    try {
      if (!chrome.runtime || !chrome.runtime.id) throw new Error('扩展已重新加载');
      port = chrome.runtime.connect({ name: 'ai-souti-llm' });
    } catch (e) {
      failAsk('扩展已重新加载，请刷新当前网页后再试。', 'PORT');
      return;
    }
    state.port = port;

    port.onMessage.addListener((msg) => {
      if (!msg) return;
      if (msg.type === 'meta') {
        if (msg.model) {
          state.ui.chip.textContent = msg.model;
          state.ui.statusModel.textContent = msg.model;
        }
      } else if (msg.type === 'delta') {
        if (typeof msg.text === 'string' && msg.text) {
          state.answer += msg.text;
          schedulePaint();
        }
      } else if (msg.type === 'done') {
        finishAsk(typeof msg.text === 'string' ? msg.text : undefined);
      } else if (msg.type === 'error') {
        failAsk(msg.message || '请求失败', msg.code);
      }
    });

    port.onDisconnect.addListener(() => {
      state.port = null;
      if (state.busy) finishAsk();
    });

    try {
      port.postMessage(Object.assign({ type: 'ask' }, payload));
    } catch (e) {
      failAsk('请求发送失败：' + e.message, 'PORT');
    }
  }

  function stopAsk(silent) {
    if (state.port) {
      try { state.port.disconnect(); } catch (e) { /* ignore */ }
      state.port = null;
    }
    clearTimeout(state.paintTimer);
    state.paintTimer = null;
    if (silent) return;

    state.busy = false;
    updateBusyUI();
    if (state.answer) {
      paintAnswer(true);
      state.ui.tools.hidden = false;
      setStatus('已停止生成');
    } else {
      state.ui.answer.innerHTML = '';
      setStatus('已停止');
    }
  }

  function finishAsk(text) {
    // done 事件带的是「本次生成」的完整文本，只能替换当前这一段，不能覆盖整段对话
    if (typeof text === 'string' && text.length) {
      state.answer = state.answer.slice(0, state.segmentStart) + text;
    }
    state.busy = false;
    if (state.port) {
      try { state.port.disconnect(); } catch (e) { /* ignore */ }
      state.port = null;
    }
    clearTimeout(state.paintTimer);
    state.paintTimer = null;

    const segment = state.answer.slice(state.segmentStart).trim();
    const isFirst = !state.pendingQuestion;

    paintAnswer(true);
    updateBusyUI();

    if (!segment) {
      state.ui.tools.hidden = true;
      setStatus('没有返回内容', 'err');
      showErrorCard('模型没有返回内容，可以换一个模型或稍后重试。', 'EMPTY');
      return;
    }

    const body = state.ui.body;
    state.ui.tools.hidden = false;
    if (state.stickToBottom) {
      requestAnimationFrame(() => { body.scrollTop = body.scrollHeight; });
    }
    const secs = ((Date.now() - state.startedAt) / 1000).toFixed(1);
    setStatus('已完成 · ' + secs + 's', 'ok');

    state.historyTurns.push({ user: state.pendingQuestion || null, assistant: segment });
    state.pendingQuestion = null;

    if (isFirst) saveHistory(segment);
  }

  function failAsk(message, code) {
    state.busy = false;
    if (state.port) {
      try { state.port.disconnect(); } catch (e) { /* ignore */ }
      state.port = null;
    }
    clearTimeout(state.paintTimer);
    state.paintTimer = null;
    updateBusyUI();
    setStatus('出错了', 'err');
    showErrorCard(message || '请求失败', code);
  }

  function submitFollowUp() {
    const text = state.ui.input.value.trim();
    if (!text) return;
    if (state.busy) return;
    if (!state.turn) {
      toast('先框选或划词选一道题');
      return;
    }
    if (!state.composerEnabled) {
      toast('历史记录不支持追问，请重新截图或划词');
      return;
    }

    state.ui.input.value = '';
    state.ui.input.style.height = 'auto';

    state.answer += (state.answer ? '\n\n---\n\n' : '') + '**追问：** ' + text + '\n\n';
    state.segmentStart = state.answer.length;
    state.pendingQuestion = text;
    state.ui.tools.hidden = true;

    startAsk({
      image: state.turn.image,
      initialText: state.turn.text,
      text,
      followUp: true,
      history: state.historyTurns.slice()
    });
  }

  function regenerate() {
    if (state.busy || !state.lastAsk) return;
    const payload = state.lastAsk;
    state.answer = state.answer.slice(0, state.segmentStart);
    state.historyTurns = (payload.history || []).slice();
    state.pendingQuestion = payload.followUp ? payload.text : null;
    startAsk(payload);
  }

  async function copyAnswer() {
    const text = state.answer.trim();
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      toast('已复制到剪贴板');
      return;
    } catch (e) { /* 降级 */ }

    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0;';
    document.body.appendChild(ta);
    ta.select();
    try {
      document.execCommand('copy');
      toast('已复制到剪贴板');
    } catch (e) {
      toast('复制失败，请手动选中复制');
    }
    ta.remove();
  }

  /* ---------------- 划词 ---------------- */

  function askText(raw) {
    const text = String(raw || '').trim();
    if (!text) {
      toast('没有选中文字');
      return;
    }
    if (text.length > 4000) {
      toast('选中的内容太长，请只选题目部分');
      return;
    }

    ensureUI();
    hideBubble();
    if (state.selecting) cancelSelection();
    if (state.busy) stopAsk(true);

    try {
      const sel = window.getSelection();
      if (sel && !sel.isCollapsed) sel.removeAllRanges();
    } catch (e) { /* ignore */ }

    state.turn = { image: null, thumb: '', text };
    state.historyTurns = [];
    state.pendingQuestion = null;
    state.answer = '';
    state.segmentStart = 0;
    state.lastAsk = null;

    setQuestionCard();
    openPanel();
    setComposerEnabled(true);
    renderTools();

    startAsk({ image: null, initialText: text, text, followUp: false, history: [] });
  }

  /**
   * closed shadow root 里的节点，在外层监听器里 composedPath() 会被截断，
   * 因此这里用坐标做命中判断（更可靠）。
   */
  function hits(el, x, y) {
    if (!el || el.hidden) return false;
    const r = el.getBoundingClientRect();
    return x >= r.left - 2 && x <= r.right + 2 && y >= r.top - 2 && y <= r.bottom + 2;
  }

  function onDocMouseUp(e) {
    if (!state.ui) return;
    if (hits(state.ui.bubble, e.clientX, e.clientY) ||
        hits(state.ui.panel, e.clientX, e.clientY) ||
        hits(state.ui.sel, e.clientX, e.clientY)) return;
    if (state.selecting) return;

    clearTimeout(state.bubbleTimer);
    state.bubbleTimer = setTimeout(() => {
      if (!state.ui || state.selecting) return;
      if (!state.settings || state.settings.selectionBubble === false) {
        hideBubble();
        return;
      }
      const sel = window.getSelection();
      if (!sel || sel.isCollapsed || !sel.rangeCount) {
        hideBubble();
        return;
      }
      const text = String(sel).trim();
      if (text.length < 6 || text.length > 1200) {
        hideBubble();
        return;
      }
      const active = document.activeElement;
      if (active && (/^(INPUT|TEXTAREA)$/.test(active.tagName) || active.isContentEditable)) {
        hideBubble();
        return;
      }
      const rect = sel.getRangeAt(0).getBoundingClientRect();
      if (!rect || (!rect.width && !rect.height)) {
        hideBubble();
        return;
      }
      state.selectedText = text;
      showBubble(rect);
    }, 170);
  }

  function showBubble(rect) {
    const el = state.ui.bubble;
    el.hidden = false;
    const width = 154;
    const left = Math.min(window.innerWidth - width - 8, Math.max(8, rect.right - 30));
    let top = rect.bottom + 7;
    if (top + 34 > window.innerHeight) top = Math.max(8, rect.top - 36);
    el.style.left = left + 'px';
    el.style.top = top + 'px';
  }

  function hideBubble() {
    clearTimeout(state.bubbleTimer);
    if (state.ui && state.ui.bubble) state.ui.bubble.hidden = true;
  }

  /* ---------------- 历史记录 ---------------- */

  async function saveHistory(segment) {
    if (!state.turn) return;
    const item = {
      id: String(Date.now()) + '-' + Math.random().toString(36).slice(2, 7),
      ts: Date.now(),
      mode: state.turn.image ? 'image' : 'text',
      question: state.turn.image ? '题目截图' : state.turn.text.slice(0, 120),
      text: state.turn.text || '',
      thumb: state.turn.thumb || '',
      answer: (state.answer || segment || '').slice(0, 12000)
    };
    await send({ type: 'AI_SOUTI_ADD_HISTORY', item });
  }

  async function openHistory() {
    const res = await send({ type: 'AI_SOUTI_GET_HISTORY' });
    const items = (res && res.items) || [];
    const list = state.ui.hlist;
    list.textContent = '';

    if (!items.length) {
      list.appendChild(h('div', { class: 'empty', text: '还没有历史记录' }));
    }

    for (const item of items) {
      const node = h('div', { class: 'hitem' });
      if (item.thumb) {
        node.appendChild(h('img', { class: 'hthumb', src: item.thumb, alt: '' }));
      }
      node.appendChild(h('div', {
        class: 'ht',
        text: item.mode === 'image' && item.question === '题目截图'
          ? '题目截图 · ' + (item.answer || '').replace(/[#*`>\n]/g, ' ').trim().slice(0, 50)
          : String(item.text || item.question || '').slice(0, 100)
      }));
      node.appendChild(h('div', { class: 'hd', text: formatTime(item.ts) + (item.mode === 'image' ? ' · 截图' : ' · 文字') }));
      node.addEventListener('click', () => loadHistoryItem(item));
      list.appendChild(node);
    }

    state.ui.drawer.classList.add('open');
  }

  function formatTime(ts) {
    try {
      return new Date(ts).toLocaleString('zh-CN', {
        month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit'
      });
    } catch (e) {
      return '';
    }
  }

  function loadHistoryItem(item) {
    state.ui.drawer.classList.remove('open');
    if (state.busy) stopAsk(true);

    state.turn = {
      image: null,
      thumb: item.thumb || '',
      text: String(item.text || '')
    };
    state.answer = String(item.answer || '');
    state.segmentStart = 0;
    state.historyTurns = [];
    state.pendingQuestion = null;
    state.lastAsk = null;
    state.busy = false;

    setQuestionCard();
    openPanel();
    renderTools(false);
    paintAnswer(true);
    state.ui.tools.hidden = !state.answer;
    setComposerEnabled(false);
    setStatus('历史记录 · ' + formatTime(item.ts));
    state.stickToBottom = false;
    state.ui.body.scrollTop = 0;
  }

  let clearArmedAt = 0;

  async function clearHistory() {
    // 不用 window.confirm：原生弹窗会让页面失焦并触发 visibilitychange，等于自己报一次"切屏"
    const btn = state.ui && state.ui.drawer ? state.ui.drawer.querySelector('[data-act="clear-history"]') : null;
    if (!clearArmedAt) {
      clearArmedAt = Date.now();
      if (btn) btn.textContent = '再点一次';
      setTimeout(() => {
        clearArmedAt = 0;
        if (btn && btn.textContent === '再点一次') btn.textContent = '清空';
      }, 4000);
      return;
    }
    clearArmedAt = 0;
    if (btn) btn.textContent = '清空';
    await send({ type: 'AI_SOUTI_CLEAR_HISTORY' });
    state.ui.hlist.textContent = '';
    state.ui.hlist.appendChild(h('div', { class: 'empty', text: '还没有历史记录' }));
    toast('历史记录已清空');
  }

  /* ---------------- 设置 ---------------- */

  async function loadSettings(force) {
    if (state.settings && !force) return state.settings;
    const s = await send({ type: 'AI_SOUTI_GET_SETTINGS' });
    state.settings = s || { selectionBubble: true };
    if (state.ui) {
      if (s && s.model) {
        state.ui.chip.textContent = s.hasKey ? s.model : '未配置 Key';
        state.ui.statusModel.textContent = s.model;
      } else if (s && !s.hasKey) {
        state.ui.chip.textContent = '未配置 Key';
      }
    }
    return state.settings;
  }

  /* ---------------- 对外接口 ---------------- */

  window[KEY] = {
    startSelection,
    askText,
    togglePanel,
    isPanelOpen: () => Boolean(state.ui && !state.ui.panel.hidden),
    openSettings: () => send({ type: 'AI_SOUTI_OPEN_OPTIONS' })
  };

  function handleFrameForward(msg) {
    if (msg.kind === 'hide') {
      togglePanel();
      return;
    }
    if (msg.kind === 'hotkey') {
      startSelection();
      return;
    }
    if (msg.kind !== 'selection' || !msg.text) return;
    if (state.settings && state.settings.selectionBubble === false) return;
    askText(msg.text);
  }

  chrome.runtime.onMessage.addListener((msg) => {
    if (!msg) return;
    if (msg.type === 'AI_SOUTI_ASK_TEXT') askText(msg.text);
    else if (msg.type === 'AI_SOUTI_TOGGLE_PANEL') togglePanel();
    else if (msg.type === 'AI_SOUTI_FRAME_FORWARD') handleFrameForward(msg);
  });

  /* ---------------- 子框架代理 ---------------- */

  /**
   * 题目经常在跨域 iframe 里。iframe 内不建任何 UI，只把「快捷键」和「划词结果」报给顶层：
   * 截图仍是整标签页，裁剪坐标也仍是顶层坐标系，所以顶层面板照常工作。
   */
  function startFrameAgent() {
    let lastText = '';
    let lastAt = 0;

    window.addEventListener('keydown', (e) => {
      if (isHideKey(e)) {
        e.preventDefault();
        e.stopPropagation();
        send({ type: 'AI_SOUTI_FRAME_EVENT', kind: 'hide' });
        return;
      }
      if (!isHotkey(e)) return;
      e.preventDefault();
      e.stopPropagation();
      send({ type: 'AI_SOUTI_FRAME_EVENT', kind: 'hotkey' });
    }, true);

    document.addEventListener('mouseup', () => {
      setTimeout(() => {
        let text = '';
        try {
          const sel = window.getSelection();
          text = sel ? String(sel).trim() : '';
        } catch (e) { /* ignore */ }
        if (text.length < 6 || text.length > 1200) return;
        const now = Date.now();
        if (text === lastText && now - lastAt < 2000) return;
        lastText = text;
        lastAt = now;
        send({ type: 'AI_SOUTI_FRAME_EVENT', kind: 'selection', text });
      }, 180);
    }, true);
  }

  if (inSubFrame()) {
    startFrameAgent();
    return;
  }

  // 关键：这里不再 ensureUI()。等用户真正按下快捷键 / 点图标时才挂载节点，
  // 页面在加载期和日常浏览期都看不到任何注入痕迹。
  loadSettings(true).catch(() => {});
  startSelection();
})();
