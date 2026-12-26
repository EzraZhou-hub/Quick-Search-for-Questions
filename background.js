/* AI 搜题助手 · 后台 Service Worker
 * 职责：注入页面脚本、截取可视区域、保存设置与历史、代理大模型请求（流式）。
 * API Key 只在这里读取，不进入页面上下文。 */
'use strict';

/**
 * 手动搜题（截图 / 划词）默认提示词：只要答案，不写解析。
 * 想要解析的用户自己到设置页改提示词，默认路径保持"一眼能抄"。
 */
const DEFAULT_SYSTEM_PROMPT = [
  '你是一位严谨的答题助手，服务对象是中国的大学生与中学生。用户会给你一张题目截图，或一段题目文字。',
  '',
  '默认只输出答案：不写解析、不写推导过程、不写思路、不写客套话，也不复述题目。',
  '',
  '按题型给答案：',
  '- 选择题：先给字母，再跟选项内容，如 **B. 需求分析**；多选题按字母顺序给字母串，如 **AC. 提高质量、缩短周期**。',
  '- 判断题：给 **正确** 或 **错误**（原选项写作对/错、T/F 时按原样）。',
  '- 填空题：按空位顺序给结果，多个空用「｜」分隔。',
  '- 计算题：只给最终结果，带单位。',
  '- 简答 / 论述 / 编程题：直接给可提交的作答内容或完整代码（标注语言），不要写"解析""思路""依据"。',
  '',
  '看不清或条件不足：先用一行写「缺：……」，再按最合理的假设给答案。',
  '数学公式用 LaTeX：行内 $...$，独立 $$...$$。'
].join('\n');

/** v1.2.2 之前的默认提示词（带「## 解析」）。存在 storage 里的老配置要被当成默认值升级掉。 */
const LEGACY_SYSTEM_PROMPT = [
  '你是一位严谨、专业的全学科答疑老师，服务对象是中国的大学生与中学生。用户会给你一张题目截图，或一段题目文字。',
  '',
  '回答要求：',
  '1. 先把题目读完：注意题干关键词、单位、限定条件，以及选项是否被完整截取。',
  '2. 直接给结论，再给解析，严格使用下面的 Markdown 结构，不要有任何开场白：',
  '',
  '## 答案',
  '（选择题：先给出选项字母，如 **B**，再写该选项内容；多选题按字母顺序，如 **AC**；判断题写「正确」或「错误」；填空题按空位顺序给结果；计算题给最终结果；编程题给完整可运行代码并标注语言）',
  '',
  '## 解析',
  '（分步骤说明思路与关键依据，指出易错点；涉及计算时写出主要中间步骤）',
  '',
  '3. 数学公式一律使用 LaTeX：行内用 $...$，独立公式用 $$...$$。',
  '4. 若截图不完整、看不清或缺少必要条件：先用一行说明缺少什么，再基于最合理的假设作答，并标注「（基于假设）」。',
  '5. 不要复述题目全文，不要输出「好的」「以下是解答」这类客套话。'
].join('\n');

const DEFAULT_SETTINGS = {
  provider: 'qwen',
  baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
  model: 'qwen-vl-max-latest',
  apiKey: '',
  temperature: 0.2,
  maxTokens: 0,
  stream: true,
  selectionBubble: true,
  autoSearch: false,
  autoBlurStop: false,
  autoAdvance: true,
  autoPace: 'human',
  autoGui: true,
  autoHidden: 'auto',
  autoBatch: 6,
  autoConfidence: 0,
  systemPrompt: DEFAULT_SYSTEM_PROMPT
};

/**
 * 自动答题专用系统提示词：只要答案，不要解析。
 * 面板里的答疑用 DEFAULT_SYSTEM_PROMPT（Markdown + 解析），两者不能混用 ——
 * 混用的结果就是模型回一段解析，自动答题那边解析不出选项字母。
 */
const AUTO_SYSTEM_PROMPT = [
  '你是答题内核。输入是从考试页面直接抓下来的题目（已去掉页面按钮、题号、分值等无关内容）。',
  '只输出一个 JSON 对象，不要 Markdown、不要代码块围栏、不要任何解释或解析。',
  '格式：{"answers":[{"i":1,"answer":["B"],"answerText":"","confidence":0.9}]}',
  '规则：',
  '1. i 与输入题目的 i 一一对应，一道都不能漏、不能多、不能换序。',
  '2. 单选题 answer 只放 1 个字母；多选题放全部正确字母；判断题用选项里「正确 / 错误」对应的字母。',
  '3. 填空题、简答题把最终答案写进 answerText，不写过程、不写「答案：」前缀。',
  '4. 字母必须是输入里真实存在的选项字母；字母定不下来但知道内容时，把内容写进 answerText。',
  '5. confidence 是 0~1 的小数；不确定也给最可能的答案，把 confidence 写低。'
].join('\n');

