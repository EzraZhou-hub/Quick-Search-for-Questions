'use strict';

const PRESETS = [
  {
    id: 'qwen',
    name: '阿里云百炼 · Qwen-VL（推荐，国内直连）',
    baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    model: 'qwen-vl-max-latest',
    keyUrl: 'https://bailian.console.aliyun.com/',
    hint: '识图能力强、中文题目友好。也可用 qwen-vl-plus、qwen2.5-vl-72b-instruct。'
  },
  {
    id: 'zhipu',
    name: '智谱 AI · GLM-4V',
    baseUrl: 'https://open.bigmodel.cn/api/paas/v4',
    model: 'glm-4v-plus',
    keyUrl: 'https://open.bigmodel.cn/usercenter/apikeys',
    hint: '也可用 glm-4v-flash（有免费额度）。'
  },
  {
    id: 'moonshot',
    name: '月之暗面 · Kimi 视觉',
    baseUrl: 'https://api.moonshot.cn/v1',
    model: 'kimi-latest',
    keyUrl: 'https://platform.moonshot.cn/console/api-keys',
    hint: 'kimi-latest 支持图片输入；moonshot-v1-*-vision-preview 系列也可。'
  },
  {
    id: 'doubao',
    name: '火山方舟 · 豆包视觉',
    baseUrl: 'https://ark.cn-beijing.volces.com/api/v3',
    model: '',
    keyUrl: 'https://console.volcengine.com/ark',
    hint: '需先在方舟控制台创建「推理接入点」，把接入点 ID（ep-xxxxxxxx）或模型 ID 填到这里。'
  },
  {
    id: 'siliconflow',
    name: '硅基流动 · Qwen2.5-VL',
    baseUrl: 'https://api.siliconflow.cn/v1',
    model: 'Qwen/Qwen2.5-VL-72B-Instruct',
    keyUrl: 'https://cloud.siliconflow.cn/account/ak',
    hint: '聚合平台，也可换用其他视觉模型。'
  },
  {
    id: 'openai',
    name: 'OpenAI · GPT-4o mini',
    baseUrl: 'https://api.openai.com/v1',
    model: 'gpt-4o-mini',
    keyUrl: 'https://platform.openai.com/api-keys',
    hint: '需要可直连 OpenAI 的网络环境。'
  },
  {
    id: 'openrouter',
    name: 'OpenRouter · 多模型聚合',
    baseUrl: 'https://openrouter.ai/api/v1',
    model: 'qwen/qwen2.5-vl-72b-instruct',
    keyUrl: 'https://openrouter.ai/keys',
    hint: '一个 Key 调多家模型，模型名以官网列表为准。'
  },
  {
    id: 'deepseek',
    name: 'DeepSeek · 多模态（支持截图）',
    baseUrl: 'https://api.deepseek.com/v1',
    model: 'deepseek-flash',
    legacyModels: ['deepseek-chat', 'deepseek-v4.1-flash'],
    keyUrl: 'https://platform.deepseek.com/api_keys',
    hint: '官方可用的模型名只有两个：deepseek-flash（快）、deepseek-v4-pro（强）。填别的会直接 400。'
  },
  {
    id: 'custom',
    name: '自定义 · 任意 OpenAI 兼容接口',
    baseUrl: '',
    model: '',
    keyUrl: '',
    hint: '例如自建的 one-api / new-api 网关、Ollama（http://localhost:11434/v1）等。'
  }
];

