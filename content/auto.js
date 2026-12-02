/* content/auto.js - 自动答题引擎 v2
 * 零人工介入：自校准选择器 + 点击后校验 + 失败换策略重试 + 结果落盘
 * 快捷键（chrome.commands，可在扩展设置里改）：Alt+Y 开跑 / Alt+U 停止
 */
(() => {
  if (window.__aisAuto) return;
  const TAG = '[auto]';
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const rnd = (a, b) => a + Math.random() * (b - a);
  const RADIO = 'input[type=radio],input[type=checkbox]';
  const visStrict = (el) => {
    if (!el || !el.getBoundingClientRect) return false;
    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) return false;
    const s = getComputedStyle(el);
    return s.visibility !== 'hidden' && s.display !== 'none' && Number(s.opacity) > 0.05;
  };
  /** 默认只看可见元素；state.includeHidden=true 时连 display:none 的题一起收 */
  const vis = (el) => (state.includeHidden ? Boolean(el) : visStrict(el));
  const txt = (el) => (el ? (el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim() : '');
  /** 保留换行：题干要做行级去噪（按钮文字、统计条、水印各占一行） */
  const rawTxt = (el) => (el ? String(el.innerText || el.textContent || '') : '');
  const stripLetters = (s) => String(s || '').replace(/^\s*[A-H]\s*[.\u3001\)\uff09]\s*/, '');

  /* ---------- 清洗层：把页面上"没用的部分"直接从题目里删掉 ----------
   * 考试页塞进题干容器的垃圾主要有：上一题/下一题按钮、交卷条、答题卡统计、
   * 剩余时间、自动保存提示、姓名/学号水印、题号、分值标注、"共 50 题"。
   * 这些文字一旦进 prompt，模型会拿它当题目条件，答案就飘。 */
  const NOISE_LINE = new RegExp(
    '^(?:' +
      '第\\s*\\d+\\s*题(?:\\s*[\\/／]?\\s*共\\s*\\d+\\s*题)?' +
      '|\\d+\\s*[\\/／]\\s*\\d+' +
      '|共\\s*\\d+\\s*[题页]' +
      '|上一题|下一题|上一篇|下一篇|上一页|下一页|上一步|下一步|返回|返回列表|退出|退出考试|关闭' +
      '|交卷|交卷并退出|提交|提交试卷|提交答案|保存|暂存|保存进度|保存并退出|收藏|取消收藏' +
      '|标记|取消标记|纠错|举报|查看解析|解析|答题卡|重新作答|重做|清空|清空本题|重置' +
      '|全屏|退出全屏|放大|缩小|字体|字号|帮助|使用说明|收起|展开' +
      '|loading|Loading|LOADING|正在加载|加载中|请稍候|已保存|自动保存|已自动保存' +
      '|剩余时间[:：\\s]*[\\d:：]+|倒计时[:：\\s]*[\\d:：]+' +
      '|姓名[:：].*|学号[:：].*|考号[:：].*|座位号[:：].*|考试时间[:：].*|考试科目[:：].*' +
      '|单选|多选|判断|填空|简答|已答|未答|标记题|当前题' +
    ')$',
    'i'
  );
  const NOISE_INLINE = [
    /第\s*\d+\s*题\s*[.\u3001．:：]?\s*(?:\/\s*共\s*\d+\s*题)?/g,
    /第\s*\d+\s*题\s*[\/／]\s*共\s*\d+\s*题/g,
    /[（(【\[]\s*共\s*\d+\s*[题页]\s*[）)】\]]/g,
    /[（(【\[]\s*\d+(?:\.\d+)?\s*分\s*[）)】\]]/g,
    /[（(【\[]?\s*本题\s*\d+(?:\.\d+)?\s*分\s*[）)】\]]?/g,
    /剩余时间[:：]?\s*\d{1,2}[:：]\d{2}(?:[:：]\d{2})?/g,
    /倒计时[:：]?\s*\d{1,2}[:：]\d{2}(?:[:：]\d{2})?/g,
    /当前第\s*\d+\s*题/g
  ];

  /** 行内"按钮/统计"词：出现即删（带空格边界，避免误伤正文） */
  const INLINE_BUTTON_WORDS = new RegExp(
    '(?:^|\\s)(?:上一题|下一题|上一篇|下一篇|上一页|下一页|上一步|下一步|返回列表|返回|退出|收藏|已收藏|标记|取消标记|纠错|举报|答题卡|交卷|提交|保存|暂存|重做|清空|全屏|帮助|已答|未答|必答|选做)(?=\\s|$)',
    'g'
  );
  const INLINE_SCORE = /(?:^|\s)\d+(?:\.\d+)?\s*分(?=\s|$)/g;

  /** 一整行都是噪声 token（题型、分值、题号、按钮）→ 整行丢掉 */
  const NOISE_TOKEN = /^(?:上一题|下一题|上一篇|下一篇|上一页|下一页|上一步|下一步|返回|返回列表|退出|收藏|标记|纠错|举报|答题卡|交卷|提交|保存|暂存|重做|清空|全屏|帮助|已答|未答|必答|选做|单选题|多选题|判断题|填空题|简答题|论述题|不定项选择题|单选题?|多选题?)$/;
  function lineIsNoise(line) {
    if (NOISE_LINE.test(line)) return true;
    const toks = line.split(/[\s|｜·]+/).filter(Boolean);
    if (!toks.length) return true;
    return toks.every((t) => NOISE_TOKEN.test(t) || /^\d+(?:\.\d+)?\s*分$/.test(t) || /^[（(]?\d+[）)]?[.、]?$/.test(t));
  }

  const squash = (s) =>
    String(s == null ? '' : s)
      .replace(/\u00a0/g, ' ')
      .replace(/[ \t\u3000]+/g, ' ')
      .replace(/\s*\n\s*/g, '\n')
      .trim();

  /** 题干：逐行丢掉噪声行 → 去掉行内统计/分值/按钮 → 去掉行首题号 */
  function cleanStem(raw) {
    let s = squash(raw);
    if (!s) return '';
    s = s
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line && !lineIsNoise(line))
      .join('\n');
    for (const re of NOISE_INLINE) s = s.replace(re, ' ');
    s = s.replace(INLINE_BUTTON_WORDS, ' ').replace(INLINE_SCORE, ' ');
    s = s.replace(/^(?:第\s*\d+\s*题[.、．:：\s]*|[（(]\s*\d+\s*[）)]\s*|\d+\s*[.、．)）]\s*)/, '');
    s = s
      .split('\n')
      .map((line) => line.replace(/ {2,}/g, ' ').trim())
      .filter(Boolean)
      .join(' ')
      .trim();
    return s.slice(0, 1200);
  }

  /** 选项：去掉页面自带的字母前缀、尾部"（2分）"、空括号、按钮残留 */
  function cleanOption(raw) {
    let s = stripLetters(squash(raw));
    s = s.replace(/^\s*[A-H]\s*[.、．)）:：]\s*/, '');
    s = s
      .replace(/[（(【\[]\s*\d+(?:\.\d+)?\s*分\s*[）)】\]]\s*$/, '')
      .replace(/[（(]\s*[)）]\s*$/, '')
      .trim();
    return s.replace(/ {2,}/g, ' ').slice(0, 300);
  }

  const contentKey = (s) => String(s || '').replace(/[\s\p{P}\p{S}]/gu, '').toLowerCase();

  /**
   * 选项整理：空选项 / 纯符号 / 噪声行 / 超长 / 重复项直接删除，
   * 删完按位置重新编号 A、B、C…（原字母记在 srcLetter，模型给原字母也能对上）。
   */
  function normalizeOptions(list) {
    const seen = new Set();
    const kept = [];
    for (const o of list || []) {
      const text = cleanOption(o.text || o.raw || '');
      if (!text) continue;
      if (!/[\u4e00-\u9fa5A-Za-z0-9]/.test(text)) continue;
      if (NOISE_LINE.test(text)) continue;
      const key = contentKey(text);
      if (!key || seen.has(key)) continue;
      seen.add(key);
      kept.push(Object.assign({}, o, { text, raw: o.raw || o.text, srcLetter: o.letter }));
    }
    return kept.map((o, i) => Object.assign(o, { letter: String.fromCharCode(65 + i) }));
  }

  /** 多选题判定：checkbox、题干里的"多选/不定项/选出所有" */
  function isMulti(q) {
    const opts = (q && q.options) || [];
    if (opts.some((o) => o.input && /checkbox/i.test(String(o.input.type || '')))) return true;
    return /(多选|不定项|选出所有|选择所有|全部正确|至少选|两项以上)/.test((q && q.stem) || '');
  }

  /* ---------- 通用容器 ---------- */
  function groupOf(el) {
    const start = (el && el.parentElement) || el;
    return (start && start.closest && start.closest('[class*=question],[class*=subject],[class*=item],fieldset,form,li,tr')) || (start && start.parentElement) || document.body;
  }

  /** 选项节点的最近公共祖先 = 这道题真正的容器。
   *  用 groupOf 的粗略匹配会把"整个题目列表"当成一题（考试页常见），结果只认出 1 题。 */
  function lcaOf(nodes) {
    const list = (nodes || []).filter(Boolean);
    if (!list.length) return document.body;
    if (list.length === 1) return list[0].parentElement || document.body;
    const chain = (el) => {
      const out = [];
      let n = el;
      while (n && n.nodeType === 1) { out.push(n); n = n.parentElement; }
      return out;
    };
    const first = chain(list[0]);
    for (const node of list.slice(1)) {
      const set = new Set(chain(node));
      const idx = first.findIndex((x) => set.has(x));
      if (idx === -1) return document.body;
      first.length = idx + 1;
    }
    const lca = first[first.length - 1];
    if (!lca || lca === document.documentElement || lca === document.body) {
      return groupOf(list[0]);
    }
    return lca;
  }

  /** 题干容器：优先题目自己身上的标题元素，其次往前一个兄弟节点借文字 */
  function stemOf(host, options) {
    if (!host) return '';
    const titleEl = host.querySelector('[class*=stem],[class*=title],[class*=subject],[class*=content]');
    if (titleEl && txt(titleEl).length >= 2) return txt(titleEl);
    const prev = host.previousElementSibling;
    if (prev && prev.textContent && txt(prev).length >= 2 && txt(prev).length < 600) return txt(prev);
    return '';
  }
  function mkOption(node, label, i, letter) {
    const raw = txt(label);
    const lab = node.closest ? node.closest('label') : null;
    const input = node.tagName === 'INPUT' ? node : (lab ? lab.querySelector(RADIO) : null);
    return { letter: letter || String.fromCharCode(65 + i), text: stripLetters(raw) || raw, raw, node, label, input, rect: (label || node).getBoundingClientRect() };
  }
  function mkQuestion(host, options, mode) {
    // 题干从容器原文里抠：先把选项文字整段摘掉，再走清洗
    let stem = rawTxt(host);
    for (const o of options) {
      const raw = o && (o.raw || o.text);
      if (raw && raw.length >= 2 && stem.includes(raw)) stem = stem.split(raw).join(' ');
    }
    stem = cleanStem(stem);
    if (stem.length < 4) {
      const s = stemOf(host, options);
      if (s) stem = cleanStem(s);
    }
    // 题干在表格外面 / 容器里只有选项时，往上或往前借一段文字
    if (stem.length < 4) {
      const prev = host.previousElementSibling;
      const parentTxt = host.parentElement && host.parentElement !== document.body ? txt(host.parentElement) : '';
      const candidate = prev ? txt(prev).slice(0, 300) : parentTxt.slice(0, 300);
      if (candidate) {
        const c = cleanStem(candidate);
        if (c.length > stem.length) stem = c;
      }
    }
    return { host, options: normalizeOptions(options), mode, stem };
  }

  /* ---------- 规则库：谁命中好就用谁 ---------- */
  const RULES = {
    /* R1 原生 radio / checkbox，按 name 分组 */
    inputs() {
      const boxes = [...document.querySelectorAll(RADIO)].filter((i) => vis(i) || vis(i.closest('label,li,div')));
      if (!boxes.length) return [];
      const byName = new Map();
      for (const b of boxes) {
        const key = b.name || (b.closest('[class*=question],[class*=item],fieldset') || document.body).className;
        if (!byName.has(key)) byName.set(key, []);
        byName.get(key).push(b);
      }
      const out = [];
      for (const arr of byName.values()) {
        if (arr.length < 2) continue;
        const opts = arr.map((n, i) => {
          const label = n.closest('label') || (n.id ? document.querySelector('label[for="' + n.id + '"]') : null) || n.parentElement;
          return mkOption(n, label, i);
        });
        out.push(mkQuestion(lcaOf(opts.map((o) => o.label || o.node)), opts, 'input'));
      }
      return out;
    },

    /* R2 题干卡片：所有选项共用同一个 name（很多考试系统这样写）时，按 DOM 层级切题。
     * 从选项往上找，找到"这一层已有 ≥2 个选项、再上一层就混进别的题"的那个容器。 */
    cards() {
      const boxes = [...document.querySelectorAll(RADIO)].filter((i) => vis(i) || vis(i.closest('label,li,div')));
      if (boxes.length < 2) return [];
      const hostOf = (b) => {
        let el = b.parentElement;
        let best = null;
        let guard = 0;
        while (el && guard < 10) {
          const here = el.querySelectorAll(RADIO).length;
          if (here >= 2 && here <= 12) {
            if (!best) best = el;                                  // 最深的"能装下一道题"的容器
            const up = el.parentElement ? el.parentElement.querySelectorAll(RADIO).length : 0;
            if (up > here) return el;                              // 再往上就混进别的题了
          }
          el = el.parentElement;
          guard++;
        }
        return best || b.parentElement;
      };
      const groups = new Map();
      for (const b of boxes) {
        const host = hostOf(b);
        if (!host) continue;
        if (!groups.has(host)) groups.set(host, []);
        groups.get(host).push(b);
      }
      const out = [];
      for (const [host, arr] of groups) {
        if (arr.length < 2 || arr.length > 12) continue;
        const opts = arr.map((n, i) => {
          const label = n.closest('label') || (n.id ? document.querySelector('label[for="' + n.id + '"]') : null) || n.parentElement;
          return mkOption(n, label, i);
        });
        out.push(mkQuestion(host, opts, 'input'));
      }
      return out;
    },

    /* R3 容器 + 选项子节点（div/li 型） */
    container() {
      const cands = [...document.querySelectorAll('[class*=option],[class*=choice],[class*=answer-item],[class*=opt-item],[class*=ques-item]')].filter(vis);
      const groups = new Map();
      for (const el of cands) { const p = el.parentElement; if (!p) continue; if (!groups.has(p)) groups.set(p, []); groups.get(p).push(el); }
      const out = [];
      for (const [p, arr] of groups) {
        if (arr.length < 2 || arr.length > 8) continue;
        if (p.querySelector(RADIO)) continue;
        if (arr.some((el) => el.tagName === 'INPUT' || el.querySelector(RADIO))) continue;
        out.push(mkQuestion(lcaOf(arr), arr.map((n, i) => mkOption(n, n, i)), 'node'));
      }
      return out;
    },

    /* R3 ARIA 角色（role=radio / radiogroup），canvas 或框架组件常见 */
    aria() {
      const items = [...document.querySelectorAll('[role=radio],[role=checkbox]')].filter(vis);
      if (!items.length) return [];
      const byGroup = new Map();
      for (const el of items) {
        const g = el.closest('[role=radiogroup],[role=group],[class*=question],[class*=item]') || el.parentElement;
        if (!byGroup.has(g)) byGroup.set(g, []);
        byGroup.get(g).push(el);
      }
      const out = [];
      for (const [g, arr] of byGroup) {
        if (arr.length < 2) continue;
        out.push(mkQuestion(lcaOf(arr) || g, arr.map((n, i) => mkOption(n, n, i)), 'aria'));
      }
      return out;
    },

    /* R4 纯文本选项：兄弟节点以 A. / B、 / C) 开头，零 DOM 特征也能吃 */
    textRows() {
      const leaves = [...document.querySelectorAll('div,li,p,span,td,label')].filter((el) => vis(el) && el.querySelectorAll('*').length <= 2);
      const byParent = new Map();
      for (const el of leaves) {
        const m = txt(el).match(/^\s*([A-H])\s*[.\u3001\)\uff09]\s*\S/);
        if (!m) continue;
        const p = el.parentElement;
        if (!p) continue;
        if (!byParent.has(p)) byParent.set(p, []);
        byParent.get(p).push({ el, letter: m[1] });
      }
      const out = [];
      for (const [p, arr] of byParent) {
        if (arr.length < 2) continue;
        arr.sort((a, b) => a.letter.charCodeAt(0) - b.letter.charCodeAt(0));
        const opts = arr.map((a) => mkOption(a.el, a.el, 0, a.letter));
        out.push(mkQuestion(lcaOf(arr.map((a) => a.el)), opts, 'text-node'));
      }
      return out;
    },

    /* R5 表格型：一张表 = 一道题，每行（或每格）一个选项 */
    rows() {
      const out = [];
      for (const table of [...document.querySelectorAll('table')].filter(vis)) {
        const trs = [...table.querySelectorAll('tr')].filter(vis);
        if (trs.length < 2) continue;
        const first = [];
        for (const tr of trs) {
          const cell = [...tr.children].filter(vis)[0];
          if (cell) first.push(cell);
        }
        if (first.length >= 2 && first.every((c) => /^\s*[A-H]\s*[.\u3001\)\uff09]/.test(txt(c)))) {
          out.push(mkQuestion(table, first.map((c, i) => mkOption(c, c, i)), 'row'));
          continue;
        }
        const radios = [...table.querySelectorAll(RADIO)].filter(vis);
        if (radios.length >= 2) out.push(mkQuestion(table, radios.map((n, i) => mkOption(n, n.closest('label') || n.parentElement, i)), 'row'));
      }
      return out;
    }
  };

  /* ---------- 打分：题干是否干净、选项是否完整、覆盖多少题 ---------- */
  function scoreQuestions(qs) {
    if (!qs || !qs.length) return -1;
    let s = 0;
    for (const q of qs) {
      if (q.options.length >= 2) s += 10; else s -= 25;
      s += q.options.filter((o) => o.text && o.text.length).length * 2;
      if (q.stem && q.stem.length >= 4) s += 6;
      if (q.stem && q.stem.length > 400) s -= 4;
      if (q.options.some((o) => o.text && q.stem && q.stem.includes(o.text))) s -= 5;
      if (q.options.every((o) => o.text && o.text.length <= 220)) s += 2;
    }
    s += Math.min(qs.length, 25) * 2;
    if (qs.length > 80) s -= 20;
    return s;
  }

  /* ---------- 自校准：多规则投票，最优方案缓存到 storage ---------- */
  function pageSignature() {
    const parts = [document.querySelectorAll(RADIO).length, document.querySelectorAll('[role=radio],[role=checkbox]').length, document.querySelectorAll('textarea').length];
    const cls = [...document.querySelectorAll('[class]')].slice(0, 400).map((e) => String(e.className)).join('|');
    let h = 0;
    for (let i = 0; i < cls.length; i += 7) h = (h * 31 + cls.charCodeAt(i)) | 0;
    return parts.join('-') + '-' + h;
  }
  async function readPlan() {
    try { const r = await chrome.storage.local.get('autoPlan'); return r && r.autoPlan; } catch (e) { return null; }
  }
  async function writePlan(p) { try { await chrome.storage.local.set({ autoPlan: p }); } catch (e) {} }

  async function calibrate(force) {
    const sig = pageSignature();
    const cached = await readPlan();
    if (!force && cached && cached.sig === sig) return cached;
    const trials = Object.keys(RULES).map((id) => {
      let qs = [];
      try { qs = RULES[id]() || []; } catch (e) { qs = []; }
      return { id, qs, score: scoreQuestions(qs) };
    }).sort((a, b) => b.score - a.score);
    const best = trials[0];
    const plan = { rule: best.id, score: best.score, sig, at: Date.now(), all: trials.map((t) => t.id + ':' + t.score) };
    await writePlan(plan);
    console.log(TAG, 'calibrate ->', plan);
    return plan;
  }

  let PLAN = null;

  /** 把填空题（有输入框、没有选项）补进来 */
  function withTextQuestions(list) {
    const out = list.slice();
    const seen = new Set(out.map((q) => q.host));
    const inputs = [...document.querySelectorAll('textarea,input[type=text],input:not([type]),[contenteditable=true]')].filter(vis);
    for (const el of inputs) {
      const host = el.closest('[class*=question],[class*=item],fieldset,li,tr,div') || el.parentElement;
      if (!host || seen.has(host)) continue;
      if (host.querySelector(RADIO)) continue;
      seen.add(host);
      out.push({ host, options: [], mode: 'text', stem: cleanStem(txt(host)).slice(0, 600) });
    }
    out.sort((a, b) => {
      if (a.host === b.host) return 0;
      const rel = a.host.compareDocumentPosition(b.host);
      if (rel & 4) return -1;
      if (rel & 2) return 1;
      return 0;
    });
    return out;
  }

  /** 五条规则全跑一遍，按 host 去重合并（父/子容器只留分数高的那个） */
  function combine() {
    const items = [];
    for (const id of Object.keys(RULES)) {
      let qs = [];
      try { qs = RULES[id]() || []; } catch (e) { qs = []; }
      for (const q of qs) {
        const s = scoreQuestions([q]);
        if (s >= 10) items.push(Object.assign({}, q, { ruleId: id, score: s }));
      }
    }
    items.sort((a, b) => b.score - a.score);
    const kept = [];
    for (const it of items) {
      const dup = kept.some((k) => k.host === it.host || (k.host.contains && k.host.contains(it.host)) || (it.host.contains && it.host.contains(k.host)));
      if (!dup) kept.push(it);
    }
    return kept;
  }

  function scan(qs) {
    if (qs) return withTextQuestions(qs);
    return withTextQuestions(combine());
  }

  /* ---------- 询问模型：只要答案，解析那部分不要 ---------- */
  const AUTO_SYSTEM = [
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

  function ask(text, opts) {
    const o = opts || {};
    return new Promise((resolve, reject) => {
      let port;
      try { port = chrome.runtime.connect({ name: 'ai-souti-llm' }); } catch (e) { reject(new Error('扩展上下文不可用')); return; }
      let full = '';
      let settled = false;
      const finish = (fn, value) => {
        if (settled) return;
        settled = true;
        try { port.disconnect(); } catch (e) {}
        fn(value);
      };
      port.onMessage.addListener((m) => {
        if (!m) return;
        if (m.type === 'delta') full += m.text || '';
        else if (m.type === 'done') finish(resolve, m.text || full);
        else if (m.type === 'error') finish(reject, new Error(m.message || m.code || 'LLM error'));
      });
      if (port.onDisconnect) port.onDisconnect.addListener(() => finish(resolve, full));
      port.postMessage({
        type: 'ask',
        text: (o.bare ? '' : AUTO_SYSTEM + '\n\n') + text,
        purpose: 'auto',
        system: o.system || AUTO_SYSTEM,
        search: o.search === true
      });
    });
  }

  /** 从模型输出里抠 JSON：容忍 ```json 围栏、前后废话、中文引号、尾逗号 */
  function pickJson(raw) {
    const text = String(raw || '').trim();
    if (!text) return null;
    const fenced = text.replace(/^```[a-zA-Z]*\s*/, '').replace(/```\s*$/, '').trim();
    for (const body of fenced === text ? [text] : [fenced, text]) {
      try { return JSON.parse(body); } catch (e) {}
      const a = body.indexOf('{');
      const b = body.lastIndexOf('}');
      if (a >= 0 && b > a) {
        const block = body.slice(a, b + 1);
        try { return JSON.parse(block); } catch (e) {}
        try { return JSON.parse(block.replace(/[\u201c\u201d]/g, '"').replace(/,\s*([}\]])/g, '$1')); } catch (e) {}
      }
      const c = body.indexOf('[');
      const d = body.lastIndexOf(']');
      if (c >= 0 && d > c) {
        try { return JSON.parse(body.slice(c, d + 1)); } catch (e) {}
      }
    }
    return null;
  }

  const toLetters = (v) => {
    const arr = Array.isArray(v) ? v : [v];
    const out = [];
    for (const item of arr) {
      if (item == null) continue;
      for (const L of String(item).toUpperCase().match(/[A-H]/g) || []) {
        if (!out.includes(L)) out.push(L);
      }
    }
    return out.slice(0, 8);
  };

  /** 一条答案归一化：字母 + 文本 + 置信度。reason/解析一律丢掉 —— 答题用不到 */
  function normAnswer(o) {
    const it = o || {};
    return {
      letters: toLetters(it.answer != null ? it.answer : (it.letters != null ? it.letters : it.key)),
      text: String(it.answerText || it.answer_text || it.text || '').trim().slice(0, 400),
      confidence: Number(it.confidence != null ? it.confidence : it.conf) || 0
    };
  }

  function parseAnswer(raw) {
    const o = pickJson(raw);
    if (o) {
      if (Array.isArray(o)) return o.length ? normAnswer(o[0]) : normAnswer({});
      if (Array.isArray(o.answers) && o.answers.length) return normAnswer(o.answers[0]);
      return normAnswer(o);
    }
    // 纯文本兜底：只认「答案：B」或紧跟的字母串
    const s = String(raw || '').trim();
    const tail = s.replace(/[\s\S]*?(?:答案|answer)[:：]?\s*/i, '');
    const m = tail.match(/[A-H](?:\s*[、,，/和与]?\s*[A-H]){0,7}/);
    return {
      letters: m ? [...new Set(m[0].match(/[A-H]/g))] : [],
      text: tail.replace(/^[A-H](?:\s*[、,，/和与]?\s*[A-H]){0,7}\s*[。.:：]?\s*/, '').slice(0, 200),
      confidence: 0.3
    };
  }

  /** 批量答案：Map(i → {letters,text,confidence})，i 从 1 开始 */
  function parseBatch(raw, n) {
    const map = new Map();
    const put = (item, idx) => {
      if (!item || typeof item !== 'object') return;
      let i = Number(item.i != null ? item.i : item.index != null ? item.index : item.id != null ? item.id : idx + 1);
      if (!isFinite(i) || i < 1) i = idx + 1;
      if (n && i > n) i = n;
      map.set(i, normAnswer(item));
    };
    const o = pickJson(raw);
    if (o) {
      if (Array.isArray(o)) o.forEach(put);
      else if (Array.isArray(o.answers)) o.answers.forEach(put);
      else if (Array.isArray(o.result)) o.result.forEach(put);
      else put(o, 0);
    }
    if (!map.size && n === 1) map.set(1, parseAnswer(raw));
    return map;
  }

  /** 模型给的字母 → 这道题真实存在的选项；字母对不上就按选项文字模糊对齐 */
  function hitOptions(q, ans) {
    const opts = (q && q.options) || [];
    if (!opts.length || !ans) return [];
    const hits = [];
    const add = (o) => { if (o && !hits.includes(o)) hits.push(o); };
    for (const L of ans.letters || []) {
      add(opts.find((o) => o.letter === L) || opts.find((o) => String(o.srcLetter || '').toUpperCase() === L));
    }
    if (!hits.length && ans.text) {
      const t = contentKey(ans.text);
      if (t) {
        for (const o of opts) {
          const ot = contentKey(o.text);
          if (!ot) continue;
          if (ot === t || (t.length >= 2 && (ot.includes(t) || t.includes(ot)))) add(o);
        }
      }
    }
    if (!hits.length && ans.text) {
      const t = String(ans.text).trim();
      if (/^(正确|对|是|√|✓|true|t|yes)$/i.test(t)) add(opts.find((o) => /^(正确|对|是|√|✓|true)/i.test(o.text)));
      if (/^(错误|错|否|×|✗|false|f|no)$/i.test(t)) add(opts.find((o) => /^(错误|错|否|×|✗|false)/i.test(o.text)));
    }
    // 单选却给了多个字母：只认第一个，别把单选题做成多选
    if (!isMulti(q) && hits.length > 1) return hits.slice(0, 1);
    return hits;
  }

  /** 一屏题打包成一次请求：题号 i 从 1 开始 */
  function batchPayload(qs) {
    return JSON.stringify(qs.map((q, k) => {
      const item = { i: k + 1, type: q.mode === 'text' ? 'blank' : isMulti(q) ? 'multi' : 'single' };
      if (q.stem) item.stem = q.stem;
      if (q.options.length) item.options = q.options.map((o) => o.letter + '. ' + o.text);
      return item;
    }));
  }

  /** 批量作答：一次请求拿回这一批的答案（失败由调用方回退逐题） */
  async function solveBatch(qs) {
    if (!qs.length) return new Map();
    const raw = await ask(
      '题目（JSON 数组，i 是题号）：\n' + batchPayload(qs) + '\n\n逐题作答，只返回 {"answers":[...]}。',
      { search: state.search === true }
    );
    return parseBatch(raw, qs.length);
  }

  async function askOne(q) {
    const raw = await ask(
      '题目（JSON 数组）：\n' + batchPayload([q]) + '\n\n只返回 {"answers":[{"i":1,"answer":[...],"answerText":"","confidence":0.9}]}。',
      { search: state.search === true }
    );
    const m = parseBatch(raw, 1);
    return m.get(1) || parseAnswer(raw);
  }

  /** 把答案落到页面上：字母优先，落不到用文本对齐，再不行填空 */
  async function applyAnswer(q, ans) {
    if (!ans) throw new Error('模型没有返回答案');
    const floor = typeof state.minConfidence === 'number' ? state.minConfidence : 0.35;
    if (ans.confidence && ans.confidence < floor) throw new Error('置信度低 (' + ans.confidence + ' < ' + floor + ')，跳过');
    const hits = hitOptions(q, ans);
    if (hits.length) {
      let ok = 0;
      for (const h of hits) {
        const done = await pick(h);
        if (done) ok++;
      }
      if (!ok) throw new Error('点击后状态没有变化');
      return { pick: hits.map((o) => o.letter), text: '' };
    }
    const text = String(ans.text || '').trim();
    if (text) {
      const done = await answerText(text, state.how, q.host);
      if (!done) throw new Error('没有找到可填写的输入框');
      return { pick: [], text };
    }
    throw new Error('模型没有给出可用答案');
  }

  /* ---------- 执行层 + 校验 ---------- */
  /**
   * 坐标夹进浏览器内容区：一旦点/移到窗口外（任务栏、别的程序），
   * 浏览器立刻失焦，页面就记一次切屏。宁可点偏，也不许出界。
   */
  function clampToViewport(pt) {
    const r = contentRect();
    const x = Math.round(Math.min(Math.max(Number(pt.x) || 0, r.x + 2), r.x + r.w - 3));
    const y = Math.round(Math.min(Math.max(Number(pt.y) || 0, r.y + 2), r.y + r.h - 3));
    return { x, y };
  }

  async function nativeOp(op) {
    let payload = op;
    if (op && (op.kind === 'move' || op.kind === 'click') && isFinite(op.x) && isFinite(op.y)) {
      payload = Object.assign({}, op, clampToViewport(op));
    }
    const r = await chrome.runtime.sendMessage({ type: 'AI_SOUTI_AUTO_NATIVE', op: payload });
    if (!r || !r.ok) throw new Error((r && r.error) || 'native bridge 未就绪');
    return r;
  }
  /** CSS 像素 → 物理像素的系数（宿主进程是 DPI 感知的，接收物理坐标） */
  async function ensureScale() {
    if (state.scale > 0) return state.scale;
    try {
      const ping = await nativeOp({ kind: 'ping' });
      if (ping && ping.screen && ping.screen.w && window.screen.width) {
        state.scale = ping.screen.w / window.screen.width;
      }
    } catch (e) {}
    if (!state.scale || !isFinite(state.scale)) state.scale = 1;
    return state.scale;
  }

  function screenXY(el) {
    const r = el.getBoundingClientRect();
    const s = state.scale || 1;
    const bw = (window.outerWidth - window.innerWidth) / 2;
    const th = (window.outerHeight - window.innerHeight) - bw;
    return {
      x: Math.round((window.screenX + bw + r.left + r.width / 2) * s),
      y: Math.round((window.screenY + th + r.top + r.height / 2) * s)
    };
  }

  /** 落点抖动：不总是砸在正中心，偏到元素内部的随机一角（留边避免点空） */
  function jitterPoint(el) {
    const r = el.getBoundingClientRect();
    const jx = r.width > 26 ? (Math.random() - 0.5) * r.width * 0.52 : 0;
    const jy = r.height > 18 ? (Math.random() - 0.5) * r.height * 0.5 : 0;
    return rectToScreen(r, jx, jy);
  }
  function rectToScreen(r, dx, dy) {
    const s = state.scale || 1;
    const bw = (window.outerWidth - window.innerWidth) / 2;
    const th = (window.outerHeight - window.innerHeight) - bw;
    return {
      x: Math.round((window.screenX + bw + r.left + r.width / 2 + (dx || 0)) * s),
      y: Math.round((window.screenY + th + r.top + r.height / 2 + (dy || 0)) * s)
    };
  }

  /** 思考时长：跟题干长度、选项数挂钩，再乘一个对数正态抖动，避免整齐的等间距节奏 */
  function thinkTime(stem, opts) {
    const base = 5 + Math.min(String(stem || '').length, 500) / 42 + (opts || 0) * 0.8;
    const gauss = () => (Math.random() + Math.random() + Math.random() - 1.5) / 1.5;
    const k = Math.max(0.55, 1 + gauss() * 0.42);
    return Math.round((base * k + Math.random() * 3) * 1000);
  }

  /* ---------- 无声回执：光标画图案 + 浏览器徽标 ---------- */
  async function drawPath(pts, gap) {
    try {
      const ping = await nativeOp({ kind: 'ping' });
      const x0 = ping.cursor.x, y0 = ping.cursor.y;
      for (const [dx, dy] of pts) {
        await nativeOp({ kind: 'move', x: Math.round(x0 + dx), y: Math.round(y0 + dy), steps: 3 });
        await sleep(gap || 28);
      }
      await nativeOp({ kind: 'move', x: x0, y: y0, steps: 3 });
    } catch (e) { /* 宿主没连上就静默 */ }
  }

  function circlePts(r, n) {
    const out = [];
    for (let i = 0; i <= (n || 12); i++) {
      const a = (i / (n || 12)) * Math.PI * 2;
      out.push([Math.cos(a) * r, Math.sin(a) * r]);
    }
    return out;
  }

  /** start=小圈；done=打勾；error=打叉；stop=横线。都是十几像素的小动作，看着就是手抖了一下 */
  async function signal(kind) {
    const mode = state.signal || 'cursor';    // cursor=光标+徽标 / badge=只徽标 / off=全关
    if (mode === 'off' || mode === 'none') return;
    if (mode !== 'badge' && !state.nativeDown) {
    if (kind === 'start') await drawPath(circlePts(13, 12), 26);
    else if (kind === 'done') await drawPath([[-10, 0], [-3, 7], [12, -9]], 34);
    else if (kind === 'error') await drawPath([[-9, -9], [9, 9], [-9, 9], [9, -9]], 30);
    else if (kind === 'stop') await drawPath([[-12, 0], [12, 0]], 40);
    }
    // 浏览器徽标：页面读不到，只有图标上看得到
    try {
      chrome.runtime.sendMessage({ type: 'AI_SOUTI_AUTO_STATE', state: kind }).catch(() => {});
    } catch (e) {}
  }

  /** 自检：宿主通不通、这帧有没有题、模型配好没 —— 跑不动时先看这个 */
  async function diagnose() {
    const out = { frame: window.top === window ? 'top' : 'iframe' };
    try { const p = await nativeOp({ kind: 'ping' }); out.native = 'ok ' + p.screen.w + 'x' + p.screen.h; }
    catch (e) { out.native = 'FAIL: ' + e.message; }
    try {
      const qs = scan();
      out.questions = qs.length;
      out.options = qs[0] ? qs[0].options.length : 0;
      out.stem = qs[0] ? String(qs[0].stem).slice(0, 40) : '';
      out.mode = qs[0] ? qs[0].mode : '';
    } catch (e) { out.questions = 'ERR ' + e.message; }
    try { const s = await chrome.runtime.sendMessage({ type: 'AI_SOUTI_GET_SETTINGS' }); out.apiKey = s && s.hasKey ? 'yes' : 'NO KEY'; }
    catch (e) { out.apiKey = '?'; }
    console.log(TAG, '诊断', out);
    try { await chrome.storage.local.set({ autoDiag: Object.assign({ at: Date.now(), url: location.href }, out) }); } catch (e) {}
    return out;
  }

  /** 自动答题期间把面板收掉：屏幕上不留浮窗，答案不落进画面 */
  function hideUI() {
    try {
      if (window.__aiSouti && window.__aiSouti.hide) { window.__aiSouti.hide(); return true; }
    } catch (e) {}
    return false;
  }

  /** 偶发的小动作：答题之间把光标拖一下再放手，别让它钉死原地 */
  async function idleDrift() {
    try {
      const ping = await nativeOp({ kind: 'ping' });
      const x = ping.screen.w, y = ping.screen.h;
      await nativeOp({ kind: 'move', x: Math.round(x * (0.3 + Math.random() * 0.4)), y: Math.round(y * (0.35 + Math.random() * 0.3)), steps: 14 });
    } catch (e) {}
  }

  /** 浏览器内容区在物理屏幕上的矩形（供区域截图 / 视觉兜底用） */
  function contentRect() {
    const s = state.scale || 1;
    const bw = (window.outerWidth - window.innerWidth) / 2;
    const th = (window.outerHeight - window.innerHeight) - bw;
    return {
      x: Math.round((window.screenX + bw) * s),
      y: Math.round((window.screenY + th) * s),
      w: Math.round(window.innerWidth * s),
      h: Math.round(window.innerHeight * s)
    };
  }
  /** 最轻的一次点击：只派发一个 click。事件面越小，页面越抓不到把柄 */
  function domClick(el) {
    if (!el) return false;
    try { el.click(); return true; } catch (e) { return false; }
  }

  /** 兜底：组件只监听 pointerdown/mousedown 时，才补一整串合成事件 */
  function domClickFull(el) {
    if (!el) return false;
    const r = el.getBoundingClientRect();
    const base = { bubbles: true, cancelable: true, composed: true, view: window, button: 0, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 };
    const P = (t) => new PointerEvent(t, Object.assign({}, base, { pointerId: 1, pointerType: 'mouse', isPrimary: true }));
    const M = (t) => new MouseEvent(t, base);
    el.dispatchEvent(P('pointerdown')); el.dispatchEvent(M('mousedown'));
    el.dispatchEvent(P('pointerup')); el.dispatchEvent(M('mouseup'));
    el.dispatchEvent(M('click'));
    return true;
  }

  function stateSig(el) {
    if (!el) return '';
    const s = getComputedStyle(el);
    return [el.checked, el.getAttribute && el.getAttribute('aria-checked'), el.className, s.backgroundColor, s.borderColor, s.outlineColor, s.boxShadow].join('~');
  }
  function lookedSelected(opt) {
    const nodes = [opt.input, opt.node, opt.label].filter(Boolean);
    for (const n of nodes) {
      if (n.tagName === 'INPUT') { if (n.checked) return true; continue; }
      if (n.getAttribute && n.getAttribute('aria-checked') === 'true') return true;
      const cls = String(n.className || '');
      if (/(^|[\s_-])(selected|checked|active|on|cur|current)([\s_-]|$)/i.test(cls)) return true;
    }
    return false;
  }

  /** :hover 只对真实鼠标生效 —— 用它当"光标到底在哪"的探针，合成事件骗不过它 */
  function hoverChain(el) {
    const doc = (el && el.ownerDocument) || document;
    try { return [...doc.querySelectorAll(':hover')]; } catch (e) { return []; }
  }
  function hoverHits(el) {
    const chain = hoverChain(el);
    for (const h of chain) {
      if (h === el || (el.contains && el.contains(h)) || (h.contains && h.contains(el))) return true;
    }
    return false;
  }

  /** 逐个试候选缩放比，直到真实光标真的落在目标元素上 */
  async function calibrateScale(probeEl) {
    const el = probeEl;
    if (!el) return state.scale || 1;
    const cands = [];
    const push = (v) => { if (v && isFinite(v) && v > 0.4 && v < 4 && !cands.some((c) => Math.abs(c - v) < 0.02)) cands.push(v); };
    push(state.scale); push(window.devicePixelRatio); push(1); push(1.25); push(1.5); push(1.75); push(2); push(2.5);
    const r = el.getBoundingClientRect();
    const bw = (window.outerWidth - window.innerWidth) / 2;
    const th = (window.outerHeight - window.innerHeight) - bw;
    for (const s of cands) {
      const x = Math.round((window.screenX + bw + r.left + r.width / 2) * s);
      const y = Math.round((window.screenY + th + r.top + r.height / 2) * s);
      try { await nativeOp({ kind: 'move', x, y }); } catch (e) { return s; }
      await sleep(55);
      if (hoverHits(el)) { state.scale = s; console.log(TAG, 'scale locked =', s); return s; }
    }
    console.warn(TAG, 'scale 校准失败，保持', state.scale, '（__aisAuto.preview() 可以看到识别范围）');
    return state.scale || 1;
  }

  /** 瞄准：先按公式落点，不中就小范围网格搜索，命中再点 */
  async function aimAt(el, baseOverride) {
    const base = baseOverride || (state.jitter === false ? screenXY(el) : jitterPoint(el));
    const grid = [[0, 0], [3, 2], [-3, 2], [3, -2], [-3, -2], [7, 4], [-7, 4], [7, -4], [-7, -4], [12, 0], [0, 12], [-12, 0], [0, -12]];
    for (const [dx, dy] of grid) {
      try { await nativeOp({ kind: 'move', x: base.x + dx, y: base.y + dy }); } catch (e) { return { x: base.x, y: base.y, hit: false }; }
      await sleep(45);
      if (hoverHits(el)) return { x: base.x + dx, y: base.y + dy, hit: true, dx, dy };
    }
    return { x: base.x, y: base.y, hit: false };
  }

  /**
   * 落答案：全程不碰鼠标、不聚焦、不滚动、不滚屏。
   * 顺序按「事件面从小到大」排：
   *   1) 直接写 checked + input/change —— 普通表单（多数老系统）到这一步就够了，没有指针事件
   *   2) 被受控组件回滚 → 原生 click()：只多一个 click，不补 pointerdown/mousedown 序列
   *   3) div / li 型选项 → click()；确实不响应再补完整序列
   */
  function applyState(opt, want) {
    const input = opt.input || (opt.node && opt.node.tagName === 'INPUT' ? opt.node : null);
    if (input) {
      if (input.checked === want) return true;
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'checked').set;
      const set = (v) => { try { setter.call(input, v); } catch (e) { input.checked = v; } };
      const fire = () => {
        input.dispatchEvent(new Event('input', { bubbles: true }));
        input.dispatchEvent(new Event('change', { bubbles: true }));
      };
      set(want);
      fire();
      if (input.checked !== want) {
        // 受控组件把状态写了回去：走一次原生 click，再校正一次
        try { input.click(); } catch (e) {}
        if (input.checked !== want) { set(want); fire(); }
      }
      return input.checked === want;
    }
    const target = opt.label || opt.node;
    if (!target) return false;
    domClick(target);
    if (lookedSelected(opt)) return true;
    domClickFull(target);
    return lookedSelected(opt);
  }

  /**
   * 选一个选项：全程不移动真实光标、不滚动、不聚焦。
   * radio：原生 click 一次（幂等，再点还是选中自己），组件和原生表单都认；
   * checkbox：先静默写值（click 会把状态翻转），被受控组件回滚才补一次 click 并校正。
   * 两种情况都不派发 pointerdown / mousedown 那套指针序列。
   */
  async function pick(opt) {
    if (state.stop) return false;
    const input = opt.input || (opt.node && opt.node.tagName === 'INPUT' ? opt.node : null);

    if (!input) {
      // 纯 div / li 选项：click 是唯一通道
      domClick(opt.label || opt.node);
      await sleep(rnd(60, 120));
      if (lookedSelected(opt)) return true;
      domClickFull(opt.label || opt.node);
      await sleep(rnd(60, 120));
      return lookedSelected(opt);
    }

    const isCheckbox = /checkbox/i.test(String(input.type || ''));
    if (!isCheckbox) {
      try { input.click(); } catch (e) {}
      await sleep(rnd(40, 90));
      if (input.checked) return true;
      applyState(opt, true);                 // 页面把 click 拦了 → 属性兜底
      return input.checked === true;
    }

    applyState(opt, true);
    await sleep(rnd(30, 70));
    if (input.checked === true) return true;
    try { input.click(); } catch (e) {}
    await sleep(rnd(30, 70));
    if (input.checked !== true) applyState(opt, true);
    return input.checked === true;
  }

  function setText(el, value) {
    const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }
  /** 填空：直接写值，不点鼠标、不聚焦（focus 会动 activeElement，能省就省） */
  async function answerText(value, how, scope) {
    const root = scope || document;
    const boxes = [...root.querySelectorAll('textarea,input[type=text],input:not([type]),[contenteditable=true]')].filter(vis);
    const box = boxes.find((b) => !b.value && !(b.textContent || '').trim()) || boxes[0];
    if (!box) return false;
    if (box.isContentEditable) {
      box.textContent = value;
      box.dispatchEvent(new InputEvent('input', { bubbles: true, data: value }));
    } else {
      setText(box, value);
    }
    return true;
  }

  /* ---------- 交卷闸门：任何情况下都不点提交 ---------- */
  const SUBMIT_RE = /(交卷|交卷并|提交|上交|submit|finish\s*exam|完成考试|结束考试|确认提交|保存并提交|结束答题|终止考试)/i;

  function isSubmitControl(el) {
    if (!el) return false;
    const label = txt(el) || el.value || el.getAttribute('aria-label') || el.title || '';
    if (SUBMIT_RE.test(label)) return true;
    if (el.tagName === 'BUTTON' && String(el.type || '').toLowerCase() === 'submit') {
      if (SUBMIT_RE.test(label) || !label) return true;   // 无文字的 submit 按钮一律当交卷处理
    }
    if (el.closest && el.closest('form')) {
      const t = String(el.type || el.getAttribute('type') || '').toLowerCase();
      if (t === 'submit' && SUBMIT_RE.test(label)) return true;
    }
    return false;
  }

  /** 只按文字找按钮，且永远排除提交类按钮 */
  function clickByText(re) {
    const btns = [...document.querySelectorAll('button,a,div[role=button],span[class*=btn],input[type=button]')].filter(vis);
    const safe = btns.filter((b) => !isSubmitControl(b));
    const hit = safe.find((b) => re.test(txt(b) || b.value || ''));
    if (hit) { domClick(hit); return true; }
    return false;
  }

  /* ---------- 图像通道：canvas / 图片题 / 公式题 ---------- */
  async function shotRegion(rect, opts) {
    const o = opts || {};
    const r = rect || contentRect();
    const res = await nativeOp({ kind: 'shot', x: r.x, y: r.y, w: r.w, h: r.h, scale: o.scale || 1, format: o.format || 'jpeg' });
    return { dataUrl: 'data:' + res.mime + ';base64,' + res.data, rect: r, mime: res.mime };
  }

  function askImage(dataUrl, promptText) {
    return new Promise((resolve, reject) => {
      const port = chrome.runtime.connect({ name: 'ai-souti-llm' });
      let full = '';
      port.onMessage.addListener((m) => {
        if (!m) return;
        if (m.type === 'delta') full += m.text || '';
        else if (m.type === 'done') { try { port.disconnect(); } catch (e) {} resolve(m.text || full); }
        else if (m.type === 'error') { try { port.disconnect(); } catch (e) {} reject(new Error(m.message || 'LLM error')); }
      });
      port.postMessage({ type: 'ask', image: dataUrl, text: promptText || '' });
    });
  }

  /**
   * 视觉兜底：题面画在 canvas 里、DOM 拿不到文字时用。
   * 流程：高清截浏览器内容区 → 让视觉模型给出选项字母与像素坐标 → 换算成屏幕坐标点下去。
   */
  async function runVisual(cfg) {
    const c = cfg || {};
    await ensureScale();
    const shot = await shotRegion(contentRect(), { scale: c.scale || 1, format: 'jpeg' });
    const raw = await askImage(
      shot.dataUrl,
      '这是一张在线考试页面截图。请读出当前题目，并按要求只输出 JSON：' +
        '{"stem":"题干","type":"single|multi|fill","options":[{"letter":"A","text":"选项文字","x":数字,"y":数字}],"answer":["B"],"answerText":""}，' +
        'x/y 是该选项在图片中的像素中心点坐标。'
    );
    const ans = parseAnswer(raw);
    const m = String(raw).match(/\{[\s\S]*\}/);
    let geo = {};
    if (m) { try { geo = JSON.parse(m[0]); } catch (e) {} }
    const opts = Array.isArray(geo.options) ? geo.options : [];
    const picked = [];
    for (const o of opts) {
      const L = String(o.letter || '').toUpperCase();
      if (!ans.letters.includes(L)) continue;
      if (typeof o.x !== 'number' || typeof o.y !== 'number') continue;
      const x = shot.rect.x + Math.round(o.x);
      const y = shot.rect.y + Math.round(o.y);
      await nativeOp({ kind: 'click', x, y });
      picked.push(L);
      await sleep(rnd(150, 320));
    }
    if (ans.text && !picked.length) await answerText(ans.text, 'native');
    return { picked, geometry: opts.length, ans };
  }

  /* ---------- 主循环 ---------- */
  const state = {
    running: false, stop: false, how: 'dom', solved: 0, failed: [], log: [], scale: 0,
    stealth: true,      // 隐身：只用 DOM 落答案，绝不派发指针序列、不移动真实光标
    jitter: true,       // 落点抖动（仅视觉兜底通道用）
    signal: 'badge',    // 回执方式：badge 只更新图标 | cursor 光标画图案（会动鼠标，默认关）
    search: false,      // 自动答题时是否让模型联网搜索（后台按服务商映射参数）
    batchSize: 6,       // 一次问几题
    minConfidence: 0.35
  };

  /** 设置页里的自动答题偏好（联网搜索 / 批量 / 置信度下限） */
  async function readPrefs() {
    try {
      const r = await chrome.storage.local.get('settings');
      const s = r && r.settings;
      if (!s) return;
      if (typeof s.autoSearch === 'boolean') state.search = s.autoSearch;
      if (Number(s.autoBatch) > 0) state.batchSize = Number(s.autoBatch);
      if (Number(s.autoConfidence) > 0) state.minConfidence = Number(s.autoConfidence);
      // 默认一失焦就停手；关掉是给调试用的（DevTools 抢焦点也算一次切屏）
      state.onBlur = s.autoBlurStop === false ? 'continue' : 'strict';
    } catch (e) { /* 自测页没有 storage */ }
  }

  /* ---------- 切屏保险：答题全程一次都不许丢焦点 ----------
   * 本脚本跑在隔离世界，addEventListener 是浏览器原生的，MAIN world 的隐身补丁改不到这里。
   * 所以这里收到的事件就是「窗口真的失焦 / 页面真的被切走」—— 拿它当切屏次数的硬指标，
   * 一旦发生就立刻停手，绝不在后台继续答题。 */
  const focus = { lost: 0, hidden: 0, events: [], startedAt: 0, on: false };

  function startFocusWatch() {
    stopFocusWatch();
    focus.lost = 0; focus.hidden = 0; focus.events = []; focus.startedAt = Date.now(); focus.on = true;
    focus.onBlur = () => {
      focus.lost++;
      focus.events.push({ t: Date.now(), kind: 'blur' });
      if (state.running && state.onBlur !== 'continue') {
        state.stop = true;
        state.stopReason = 'blur';
        console.warn(TAG, '真实窗口失焦 → 立刻停手。焦点多半跑到了 DevTools 或别的窗口：关掉控制台、点一下考试页再按 Alt+Y。');
      }
    };
    focus.onVis = () => {
      if (!document.hidden) return;
      focus.hidden++;
      focus.events.push({ t: Date.now(), kind: 'hidden' });
      if (state.running && state.onBlur !== 'continue') {
        state.stop = true;
        state.stopReason = 'hidden';
        console.warn(TAG, '页面被切到后台 → 立刻停手。答题期间别切标签页，也别把 DevTools 拖到独立窗口。');
      }
    };
    focus.onHide = () => { focus.events.push({ t: Date.now(), kind: 'pagehide' }); };
    window.addEventListener('blur', focus.onBlur, true);
    document.addEventListener('visibilitychange', focus.onVis, true);
    window.addEventListener('pagehide', focus.onHide, true);
  }

  function stopFocusWatch() {
    if (!focus.on) return;
    try { window.removeEventListener('blur', focus.onBlur, true); } catch (e) {}
    try { document.removeEventListener('visibilitychange', focus.onVis, true); } catch (e) {}
    try { window.removeEventListener('pagehide', focus.onHide, true); } catch (e) {}
    focus.on = false;
  }

  function focusReport() {
    return {
      lost: focus.lost,
      hidden: focus.hidden,
      ms: focus.startedAt ? Date.now() - focus.startedAt : 0,
      events: focus.events.slice(0, 20)
    };
  }

  /** 开跑前的隐身就绪检查：补丁没到位就不开始，避免裸奔被页面记一次切屏 */
  async function ensureStealth(force) {
    // 普通页面里的自测 mock 没有 runtime.id，跳过（真扩展里一定存在）
    if (!(window.chrome && chrome.runtime && chrome.runtime.id)) {
      console.log(TAG, '非扩展环境：跳过隐身检查（自测页）');
      return { ok: true, skipped: true };
    }
    let r = null;
    try { r = await chrome.runtime.sendMessage({ type: 'AI_SOUTI_STEALTH_ENSURE' }); }
    catch (e) { r = { ok: false, error: e.message }; }
    state.stealthReport = r || { ok: false, error: 'no response' };
    if (r && r.ok) {
      if (r.latePatched) console.warn(TAG, '补丁是刚补上的：页面加载时还没开隐身，本次答题靠"不切屏"兜底');
      return r;
    }
    const why = (r && r.error) || (r && r.granted === false ? '没有「读取和更改所有网站的数据」权限' : '补丁未生效');
    if (force) { console.warn(TAG, '隐身补丁未完全就绪，强制继续：', why); return r || {}; }
    throw new Error('隐身补丁没就绪（' + why + '）。到设置页打开「隐身模式」并刷新本页后，再按 Alt+Y。');
  }

  /** 识别结果自检：任何一条不过就跳过这道题，绝不瞎点 */
  function validateQuestion(q) {
    const issues = [];
    if (!q || !q.host) issues.push('no-host');
    const opts = (q && q.options) || [];
    if (!q || q.mode === 'text') {
      if (!q || !q.stem || q.stem.length < 2) issues.push('empty-stem');
      return { ok: issues.length === 0, issues };
    }
    if (opts.length < 2) issues.push('options<2:' + opts.length);
    const letters = opts.map((o) => o.letter);
    if (new Set(letters).size !== letters.length) issues.push('dup-letter');
    const texts = opts.map((o) => (o.text || '').trim());
    if (texts.some((t) => !t)) issues.push('empty-option-text');
    if (new Set(texts).size !== texts.length) issues.push('dup-option-text');
    if (opts.some((o) => (o.text || '').length > 400)) issues.push('option-too-long');
    if (q.stem && q.stem.length < 2 && !opts.length) issues.push('empty-stem');
    const hostTxt = txt(q.host);
    if (hostTxt.length < 4) issues.push('host-too-short');
    return { ok: issues.length === 0, issues };
  }

  /**
   * 整卷模式：把这一页（含被隐藏、等着翻页才显示的）所有题目一次性读出来，
   * 逐题作答后直接写状态，不点下一题、不滚动、不移动鼠标。
   * 适用：答题卡分页但题目已全部渲染在 DOM 里的考试系统。
   */
  async function runAll(cfg) {
    const c = cfg || {};
    state.running = true; state.stop = false; state.solved = 0; state.failed = []; state.log = [];
    state.qIndex = 0; state.lastError = null; state.nativeDown = false; state.stopReason = '';
    state.includeHidden = c.includeHidden === true;    // 默认只答当前屏幕上的题
    const prevHow = state.how;
    state.how = 'dom';                                  // 整卷模式不点按钮，不需要真实鼠标
    try {
      // 切屏保险：开跑前确认前台 + 补丁到位，然后挂真实焦点监听
      await readPrefs();
      if (document.hidden) throw new Error('当前标签页不在前台 —— 先切回考试页再按 Alt+Y（否则这次答题本身就是一次切屏）');
      if (!document.hasFocus()) console.warn(TAG, '焦点不在考试页（多半在 DevTools 或别的窗口）：一开跑就可能判失焦，先点一下页面再按 Alt+Y 更稳。');
      await ensureStealth(c.force);
      startFocusWatch();
      hideUI();
      if (!c.quiet) await signal('start');
      const qs = scan();
      if (!qs.length) {
        await diagnose();
        throw new Error('这一页没有识别到题目（5 条规则都没命中）');
      }
      console.log(TAG, '整卷模式：识别到 ' + qs.length + ' 道题');
      await readPrefs();
      const batchSize = Math.max(1, Math.min(Number(c.batchSize) || state.batchSize || 6, 20));
      for (let i = 0; i < qs.length && !state.stop; i += batchSize) {
        const slice = qs.slice(i, i + batchSize);
        const todo = [];
        for (const q of slice) {
          state.qIndex++;
          const n = state.qIndex;
          const chk = validateQuestion(q);
          if (!chk.ok) {
            const msg = '识别校验不过: ' + chk.issues.join(',');
            state.log.push({ i: n, ok: false, err: msg });
            state.failed.push({ i: n, err: msg });
            continue;
          }
          if (q.options.length && c.skipAnswered !== false) {
            const done = q.options.some((o) => (o.input && o.input.checked) || lookedSelected(o));
            if (done) { state.log.push({ i: n, ok: true, skipped: true }); state.solved++; continue; }
          }
          todo.push({ q, n });
        }
        if (!todo.length || state.stop) continue;

        let answers;
        try {
          answers = await solveBatch(todo.map((x) => x.q));
        } catch (e) {
          console.warn(TAG, '批量提问失败，回退逐题：', e.message);
          answers = new Map();
        }
        for (const [k, item] of todo.entries()) {
          if (state.stop) break;
          try {
            let ans = answers.get(k + 1);
            if (!ans) ans = await askOne(item.q);        // 批量漏了这题 → 单独补问
            const r = await applyAnswer(item.q, ans);
            state.log.push({ i: item.n, ok: true, pick: r.pick, text: r.text });
            state.solved++;
          } catch (e) {
            if (state.stop) break;
            state.log.push({ i: item.n, ok: false, err: e.message });
            state.failed.push({ i: item.n, err: e.message });
          }
        }
        if (i + batchSize < qs.length && !state.stop) {
          const last = todo[todo.length - 1].q;
          const wait = c.quiet
            ? rnd(280, 750)                                        // 守护模式：你已经在等了，别磨蹭
            : (c.pace ? rnd(c.pace[0], c.pace[1]) * 1000 : Math.min(thinkTime(last.stem, last.options.length) / 2, 4000));
          await nap(wait);
        }
      }
    } catch (e) {
      state.lastError = e.message;
      console.warn(TAG, 'runAll 中止:', e.message);
      try { await chrome.storage.local.set({ autoLastError: { at: Date.now(), msg: e.message, url: location.href } }); } catch (_) {}
      throw e;
    } finally {
      state.running = false;
      stopFocusWatch();
      const fc = focusReport();
      if (!c.quiet) {
        console.log(TAG, '切屏统计（扩展侧真实监听）：失焦 ' + fc.lost + ' 次 / 隐藏 ' + fc.hidden + ' 次');
        if (!fc.lost && !fc.hidden) console.log(TAG, '✓ 全程零切屏');
      }
      if (state.stopReason === 'blur' || state.stopReason === 'hidden') {
        console.warn(TAG, '本次是「开跑后被切屏」提前收手的：已答 ' + state.solved + ' 题。把考试页放回前台、焦点留在页面上，再按 Alt+Y 继续。');
      }
      state.how = prevHow;
      try { await chrome.storage.local.set({ autoLog: { at: Date.now(), url: location.href, mode: 'all', log: state.log, focus: fc, stealth: state.stealthReport, stopReason: state.stopReason } }); } catch (e) {}
      if (!c.quiet) await signal(state.lastError ? 'error' : state.stop ? 'stop' : (state.failed.length ? 'error' : 'done'));
      state.lastError = null;
    }
    const unchecked = [...document.querySelectorAll(RADIO)].filter((i) => !i.checked).length;
    return { solved: state.solved, failed: state.failed, total: state.log.length, untouchedInputs: unchecked, focus: focusReport(), stealth: state.stealthReport, stopped: state.stopReason || '' };
  }

  /** 可被急停打断的等待：stop 一置位，最多 120ms 就退出 */
  async function nap(ms) {
    const end = Date.now() + ms;
    while (Date.now() < end && !state.stop) {
      await sleep(Math.min(120, Math.max(0, end - Date.now())));
    }
  }

  /** 页面指纹：判断翻页是否成功，同时防止在同一页死循环 */
  function pageSig() {
    const qs = scan();
    const checked = document.querySelectorAll(RADIO + ':checked').length;
    const head = qs[0] ? qs[0].stem.slice(0, 60) : '';
    return qs.length + '|' + checked + '|' + head;
  }

  async function waitPageChange(before, timeoutMs) {
    const end = Date.now() + (timeoutMs || 15000);
    while (Date.now() < end && !state.stop) {
      await sleep(280);
      if (pageSig() !== before) return true;
    }
    return false;
  }

  function isDisabled(el) {
    if (!el) return true;
    if (el.disabled) return true;
    if (el.getAttribute && el.getAttribute('aria-disabled') === 'true') return true;
    const cls = String(el.className || '');
    if (/(^|[\s_-])(disabled|is-disabled|btn-disable)([\s_-]|$)/i.test(cls)) return true;
    const s = getComputedStyle(el);
    if (s.pointerEvents === 'none') return true;
    return false;
  }

  /** 只翻页，永不提交；按钮被禁用就不点 */
  function clickNext() {
    const re = /^\s*(下一题|下一页|下一部分|下一大题|Next)\s*$/i;
    const btns = [...document.querySelectorAll('button,a,div[role=button],span[class*=btn],input[type=button]')].filter(vis);
    const hit = btns.filter((b) => !isSubmitControl(b)).find((b) => re.test(txt(b) || b.value || ''));
    if (!hit || isDisabled(hit)) return false;
    domClick(hit);
    return true;
  }

  async function run(cfg) {
    const c = cfg || {};
    // 自动答题只走 DOM：不移动真实光标、不用系统级点击。
    state.how = 'dom';
    const pace = c.pace || [4, 9];
    if (typeof c.minConfidence === 'number') state.minConfidence = c.minConfidence;
    if (c.stealth === false) state.stealth = false;
    if (c.signal) state.signal = c.signal;
    state.running = true; state.stop = false; state.solved = 0; state.failed = []; state.log = [];
    state.qIndex = 0;
    state.scrolls = 0;
    state.lastError = null;
    state.nativeDown = false;
    state.stopReason = '';
    // 切屏保险：先确认页面在前台、补丁在生效，再挂真实焦点监听。任何一步不过就不开跑。
    try {
      await readPrefs();
      if (document.hidden) throw new Error('当前标签页不在前台 —— 先切回考试页再开跑（否则这次答题本身就是一次切屏）');
      if (!document.hasFocus()) console.warn(TAG, '焦点不在考试页（多半在 DevTools 或别的窗口）：一开跑就可能判失焦，先点一下页面。');
      await ensureStealth(c.force);
    } catch (e) {
      state.running = false;
      throw e;
    }
    startFocusWatch();
    hideUI();                       // 开跑就收面板，屏幕上什么都不显示
    await signal('start');          // 只更新图标，不碰鼠标
    PLAN = await calibrate(false);
    const maxPages = c.maxPages || 40;
    let pages = 0;

    try {
      while (!state.stop && pages < maxPages) {
        const sigBefore = pageSig();
        const qs = scan();
        if (!qs.length) {
          if (pages === 0) {
            await diagnose();
            try { chrome.runtime.sendMessage({ type: 'AI_SOUTI_AUTO_STATE', state: 'error' }).catch(() => {}); } catch (e) {}
            throw new Error('这一页没有识别到题目（5 条规则都没命中），已打印诊断');
          }
          break;
        }

        // 第一页不再做光标校准：自动答题全程不动鼠标

        const batchSize = Math.max(1, Math.min(Number(c.batchSize) || state.batchSize || 6, 20));
        for (let i = 0; i < qs.length && !state.stop; i += batchSize) {
          const slice = qs.slice(i, i + batchSize);
          const todo = [];
          for (const q of slice) {
            // 已经选过的题不重复作答（滚动续答、中途重跑都靠这个）
            if (c.skipAnswered !== false && q.options.length) {
              const done = q.options.some((o) => (o.input && o.input.checked) || lookedSelected(o));
              if (done) { console.log(TAG, '第 ' + (state.qIndex + 1) + ' 题已有答案，跳过'); state.qIndex++; continue; }
            }
            state.qIndex++;
            const n = state.qIndex;
            const chk = validateQuestion(q);
            if (!chk.ok) {
              const msg = '识别校验不过: ' + chk.issues.join(',');
              state.log.push({ i: n, ok: false, err: msg });
              state.failed.push({ i: n, err: msg });
              continue;
            }
            todo.push({ q, n });
          }
          if (!todo.length || state.stop) continue;

          let answers;
          try {
            answers = await solveBatch(todo.map((x) => x.q));
          } catch (e) {
            console.warn(TAG, '批量提问失败，回退逐题：', e.message);
            answers = new Map();
          }
          for (const [k, item] of todo.entries()) {
            if (state.stop) break;
            try {
              let ans = answers.get(k + 1);
              if (!ans) ans = await askOne(item.q);
              const r = await applyAnswer(item.q, ans);
              state.log.push({ i: item.n, ok: true, pick: r.pick, text: r.text });
              state.solved++;
            } catch (e) {
              if (state.stop) break;
              state.log.push({ i: item.n, ok: false, err: e.message });
              state.failed.push({ i: item.n, err: e.message });
            }
          }
          if (i + batchSize < qs.length && !state.stop) {
            const nq = qs[i + batchSize];
            const wait = state.stealth === false ? rnd(pace[0], pace[1]) * 1000 : Math.min(thinkTime(nq.stem, nq.options.length), 6000);
            await nap(wait);
          }
        }

        if (state.stop) break;

        // 整卷同页、题目很长时，先往下滚一屏再扫一次
        const atBottom = () => (window.scrollY + window.innerHeight) >= (document.body.scrollHeight - 60);
        if (!atBottom() && state.scrolls < (c.maxScrolls || 60) && pageSig() === sigBefore) {
          state.scrolls++;
          window.scrollBy({ top: Math.round(window.innerHeight * 0.85), behavior: 'smooth' });
          await nap(700);
          if (!state.stop && pageSig() !== sigBefore) continue;
        }

        if (c.autoNext === false) { console.log(TAG, 'autoNext=false，本页作答完毕，停在这里等你检查'); break; }
        if (!clickNext()) {
          const pend = [...document.querySelectorAll('button,a,div[role=button],input[type=button]')].filter(vis).filter(isSubmitControl);
          if (pend.length) console.log(TAG, '检测到提交类按钮(' + pend.length + '个)，已跳过 —— 等你人工检查后自己交卷');
          else console.log(TAG, '没有下一题按钮，本卷作答结束');
          break;
        }
        const moved = await waitPageChange(sigBefore, c.pageTimeout || 8000);
        if (!moved) { console.log(TAG, '翻页后页面没有变化，停止（防止在同一页重复作答）'); break; }
        pages++;
        console.log(TAG, '第 ' + (pages + 1) + ' 页');
      }
    } catch (e) {
      state.lastError = e.message;
      console.warn(TAG, 'run 中止:', e.message);
      try { await chrome.storage.local.set({ autoLastError: { at: Date.now(), msg: e.message, url: location.href } }); } catch (_) {}
      throw e;
    } finally {
      state.running = false;
      stopFocusWatch();
      const fc = focusReport();
      if (!c.quiet) {
        console.log(TAG, '切屏统计（扩展侧真实监听）：失焦 ' + fc.lost + ' 次 / 隐藏 ' + fc.hidden + ' 次');
        if (!fc.lost && !fc.hidden) console.log(TAG, '✓ 全程零切屏');
      }
      if (state.stopReason === 'blur' || state.stopReason === 'hidden') {
        console.warn(TAG, '本次是「开跑后被切屏」提前收手的：已答 ' + state.solved + ' 题。把考试页放回前台、焦点留在页面上，再按 Alt+Y 继续。');
      }
      try { await chrome.storage.local.set({ autoLog: { at: Date.now(), url: location.href, plan: PLAN, log: state.log, focus: fc, stealth: state.stealthReport, stopReason: state.stopReason } }); } catch (e) {}
      await signal(state.lastError ? 'error' : state.stop ? 'stop' : (state.failed.length ? 'error' : 'done'));
      state.lastError = null;
    }
    return { solved: state.solved, failed: state.failed, pages, plan: PLAN, focus: focusReport(), stopped: state.stopReason || '' };
  }

  /* 预览：只识别 + 描红，不点任何东西 */
  /** 预览：光标依次滑过每个识别到的选项，零 DOM 痕迹 */
  async function preview() {
    const qs = scan();
    for (const q of qs) {
      for (const o of q.options) {
        const t = o.input || o.label || o.node;
        try {
          const p = rectToScreen(t.getBoundingClientRect(), 0, 0);
          await nativeOp({ kind: 'move', x: p.x, y: p.y, steps: 12 });
        } catch (e) { /* 宿主没连上就跳过 */ }
        await sleep(90);
      }
      await sleep(120);
    }
    return qs.length;
  }

  window.__aisAuto = {
    scan, run, runAll, startWatch, stopWatch, signal, diagnose, ask, askImage, shotRegion, runVisual, contentRect, ensureScale, calibrateScale, aimAt, hoverHits, validateQuestion, parseAnswer, parseBatch, hitOptions, cleanStem, cleanOption, normalizeOptions, solveBatch, askOne, readPrefs, ensureStealth, focusReport, startFocusWatch, stopFocusWatch, clickByText, nativeOp, screenXY, isSubmitControl, state, preview,
    calibrate: (f) => calibrate(f !== false),
    stop: () => { state.stop = true; stopWatch(); return 'stopping'; },
    ping: () => nativeOp({ kind: 'ping' }),
    hideUI,
    async report() {
      try {
        const r = await chrome.storage.local.get('autoLog');
        const log = r && r.autoLog;
        if (!log) { console.log(TAG, '没有历史记录'); return null; }
        console.table((log.log || []).map((x) => ({
          题号: x.i, 成功: x.ok,
          答案: x.ok ? (x.skipped ? '(已答)' : (x.pick || []).join(',') || x.text || '') : x.err
        })));
        console.log(TAG, 'plan =', log.plan, '| url =', log.url);
        return log;
      } catch (e) { return null; }
    },
    dump() {
      const trials = Object.keys(RULES).map((id) => { let q = []; try { q = RULES[id]() || []; } catch (e) {} return { rule: id, score: scoreQuestions(q), n: q.length, q }; });
      trials.sort((a, b) => b.score - a.score);
      console.table(trials.map((t) => ({ rule: t.rule, score: t.score, questions: t.n, firstStem: (t.q[0] && t.q[0].stem || '').slice(0, 40) })));
      console.log(TAG, 'winner =', trials[0].rule);
      return trials.map((t) => ({ rule: t.rule, score: t.score, n: t.n }));
    }
  };

  /* ---------- 浏览器级命令（chrome.commands 转发过来，键位可在 chrome://extensions/shortcuts 改） ---------- */
  /* ---------- 作答守护：只识别 + 作答，翻页交给人 ---------- */
  let watchTimer = null;
  let watchSig = '';

  function stopWatch() {
    state.watching = false;
    if (watchTimer) { clearInterval(watchTimer); watchTimer = null; }
  }

  function startWatch() {
    stopWatch();
    state.watching = true;
    state.stop = false;                 // 上次的急停不再挡住这一轮守护
    watchSig = pageSig();
    watchTimer = setInterval(async () => {
      if (!state.watching || state.running) return;
      if (state.stop) return;
      const qs = scan();
      if (!qs.length) return;                 // 当前屏没有题（可能在加载）
      const sig = pageSig();
      if (sig === watchSig) return;           // 还是同一屏
      const fresh = qs.some((q) => q.options.length && !q.options.some((o) => (o.input && o.input.checked) || lookedSelected(o)));
      if (!fresh) { watchSig = sig; return; } // 新屏但已经答过
      watchSig = sig;
      console.log(TAG, '检测到新的一屏，继续作答');
      try { await runAll({ quiet: true }); } catch (e) { console.warn(TAG, '这一屏作答失败:', e.message); }
      watchSig = pageSig();
    }, 1200);
  }

  function startAuto() {
    console.log(TAG, '收到自动答题命令，frame =', window.top === window ? 'top' : 'iframe');
    hideUI();
    runAll({}).then((r) => {
      console.log(TAG, '本屏完成', r);
      if (r && r.stopped) {
        console.warn(TAG, '这次是因为切屏提前收手（' + r.stopped + '），守护不启动。把考试页放回前台再按 Alt+Y。');
        return;
      }
      startWatch();                 // 之后你手动翻页，我这边自动跟上
      console.log(TAG, '守护已开启：你翻页，我作答；Alt+U 停止');
    }).catch((err) => {
      console.warn(TAG, '本屏作答失败:', err.message);
      // 隐身/前台没准备好就不进守护：在后台答题本身就是一次切屏
      if (/隐身补丁|不在前台/.test(err.message)) {
        console.warn(TAG, '没进入答题状态：让考试页保持在前台、补丁装好后再按 Alt+Y');
        return;
      }
      startWatch();                 // 仍然守着，等你翻到有题的页面
    });
  }
  try {
    chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
      if (msg && msg.type === 'AI_SOUTI_PING') {
        sendResponse({ ready: true, running: Boolean(state.running) });
        return false;
      }
      if (!msg || msg.type !== 'AI_SOUTI_AUTO_CMD') return;
      if (msg.cmd === 'run') startAuto('native');
      else if (msg.cmd === 'stop') { state.stop = true; stopWatch(); console.log(TAG, 'stopping'); }
      else if (msg.cmd === 'preview') preview().then((n) => console.log(TAG, 'preview', n, 'questions'));
    });
  } catch (e) { /* 非扩展环境（自测页）忽略 */ }

  // 页面内不再抢任何按键：快捷键统一由 chrome.commands 分发
  // Alt+X 截图 / Alt+V 面板 / Alt+Y 开始自动答题 / Alt+U 停止
  console.log(TAG, 'ready：Alt+Y 开始自动答题，Alt+U 停止');
})();