const HISTORY_LIMIT = 40;
const INJECT_FILES = ['content/md.js', 'content/panel-css.js', 'content/overlay.js', 'content/auto.js'];

/* ---------------- 原生输入桥（Native Messaging） ---------------- */
const NATIVE_HOST = 'com.zhuyao.uictl';

/**
 * 原生宿主走"常驻端口"（connectNative），不走 sendNativeMessage。
 * 原因：sendNativeMessage 每次调用都会新起一个宿主进程，
 * 每次点击都伴随一次进程创建 —— 录屏里能看到控制台闪一下，
 * 装了行为采集的机器上也能记到异常进程。常驻端口只在首次连接时起进程，
 * 之后全程复用同一个宿主，静默无痕。
 */
let nativePort = null;
let nativeSeq = 0;
const nativePending = new Map();

function nativeDisconnect() {
  if (nativePort) {
    try { nativePort.disconnect(); } catch (e) {}
  }
  nativePort = null;
  for (const [, p] of nativePending) p({ ok: false, error: 'native port closed' });
  nativePending.clear();
}

function ensureNativePort() {
  if (nativePort) return nativePort;
  nativePort = chrome.runtime.connectNative(NATIVE_HOST);
  nativePort.onMessage.addListener((msg) => {
    const key = (msg && msg.id) || 0;
    const resolve = nativePending.get(key);
    if (resolve) { nativePending.delete(key); resolve(msg); }
  });
  nativePort.onDisconnect.addListener(() => {
    const err = chrome.runtime.lastError; // 必须读一次，否则控制台会刷错误
    if (err) {
      for (const [, p] of nativePending) {
        p({
          ok: false,
          error: 'Native 宿主未连接：' + err.message + '（执行 scripts\\install-uictl.ps1 -ExtensionId <扩展ID> 注册）'
        });
      }
      nativePending.clear();
    }
    nativePort = null;
  });
  return nativePort;
}

function nativeCall(op) {
  return new Promise((resolve) => {
    try {
      const port = ensureNativePort();
      if (!port) { resolve({ ok: false, error: '宿主连接失败' }); return; }
      const id = ++nativeSeq;
      const timer = setTimeout(() => {
        nativePending.delete(id);
        resolve({ ok: false, error: '宿主超时' });
      }, 15000);
      nativePending.set(id, (msg) => { clearTimeout(timer); resolve(msg || { ok: false, error: '空回包' }); });
      port.postMessage(Object.assign({ id }, op));
    } catch (e) {
      resolve({ ok: false, error: shortError(e.message) });
    }
  });
}

/* ---------------- 隐身模式（反检测） ---------------- */

const STEALTH_ID = 'ai-souti-stealth';
const ALL_ORIGINS = ['*://*/*'];

/**
 * 按存储里的开关注册 / 注销 MAIN world 的 document_start 补丁。
 * 必须在页面自己的脚本之前执行，所以只走声明式注册，不走点击时注入。
 */
let stealthJob = null;

function syncStealth() {
  if (stealthJob) return stealthJob;
  stealthJob = (async () => {
    const { stealth } = await chrome.storage.local.get('stealth');
    const want = Boolean(stealth && stealth.enabled);

    let registered = [];
    try {
      registered = await chrome.scripting.getRegisteredContentScripts({ ids: [STEALTH_ID] });
    } catch (e) {
      registered = [];
    }
    const isOn = Array.isArray(registered) && registered.length > 0;

    if (!want) {
      if (isOn) {
        try { await chrome.scripting.unregisterContentScripts({ ids: [STEALTH_ID] }); } catch (e) { /* ignore */ }
      }
      return { ok: true, enabled: false };
    }

    let granted = false;
    try { granted = await chrome.permissions.contains({ origins: ALL_ORIGINS }); } catch (e) { granted = false; }
    if (!granted) return { ok: false, enabled: false, error: 'NO_PERMISSION' };

    try {
      if (isOn) {
        try { await chrome.scripting.unregisterContentScripts({ ids: [STEALTH_ID] }); } catch (e) { /* ignore */ }
      }
      await chrome.scripting.registerContentScripts([{
        id: STEALTH_ID,
        matches: ALL_ORIGINS,
        js: ['content/stealth.js'],
        runAt: 'document_start',
        allFrames: true,
        world: 'MAIN',
        persistAcrossSessions: true
      }]);
      return { ok: true, enabled: true };
    } catch (e) {
      console.warn('[AI 搜题] 隐身补丁注册失败', e);
      return { ok: false, enabled: false, error: shortError((e && e.message) || e) };
    }
  })();
  return stealthJob.finally(() => { stealthJob = null; });
}