const FALLBACK_PROMPT = [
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

// v1.2.2 之前的默认提示词：存储里还是它的话，自动升级成上面的"只给答案"
const LEGACY_PROMPT = [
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

const $ = (id) => document.getElementById(id);
const els = {
  provider: $('provider'),
  keyLink: $('keyLink'),
  baseUrl: $('baseUrl'),
  baseUrlHint: $('baseUrlHint'),
  apiKey: $('apiKey'),
  toggleKey: $('toggleKey'),
  model: $('model'),
  modelHint: $('modelHint'),
  temperature: $('temperature'),
  tempVal: $('tempVal'),
  maxTokens: $('maxTokens'),
  stream: $('stream'),
  selectionBubble: $('selectionBubble'),
  autoSearch: $('autoSearch'),
  autoBlurStop: $('autoBlurStop'),
  autoAdvance: $('autoAdvance'),
  autoPaceHuman: $('autoPaceHuman'),
  autoPaceFast: $('autoPaceFast'),
  autoGui: $('autoGui'),
  refreshReport: $('refreshReport'),
  autoReportBox: $('autoReportBox'),
  autoBatch: $('autoBatch'),
  autoBatchVal: $('autoBatchVal'),
  autoConfidence: $('autoConfidence'),
  autoConfidenceVal: $('autoConfidenceVal'),
  systemPrompt: $('systemPrompt'),
  resetPrompt: $('resetPrompt'),
  stealth: $('stealth'),
  stealthTag: $('stealthTag'),
  status: $('status'),
  save: $('save'),
  test: $('test')
};

let defaults = {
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
  systemPrompt: FALLBACK_PROMPT
};

let current = null;

/* ---------------- 初始化 ---------------- */

function buildProviderOptions() {
  els.provider.textContent = '';
  for (const preset of PRESETS) {
    const opt = document.createElement('option');
    opt.value = preset.id;
    opt.textContent = preset.name;
    els.provider.appendChild(opt);
  }
}

function presetOf(id) {
  return PRESETS.find((p) => p.id === id) || PRESETS[PRESETS.length - 1];
}

function detectProvider(baseUrl) {
  const url = String(baseUrl || '').replace(/\/+$/, '');
  const found = PRESETS.find((p) => p.baseUrl && p.baseUrl.replace(/\/+$/, '') === url);
  return found ? found.id : 'custom';
}

function applyPreset(preset, keepKey) {
  els.baseUrl.value = preset.baseUrl;
  els.model.value = preset.model;
  els.modelHint.textContent = preset.hint || '';
  if (preset.keyUrl) {
    els.keyLink.href = preset.keyUrl;
    els.keyLink.hidden = false;
  } else {
    els.keyLink.hidden = true;
  }
  if (!keepKey) els.apiKey.value = '';
}

async function init() {
  buildProviderOptions();

  let stored = null;
  let defaultPrompt = FALLBACK_PROMPT;
  try {
    const res = await chrome.runtime.sendMessage({ type: 'AI_SOUTI_GET_SETTINGS' });
    if (res) {
      stored = res;
      if (res.defaultPrompt) defaultPrompt = res.defaultPrompt;
      // GET_SETTINGS 出于安全会清空 apiKey，这里从本地存储补齐
      const local = await chrome.storage.local.get('settings');
      if (local && local.settings && local.settings.apiKey) res.apiKey = local.settings.apiKey;
    }
  } catch (e) {
    /* 后台未就绪时忽略 */
  }

  if (!stored) {
    try {
      const local = await chrome.storage.local.get('settings');
      stored = Object.assign({}, defaults, local.settings || {});
    } catch (e) {
      stored = Object.assign({}, defaults);
    }
  }

  current = Object.assign({}, defaults, stored, { systemPrompt: stored.systemPrompt || defaultPrompt });
  defaults.systemPrompt = defaultPrompt;

  // 存储里还是旧默认提示词（带「## 解析」）→ 当成默认值，升级为"只给答案"
  let promptUpgraded = false;
  if (!current.systemPrompt || String(current.systemPrompt).trim() === LEGACY_PROMPT.trim()) {
    current.systemPrompt = defaultPrompt;
    promptUpgraded = true;
  }

  const providerId = detectProvider(current.baseUrl);
  els.provider.value = providerId;
  const preset = presetOf(providerId);

  // 预设升级过模型名（如 deepseek-chat → deepseek-v4.1-flash）：
  // 存储里如果还是旧预设的默认值，就自动跟上来，避免"下拉是新名字、模型名还是旧的"
  let upgradedFrom = '';
  if (preset.legacyModels && current.model && preset.legacyModels.indexOf(current.model) >= 0) {
    upgradedFrom = current.model;
    current.model = preset.model;
  }
  els.baseUrl.value = current.baseUrl || preset.baseUrl;
  els.model.value = current.model || preset.model;
  els.apiKey.value = current.apiKey || '';
  els.modelHint.textContent = preset.hint || '';
  if (preset.keyUrl) {
    els.keyLink.href = preset.keyUrl;
    els.keyLink.hidden = false;
  }
  els.temperature.value = String(current.temperature == null ? 0.2 : current.temperature);
  els.tempVal.textContent = String(+(Number(els.temperature.value).toFixed(2)));
  els.maxTokens.value = current.maxTokens ? String(current.maxTokens) : '';
  els.stream.checked = current.stream !== false;
  els.selectionBubble.checked = current.selectionBubble !== false;
  els.autoSearch.checked = current.autoSearch === true;
  els.autoBlurStop.checked = current.autoBlurStop === true;
  els.autoAdvance.checked = current.autoAdvance === true;
  els.autoPaceHuman.checked = current.autoPace !== 'fast' && current.autoPace !== 'off';
  els.autoPaceFast.checked = !els.autoPaceHuman.checked;
  els.autoGui.checked = current.autoGui !== false;
  els.autoBatch.value = String(Math.min(20, Math.max(1, Number(current.autoBatch) || 6)));
  els.autoBatchVal.textContent = els.autoBatch.value;
  els.autoConfidence.value = String(current.autoConfidence == null ? 0 : Number(current.autoConfidence));
  els.autoConfidenceVal.textContent = String(+(Number(els.autoConfidence.value).toFixed(2)));
  els.systemPrompt.value = current.systemPrompt;

  validateBaseUrl();
  loadStealth();
  loadReport();

  if (upgradedFrom) {
    try {
      await chrome.storage.local.set({ settings: Object.assign({}, current) });
      setStatus('模型名已自动升级：' + upgradedFrom + ' → ' + current.model, 'ok');
    } catch (e) {
      setStatus('模型名已升级为 ' + current.model + '，请点「保存设置」', 'ok');
    }
  }

  if (promptUpgraded) {
    try {
      await chrome.storage.local.set({ settings: Object.assign({}, current) });
      if (!upgradedFrom) setStatus('默认提示词已切换为「只给答案」，想要解析可以在下方自定义', 'ok');
    } catch (e) {
      setStatus('默认提示词已切换为「只给答案」，请点「保存设置」生效', 'ok');
    }
  }
}

/* ---------------- 隐身模式 ---------------- */

async function loadStealth() {
  try {
    const res = await chrome.runtime.sendMessage({ type: 'AI_SOUTI_STEALTH_GET' });
    els.stealth.checked = !!(res && res.enabled);
  } catch (e) {
    els.stealth.checked = false;
  }
  els.stealthTag.textContent = els.stealth.checked ? '已开启' : '未开启';
}

/** 最近一次自动答题的结构化报告：不用开 F12 也知道它识别到几题、卡在哪一步 */
async function loadReport() {
  const box = els.autoReportBox;
  if (!box) return;
  let r = null;
  try {
    r = await chrome.storage.local.get('autoReport');
  } catch (e) {
    box.textContent = '读不到记录：' + e.message;
    return;
  }
  const rep = r && r.autoReport;
  if (!rep) {
    box.textContent = '还没有记录。去考试页按 Alt+Y 跑一次，再回来点「刷新」。';
    return;
  }
  const when = rep.at ? new Date(rep.at).toLocaleString('zh-CN') : '';
  const failed = (rep.failed || []).slice(0, 8).map((f) => '#' + f.i + ' ' + f.err).join('，');
  box.textContent = [
    when + '  ' + (rep.url || ''),
    '',
    rep.text || '',
    rep.plan ? 'plan：' + rep.plan : '',
    failed ? '失败题：' + failed : ''
  ].filter(Boolean).join('\n');
}

async function toggleStealth() {
  const want = els.stealth.checked;
  if (want) {
    let granted = false;
    try {
      granted = await chrome.permissions.contains({ origins: ['*://*/*'] });
      if (!granted) granted = await chrome.permissions.request({ origins: ['*://*/*'] });
    } catch (e) {
      granted = false;
    }
    if (!granted) {
      els.stealth.checked = false;
      els.stealthTag.textContent = '未开启';
      setStatus('没有授权「所有网站」，隐身模式无法启用', 'err');
      return;
    }
  }

  els.stealth.disabled = true;
  setStatus(want ? '正在启用隐身模式…' : '正在关闭隐身模式…', 'busy');
  try {
    const res = await chrome.runtime.sendMessage({ type: 'AI_SOUTI_STEALTH_SET', enabled: want });
    if (res && res.ok) {
      els.stealth.checked = !!res.enabled;
      els.stealthTag.textContent = res.enabled ? '已开启' : '未开启';
      setStatus(res.enabled ? '隐身模式已开启 ✓ 刷新题目页面后生效' : '隐身模式已关闭', res.enabled ? 'ok' : '');
    } else {
      els.stealth.checked = !want;
      els.stealthTag.textContent = els.stealth.checked ? '已开启' : '未开启';
      setStatus('切换失败：' + ((res && res.error) || '后台未响应'), 'err');
    }
  } catch (e) {
    els.stealth.checked = !want;
    setStatus('切换失败：' + e.message, 'err');
  } finally {
    els.stealth.disabled = false;
  }
}

/* ---------------- 交互 ---------------- */

function setStatus(text, kind) {
  els.status.textContent = text || '';
  els.status.className = 'status' + (kind ? ' ' + kind : '');
}

function normalizeEndpoint(baseUrl) {
  const raw = String(baseUrl || '').trim().replace(/\/+$/, '');
  if (!raw) throw new Error('Base URL 为空');
  if (/\/chat\/completions$/i.test(raw)) return raw;
  return raw + '/chat/completions';
}

function validateBaseUrl() {
  const raw = els.baseUrl.value.trim();
  if (!raw) {
    els.baseUrlHint.textContent = '填到版本号即可，例如 https://xxx.com/v1。';
    return true;
  }
  try {
    const url = new URL(raw);
    if (!/^https?:$/.test(url.protocol)) throw new Error('protocol');
    els.baseUrlHint.textContent = '实际请求：' + normalizeEndpoint(raw);
    return true;
  } catch (e) {
    els.baseUrlHint.textContent = '地址格式不对，需要以 http:// 或 https:// 开头。';
    return false;
  }
}

function readForm() {
  return {
    provider: els.provider.value,
    baseUrl: els.baseUrl.value.trim().replace(/\/+$/, ''),
    model: els.model.value.trim(),
    apiKey: els.apiKey.value.trim(),
    temperature: Number(els.temperature.value) || 0,
    maxTokens: Math.max(0, Number(els.maxTokens.value) || 0),
    stream: els.stream.checked,
    selectionBubble: els.selectionBubble.checked,
    autoSearch: els.autoSearch.checked,
    autoBlurStop: els.autoBlurStop.checked,
    autoAdvance: els.autoAdvance.checked,
    autoPace: els.autoPaceFast.checked ? 'fast' : 'human',
    autoGui: els.autoGui.checked,
    autoBatch: Math.min(20, Math.max(1, Math.round(Number(els.autoBatch.value) || 6))),
    autoConfidence: Math.max(0, Number(els.autoConfidence.value) || 0),
    systemPrompt: els.systemPrompt.value.trim() || defaults.systemPrompt
  };
}

async function ensurePermission(baseUrl) {
  let origin;
  try {
    origin = new URL(baseUrl).origin + '/*';
  } catch (e) {
    return false;
  }
  try {
    const has = await chrome.permissions.contains({ origins: [origin] });
    if (has) return true;
    return await chrome.permissions.request({ origins: [origin] });
  } catch (e) {
    return false;
  }
}

async function save() {
  const next = readForm();
  if (!next.baseUrl) {
    setStatus('请先填写 Base URL', 'err');
    els.baseUrl.focus();
    return;
  }
  if (!validateBaseUrl()) {
    setStatus('Base URL 格式不正确', 'err');
    els.baseUrl.focus();
    return;
  }
  if (!next.model) {
    setStatus('请填写模型名称', 'err');
    els.model.focus();
    return;
  }
  if (!next.apiKey) {
    setStatus('请填写 API Key', 'err');
    els.apiKey.focus();
    return;
  }

  els.save.disabled = true;
  setStatus('正在保存…', 'busy');
  try {
    const granted = await ensurePermission(next.baseUrl);
    if (!granted) {
      setStatus('没有授权该接口域名，浏览器会拦截请求。请重新点击保存并在弹窗中选择「允许」。', 'err');
      return;
    }
    await chrome.storage.local.set({ settings: next });
    current = next;
    setStatus('已保存 ✓ 回到题目页面，按 Alt+X 试试', 'ok');
  } catch (e) {
    setStatus('保存失败：' + e.message, 'err');
  } finally {
    els.save.disabled = false;
  }
}

async function testConnection() {
  const cfg = readForm();
  if (!cfg.baseUrl || !cfg.model || !cfg.apiKey) {
    setStatus('测试前请先填好 Base URL、模型名称和 API Key', 'err');
    return;
  }
  if (!validateBaseUrl()) {
    setStatus('Base URL 格式不正确', 'err');
    return;
  }

  els.test.disabled = true;
  els.save.disabled = true;
  setStatus('正在连接 ' + cfg.model + ' …', 'busy');

  const started = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 30000);

  try {
    const granted = await chrome.permissions.contains({ origins: [new URL(cfg.baseUrl).origin + '/*'] });
    if (!granted) {
      setStatus('该接口域名还没有授权，请先点「保存设置」并在弹窗中选择允许', 'err');
      return;
    }

    const res = await fetch(normalizeEndpoint(cfg.baseUrl), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer ' + cfg.apiKey
      },
      body: JSON.stringify({
        model: cfg.model,
        messages: [{ role: 'user', content: '这是连通性测试，请只回复两个字：正常' }],
        temperature: 0,
        max_tokens: 24,
        stream: false
      }),
      signal: controller.signal
    });

    const elapsed = ((Date.now() - started) / 1000).toFixed(1);
    const text = await res.text();

    if (!res.ok) {
      let detail = text;
      try {
        const json = JSON.parse(text);
        detail = (json.error && (json.error.message || json.error)) || json.message || text;
      } catch (e) { /* 保留原文 */ }
      setStatus('连接失败 HTTP ' + res.status + '：' + String(detail).replace(/\s+/g, ' ').slice(0, 180), 'err');
      return;
    }

    let reply = '';
    try {
      const json = JSON.parse(text);
      const choice = json.choices && json.choices[0];
      reply = (choice && choice.message && choice.message.content) || '';
    } catch (e) { /* ignore */ }

    setStatus('连接正常 ✓ ' + elapsed + 's，模型回复：' + String(reply).trim().slice(0, 60), 'ok');
  } catch (e) {
    if (e.name === 'AbortError') setStatus('连接超时（30s），请检查网络或 Base URL', 'err');
    else setStatus('连接失败：' + e.message, 'err');
  } finally {
    clearTimeout(timer);
    els.test.disabled = false;
    els.save.disabled = false;
  }
}

