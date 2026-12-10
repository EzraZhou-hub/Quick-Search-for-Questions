/* content/auto.js — 自动答题引擎 v3（混合式：模型出语义答案，页面负责落点）
 *
 * 设计要点（与 v2 的根本差别）
 * 1. 识别只有一条算法：收集"选项原子" → 相邻原子求最近公共祖先 → 按祖先规模切题。
 *    不按 name 分组、不依赖 class、不投票打分。整卷 96 题共用 name 时也切成 96 段。
 * 2. 题干用"位置切片"：取容器里第一个选项之前的全部文本，不再用"删字符串"。
 * 3. 每个站点可让模型产出一次结构规则（qSel/stemSel/optSel），现场自验后缓存复用。
 * 4. 模型只回语义答案（字母 / 文本），坐标由 DOM 算：落点准确率不受视觉误差影响。
 * 5. DOM 落不下去（isTrusted 拦截、canvas 题）时，单题升级到真实输入，不整卷切 GUI。
 * 6. 每题有 qid，落台账；Alt+Y 重跑从断点续，不重复问、不重复烧 token。
 * 7. 焦点：hidden 暂停，blur 只计数（严格模式可开）。DevTools 抢焦点不再导致零题。
 *
 * 快捷键（chrome.commands）：Alt+Y 开始 / Alt+U 停止
 */