chrome.runtime.onStartup.addListener(() => { syncStealth(); });
chrome.permissions.onAdded.addListener(() => { syncStealth(); });
chrome.permissions.onRemoved.addListener(() => { syncStealth(); });
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes.stealth) syncStealth();
});

/* ---------------- 基础工具 ---------------- */

function getSettings() {
  return chrome.storage.local.get('settings').then(({ settings }) => {
    const s = { ...DEFAULT_SETTINGS, ...(settings || {}) };
    // 老配置里躺着的还是旧默认提示词（带「## 解析」）→ 当默认值处理，升级成"只给答案"
    const saved = String(s.systemPrompt || '').trim();
    if (!saved || saved === LEGACY_SYSTEM_PROMPT.trim()) s.systemPrompt = DEFAULT_SYSTEM_PROMPT;
    return s;
  });
}

function endpointOf(baseUrl) {
  const raw = String(baseUrl || '').trim().replace(/\/+$/, '');
  if (!raw) throw new Error('接口地址为空，请先在设置里填写 Base URL');
  if (/\/chat\/completions$/i.test(raw)) return raw;
  return raw + '/chat/completions';
}

function errorMessageOf(payload) {
  if (!payload) return '';
  if (typeof payload === 'string') return payload;
  if (payload.error) {
    if (typeof payload.error === 'string') return payload.error;
    return payload.error.message || JSON.stringify(payload.error);
  }
  return payload.message || '';
}

function shortError(text, max = 320) {
  const s = String(text || '').replace(/\s+/g, ' ').trim();
  return s.length > max ? s.slice(0, max) + '…' : s;
}

/* ---------------- 安装 / 菜单 ---------------- */

chrome.runtime.onInstalled.addListener(async (details) => {
  const { settings } = await chrome.storage.local.get('settings');
  if (!settings) await chrome.storage.local.set({ settings: DEFAULT_SETTINGS });
  setupContextMenu();
  syncStealth();
  if (details.reason === 'install') chrome.runtime.openOptionsPage();
});

// 每次 Service Worker 启动都确保右键菜单存在（扩展重载后菜单会丢失）
setupContextMenu();

function setupContextMenu() {
  chrome.contextMenus.removeAll(() => {
    try {
      chrome.contextMenus.create({
        id: 'ai-souti-selection',
        title: '用 AI 解答选中的题目',
        contexts: ['selection']
      });
    } catch (e) {
      /* 忽略重复创建 */
    }
  });
}

/* ---------------- 注入与截屏 ---------------- */

async function inject(tabId) {
  try {
    // 题目经常在跨域 iframe 里：能注的全注，注不进去再退回主框架
    await chrome.scripting.executeScript({
      target: { tabId, allFrames: true },
      files: INJECT_FILES
    });
  } catch (e) {
    await chrome.scripting.executeScript({
      target: { tabId, allFrames: false },
      files: INJECT_FILES
    });
  }
}

async function activeTab() {
  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  return tab;
}

function isWebPage(url) {
  // 少数情况下（权限尚未生效）拿不到 url，此时先尝试注入，失败再提示
  if (!url) return true;
  return /^https?:\/\//i.test(url);
}

async function startCapture(tab) {
  if (!tab || !tab.id) return;
  if (!isWebPage(tab.url)) {
    // Chrome 内部页面、扩展商店等无法注入脚本
    chrome.action.setBadgeBackgroundColor({ color: '#ef4444' });
    chrome.action.setBadgeText({ text: '×', tabId: tab.id });
    setTimeout(() => chrome.action.setBadgeText({ text: '', tabId: tab.id }), 1500);
    return;
  }
  let fresh = false;
  try {
    const have = await probeScripts(tab.id);
    if (!have || !have.overlay) {
      await inject(tab.id);
      fresh = true;
    }
  } catch (e) {
    console.warn('[AI 搜题] 注入失败', e);
    chrome.action.setBadgeBackgroundColor({ color: '#ef4444' });
    chrome.action.setBadgeText({ text: '!', tabId: tab.id });
    setTimeout(() => chrome.action.setBadgeText({ text: '', tabId: tab.id }), 2000);
  }
  // 框选由这条消息显式启动，不再靠"二次注入"这个副作用
  const fire = () => chrome.tabs.sendMessage(tab.id, { type: 'AI_SOUTI_START_SELECT' }).catch(() => {});
  if (fresh) setTimeout(fire, 120);
  else fire();
}