/* ---------------- 事件 ---------------- */

els.provider.addEventListener('change', () => {
  const preset = presetOf(els.provider.value);
  applyPreset(preset, els.provider.value === 'custom');
  if (els.provider.value === 'custom') {
    els.baseUrl.focus();
  } else {
    setStatus('已切换到「' + preset.name.split('·')[0].trim() + '」，请填写该平台申请的 API Key', '');
  }
  validateBaseUrl();
});

els.baseUrl.addEventListener('input', () => {
  els.provider.value = detectProvider(els.baseUrl.value.trim());
  const preset = presetOf(els.provider.value);
  els.modelHint.textContent = preset.hint || '';
  validateBaseUrl();
});

els.temperature.addEventListener('input', () => {
  els.tempVal.textContent = String(+(Number(els.temperature.value).toFixed(2)));
});

els.autoBatch.addEventListener('input', () => {
  els.autoBatchVal.textContent = String(els.autoBatch.value);
});

els.autoConfidence.addEventListener('input', () => {
  els.autoConfidenceVal.textContent = String(+(Number(els.autoConfidence.value).toFixed(2)));
});

els.toggleKey.addEventListener('click', () => {
  const showing = els.apiKey.type === 'text';
  els.apiKey.type = showing ? 'password' : 'text';
  els.toggleKey.textContent = showing ? '显示' : '隐藏';
});

els.resetPrompt.addEventListener('click', () => {
  els.systemPrompt.value = defaults.systemPrompt;
  setStatus('已恢复默认提示词，记得点保存', 'ok');
});

els.stealth.addEventListener('change', toggleStealth);
els.save.addEventListener('click', save);
els.test.addEventListener('click', testConnection);
if (els.refreshReport) els.refreshReport.addEventListener('click', loadReport);

els.apiKey.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') save();
});

init().catch((e) => setStatus('初始化失败：' + e.message, 'err'));