(() => {
  if (window.__aisAuto && window.__aisAuto.version === 3) return;

  const TAG = '[auto]';
  const VERSION = 3;

  /* ============================================================
   * 0. 基础工具
   * ============================================================ */
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const rnd = (a, b) => a + Math.random() * (b - a);
  const clamp = (v, a, b) => Math.min(Math.max(v, a), b);
  const oneLine = (s) => String(s == null ? '' : s).replace(/[\s\u00a0\u3000]+/g, ' ').trim();
  const rawTxt = (el) => (el ? String(el.innerText || el.textContent || '') : '');
  const txt = (el) => oneLine(rawTxt(el));

  const SEL_INPUT = 'input[type=radio],input[type=checkbox]';
  const ROLE_SEL = '[role=radio],[role=checkbox],[role=option]';
  const TEXT_OPT = /^\s*[A-H]\s*[.、)）:：]\s*\S/;
  const MAX_OPT = 12;          // 一道题的选项上限：超过就在这对原子之间断开

  const state = {
    version: VERSION,
    running: false,
    watching: false,
    stop: false,
    stopReason: '',
    paused: false,
    solved: 0,
    failed: [],
    log: [],
    plan: '',
    screens: 0,
    lastSig: '',
    runIds: null,
    includeHidden: false,
    siteRule: null,
    scale: 0,
    nativeDown: false,
    focus: { blur: 0, hidden: 0 },
    stats: { detected: 0, visible: 0, hiddenQ: 0, batch: 0, miss: 0, parseFail: 0, applyFail: 0, escalated: 0, textQ: 0, clicked: 0, skippedScreen: 0 },
    prefs: {
      autoBatch: 6,
      autoConfidence: 0,
      autoBlurStop: false,
      autoAdvance: true,
      autoMaxScreen: 120,
      autoGui: true,
      autoHidden: 'auto',
      autoSearch: false
    }
  };

  /* ============================================================
   * 1. 清洗层：页面上的垃圾文字不进 prompt
   * ============================================================ */
  const NOISE_TOKEN = /(第\s*\d+\s*题|\d+\s*[\/／]\s*\d+\s*题|共\s*\d+\s*题|单选题?|多选题?|判断题?|填空题?|简答题?|计算题?|上一题|下一题|上一页|下一页|答题卡|交卷|提交试卷?|保存|返回|标记|纠错|收藏|已保存|自动保存|加载中|\d+\s*分|倒计时|剩余时间\s*[:：]?\s*\d{1,2}\s*[:：]\s*\d{2})/g;
  const INLINE_NOISE = [
    /第\s*\d+\s*题\s*[\/／]?\s*共\s*\d+\s*题/g,
    /[（(]\s*\d+(?:\.\d+)?\s*分\s*[）)]/g,
    /剩余时间\s*[:：]?\s*\d{1,2}\s*[:：]\s*\d{2}(?:\s*[:：]\s*\d{2})?/g
  ];
  const BTN_WORDS = /(上一题|下一题|上一页|下一页|答题卡|交卷|提交试卷|标记|纠错|收藏|返回)/g;

  /** 整行都是噪声才丢。"判断题：HTTP 是无状态协议" 这种只去掉前缀词，题干必须留下 */
  function onlyNoise(line) {
    const rest = oneLine(String(line || '').replace(NOISE_TOKEN, ' '));
    return rest.length === 0;
  }

  function cleanStem(s) {
    const lines = String(s || '').split(/[\n\r]+/).map(oneLine).filter(Boolean);
    const out = [];
    for (const line0 of lines) {
      let t = line0;
      for (const re of INLINE_NOISE) t = t.replace(re, ' ');
      // 题号可能叠两层："1. 第 1 题：……"，反复剥到稳定为止
      for (let k = 0; k < 3; k += 1) {
        const prev = t;
        t = oneLine(t.replace(/^第\s*\d+\s*题\s*[:：.、]?\s*/, ''));
        t = oneLine(t.replace(/^[（(]?\d{1,3}\s*[)）.、．]\s*/, ''));
        if (t === prev) break;
      }
      if (!t) continue;
      if (t.length <= 32 && onlyNoise(t)) continue;
      t = oneLine(t.replace(BTN_WORDS, ' ')).replace(/^[\s:：,，.、]+/, '');
      if (t && /[\u4e00-\u9fa5A-Za-z0-9]/.test(t)) out.push(t);
    }
    return oneLine(out.join(' ')).slice(0, 1200);
  }

  function cleanOption(s) {
    let t = oneLine(s);
    t = t.replace(/^[A-H]\s*[.、)）:：]\s*/, '');
    for (const re of INLINE_NOISE) t = t.replace(re, ' ');
    t = t.replace(/[（(]\s*[）)]/g, ' ');
    return oneLine(t).slice(0, 400);
  }

  function hash8(s) {
    let h = 2166136261;
    const str = String(s || '');
    for (let i = 0; i < str.length; i += 1) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return (h >>> 0).toString(36);
  }

  function sim(a, b) {
    if (!a || !b) return 0;
    if (a === b) return 1;
    if (a.includes(b) || b.includes(a)) return Math.min(a.length, b.length) / Math.max(a.length, b.length);
    const set = new Set(b);
    let n = 0;
    for (const ch of new Set(a)) if (set.has(ch)) n += 1;
    return n / Math.max(a.length, b.length);
  }

  /* ============================================================
   * 2. 原子收集：只找"可以被选中的东西"，不判断题目边界
   * ============================================================ */
  function visStrict(el) {
    if (!el || !el.getBoundingClientRect) return false;
    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) return false;
    const s = getComputedStyle(el);
    return s.display !== 'none' && s.visibility !== 'hidden' && Number(s.opacity) > 0.05;
  }
  const vis = (el) => (state.includeHidden ? Boolean(el) : visStrict(el));

  function ours(el) {
    try {
      const root = el.getRootNode && el.getRootNode();
      if (root && root.host) return true;
    } catch (e) { /* ignore */ }
    return false;
  }

  function regionOf(el) {
    const near = el.closest('label,li,tr,td,dd,dt');
    if (near) return near;
    let p = el.parentElement;
    for (let i = 0; i < 4 && p; i += 1) {
      const t = txt(p);
      if (t && t.length <= 160) return p;
      p = p.parentElement;
    }
    return el.parentElement;
  }

  /** 全页 radio/checkbox 数 vs 真正可见的数：差得多说明题目是"全渲染 + 只显示一屏" */
  function decideHidden() {
    const pref = state.prefs.autoHidden;
    if (pref === 'off') return false;
    if (pref === 'on') return true;
    const nodes = document.querySelectorAll(SEL_INPUT + ',' + ROLE_SEL);
    if (nodes.length < 8) return false;
    let seen = 0;
    for (const el of nodes) if (visStrict(el)) seen += 1;
    return nodes.length >= Math.max(2, seen) * 2;
  }

  function collectAtoms() {
    const out = [];
    const seen = new Set();
    const push = (el, kind, region) => {
      if (!el || seen.has(el) || ours(el)) return;
      seen.add(el);
      out.push({ el, kind, region: region || regionOf(el) });
    };

    for (const el of document.querySelectorAll(SEL_INPUT)) {
      if (!vis(el)) continue;
      push(el, el.type === 'checkbox' ? 'check' : 'radio', regionOf(el));
    }
    for (const el of document.querySelectorAll(ROLE_SEL)) {
      if (!vis(el)) continue;
      push(el, el.getAttribute('role') === 'checkbox' ? 'check' : 'radio', el);
    }
    // 纯文本选项：没有任何 input/role 特征时，靠 "A." / "A、" 这类前缀认
    for (const el of document.querySelectorAll('div,li,td,dd,span,p,a')) {
      if (!vis(el) || seen.has(el)) continue;
      if (el.children.length > 6) continue;
      if (el.querySelector(SEL_INPUT)) continue;
      if (el.closest(ROLE_SEL)) continue;
      // 关键：排除"某个选项自己的文字"（<label><input>A. 4</label> 里的 A. 4）。
      // 只看选项自己的容器，不能往上扫到 body —— 否则整页只要有一个 input，
      // 所有纯文本选项都会被误杀。
      if (el.closest('label')) continue;
      const par = el.parentElement;
      if (par && par.querySelector(':scope > input[type=radio], :scope > input[type=checkbox]')) continue;
      if (par && par.matches && par.matches(ROLE_SEL)) continue;
      const t = txt(el);
      if (!t || t.length > 200 || !TEXT_OPT.test(t)) continue;
      let deeper = false;
      for (const c of el.children) {
        if (c.children.length === 0 && TEXT_OPT.test(txt(c))) { deeper = true; break; }
      }
      if (deeper) continue;
      push(el, 'node', el);
    }

    out.sort((a, b) => {
      if (a.el === b.el) return 0;
      const p = a.el.compareDocumentPosition(b.el);
      if (p & Node.DOCUMENT_POSITION_FOLLOWING) return -1;
      if (p & Node.DOCUMENT_POSITION_PRECEDING) return 1;
      return 0;
    });
    return out;
  }

  /* ============================================================
   * 3. LCA 切题：相邻原子求最近公共祖先，规模突变处断开
   * ============================================================ */
  function lca(a, b) {
    if (!a || !b) return null;
    if (a.contains(b)) return a;
    if (b.contains(a)) return b;
    let n = a.parentElement;
    while (n) {
      if (n.contains(b)) return n;
      n = n.parentElement;
    }
    return document.documentElement;
  }

  function segmentAtoms(atoms) {
    if (!atoms.length) return [];
    const counts = new Map();
    for (const a of atoms) {
      let n = a.el.parentElement;
      let d = 0;
      while (n && d < 16) {
        counts.set(n, (counts.get(n) || 0) + 1);
        n = n.parentElement;
        d += 1;
      }
    }
    const segs = [];
    let cur = [atoms[0]];
    let segMax = 0;
    for (let i = 1; i < atoms.length; i += 1) {
      const L = lca(atoms[i - 1].el, atoms[i].el);
      const c = (L && counts.get(L)) || 0;
      if (segMax === 0) {
        segMax = c;
      } else if (c > segMax) {
        // 这段的公共祖先突然变大 = 越过了题目边界
        segs.push(cur);
        cur = [];
        segMax = 0;
      } else {
        segMax = Math.max(segMax, c);
      }
      cur.push(atoms[i]);
    }
    segs.push(cur);
    return segs;
  }

  function insideAny(node, regions) {
    for (const r of regions) {
      if (r && r.contains && r !== node && r.contains(node)) return true;
    }
    return false;
  }

  /** 题干 = 容器里"第一个选项之前"的全部文本。位置切片，不做字符串删除 */
  function stemBefore(host, regions, firstEl) {
    const buf = [];
    if (host) {
      try {
        const w = document.createTreeWalker(host, NodeFilter.SHOW_TEXT, null);
        let n = w.nextNode();
        while (n) {
          if (insideAny(n, regions)) break;
          const v = String(n.nodeValue || '');
          if (v.trim()) buf.push(v);
          n = w.nextNode();
        }
      } catch (e) { /* ignore */ }
    }
    let s = cleanStem(buf.join(' '));
    if (s && s.length >= 2) return { stem: s, from: 'slice' };

    let n = host;
    for (let i = 0; i < 3 && n; i += 1) {
      const sib = n.previousElementSibling;
      const t = sib ? cleanStem(rawTxt(sib)) : '';
      if (t && t.length >= 4) return { stem: t, from: 'sib' };
      n = n.parentElement;
    }

    const whole = cleanStem(rawTxt(host));
    const own = cleanStem(rawTxt(firstEl));
    let t = whole;
    if (own && t.includes(own)) t = t.replace(own, ' ');
    return { stem: oneLine(t).slice(0, 1200), from: 'fallback' };
  }

  function optionRaw(atom) {
    const r = atom.region;
    if (r) {
      const n = r.querySelectorAll(SEL_INPUT).length + r.querySelectorAll(ROLE_SEL).length;
      if (n <= 1) {
        const t = txt(r);
        if (t) return t;
      }
    }
    let s = '';
    let n = atom.el.nextSibling;
    while (n && s.length < 160) {
      s += ' ' + (n.textContent || '');
      n = n.nextSibling;
    }
    if (s.trim()) return oneLine(s);
    const p = atom.el.parentElement;
    if (p && p.querySelectorAll(SEL_INPUT).length <= 1) return txt(p);
    return '';
  }

  function letterOf(atom, raw) {
    const m = String(raw || '').match(/^\s*([A-H])\s*[.、)）:：]/);
    if (m) return m[1];
    const v = atom.el && atom.el.value != null ? String(atom.el.value).trim() : '';
    if (/^[A-H]$/i.test(v)) return v.toUpperCase();
    const id = atom.el && atom.el.id ? String(atom.el.id) : '';
    const m2 = id.match(/(?:^|[^A-Za-z])([A-H])$/);
    if (m2) return m2[1];
    return '';
  }

  function buildQuestion(seg) {
    let host = seg[0].el;
    for (let i = 1; i < seg.length; i += 1) {
      host = lca(host, seg[i].el) || host;
    }
    if (seg.length === 1) host = seg[0].region || seg[0].el.parentElement || seg[0].el;

    const regions = seg.map((a) => a.region).filter(Boolean);
    const info = stemBefore(host, regions, seg[0].el);
    if (!info.stem || info.stem.length < 2) return null;

    const options = [];
    for (const a of seg) {
      const raw = optionRaw(a);
      const text = cleanOption(raw);
      if (!text || !/[\u4e00-\u9fa5A-Za-z0-9]/.test(text)) continue;
      options.push({
        text,
        srcLetter: letterOf(a, raw),
        // 只有真正的 <input> 才当 input 用；role/文本原子的"选项节点"是 div 自身
        input: a.el && a.el.tagName === 'INPUT' ? a.el : null,
        node: a.el,
        region: a.region
      });
    }
    if (options.length < 2) return null;

    const uniq = [];
    for (const o of options) {
      if (uniq.some((x) => x.text === o.text)) continue;
      uniq.push(o);
    }
    if (uniq.length < 2) return null;
    uniq.forEach((o, i) => { o.letter = String.fromCharCode(65 + i); });

    const mode = seg.some((a) => a.kind === 'check') ? 'multi' : 'single';
    const flat = info.stem + '\u0001' + uniq.map((o) => o.text).join('\u0002');
    return { id: hash8(flat), stem: info.stem, options: uniq, host, mode, from: info.from, index: 0 };
  }

  /* ============================================================
   * 3.5 结构规则：让模型看一次简化结构树，产出可复用的选择器
   *     只在 LCA 认不出来、或题干明显脏的时候用；现场自验通过才缓存
   * ============================================================ */
  const SITE_KEY = 'siteMap';

  function outline(limit) {
    const lines = [];
    const max = limit || 700;
    const walk = (el, depth) => {
      if (!el || lines.length >= max || depth > 9) return;
      const tag = String(el.tagName || '').toLowerCase();
      if (/^(script|style|svg|path|noscript|iframe|link|meta)$/.test(tag)) return;
      let own = '';
      for (const n of el.childNodes) if (n.nodeType === 3) own += ' ' + n.nodeValue;
      own = oneLine(own);
      let hasField = false;
      try { hasField = Boolean(el.querySelector(':scope > input, :scope > textarea, :scope > select')); } catch (e) { /* ignore */ }
      const cls = String(el.className || '').trim().split(/\s+/).filter(Boolean).slice(0, 3).join('.');
      const role = el.getAttribute ? el.getAttribute('role') : '';
      if (own || hasField || el.id || cls || role) {
        lines.push(
          '  '.repeat(depth) + tag +
          (el.id ? '#' + el.id : '') +
          (cls ? '.' + cls : '') +
          (role ? '[role=' + role + ']' : '') +
          (hasField ? ' <field>' : '') +
          (own ? ' : ' + own.slice(0, 50) : '')
        );
      }
      for (const c of el.children) walk(c, depth + 1);
    };
    walk(document.body, 0);
    return lines.join('\n');
  }

  const STRUCT_SYSTEM = [
    '你是网页结构分析器。输入是一个页面的缩进结构树（标签#id.class[role] <field> : 文本）。',
    '这个页面上有多道选择题。请给出一组 CSS 选择器，用来稳定定位每道题。',
    '只输出 JSON：{"qSel":"","stemSel":"","optSel":"","cardSel":""}',
    'qSel 匹配到的每一个元素必须正好是一道题（不要把整卷、也不要单个选项当成题）；',
    'stemSel 在每道题内部匹配题干文本；optSel 在每道题内部匹配选项（数量 2~8）。',
    '优先用 class / 属性，不要用 nth-child 这类依赖位置的写法。确定不了的字段留空字符串。'
  ].join('\n');

  function safeQuery(root, sel) {
    try { return root.querySelector(sel); } catch (e) { return null; }
  }

  function scanByRule(rule) {
    if (!rule || !rule.qSel) return [];
    let hosts = [];
    try { hosts = Array.from(document.querySelectorAll(rule.qSel)); } catch (e) { return []; }
    if (!hosts.length || hosts.length > 400) return [];
    const out = [];
    for (const h of hosts) {
      if (!vis(h)) continue;
      const stemEl = rule.stemSel ? safeQuery(h, rule.stemSel) : null;
      const stem = cleanStem(stemEl ? rawTxt(stemEl) : '');
      if (!stem || stem.length < 2) continue;
      let nodes = [];
      try { nodes = rule.optSel ? Array.from(h.querySelectorAll(rule.optSel)) : []; } catch (e) { nodes = []; }
      if (!nodes.length) continue;
      const options = [];
      for (const el of nodes) {
        const inp = el.tagName === 'INPUT' ? el : el.querySelector('input[type=radio],input[type=checkbox]');
        const raw = txt(el) || (inp ? txt(inp.parentElement) : '');
        const text = cleanOption(raw);
        if (!text) continue;
        options.push({
          text,
          srcLetter: letterOf({ el: inp || el }, raw),
          input: inp || null,
          node: inp || el,
          region: el
        });
      }
      if (options.length < 2 || options.length > 12) continue;
      const uniq = [];
      for (const o of options) if (!uniq.some((x) => x.text === o.text)) uniq.push(o);
      if (uniq.length < 2) continue;
      uniq.forEach((o, i) => { o.letter = String.fromCharCode(65 + i); });
      out.push({
        id: hash8(stem + '\u0001' + uniq.map((o) => o.text).join('\u0002')),
        stem,
        options: uniq,
        host: h,
        mode: uniq.some((o) => o.input && o.input.type === 'checkbox') ? 'multi' : 'single',
        from: 'rule',
        index: 0
      });
      if (out.length >= 300) break;
    }
    return out;
  }

  async function loadSiteRule() {
    try {
      const key = location.origin + location.pathname;
      const r = await chrome.storage.local.get(SITE_KEY);
      const map = (r && r[SITE_KEY]) || {};
      const hit = map[key];
      if (hit && hit.rule && hit.n) { state.siteRule = hit.rule; return hit.rule; }
    } catch (e) { /* ignore */ }
    return null;
  }

  async function saveSiteRule(rule, n) {
    try {
      const key = location.origin + location.pathname;
      const r = await chrome.storage.local.get(SITE_KEY);
      const map = (r && r[SITE_KEY]) || {};
      map[key] = { rule, n, at: Date.now() };
      const keys = Object.keys(map);
      if (keys.length > 20) {
        keys.sort((a, b) => (map[a].at || 0) - (map[b].at || 0));
        for (const k of keys.slice(0, keys.length - 20)) delete map[k];
      }
      await chrome.storage.local.set({ [SITE_KEY]: map });
    } catch (e) { /* ignore */ }
  }

  /** 让模型看一次结构树、产出选择器规则；现场自验通过才缓存 */
  async function learn(force) {
    if (!force) {
      const cached = await loadSiteRule();
      if (cached) return { rule: cached, cached: true, n: state.stats.detected };
    }
    const tree = outline();
    if (!tree) throw new Error('页面结构为空');
    let raw = '';
    try {
      raw = await ask('页面结构树：\n' + tree, { system: STRUCT_SYSTEM });
    } catch (e) {
      throw new Error('结构请求失败：' + e.message);
    }
    const rule = pickJson(raw);
    if (!rule || !rule.qSel) throw new Error('模型没有给出可用选择器');
    const before = state.siteRule;
    state.siteRule = rule;
    const qs = scanByRule(rule);
    if (!qs.length) {
      state.siteRule = before;
      throw new Error('模型给的选择器在本页验不过（匹配 0 题），已回退 LCA');
    }
    await saveSiteRule(rule, qs.length);
    return { rule, cached: false, n: qs.length };
  }

  /** 填空 / 简答：没有选项原子，靠"输入框 + 前面的题干"配对 */
  function collectTextQuestions(taken) {
    const out = [];
    const fields = document.querySelectorAll('textarea, input[type=text], input[type=number], input:not([type])');
    for (const el of fields) {
      if (!vis(el) || ours(el) || el.readOnly || el.disabled) continue;
      const ph = String(el.getAttribute('placeholder') || '');
      if (/搜索|查找|search|filter/i.test(ph)) continue;
      const host = el.closest('div,li,section,td,p,dd') || el.parentElement;
      if (!host) continue;
      if (taken.some((q) => q.host && (q.host === host || q.host.contains(el) || el.contains(q.host)))) continue;
      const info = stemBefore(host, [el.closest('label') || el], el);
      if (!info.stem || info.stem.length < 4) continue;
      out.push({
        id: hash8(info.stem + '\u0001text'),
        stem: info.stem,
        options: [],
        host,
        mode: 'text',
        from: info.from,
        field: el,
        index: 0
      });
      if (out.length >= 40) break;
    }
    return out;
  }

  function scan() {
    state.includeHidden = decideHidden();
    let qs = [];
    if (state.siteRule) {
      qs = scanByRule(state.siteRule);
      if (!qs.length) state.siteRule = null;   // 规则失效（页面改版）→ 退回 LCA
    }
    if (!qs.length) {
      const atoms = collectAtoms();
      const segs = segmentAtoms(atoms);
      for (const s of segs) {
        const q = buildQuestion(s);
        if (q) qs.push(q);
      }
    }
    const extra = collectTextQuestions(qs);
    const all = qs.concat(extra);
    // 按文档位置重排：填空/简答要回到它在页面上的真实顺序，
    // 否则批量请求的 i 与页面顺序错位，答案会张冠李戴。
    all.sort((a, b) => {
      const x = a.host || (a.field && a.field.parentElement);
      const y = b.host || (b.field && b.field.parentElement);
      if (!x || !y || x === y) return 0;
      const p = x.compareDocumentPosition(y);
      if (p & Node.DOCUMENT_POSITION_FOLLOWING) return -1;
      if (p & Node.DOCUMENT_POSITION_PRECEDING) return 1;
      return 0;
    });
    // 同一份卷子里出现完全相同的题时，按出现次序给 id 加后缀：
    // 既不破坏重跑时的断点续传，也不会把两道同题当成一道
    const seenId = new Map();
    for (const q of all) {
      const n = (seenId.get(q.id) || 0) + 1;
      seenId.set(q.id, n);
      if (n > 1) q.id = q.id + '#' + n;
    }
    all.forEach((q, i) => { q.index = i + 1; });

    let visible = 0;
    for (const el of document.querySelectorAll(SEL_INPUT + ',' + ROLE_SEL)) if (visStrict(el)) visible += 1;
    state.stats.detected = all.length;
    state.stats.visible = visible;
    state.stats.hiddenQ = all.filter((q) => !q.options.some((o) => o.node && visStrict(o.node))).length;
    state.stats.textQ = extra.length;
    return all;
  }

  /* ============================================================
   * 4. 台账：qid → 已答，重跑从断点续
   * ============================================================ */
  const LEDGER_KEY = 'autoLedger';

  async function ledgerLoad() {
    const key = location.origin + location.pathname;
    try {
      const r = await chrome.storage.local.get(LEDGER_KEY);
      const all = (r && r[LEDGER_KEY]) || {};
      return { key, all, cur: all[key] || { qids: {}, at: 0, total: 0 } };
    } catch (e) {
      return { key, all: {}, cur: { qids: {}, at: 0, total: 0 } };
    }
  }

  async function ledgerSave(L) {
    if (!L || !L.key) return;
    try {
      L.cur.at = Date.now();
      L.cur.total = Math.max(L.cur.total || 0, state.stats.detected || 0);
      L.all[L.key] = L.cur;
      const keys = Object.keys(L.all);
      if (keys.length > 30) {
        keys.sort((a, b) => (L.all[a].at || 0) - (L.all[b].at || 0));
        for (const k of keys.slice(0, keys.length - 30)) delete L.all[k];
      }
      await chrome.storage.local.set({ [LEDGER_KEY]: L.all });
    } catch (e) { /* 无 storage（自测页）忽略 */ }
  }

  function answeredLive(q) {
    if (!q) return false;
    if (q.mode === 'text') return Boolean(q.field && String(q.field.value || '').trim());
    if (!q.options.length) return false;
    return q.options.some((o) => selected(o));
  }

  /* ============================================================
   * 5. 模型：只回语义答案
   * ============================================================ */
  const AUTO_SYSTEM = [
    '你是答题内核。输入是从考试页面抓下来的题目（已去掉页面按钮、题号、分值等无关内容）。',
    '只输出一个 JSON 对象，不要 Markdown、不要代码块围栏、不要任何解释或解析。',
    '格式：{"answers":[{"i":1,"answer":["B"],"answerText":"","confidence":0.9}]}',
    '规则：',
    '1. i 与输入题目的 i 一一对应，一道都不能漏、不能多、不能换序。',
    '2. 单选题 answer 只放 1 个字母；多选题放全部正确字母；判断题用「正确 / 错误」对应的字母。',
    '3. 填空题、简答题把最终答案写进 answerText，不写过程、不写「答案：」前缀。',
    '4. 字母必须是输入里真实存在的选项字母；字母定不下来但知道内容时，把内容写进 answerText。',
    '5. confidence 是 0~1 的小数；不确定也给最可能的答案，把 confidence 写低。'
  ].join('\n');

  function ask(text, opts) {
    const o = opts || {};
    return new Promise((resolve, reject) => {
      let port;
      try {
        port = chrome.runtime.connect({ name: 'ai-souti-llm' });
      } catch (e) {
        reject(new Error('扩展上下文不可用'));
        return;
      }
      let full = '';
      let settled = false;
      const finish = (fn, value) => {
        if (settled) return;
        settled = true;
        try { port.disconnect(); } catch (e) { /* ignore */ }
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
        text: String(text || ''),
        image: o.image || undefined,
        purpose: 'auto',
        system: o.system || AUTO_SYSTEM,
        search: o.search === true
      });
    });
  }

  function pickJson(raw) {
    const text = String(raw || '').trim();
    if (!text) return null;
    const fenced = text.replace(/^```[a-zA-Z]*\s*/, '').replace(/```\s*$/, '').trim();
    for (const body of fenced === text ? [text] : [fenced, text]) {
      try { return JSON.parse(body); } catch (e) { /* next */ }
      const a = body.indexOf('{');
      const b = body.lastIndexOf('}');
      if (a >= 0 && b > a) {
        const block = body.slice(a, b + 1);
        try { return JSON.parse(block); } catch (e) { /* next */ }
        try {
          const fixed = block.replace(/[\u201c\u201d]/g, '"').replace(/,\s*([}\]])/g, '$1');
          return JSON.parse(fixed);
        } catch (e) { /* next */ }
      }
    }
    return null;
  }

  function toLetters(v) {
    const arr = Array.isArray(v) ? v : [v];
    const out = [];
    for (const item of arr) {
      if (item == null) continue;
      for (const L of String(item).toUpperCase().match(/[A-H]/g) || []) {
        if (!out.includes(L)) out.push(L);
      }
    }
    return out.slice(0, 8);
  }

  function normAnswer(o) {
    const it = o || {};
    return {
      letters: toLetters(it.answer != null ? it.answer : it.letters != null ? it.letters : it.key),
      text: String(it.answerText || it.answer_text || it.text || '').trim().slice(0, 400),
      point: Array.isArray(it.point) && it.point.length === 2 ? it.point.map(Number) : null,
      confidence: Number(it.confidence != null ? it.confidence : it.conf) || 0
    };
  }

  function parseBatch(raw, n) {
    const map = new Map();
    const put = (item, idx) => {
      if (!item || typeof item !== 'object') return;
      let i = Number(item.i != null ? item.i : item.index != null ? item.index : idx + 1);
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
      return map;
    }
    // 纯文本兜底：模型只回了 "1. B" 这种
    const lines = String(raw || '').split(/[\n\r]+/);
    for (const line of lines) {
      const m = line.match(/(\d{1,3})\s*[.、:：)）]?\s*([A-H](?:\s*[,，、/]?\s*[A-H]){0,7})/);
      if (m) put({ i: Number(m[1]), answer: m[2].match(/[A-H]/g) }, map.size);
    }
    return map;
  }

  function batchPayload(items) {
    const rows = items.map((it) => {
      const q = it.q;
      const row = {
        i: it.i,
        type: q.mode === 'multi' ? '多选' : q.mode === 'text' ? '填空' : '单选',
        stem: q.stem
      };
      if (q.options.length) row.options = q.options.map((o) => o.letter + '. ' + o.text);
      return row;
    });
    return '题目（JSON 数组，i 是题号）：\n' + JSON.stringify(rows) + '\n\n逐题作答，只输出 JSON 对象 {"answers":[...]}。';
  }

  async function askOne(q) {
    const letters = q.options.map((o) => o.letter + '. ' + o.text).join('\n');
    const text = q.mode === 'text'
      ? '题目：\n' + q.stem + '\n\n只填最终答案，输出 {"answers":[{"i":1,"answer":[],"answerText":"答案"}]}'
      : '题目：\n' + q.stem + '\n\n选项（只能从这些字母里选）：\n' + letters +
        '\n\n输出 {"answers":[{"i":1,"answer":["字母"],"answerText":"","confidence":0.8}]}';
    const raw = await ask(text);
    const m = parseBatch(raw, 1);
    return m.get(1) || normAnswer({});
  }

  /* ============================================================
   * 6. 落点：DOM 优先，失败单题升级到真实输入
   * ============================================================ */
  function selected(o) {
    if (!o) return false;
    if (o.input) return Boolean(o.input.checked);
    const n = o.node;
    if (!n) return false;
    if (n.getAttribute && n.getAttribute('aria-checked') === 'true') return true;
    if (n.getAttribute && n.getAttribute('aria-selected') === 'true') return true;
    const cls = ' ' + String(n.className || '') + ' ' + String((o.region && o.region.className) || '') + ' ';
    if (/([\s_-])(selected|checked|choosed|active|cur|on)([\s_-])/i.test(cls)) return true;
    const st = getComputedStyle(n);
    if (st.backgroundColor && st.backgroundColor !== 'rgba(0, 0, 0, 0)' && st.backgroundColor !== 'transparent') {
      const p = (o.region && o.region.parentElement) || n.parentElement;
      if (p) {
        for (const sib of p.children) {
          if (sib === n || sib === o.region) continue;
          const s2 = getComputedStyle(sib);
          if (s2.backgroundColor === st.backgroundColor) return false;
        }
        return true;
      }
    }
    return false;
  }

  function setChecked(input, want) {
    if (!input) return false;
    if (input.checked === want) return true;
    try { input.click(); } catch (e) { /* ignore */ }
    if (input.checked !== want) {
      try {
        const d = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'checked');
        d.set.call(input, want);
        input.dispatchEvent(new Event('input', { bubbles: true }));
        input.dispatchEvent(new Event('change', { bubbles: true }));
      } catch (e) { /* ignore */ }
    }
    return input.checked === want;
  }

  function applyOption(o) {
    if (!o) return false;
    const el = o.input || o.node;
    if (!el) return false;
    if (o.input && o.input.type === 'checkbox') return setChecked(o.input, true);
    try { el.click(); } catch (e) { return false; }
    return true;
  }

  function resolveOptions(q, a) {
    const hits = [];
    const by = new Map();
    for (const o of q.options) {
      if (o.letter) by.set(o.letter, o);
      if (o.srcLetter) by.set(o.srcLetter, o);
    }
    for (const L of a.letters || []) {
      const o = by.get(L);
      if (o && !hits.includes(o)) hits.push(o);
    }
    if (!hits.length && a.text) {
      const t = oneLine(a.text).toLowerCase();
      let best = null;
      let bs = 0;
      for (const o of q.options) {
        const s = sim(t, String(o.text).toLowerCase());
        if (s > bs) { bs = s; best = o; }
      }
      if (best && bs >= 0.55) hits.push(best);
    }
    if (!hits.length && q.options.length === 2 && a.text) {
      const t = oneLine(a.text);
      if (/正确|对|是|true|√/i.test(t)) hits.push(q.options[0]);
      else if (/错误|错|否|false|×/i.test(t)) hits.push(q.options[1]);
    }
    return q.mode === 'single' || q.mode === 'text' ? hits.slice(0, 1) : hits;
  }

  function note(q, okFlag, detail) {
    state.log.push({ i: q.index, id: q.id, ok: okFlag, detail });
  }

  /**
   * 组件常在点击后整块重渲染（innerHTML 一换，原来的节点就脱离文档了）。
   * 拿着旧节点回读永远是"没选中"，所以这里必须按当前位置重新抓一次选项。
   */
  function rehydrate(q) {
    if (!q.host || !q.host.isConnected) return false;
    const atoms = collectAtoms().filter((a) => q.host.contains(a.el));
    if (atoms.length < 2) return false;
    const again = buildQuestion(atoms);
    if (!again || again.options.length !== q.options.length) return false;
    q.options = again.options;
    return true;
  }

  async function applyAndVerify(q, o, idx, attempts) {
    let cur = o;
    for (let k = 0; k < attempts; k += 1) {
      applyOption(cur);
      await sleep(40 + Math.random() * 60);
      // 节点被重渲染掉了：重新抓一份，再判断
      if (!cur || !cur.node || !cur.node.isConnected) {
        if (rehydrate(q) && q.options[idx]) cur = q.options[idx];
      }
      if (selected(cur)) return true;
      if (k === 0) {
        // 强序列：组件只认 pointerdown/mousedown 时补一次
        const el = o.input || o.node;
        const el2 = cur && (cur.input || cur.node);
        try {
          const r = el2.getBoundingClientRect();
          const base = {
            bubbles: true, cancelable: true, composed: true, view: window,
            button: 0, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2
          };
          el2.dispatchEvent(new PointerEvent('pointerdown', Object.assign({ pointerId: 1, pointerType: 'mouse', isPrimary: true }, base)));
          el2.dispatchEvent(new MouseEvent('mousedown', base));
          el2.dispatchEvent(new PointerEvent('pointerup', Object.assign({ pointerId: 1, pointerType: 'mouse', isPrimary: true }, base)));
          el2.dispatchEvent(new MouseEvent('mouseup', base));
          el2.dispatchEvent(new MouseEvent('click', base));
        } catch (e) { /* ignore */ }
        await sleep(60);
        if (!cur || !cur.node || !cur.node.isConnected) {
          if (rehydrate(q) && q.options[idx]) cur = q.options[idx];
        }
        if (selected(cur)) return true;
      }
    }
    return false;
  }

  async function landText(q, a) {
    const el = q.field;
    if (!el || !a.text) return false;
    const v = String(a.text).trim();
    try {
      const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      const d = Object.getOwnPropertyDescriptor(proto, 'value');
      d.set.call(el, v);
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    } catch (e) {
      try { el.value = v; } catch (e2) { return false; }
    }
    await sleep(60);
    return Boolean(String(el.value || '').trim());
  }

  async function escalate(q, target) {
    if (!state.prefs.autoGui) return false;
    if (!(await ensureNative())) return false;
    const o = target || (q.options.length ? q.options[0] : null);
    if (!o) return false;
    if (!(await guiClick(o.input || o.node))) return false;
    state.stats.escalated += 1;
    await sleep(90);
    return selected(o);
  }

  async function land(q, a) {
    if (!a) {
      state.failed.push({ i: q.index, id: q.id, err: 'no-answer' });
      note(q, false, 'no-answer');
      return false;
    }
    const minConf = Number(state.prefs.autoConfidence) || 0;
    if (minConf > 0 && a.confidence && a.confidence < minConf) {
      state.failed.push({ i: q.index, id: q.id, err: 'low-confidence' });
      note(q, false, 'low-confidence ' + a.confidence);
      return false;
    }

    if (q.mode === 'text') {
      if (await landText(q, a)) {
        state.solved += 1;
        note(q, true, String(q.field.value || '').slice(0, 40));
        return true;
      }
      state.failed.push({ i: q.index, id: q.id, err: 'text-write' });
      note(q, false, 'text-write');
      return false;
    }

    let hits = resolveOptions(q, a);
    if (!hits.length) {
      // 字母对不上：带明确字母表重问一次
      try {
        const again = await askOne(q);
        hits = resolveOptions(q, again);
      } catch (e) { /* ignore */ }
    }
    if (!hits.length) {
      state.failed.push({ i: q.index, id: q.id, err: 'no-match' });
      note(q, false, 'no-match ' + (a.letters || []).join(''));
      return false;
    }

    let okAll = true;
    for (const o of hits) {
      const idx = q.options.indexOf(o);
      let ok = await applyAndVerify(q, o, idx < 0 ? 0 : idx, 2);
      if (!ok) {
        state.stats.applyFail += 1;
        ok = await escalate(q, q.options[idx] || o);
      }
      if (!ok) okAll = false;
    }
    if (!okAll) {
      state.failed.push({ i: q.index, id: q.id, err: 'apply' });
      note(q, false, 'apply');
      return false;
    }
    state.solved += 1;
    note(q, true, hits.map((o) => o.letter).join(''));
    return true;
  }

  /* ============================================================
   * 7. 驱动：作答 → 推进 → 停
   * ============================================================ */
  function thinkGap(q) {
    const base = 420 + Math.min(String(q.stem || '').length, 400) * 2.2;
    return Math.round(base * rnd(0.7, 1.35));
  }

  async function waitForeground(ms) {
    const until = Date.now() + (ms || 180000);
    while (document.hidden && Date.now() < until && !state.stop) await sleep(250);
    return !document.hidden;
  }

  async function solveQuestions(qs, L) {
    // 一题一面时页面只剩当前这一题，台账里"同题"很可能是上一道重复题，不能拿它拦
    const stepMode = qs.length <= 1;
    const todo = qs.filter((q) => {
      if (!stepMode && state.runIds && state.runIds.has(q.id)) return false;
      if (!stepMode && L && L.cur.qids[q.id]) return false;
      if (answeredLive(q)) {
        if (L) L.cur.qids[q.id] = 1;
        return false;
      }
      return true;
    });

    const batch = clamp(Number(state.prefs.autoBatch) || 6, 1, 20);
    if (!todo.length) return 0;
    for (let i = 0; i < todo.length; i += batch) {
      if (state.stop) break;
      if (document.hidden && !(await waitForeground())) break;
      const chunk = todo.slice(i, i + batch);
      let map = new Map();
      try {
        state.stats.batch += 1;
        const raw = await ask(batchPayload(chunk.map((q, k) => ({ i: k + 1, q }))));
        map = parseBatch(raw, chunk.length);
        if (!map.size) state.stats.parseFail += 1;
      } catch (e) {
        state.stats.parseFail += 1;
        note({ index: 0, id: '' }, false, 'ask: ' + e.message);
      }

      for (let k = 0; k < chunk.length; k += 1) {
        if (state.stop) break;
        const q = chunk[k];
        let a = map.get(k + 1);
        if (!a || (!a.letters.length && !a.text)) {
          state.stats.miss += 1;
          try { a = await askOne(q); } catch (e) { a = null; }
        }
        const ok = await land(q, a);
        if (ok) {
          if (L) L.cur.qids[q.id] = 1;
          if (state.runIds) state.runIds.add(q.id);
        }
        await sleep(Math.round(rnd(80, 260)));
      }
      if (!state.stop) await sleep(thinkGap(chunk[chunk.length - 1]));
    }
    return todo.length;
  }

  /**
   * 换屏指纹：只看"文本开头 + 原子数 + 高度"。
   * 不用 innerText（每次都要重排，一屏几十毫秒），textContent 够用且便宜。
   * 判断题连着两道都是"正确/错误"时，靠选项文字会判成没换屏，所以必须带题干文本。
   */
  function pageSig() {
    const nodes = document.querySelectorAll(SEL_INPUT).length;
    let head = '';
    if (document.body) {
      const t = document.body.textContent || '';
      head = t.replace(/\s+/g, ' ').slice(0, 400);
    }
    return [nodes, head, document.body ? document.body.scrollHeight : 0].join('|');
  }

  async function waitChange(before, ms) {
    const until = Date.now() + (ms || 6000);
    while (Date.now() < until) {
      if (pageSig() !== before) return true;
      await sleep(200);
    }
    return false;
  }

  function isDoneCell(el) {
    const probe = (n) => {
      const cls = ' ' + String(n.className || '') + ' ';
      return /([\s_-])(done|answered|filled|finish|finished|complete|completed|ok|right)([\s_-])/i.test(cls);
    };
    if (probe(el)) return true;
    for (const c of el.querySelectorAll('*')) if (probe(c)) return true;
    if (el.getAttribute && /true/i.test(String(el.getAttribute('aria-checked') || el.getAttribute('data-done') || ''))) return true;
    return false;
  }

  /** 答题卡：找一组纯数字格子，能判已答就按"下一个未答"跳 */
  function findCard() {
    const boxes = document.querySelectorAll('[class*=card],[class*=sheet],[class*=grid],[class*=nav],[class*=answer]');
    for (const box of boxes) {
      if (box.querySelector(SEL_INPUT)) continue;
      if (!visStrict(box)) continue;
      const cells = [];
      for (const el of box.querySelectorAll('a,li,span,div,td,button')) {
        if (el.children.length) continue;
        if (!/^\s*\d{1,3}\s*$/.test(txt(el))) continue;
        if (!visStrict(el)) continue;
        cells.push({ el, done: isDoneCell(el) });
      }
      if (cells.length >= 8) return { box, cells };
    }
    return null;
  }

  /** 「下一题」类按钮：文字 / aria-label / title 三路匹配，交卷类一律排除 */
  const NEXT_TEXT = /^(下一题|下一道|下一页|下一頁|继续|继续答题|next|next question|next page)$/i;
  const STOP_TEXT = /(交卷|提交|保存并提交|结束考试|完成考试|上传|放弃|退出)/;

  function isDisabled(el) {
    if (!el) return true;
    if (el.disabled === true) return true;
    if (el.getAttribute && el.getAttribute('aria-disabled') === 'true') return true;
    const cls = ' ' + String(el.className || '') + ' ';
    return /([\s_-])(disabled|is-disabled|cannot|forbid)([\s_-])/i.test(cls);
  }

  function findNextBtn() {
    const cands = document.querySelectorAll('button,a,div,span,input[type=button],input[type=submit],[role=button]');
    for (const el of cands) {
      if (!visStrict(el) || isDisabled(el)) continue;
      if (el.children.length > 4) continue;              // 整个工具条不算
      let t = txt(el);
      if (!t) t = String(el.getAttribute('aria-label') || el.getAttribute('title') || el.value || '');
      t = oneLine(t).replace(/^[>»→\s]+/, '');
      if (!t || t.length > 16) continue;
      if (STOP_TEXT.test(t)) continue;                   // 绝不点交卷
      if (!NEXT_TEXT.test(t)) continue;
      return el;
    }
    return null;
  }

  /** 页面上"3 / 96"这类进度指示：有就说明后面还有，没有就不猜 */
  function progress() {
    const cands = document.querySelectorAll('span,div,em,i,b,strong,p,li');
    for (const el of cands) {
      if (el.children.length) continue;
      const t = txt(el);
      if (!t || t.length > 18) continue;
      const m = t.match(/^(?:第\s*)?(\d{1,3})\s*[\/／]\s*(\d{2,3})\s*(?:题|頁|页)?$/);
      if (!m) continue;
      const cur = Number(m[1]);
      const total = Number(m[2]);
      if (total >= 2 && cur >= 1 && cur <= total) return { cur, total, el };
    }
    return null;
  }

  /** 只有"这一屏后面确实还有"时才翻；整卷已渲染的页面不点任何按钮 */
  function shouldAdvance(qs) {
    if (!state.prefs.autoAdvance) return false;
    const card = findCard();
    if (card && card.cells.some((c) => !c.done)) return true;
    if (qs.length <= 3) return true;                     // 一题一面 / 一屏三题
    const p = progress();
    if (p && p.cur < p.total) return true;               // 一屏五题但页面自己报"3/96"
    return false;
  }

  /**
   * 推进一屏，三条路：
   *   1. 答题卡里的下一个未答格
   *   2. 「下一题」按钮（点一次没反应，补一次 pointer 序列再点）
   *   3. 什么都不点 —— 有些系统答完自己跳，等它跳
   */
  async function nextScreen(qs, baseline) {
    if (!state.prefs.autoAdvance) return false;
    const before = baseline || pageSig();

    const card = findCard();
    if (card) {
      const cell = card.cells.find((c) => !c.done);
      if (cell) {
        try { cell.el.click(); } catch (e) { /* 继续试按钮 */ }
        if (await waitChange(before, 8000)) return true;
      }
    }

    const btn = findNextBtn();
    if (btn) {
      try { btn.click(); } catch (e) { /* 继续 */ }
      if (await waitChange(before, 6000)) return true;
      // 组件只认 pointerdown/mousedown：补一整串再试一次
      const r = btn.getBoundingClientRect();
      const base = {
        bubbles: true, cancelable: true, composed: true, view: window,
        button: 0, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2
      };
      try {
        btn.dispatchEvent(new PointerEvent('pointerdown', Object.assign({ pointerId: 1, pointerType: 'mouse', isPrimary: true }, base)));
        btn.dispatchEvent(new MouseEvent('mousedown', base));
        btn.dispatchEvent(new PointerEvent('pointerup', Object.assign({ pointerId: 1, pointerType: 'mouse', isPrimary: true }, base)));
        btn.dispatchEvent(new MouseEvent('mouseup', base));
        btn.dispatchEvent(new MouseEvent('click', base));
      } catch (e) { /* ignore */ }
      state.stats.clicked += 1;
      return waitChange(before, 8000);
    }

    // 没有按钮也没有答题卡：可能答完自动跳，等它
    return waitChange(before, 5000);
  }

  /* ============================================================
   * 8. 真实输入（单题升级 / canvas 题兜底）
   * ============================================================ */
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

  async function ensureNative() {
    if (state.nativeDown) return true;
    try {
      const p = await chrome.runtime.sendMessage({ type: 'AI_SOUTI_AUTO_NATIVE', op: { kind: 'ping' } });
      if (p && p.ok) {
        state.nativeDown = true;
        if (p.screen && p.screen.w && window.screen.width) state.scale = p.screen.w / window.screen.width;
        return true;
      }
    } catch (e) { /* ignore */ }
    state.nativeDown = false;
    return false;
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

  function clampToContent(pt) {
    const c = contentRect();
    return {
      x: Math.round(clamp(pt.x, c.x + 2, c.x + c.w - 3)),
      y: Math.round(clamp(pt.y, c.y + 2, c.y + c.h - 3))
    };
  }

  async function guiClick(el) {
    if (!el) return false;
    if (!(await ensureNative())) return false;
    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) return false;
    const jx = r.width > 26 ? (Math.random() - 0.5) * r.width * 0.5 : 0;
    const jy = r.height > 18 ? (Math.random() - 0.5) * r.height * 0.45 : 0;
    const pt = clampToContent(rectToScreen(r, jx, jy));
    try {
      const resp = await chrome.runtime.sendMessage({
        type: 'AI_SOUTI_AUTO_NATIVE',
        op: { kind: 'click', x: pt.x, y: pt.y, button: 1 }
      });
      return Boolean(resp && resp.ok);
    } catch (e) {
      return false;
    }
  }

  async function guiPoint(host, nx, ny) {
    if (!host || !(await ensureNative())) return false;
    const r = host.getBoundingClientRect();
    if (r.width < 4 || r.height < 4) return false;
    const pt = clampToContent(rectToScreen(r, (nx - 0.5) * r.width, (ny - 0.5) * r.height));
    try {
      const resp = await chrome.runtime.sendMessage({
        type: 'AI_SOUTI_AUTO_NATIVE',
        op: { kind: 'click', x: pt.x, y: pt.y, button: 1 }
      });
      return Boolean(resp && resp.ok);
    } catch (e) {
      return false;
    }
  }

  async function shotContent() {
    if (!(await ensureNative())) return '';
    const r = contentRect();
    try {
      const resp = await chrome.runtime.sendMessage({
        type: 'AI_SOUTI_AUTO_NATIVE',
        op: { kind: 'shot', x: r.x, y: r.y, w: r.w, h: r.h, format: 'jpeg' }
      });
      if (!resp || !resp.ok || !resp.data) return '';
      return 'data:' + (resp.mime || 'image/jpeg') + ';base64,' + resp.data;
    } catch (e) {
      return '';
    }
  }

  /** 题面在 canvas 里：整块截图问一次，模型只回字母（必要时给归一化点） */
  async function solveCanvas(q) {
    if (!state.prefs.autoGui) return false;
    const img = await shotContent();
    if (!img) return false;
    const opts = q.options.length ? '\n选项：\n' + q.options.map((o) => o.letter + '. ' + o.text).join('\n') : '';
    let raw = '';
    try {
      raw = await ask(
        '这一屏是一道画在 canvas 里的题，请作答。' + opts +
        '\n只输出 {"answers":[{"i":1,"answer":["字母"],"answerText":"","confidence":0.8,"point":[x,y]}]}，' +
        'point 是该选项在截图里的相对位置（0~1，左上角为 0,0）。',
        { image: img }
      );
    } catch (e) {
      return false;
    }
    const a = (parseBatch(raw, 1).get(1)) || null;
    if (!a) return false;
    const hits = resolveOptions(q, a);
    if (hits.length) {
      const ok = await escalate(q, hits[0]);
      if (ok) { state.solved += 1; note(q, true, 'canvas'); return true; }
    }
    if (a.point) {
      const ok = await guiPoint(q.host, a.point[0], a.point[1]);
      if (ok) {
        state.solved += 1;
        note(q, true, 'canvas-point');
        return true;
      }
    }
    state.failed.push({ i: q.index, id: q.id, err: 'canvas' });
    return false;
  }

  /* ============================================================
   * 9. 焦点 / 隐身
   * ============================================================ */
  function startFocusWatch() {
    if (state.fwOff) state.fwOff();
    const onBlur = () => {
      state.focus.blur += 1;
      if (state.prefs.autoBlurStop && !state.stop) {
        state.stopReason = 'blur';
        state.stop = true;
      }
    };
    const onVis = () => {
      if (document.hidden) {
        state.focus.hidden += 1;
        state.paused = true;
        if (state.prefs.autoBlurStop && !state.stop) {
          state.stopReason = 'hidden';
          state.stop = true;
        }
      } else {
        state.paused = false;
      }
    };
    window.addEventListener('blur', onBlur, true);
    document.addEventListener('visibilitychange', onVis, true);
    state.fwOff = () => {
      window.removeEventListener('blur', onBlur, true);
      document.removeEventListener('visibilitychange', onVis, true);
      state.fwOff = null;
    };
  }

  function stopFocusWatch() {
    if (state.fwOff) state.fwOff();
  }

  function focusReport() {
    return '失焦 ' + state.focus.blur + ' 次 / 隐藏 ' + state.focus.hidden + ' 次';
  }

  async function ensureStealth() {
    try {
      const r = await chrome.runtime.sendMessage({ type: 'AI_SOUTI_STEALTH_GET' });
      if (!r || !r.enabled) return 'off';
    } catch (e) {
      return 'unknown';
    }
    try {
      const r = await chrome.runtime.sendMessage({ type: 'AI_SOUTI_STEALTH_ENSURE' });
      if (r && r.ok) return 'ok' + (r.latePatched ? '+' + r.latePatched : '');
      return 'fail';
    } catch (e) {
      return 'fail';
    }
  }

  async function readPrefs() {
    let s = {};
    try {
      s = (await chrome.runtime.sendMessage({ type: 'AI_SOUTI_GET_SETTINGS' })) || {};
    } catch (e) { /* 自测页无 settings */ }
    state.prefs = {
      autoBatch: clamp(Number(s.autoBatch) || 6, 1, 20),
      autoConfidence: Number.isFinite(Number(s.autoConfidence)) ? Number(s.autoConfidence) : 0,
      autoBlurStop: s.autoBlurStop === true,
      autoAdvance: s.autoAdvance !== false,
      autoMaxScreen: clamp(Number(s.autoMaxScreen) || 120, 1, 400),
      autoGui: s.autoGui !== false,
      autoHidden: s.autoHidden || 'auto',
      autoSearch: s.autoSearch === true
    };
    return state.prefs;
  }

  /* ============================================================
   * 10. 报告：不看控制台也知道它干了什么
   * ============================================================ */
  function reportText() {
    const s = state.stats;
    const lines = [
      '识别：' + s.detected + ' 题（选项原子 ' + s.visible + ' 可见，填空 ' + s.textQ + '）',
      '切段：' + (state.siteRule ? '模型规则 ' + state.siteRule.qSel : 'LCA') +
        ' · 隐藏题' + (state.includeHidden ? '已并入' : '未并入'),
      '题干来源：' + state.gStem || 'slice',
      '请求：批 ' + s.batch + ' 次，漏题补问 ' + s.miss + '，解析失败 ' + s.parseFail,
      '落答案：成功 ' + state.solved + ' / 回读失败 ' + s.applyFail + ' / 升级 GUI ' + s.escalated,
      '翻页：' + state.screens + ' 屏，点了 ' + s.clicked + ' 次，跳过已答屏 ' + s.skippedScreen,
      '焦点：' + focusReport(),
      '停手：' + (state.stopReason || (state.solved ? '全部答完' : '无进展'))
    ];
    return lines.join('\n');
  }

  async function saveReport(extra) {
    const payload = Object.assign({
      at: Date.now(),
      url: location.href,
      plan: state.plan,
      solved: state.solved,
      failed: state.failed,
      stats: state.stats,
      focus: state.focus,
      stopReason: state.stopReason,
      text: reportText(),
      log: state.log.slice(-80)
    }, extra || {});
    try { await chrome.storage.local.set({ autoReport: payload }); } catch (e) { /* ignore */ }
    try { console.log(TAG, '报告\n' + payload.text); } catch (e) { /* ignore */ }
    return payload;
  }

  async function signal(kind) {
    try {
      chrome.runtime.sendMessage({ type: 'AI_SOUTI_AUTO_STATE', state: kind }).catch(() => {});
    } catch (e) { /* ignore */ }
  }

  function hideUI() {
    try {
      if (window.__aiSouti && window.__aiSouti.hide) { window.__aiSouti.hide(); return true; }
    } catch (e) { /* ignore */ }
    return false;
  }

  /* ============================================================
   * 11. 主流程
   * ============================================================ */
  async function runAll(opts) {
    const o = opts || {};
    if (state.running) return { solved: state.solved, failed: state.failed, busy: true, plan: state.plan };

    state.running = true;
    state.stop = false;
    state.stopReason = '';
    state.solved = 0;
    state.failed = [];
    state.log = [];
    state.screens = 0;
    state.focus = { blur: 0, hidden: 0 };
    state.stats = { detected: 0, visible: 0, hiddenQ: 0, batch: 0, miss: 0, parseFail: 0, applyFail: 0, escalated: 0, textQ: 0, clicked: 0, skippedScreen: 0 };
    state.lastSig = '';
    state.runIds = new Set();

    await readPrefs();
    if (o.blurStop != null) state.prefs.autoBlurStop = o.blurStop === true;
    await loadSiteRule();
    hideUI();
    startFocusWatch();
    signal('run');

    const stealth = await ensureStealth();
    const L = await ledgerLoad();

    try {
      const maxScreen = clamp(Number(state.prefs.autoMaxScreen) || 120, 1, 400);
      for (let round = 0; round < maxScreen; round += 1) {
        if (state.stop) break;
        state.screens += 1;
        const qs = scan();
        if (!qs.length) {
          if (round === 0) throw new Error('这一屏没有识别到题目');
          state.stopReason = '翻到第 ' + state.screens + ' 屏时没有题了';
          break;
        }
        state.plan = (state.siteRule ? 'rule:' + state.siteRule.qSel : 'lca') + ' × ' + qs.length;
        const froms = qs.map((q) => q.from);
        const pick = (k) => froms.filter((x) => x === k).length + '/' + froms.length;
        state.gStem = 'slice ' + pick('slice') + ' · sib ' + pick('sib') + ' · fallback ' + pick('fallback');

        const sigBefore = pageSig();
        const before = state.solved;
        const pending = await solveQuestions(qs, L);
        if (state.stop) break;

        // 这一屏全答完、而且题数不止一两个 → 说明整卷都在 DOM 里，到此为止
        if (!pending && qs.length > 3) {
          state.stopReason = '这一屏的题都答完了';
          break;
        }
        // 一题一面：这一屏答完还要往后翻；整卷已渲染：不点任何按钮
        if (!shouldAdvance(qs)) {
          if (!pending && !state.solved) state.stopReason = '台账显示这一屏已答完';
          break;
        }
        if (!pending && state.solved === before) {
          // 这一屏已经答过（可能是翻回来），仍然继续往后走
          state.stats.skippedScreen += 1;
        }

        const moved = await nextScreen(qs, sigBefore);
        if (!moved) {
          state.stopReason = round === 0
            ? '答完了，但翻不动下一屏（没找到答题卡或「下一题」）'
            : '翻到第 ' + state.screens + ' 屏就翻不动了';
          break;
        }

        // 死循环保险：翻完还是同一屏，就停手，别在原地来回点
        const sig = pageSig();
        if (sig === state.lastSig) {
          state.stopReason = '翻页后题面没有变化，停手';
          break;
        }
        state.lastSig = sig;
        await sleep(320);
      }
    } finally {
      await ledgerSave(L);
      stopFocusWatch();
      state.running = false;
      if (typeof window !== 'undefined') {
        await saveReport({ stealth });
      }
      await signal(state.failed.length ? 'error' : 'done');
    }

    return { solved: state.solved, failed: state.failed, plan: state.plan, stopped: state.stopReason };
  }

  /** 兼容旧调用：run({how,pace,autoNext}) 现在等价于跑一轮 */
  async function run(opts) {
    return runAll(opts || {});
  }

  async function calibrate() {
    const qs = scan();
    const score = qs.length * 10 + (qs[0] && qs[0].options.length ? 5 : 0);
    return { rule: 'lca', score, questions: qs.length };
  }

  async function preview() {
    const qs = scan();
    console.log(TAG, '预览', qs.map((q) => q.index + '. ' + q.stem.slice(0, 40)));
    return qs.length;
  }

  async function diagnose() {
    const out = { frame: window.top === window ? 'top' : 'iframe', version: VERSION };
    try {
      const p = await ensureNative();
      out.native = p ? 'ok ' + (state.scale || 1).toFixed(2) + 'x' : 'FAIL';
    } catch (e) { out.native = 'FAIL'; }
    const qs = scan();
    out.questions = qs.length;
    out.options = qs[0] ? qs[0].options.length : 0;
    out.stem = qs[0] ? qs[0].stem.slice(0, 40) : '';
    out.from = qs[0] ? qs[0].from : '';
    try {
      const s = await chrome.runtime.sendMessage({ type: 'AI_SOUTI_GET_SETTINGS' });
      out.apiKey = s && s.hasKey ? 'yes' : 'NO KEY';
    } catch (e) { out.apiKey = '?'; }
    console.log(TAG, '诊断', out);
    try { await chrome.storage.local.set({ autoDiag: Object.assign({ at: Date.now(), url: location.href }, out) }); } catch (e) { /* ignore */ }
    return out;
  }

  /* ---------- 守护：人翻页，这边跟着答 ---------- */
  let watchTimer = 0;
  let watchSig = '';

  function stopWatch() {
    state.watching = false;
    if (watchTimer) { clearInterval(watchTimer); watchTimer = 0; }
  }

  function startWatch() {
    stopWatch();
    state.watching = true;
    watchSig = pageSig();
    watchTimer = setInterval(async () => {
      if (!state.watching || state.running || state.stop) return;
      const sig = pageSig();
      if (sig === watchSig) return;
      watchSig = sig;
      try { await runAll({ quiet: true }); } catch (e) { /* ignore */ }
      watchSig = pageSig();
    }, 1400);
  }

  async function startAuto() {
    console.log(TAG, 'v' + VERSION + ' 开始，frame =', window.top === window ? 'top' : 'iframe');
    hideUI();
    try {
      const r = await runAll({});
      console.log(TAG, '完成', { solved: r.solved, failed: r.failed.length, plan: r.plan });
      if (r.stopped) {
        console.warn(TAG, '提前收手（' + r.stopped + '）。把考试页放回前台、焦点留在页面上，再按 Alt+Y 继续。');
        return;
      }
      startWatch();
    } catch (e) {
      console.warn(TAG, '这一屏没跑起来：', e.message);
      if (/识别到题目|不在前台|补丁/.test(e.message)) return;
      startWatch();
    }
  }

  /* ============================================================
   * 12. 对外 API
   * ============================================================ */
  window.__aisAuto = {
    version: VERSION,
    state,
    scan,
    run,
    runAll,
    calibrate,
    preview,
    diagnose,
    ask,
    askOne,
    reportText,
    saveReport,
    startWatch,
    stopWatch,
    startAuto,
    hideUI,
    signal,
    findCard,
    nextScreen,
    findNextBtn,
    shouldAdvance,
    progress,
    advance: (qs) => nextScreen(qs || []),
    learn,
    loadSiteRule,
    scanByRule,
    outline,
    ensureNative,
    shotContent,
    solveCanvas,
    segmentAtoms,
    collectAtoms,
    cleanStem,
    cleanOption,
    resolveOptions,
    stop: () => { state.stop = true; state.stopReason = 'manual'; stopWatch(); return 'stopping'; },
    dump() {
      const qs = scan();
      console.table(qs.map((q) => ({
        题号: q.index,
        模式: q.mode,
        题干来源: q.from,
        题干: q.stem.slice(0, 36),
        选项: q.options.length,
        id: q.id
      })));
      console.log(TAG, 'plan =', state.plan);
      return [{ rule: 'lca', score: qs.length * 10, n: qs.length }];
    },
    async report() {
      try {
        const r = await chrome.storage.local.get('autoReport');
        if (r && r.autoReport) { console.log(TAG, r.autoReport.text); return r.autoReport; }
      } catch (e) { /* ignore */ }
      console.log(TAG, '还没有报告，先按 Alt+Y 跑一次');
      return null;
    }
  };

  /* ---------- 消息 ---------- */
  try {
    chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
      if (msg && msg.type === 'AI_SOUTI_PING') {
        sendResponse({ ready: true, running: Boolean(state.running), auto: VERSION });
        return false;
      }
      if (!msg || msg.type !== 'AI_SOUTI_AUTO_CMD') return false;
      if (msg.cmd === 'run') startAuto();
      else if (msg.cmd === 'stop') { state.stop = true; state.stopReason = 'manual'; stopWatch(); }
      else if (msg.cmd === 'preview') preview();
      return false;
    });
  } catch (e) { /* 非扩展环境 */ }

  console.log(TAG, 'v' + VERSION + ' ready：Alt+Y 开始，Alt+U 停止');
})();