chrome.action.onClicked.addListener((tab) => startCapture(tab));

chrome.commands.onCommand.addListener(async (command) => {
  if (command === 'toggle-panel') {
    // 隐藏/显示面板：只发给已经注入过的页面，没注入就什么都不做
    const tab = await activeTab();
    if (tab && tab.id) {
      chrome.tabs.sendMessage(tab.id, { type: 'AI_SOUTI_TOGGLE_PANEL' }).catch(() => {});
    }
    return;
  }
  // Alt+X：注入页面脚本 → 显式发 AI_SOUTI_START_SELECT 进入框选
  if (command !== 'capture-question' && command !== 'capture-question-quick') return;
  const tab = await activeTab();
  await startCapture(tab);
});

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  if (info.menuItemId !== 'ai-souti-selection' || !tab || !tab.id) return;
  const text = String(info.selectionText || '').trim();
  if (!text) return;
  try {
    await inject(tab.id);
    await chrome.tabs.sendMessage(tab.id, { type: 'AI_SOUTI_ASK_TEXT', text });
  } catch (e) {
    console.warn('[AI 搜题] 划词解答失败', e);
  }
});

/* ---------------- 消息处理 ---------------- */

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  const type = msg && msg.type;

  if (type === 'AI_SOUTI_CAPTURE') {
    (async () => {
      try {
        const windowId = sender.tab ? sender.tab.windowId : undefined;
        sendResponse({ ok: true, dataUrl: await captureTab(windowId) });
      } catch (e) {
        sendResponse({ ok: false, error: String((e && e.message) || e) });
      }
    })();
    return true;
  }

  if (type === 'AI_SOUTI_STEALTH_GET') {
    (async () => {
      const { stealth } = await chrome.storage.local.get('stealth');
      let registered = [];
      try { registered = await chrome.scripting.getRegisteredContentScripts({ ids: [STEALTH_ID] }); } catch (e) { registered = []; }
      let granted = false;
      try { granted = await chrome.permissions.contains({ origins: ALL_ORIGINS }); } catch (e) { granted = false; }
      sendResponse({
        ok: true,
        enabled: Boolean(stealth && stealth.enabled) && registered.length > 0,
        wanted: Boolean(stealth && stealth.enabled),
        granted,
        error: (stealth && stealth.error) || ''
      });
    })();
    return true;
  }

  if (type === 'AI_SOUTI_STEALTH_SET') {
    (async () => {
      const enabled = Boolean(msg.enabled);
      await chrome.storage.local.set({ stealth: { enabled } });
      const result = await syncStealth();
      if (!result.ok && enabled) await chrome.storage.local.set({ stealth: { enabled: false, error: result.error || 'FAILED' } });
      sendResponse(result);
    })();
    return true;
  }

  /**
   * 自动答题开跑前的「切屏保险」：
   * 1) 确认隐身补丁已注册；2) 逐个 frame 检查 MAIN world 里补丁是否真的打过；
   * 3) 没打的（页面在开关打开之前就加载完的）就地补一针，返回是否晚补。
   * 补丁用 Symbol 幂等，重复注入无副作用。
   */
  if (type === 'AI_SOUTI_STEALTH_ENSURE') {
    (async () => {
      try {
      const tabId = sender.tab && sender.tab.id;
      if (!tabId) { sendResponse({ ok: false, error: 'NO_TAB' }); return; }
      let granted = false;
      try { granted = await chrome.permissions.contains({ origins: ALL_ORIGINS }); } catch (e) { granted = false; }
      const reg = await syncStealth().catch(() => ({ ok: false }));

      const probeFrames = async () => {
        const res = await chrome.scripting.executeScript({
          target: { tabId, allFrames: true },
          world: 'MAIN',
          func: () => Object.prototype.hasOwnProperty.call(window, Symbol.for('aq.stealth.v1'))
        });
        return (res || []).map((x) => ({ frameId: x.frameId, patched: Boolean(x.result) }));
      };

      let frames;
      try {
        frames = await probeFrames();
      } catch (e) {
        sendResponse({ ok: false, error: shortError((e && e.message) || e), registered: Boolean(reg && reg.enabled), granted });
        return;
      }

      const missing = frames.filter((f) => !f.patched);
      let latePatched = 0;
      if (missing.length) {
        try {
          await chrome.scripting.executeScript({
            target: { tabId, allFrames: true },
            world: 'MAIN',
            files: ['content/stealth.js']
          });
          const again = await probeFrames();
          frames = again;
          latePatched = again.filter((f) => f.patched).length;
        } catch (e) {
          sendResponse({ ok: false, error: shortError((e && e.message) || e), registered: Boolean(reg && reg.enabled), granted, frames });
          return;
        }
      }

      const patchedAll = frames.length > 0 && frames.every((f) => f.patched);
      sendResponse({
        ok: patchedAll,
        registered: Boolean(reg && reg.enabled),
        granted,
        frames,
        total: frames.length,
        unpatched: frames.filter((f) => !f.patched).length,
        latePatched
      });
      } catch (e) {
        // 任何一步炸掉都要回包，否则页面侧会收到 "message channel closed" 的未捕获 rejection
        sendResponse({ ok: false, error: shortError((e && e.message) || e) });
      }
    })();
    return true;
  }

  // 子框架（题目所在 iframe）里按快捷键 / 划词 → 交给顶层面板处理
  if (type === 'AI_SOUTI_FRAME_EVENT') {
    const tabId = sender.tab && sender.tab.id;
    if (tabId && typeof sender.frameId === 'number' && sender.frameId !== 0) {
      chrome.tabs
        .sendMessage(tabId, { type: 'AI_SOUTI_FRAME_FORWARD', kind: msg.kind, text: msg.text }, { frameId: 0 })
        .catch(() => {});
    }
    sendResponse({ ok: true });
    return false;
  }

  if (type === 'AI_SOUTI_GET_SETTINGS') {
    (async () => {
      const s = await getSettings();
      sendResponse({
        ...s,
        apiKey: '',
        hasKey: Boolean(String(s.apiKey || '').trim()),
        defaultPrompt: DEFAULT_SYSTEM_PROMPT
      });
    })();
    return true;
  }

  if (type === 'AI_SOUTI_GET_HISTORY') {
    (async () => {
      const { history } = await chrome.storage.local.get('history');
      sendResponse({ ok: true, items: Array.isArray(history) ? history : [] });
    })();
    return true;
  }

  if (type === 'AI_SOUTI_ADD_HISTORY') {
    (async () => {
      const item = msg.item || {};
      const { history } = await chrome.storage.local.get('history');
      const list = Array.isArray(history) ? history : [];
      list.unshift(item);
      await chrome.storage.local.set({ history: list.slice(0, HISTORY_LIMIT) });
      sendResponse({ ok: true });
    })();
    return true;
  }

  if (type === 'AI_SOUTI_CLEAR_HISTORY') {
    (async () => {
      await chrome.storage.local.set({ history: [] });
      sendResponse({ ok: true });
    })();
    return true;
  }

  // 自动答题状态 → 扩展图标徽标（浏览器 UI 层，页面侧完全不可见）
  if (type === 'AI_SOUTI_AUTO_STATE') {
    const map = {
      start: { text: '▶', color: '#2563eb' },
      done: { text: '✓', color: '#16a34a' },
      error: { text: '!', color: '#dc2626' },
      stop: { text: '■', color: '#6b7280' }
    };
    const s = map[msg.state];
    if (s) {
      try {
        chrome.action.setBadgeBackgroundColor({ color: s.color });
        chrome.action.setBadgeText({ text: s.text });
        if (msg.state === 'done' || msg.state === 'error' || msg.state === 'stop') {
          setTimeout(() => { try { chrome.action.setBadgeText({ text: '' }); } catch (e) {} }, 8000);
        }
      } catch (e) { /* ignore */ }
    }
    sendResponse({ ok: true });
    return false;
  }

  // 自动答题执行层：把点击 / 输入交给原生宿主，走真实 SendInput（isTrusted=true）
  if (type === 'AI_SOUTI_AUTO_NATIVE') {
    nativeCall(msg.op || {}).then(
      (resp) => sendResponse(resp),
      (e) => sendResponse({ ok: false, error: String((e && e.message) || e) })
    );
    return true;
  }

  if (type === 'AI_SOUTI_OPEN_OPTIONS') {
    chrome.runtime.openOptionsPage();
    sendResponse({ ok: true });
    return false;
  }

  return false;
});

