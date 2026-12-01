/* AI 搜题助手 · 后台 Service Worker
 * 职责：注入页面脚本、截取可视区域、保存设置与历史、代理大模型请求（流式）。
 * API Key 只在这里读取，不进入页面上下文。 */
'use strict';

const DEFAULT_SYSTEM_PROMPT = [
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
  systemPrompt: DEFAULT_SYSTEM_PROMPT
};

const HISTORY_LIMIT = 40;
const INJECT_FILES = ['content/md.js', 'content/panel-css.js', 'content/overlay.js'];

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
  return chrome.storage.local.get('settings').then(({ settings }) => ({
    ...DEFAULT_SETTINGS,
    ...(settings || {})
  }));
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
  try {
    await inject(tab.id);
  } catch (e) {
    console.warn('[AI 搜题] 注入失败', e);
    chrome.action.setBadgeBackgroundColor({ color: '#ef4444' });
    chrome.action.setBadgeText({ text: '!', tabId: tab.id });
    setTimeout(() => chrome.action.setBadgeText({ text: '', tabId: tab.id }), 2000);
  }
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
  // Alt+X 与 Alt+S 走同一条路径：注入页面脚本 → 进入框选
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

  if (type === 'AI_SOUTI_OPEN_OPTIONS') {
    chrome.runtime.openOptionsPage();
    sendResponse({ ok: true });
    return false;
  }

  return false;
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
  const system = String(settings.systemPrompt || DEFAULT_SYSTEM_PROMPT).trim();
  const messages = [{ role: 'system', content: system }];

  const withImage = () => {
    messages.push({
      role: 'user',
      content: [
        { type: 'image_url', image_url: { url: req.image } },
        { type: 'text', text: '请解答图片中的题目。' }
      ]
    });
  };

  if (req.followUp) {
    if (req.image) withImage();
    else messages.push({ role: 'user', content: '请解答下面的题目：\n\n' + String(req.initialText || '') });
    for (const turn of req.history || []) {
      if (!turn) continue;
      if (turn.user) messages.push({ role: 'user', content: String(turn.user) });
      if (turn.assistant) messages.push({ role: 'assistant', content: String(turn.assistant) });
    }
    messages.push({ role: 'user', content: String(req.text || '').trim() || '请继续说明。' });
  } else if (req.image) {
    withImage();
  } else {
    messages.push({ role: 'user', content: '请解答下面的题目：\n\n' + String(req.text || '').trim() });
  }

  return messages;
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

  post(port, { type: 'meta', model: body.model });

  let res;
  try {
    res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer ' + String(settings.apiKey).trim()
      },
      body: JSON.stringify(body),
      signal: controller.signal
    });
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
