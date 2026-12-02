/* background.js 的纯逻辑自测：自动答题 prompt 分流、联网搜索参数映射。
 * 用 vm 跑真实源码，chrome.* 全部打桩，不联网。 */
import fs from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert';

const src = fs.readFileSync(new URL('../background.js', import.meta.url), 'utf8');

const noop = () => {};
const listener = { addListener: noop, removeListener: noop, hasListener: () => false };
let stored = {};
const chrome = {
  runtime: {
    onInstalled: listener,
    onStartup: listener,
    onMessage: listener,
    onConnect: listener,
    onSuspend: listener,
    lastError: null,
    getURL: (p) => 'chrome-extension://test/' + p
  },
  storage: { local: { get: async () => ({ settings: stored }), set: async () => {} }, onChanged: listener },
  permissions: { contains: async () => true, request: async () => true, onAdded: listener, onRemoved: listener },
  scripting: {
    getRegisteredContentScripts: async () => [],
    registerContentScripts: async () => {},
    unregisterContentScripts: async () => {},
    executeScript: async () => []
  },
  commands: { onCommand: listener },
  contextMenus: { removeAll: (cb) => cb && cb(), create: noop, onClicked: listener },
  tabs: { query: async () => [], sendMessage: async () => {}, captureVisibleTab: async () => 'data:' },
  action: { setBadgeText: noop, setBadgeBackgroundColor: noop, onClicked: listener }
};

const ctx = vm.createContext({ chrome, console, fetch: async () => ({}), setTimeout, clearTimeout, AbortController, TextDecoder, URL });
vm.runInContext(src, ctx);

const settings = { systemPrompt: 'PANEL_PROMPT', baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1' };

// 1) 自动答题：用专用 JSON 提示词，且不加"请解答"客套前缀
const autoMsgs = ctx.buildMessages(settings, { purpose: 'auto', text: '题目（JSON 数组）：[{"i":1}]' });
assert.match(autoMsgs[0].content, /只输出一个 JSON 对象/, 'auto system prompt');
assert.match(autoMsgs[0].content, /answers/, 'auto prompt 要求 answers 数组');
assert.strictEqual(autoMsgs[1].content, '题目（JSON 数组）：[{"i":1}]');
assert.doesNotMatch(autoMsgs[1].content, /请解答/, 'auto 不加客套前缀');

// 2) 面板答疑：用用户自己的提示词 + 题目原文（默认提示词是"只给答案"，不用"请解答"这类前缀）
const panelMsgs = ctx.buildMessages(settings, { text: '1+1=?' });
assert.strictEqual(panelMsgs[0].content, 'PANEL_PROMPT');
assert.match(panelMsgs[1].content, /^题目：/);
assert.doesNotMatch(panelMsgs[1].content, /请解答/);

// 2b) 默认提示词本身就是"只给答案"，且不再带「## 解析」段
const defPrompt = await ctx.getSettings();
assert.match(defPrompt.systemPrompt, /只输出答案/);
assert.doesNotMatch(defPrompt.systemPrompt, /## 解析/);
assert.match(ctx.buildMessages(defPrompt, { image: 'data:image/jpeg;base64,AA' })[1].content[1].text, /请给出答案/);

// 2c) 存储里是自定义提示词 → 保留，不被默认覆盖
stored = { systemPrompt: '我的自定义提示词' };
const custom = await ctx.getSettings();
assert.strictEqual(custom.systemPrompt, '我的自定义提示词');

// 2d) 存储里没有提示词 → 用「只给答案」默认
stored = {};
const empty = await ctx.getSettings();
assert.strictEqual(empty.systemPrompt, defPrompt.systemPrompt);

// 3) 截图通道带图
const imgMsgs = ctx.buildMessages(settings, { image: 'data:image/jpeg;base64,AA' });
assert.strictEqual(imgMsgs[1].content[0].type, 'image_url');

// 4) 联网搜索参数映射
const b1 = {};
assert.strictEqual(ctx.applySearchParams(b1, settings), 'dashscope');
assert.strictEqual(b1.enable_search, true);
const b2 = {};
assert.strictEqual(ctx.applySearchParams(b2, { baseUrl: 'https://open.bigmodel.cn/api/paas/v4' }), 'zhipu');
assert.ok(Array.isArray(b2.tools));
const b3 = {};
assert.strictEqual(ctx.applySearchParams(b3, { baseUrl: 'https://api.openai.com/v1' }), '');
assert.deepStrictEqual(b3, {});

// 5) 设置默认值里带自动答题字段（getSettings 会合并 DEFAULT_SETTINGS）
const defs = await ctx.getSettings();
assert.strictEqual(defs.autoBatch, 6);
assert.strictEqual(defs.autoConfidence, 0.35);
assert.strictEqual(defs.autoSearch, false);

console.log('background 逻辑自测通过：prompt 分流 / 客套前缀 / 图片通道 / 搜索参数 / 默认值');