/* ---------------- 自动答题的浏览器级命令 ---------------- */

/**
 * 全部注册在 chrome.commands：Alt+Y 开始、Alt+U 停止。
 * 键位能在 chrome://extensions/shortcuts 里改；页面内不再有第二套兜底键。
 */
const AUTO_COMMANDS = { 'auto-answer': 'run', 'auto-stop': 'stop' };

/**
 * 只在"确实没注入过"时才 inject。
 * 坑：overlay.js 被二次注入时会主动进入框选（那是给点图标重拍准备的），
 * 如果每条命令都无脑 inject，按自动答题就会弹出截图框。先 ping 一下再决定。
 */
async function probeScripts(tabId) {
  try {
    const probe = await chrome.scripting.executeScript({
      target: { tabId },
      func: () => ({ overlay: Boolean(window.__AI_SOUTI__), auto: Boolean(window.__aisAuto) })
    });
    return (probe && probe[0] && probe[0].result) || null;
  } catch (e) {
    return null;
  }
}

async function ensureInjected(tabId) {
  let have = await probeScripts(tabId);

  // 两个都在：什么都不做（这是最关键的一条 —— 再 inject 一次会让 overlay 进框选）
  if (have && have.overlay && have.auto) return false;

  // 只有 overlay：只补引擎，避免 overlay 二次注入触发截图
  if (have && have.overlay && !have.auto) {
    try {
      await chrome.scripting.executeScript({ target: { tabId, allFrames: false }, files: ['content/auto.js'] });
      return true;
    } catch (e) { /* 落到全量注入 */ }
  }

  try { await inject(tabId); } catch (e) { /* ignore */ }
  return true;
}

/**
 * 考试页经常把题目放在 iframe 里。哪个 frame 的选项最多，就让哪个 frame 干活，
 * 否则顶层 frame 里 scan() 什么都找不到，表现就是"按了没反应"。
 */
async function findWorkFrame(tabId) {
  try {
    const res = await chrome.scripting.executeScript({
      target: { tabId, allFrames: true },
      func: () => {
        const n = document.querySelectorAll('input[type=radio],input[type=checkbox],[role=radio],[role=checkbox]').length;
        const t = (document.body && document.body.innerText || '').length;
        return { n, t };
      }
    });
    const rows = (res || []).filter((x) => x && x.result);
    rows.sort((a, b) => (b.result.n - a.result.n) || (b.result.t - a.result.t));
    if (rows.length && rows[0].result.n > 0) return rows[0].frameId;
    return rows.length ? rows[0].frameId : 0;
  } catch (e) {
    return 0;
  }
}

function pingFrame(tabId, frameId) {
  const opts = typeof frameId === 'number' ? { frameId } : {};
  return chrome.tabs.sendMessage(tabId, { type: 'AI_SOUTI_PING' }, opts).catch(() => null);
}

chrome.commands.onCommand.addListener(async (command) => {
  const cmd = AUTO_COMMANDS[command];
  if (!cmd) return;
  const tab = await activeTab();
  if (!tab || !tab.id || !isWebPage(tab.url)) return;

  let frameId;
  if (cmd === 'run' || cmd === 'preview') frameId = await findWorkFrame(tab.id);

  const pong = await pingFrame(tab.id, typeof frameId === 'number' ? frameId : 0);
  if (!pong || !pong.ready) {
    try { await inject(tab.id); } catch (e) { /* ignore */ }
    await new Promise((r) => setTimeout(r, 180));
  }
  // run / preview 只发给干活的那个 frame；stop 广播给所有 frame，保证一定能停
  const opts = typeof frameId === 'number' ? { frameId } : {};
  chrome.tabs.sendMessage(tab.id, { type: 'AI_SOUTI_AUTO_CMD', cmd }, opts).catch(() => {});
});

/* ---------------- 大模型请求（流式） ---------------- */

chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== 'ai-souti-llm') return;

  const controller = new AbortController();
  let stopped = false;
  let timeoutId = 0;
  const clearTimer = () => {
    clearTimeout(timeoutId);
    timeoutId = 0;
  };

  port.onDisconnect.addListener(() => {
    stopped = true;
    clearTimer();
    controller.abort();
  });

  port.onMessage.addListener((msg) => {
    if (!msg || msg.type !== 'ask') return;
    clearTimer();
    timeoutId = setTimeout(() => {
      controller.abort();
      post(port, {
        type: 'error',
        code: 'TIMEOUT',
        message: '请求超时（180 秒未完成）。请检查网络，或换一个更快的模型。'
      });
    }, 180000);
    // 请求结束（含失败）后立刻清掉计时器，避免之后误报超时
    runAsk(port, msg, controller, () => stopped).finally(clearTimer);
  });
});

/**
 * captureVisibleTab 有两个坑：标签页未激活会直接失败，连续调用还有每秒 2 次的上限。
 * 这里做 3 次退避重试，覆盖「刚点完快捷键就连拍」的情况。
 */
async function captureTab(windowId) {
  let lastErr = null;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      return await chrome.tabs.captureVisibleTab(windowId, { format: 'jpeg', quality: 92 });
    } catch (e) {
      lastErr = e;
      await new Promise((resolve) => setTimeout(resolve, 90 + attempt * 120));
    }
  }
  throw lastErr || new Error('截图失败');
}

function post(port, data) {
  try {
    port.postMessage(data);
  } catch (e) {
    /* 端口已断开 */
  }
}

function buildMessages(settings, req) {
  const auto = req.purpose === 'auto';
  const system = String(
    req.system || (auto ? AUTO_SYSTEM_PROMPT : '') || settings.systemPrompt || DEFAULT_SYSTEM_PROMPT
  ).trim();
  const messages = [{ role: 'system', content: system }];

  const withImage = () => {
    messages.push({
      role: 'user',
      content: [
        { type: 'image_url', image_url: { url: req.image } },
        { type: 'text', text: req.text ? String(req.text) : '请给出答案。' }
      ]
    });
  };

  if (req.followUp) {
    if (req.image) withImage();
    else messages.push({ role: 'user', content: '题目：\n\n' + String(req.initialText || '') });
    for (const turn of req.history || []) {
      if (!turn) continue;
      if (turn.user) messages.push({ role: 'user', content: String(turn.user) });
      if (turn.assistant) messages.push({ role: 'assistant', content: String(turn.assistant) });
    }
    messages.push({ role: 'user', content: String(req.text || '').trim() || '请继续说明。' });
  } else if (req.image) {
    withImage();
  } else if (auto) {
    // 自动答题：题目原文直接给，不加"请解答"这类客套前缀（会诱导模型写解析）
    messages.push({ role: 'user', content: String(req.text || '').trim() });
  } else {
    messages.push({ role: 'user', content: '题目：\n\n' + String(req.text || '').trim() });
  }

  return messages;
}

/**
 * 联网搜索：各家参数名不同，按 Base URL 认服务商。
 * 认不出来的服务商就不加参数 —— 少一个参数最多是没搜到，多一个参数可能直接 400。
 */
function applySearchParams(body, settings) {
  const base = String(settings.baseUrl || '').toLowerCase();
  if (/dashscope|aliyuncs/.test(base)) {
    body.enable_search = true;                       // 百炼：通义系列自带的联网搜索
    return 'dashscope';
  }
  if (/bigmodel|zhipu/.test(base)) {
    body.tools = [{ type: 'web_search', web_search: { enable: true, search_result: true } }];
    return 'zhipu';
  }
  return '';
}

function extractText(json) {
  const choice = json && json.choices && json.choices[0];
  if (!choice) return '';
  const holder = choice.delta || choice.message;
  if (!holder) return '';
  const content = holder.content;
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content.map((part) => (part && (part.text || part.content || '')) || '').join('');
  }
  return '';
}

async function runAsk(port, req, controller, isStopped) {
  let settings;
  try {
    settings = await getSettings();
  } catch (e) {
    post(port, { type: 'error', code: 'SETTINGS', message: '读取配置失败：' + shortError(e.message) });
    return;
  }

  if (!String(settings.apiKey || '').trim()) {
    post(port, { type: 'error', code: 'NO_KEY', message: '还没有配置 API Key' });
    return;
  }
  if (!String(settings.model || '').trim()) {
    post(port, { type: 'error', code: 'NO_MODEL', message: '还没有选择模型名称' });
    return;
  }

  let url;
  try {
    url = endpointOf(settings.baseUrl);
  } catch (e) {
    post(port, { type: 'error', code: 'BAD_URL', message: e.message });
    return;
  }

  const body = {
    model: String(settings.model).trim(),
    messages: buildMessages(settings, req),
    temperature: Number(settings.temperature) || 0,
    stream: settings.stream !== false
  };
  if (Number(settings.maxTokens) > 0) body.max_tokens = Number(settings.maxTokens);
  // 自动答题只要 JSON：把温度压死，别让模型自由发挥写解析
  if (req.purpose === 'auto') body.temperature = Math.min(Number(settings.temperature) || 0, 0.3);
  const searchMode = req.search ? applySearchParams(body, settings) : '';
  if (req.search && !searchMode) console.warn('[AI 搜题] 该服务商没有内置联网搜索参数，本次按普通推理作答');

  post(port, { type: 'meta', model: body.model, search: searchMode || undefined });

  const send = () =>
    fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer ' + String(settings.apiKey).trim()
      },
      body: JSON.stringify(body),
      signal: controller.signal
    });

  let res;
  try {
    res = await send();
  } catch (e) {
    if (isStopped() || controller.signal.aborted) return;
    post(port, {
      type: 'error',
      code: 'NETWORK',
      message:
        '网络请求失败：' +
        shortError(e.message) +
        '。请检查 Base URL 是否正确、是否已授权该域名、以及网络是否需要代理。'
    });
    return;
  }

  // 有的模型 / 网关不认联网搜索参数：明确报错就去掉参数重发一次，别让整题直接失败
  if (!res.ok && (body.enable_search || body.tools)) {
    let peek = '';
    try { peek = await res.clone().text(); } catch (e) { peek = ''; }
    if (!peek || /search|tool|param|argument|invalid/i.test(peek)) {
      delete body.enable_search;
      delete body.tools;
      try { res = await send(); } catch (e) { /* 保留第一次的失败响应 */ }
    }
  }

  if (!res.ok) {
    let detail = '';
    try {
      const text = await res.text();
      try {
        detail = errorMessageOf(JSON.parse(text));
      } catch (e) {
        detail = text;
      }
    } catch (e) {
      detail = '';
    }
    const hint =
      res.status === 401 || res.status === 403
        ? '（API Key 无效或没有该模型权限）'
        : res.status === 404
          ? '（接口地址或模型名不对）'
          : res.status === 429
            ? '（请求过于频繁 / 额度不足）'
            : '';
    post(port, {
      type: 'error',
      code: 'HTTP',
      status: res.status,
      message: 'HTTP ' + res.status + ' ' + hint + ' ' + shortError(detail)
    });
    return;
  }

  const contentType = (res.headers.get('content-type') || '').toLowerCase();
  // 有些网关返回 text/plain 或缺失 content-type，只要不是 JSON 就按 SSE 处理
  const wantsStream = body.stream && !contentType.includes('application/json');

  if (!wantsStream) {
    let json = null;
    try {
      const text = await res.text();
      json = JSON.parse(text);
    } catch (e) {
      post(port, { type: 'error', code: 'PARSE', message: '返回内容无法解析：' + shortError(e.message) });
      return;
    }
    const err = errorMessageOf(json.error);
    if (err) {
      post(port, { type: 'error', code: 'API', message: err });
      return;
    }
    const text = extractText(json);
    post(port, { type: 'done', text: text || '（模型没有返回内容）' });
    return;
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder('utf-8');
  let buffer = '';
  let full = '';

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      let index;
      while ((index = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, index).replace(/\r$/, '');
        buffer = buffer.slice(index + 1);
        if (!line || line.startsWith(':')) continue;
        if (!line.startsWith('data:')) continue;
        const data = line.slice(5).trim();
        if (!data || data === '[DONE]') continue;

        let json;
        try {
          json = JSON.parse(data);
        } catch (e) {
          continue;
        }
        const err = errorMessageOf(json.error);
        if (err) {
          post(port, { type: 'error', code: 'API', message: err });
          return;
        }
        const delta = extractText(json);
        if (delta) {
          full += delta;
          post(port, { type: 'delta', text: delta });
        }
      }
    }
  } catch (e) {
    if (!isStopped() && !controller.signal.aborted) {
      post(port, { type: 'error', code: 'STREAM', message: '接收回答时中断：' + shortError(e.message) });
      return;
    }
  } finally {
    try {
      reader.releaseLock();
    } catch (e) {
      /* ignore */
    }
  }

  if (!isStopped()) post(port, { type: 'done', text: full });
}
