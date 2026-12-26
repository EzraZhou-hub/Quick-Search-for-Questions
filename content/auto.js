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
  const MAX_OPT = 12;          // 一道题的选项上限：超过就在这对原子之间断开

  /* ---------- 选项字母 / 前缀 ---------- */
  function normLetter(ch) {
    const s = String(ch || '');
    const c = s.charCodeAt(0);
    if (c >= 0xff21 && c <= 0xff3a) return String.fromCharCode(c - 0xfee0);
    if (c >= 0xff41 && c <= 0xff5a) return String.fromCharCode(c - 0xfee0 - 32);
    return s.toUpperCase();
  }

  /**
   * 识别选项前缀，返回 { letter, rest, kind }；认不出返回 null。
   * 覆盖：A. / A、/ A) / A） / A: / A： / A． / (A) / （A） / 【A】 / [A]
   * 以及字母单独成元素时 innerText 拼出来的 "A 4" / "A\n4"（kind=solo）。
   * solo 只认后面跟中文/数字/符号的，避免把 "A test" 这种英文句子误当选项。
   */
  function matchOptionPrefix(raw) {
    const t = oneLine(raw);
    if (!t || t.length < 2) return null;
    let m = t.match(/^([（(【\[])\s*([A-Ha-hＡ-Ｈａ-ｈ])\s*([)）】\]])\s*(.*)$/);
    if (m && m[4]) return { letter: normLetter(m[2]), rest: m[4], kind: 'bracket' };
    m = t.match(/^([A-Ha-hＡ-Ｈａ-ｈ])\s*([.、．。:：)）])\s*(.*)$/);
    if (m && m[3]) return { letter: normLetter(m[1]), rest: m[3], kind: 'punct' };
    m = t.match(/^([A-Ha-hＡ-Ｈａ-ｈ])\s+([^\sa-zA-Z][\s\S]*)$/);
    if (m && m[2]) return { letter: normLetter(m[1]), rest: m[2], kind: 'solo' };
    return null;
  }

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
    nativeError: '',
    focus: { blur: 0, hidden: 0 },
    stats: { detected: 0, visible: 0, hiddenQ: 0, batch: 0, miss: 0, parseFail: 0, applyFail: 0, escalated: 0, textQ: 0, clicked: 0, skippedScreen: 0, thinkMs: 0 },
    prefs: {
      autoBatch: 6,
      autoConfidence: 0,
      autoBlurStop: false,
      autoAdvance: true,
      autoMaxScreen: 120,
      autoPace: 'human',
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
    const p = matchOptionPrefix(t);
    if (p) t = p.rest;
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

  /* ---------- 选项可见性 / 区域：原生控件被藏起来时看它的选项行 ---------- */

  /** <label for="id"> 对应的控件 */
  function labelForInput(input) {
    if (!input || !input.id) return null;
    try {
      const labs = document.querySelectorAll('label[for]');
      for (const l of labs) if (l.htmlFor === input.id || l.getAttribute('for') === input.id) return l;
    } catch (e) { /* ignore */ }
    return null;
  }

  /** label 关联的 radio/checkbox（嵌套或 for=）；没有就返回 null */
  function labelControl(lab) {
    if (!lab) return null;
    try {
      const nested = lab.querySelector(SEL_INPUT);
      if (nested) return nested;
      const f = lab.getAttribute('for');
      if (f) {
        const c = document.getElementById(f);
        if (c && c.matches && c.matches(SEL_INPUT)) return c;
      }
    } catch (e) { /* ignore */ }
    return null;
  }

  /**
   * 控件所属的"选项行"：label → label[for] → 只包含这一个控件的最近祖先。
   * Ant Design / Element / 自绘单选框常把原生 input 设成 opacity:0 或 0×0，
   * 真正可见可点的是外层 label / 行容器；region 必须取它，不能取 input 本身。
   */
  function inputRegion(input) {
    if (!input) return null;
    try {
      const lab = input.closest('label');
      if (lab) return lab;
      const forLab = labelForInput(input);
      if (forLab) return forLab;
      let p = input.parentElement;
      let best = p;
      for (let i = 0; i < 5 && p && p !== document.body && p !== document.documentElement; i += 1) {
        let n = 0;
        try { n = p.querySelectorAll(SEL_INPUT + ',' + ROLE_SEL).length; } catch (e) { n = 2; }
        if (n > 1) break;
        best = p;
        if (p.matches && p.matches('li,tr,td,dd,dt')) break;
        p = p.parentElement;
      }
      return best;
    } catch (e) {
      return regionOf(input);
    }
  }

  function inputVisible(input) {
    if (visStrict(input)) return true;
    const reg = inputRegion(input);
    return Boolean(reg && reg !== input && visStrict(reg));
  }

  /** 全页 radio/checkbox 数 vs 真正可见的数：差得多说明题目是"全渲染 + 只显示一屏" */
  function decideHidden() {
    const pref = state.prefs.autoHidden;
    if (pref === 'off') return false;
    if (pref === 'on') return true;
    const nodes = document.querySelectorAll(SEL_INPUT + ',' + ROLE_SEL);
    if (nodes.length < 8) return false;
    let seen = 0;
    for (const el of nodes) {
      if (el.matches && el.matches(SEL_INPUT)) { if (inputVisible(el)) seen += 1; }
      else if (visStrict(el)) seen += 1;
    }
    return nodes.length >= Math.max(2, seen) * 2;
  }

  /* ---------- 纯文本选项的补充识别：CSS 伪元素字母 / 无字母兄弟组 ---------- */

  /** computed content（如 "\"A. \""）→ 单个字母；解析不出来返回 '' */
  function letterFromContent(c) {
    if (!c || c === 'none' || c === 'normal') return '';
    const str = String(c).trim();
    const m = str.match(/^(["'])([\s\S]*)\1/);
    if (!m) return '';
    const unesc = m[2]
      .replace(/\\([0-9a-fA-F]{1,6})\s?/g, (_, h) => String.fromCodePoint(parseInt(h, 16)))
      .replace(/\\"/g, '"').replace(/\\'/g, "'").replace(/\\\\/g, '\\');
    const mm = unesc.match(/^\s*[（(【\[]?\s*([A-Ha-h])\s*[)）】\]]?\s*[.、．。:：)）]?\s*$/);
    return mm ? mm[1].toUpperCase() : '';
  }

  /** 按同类可见兄弟的次序推字母（ol / counter() 生成的 A、B、C） */
  function orderLetterOf(el) {
    const p = el.parentElement;
    if (!p) return '';
    let n = 0;
    for (const s of p.children) {
      if (s === el) break;
      if (s.tagName !== el.tagName) continue;
      if (visStrict(s)) n += 1;
    }
    return n >= 0 && n < 26 ? String.fromCharCode(65 + n) : '';
  }

  /**
   * 选项字母不在 DOM 文本里，而是由 CSS 画出来的：
   *   .opt::before { content: "A." }        → 读 ::before / ::after 的 computed content
   *   .opt::before { content: counter(x) }  → 按兄弟次序推
   *   ol { list-style-type: upper-alpha }   → 用可见 li 的序号推 A/B/C
   */
  function pseudoLetterOf(el) {
    try {
      const beforeRaw = getComputedStyle(el, '::before').content;
      const lb = letterFromContent(beforeRaw);
      if (lb) return lb;
      if (beforeRaw && /counter\s*\(/i.test(String(beforeRaw))) {
        const lo = orderLetterOf(el);
        if (lo) return lo;
      }
      const afterRaw = getComputedStyle(el, '::after').content;
      const la = letterFromContent(afterRaw);
      if (la) return la;
      if (el.tagName === 'LI' && el.parentElement) {
        const cs = getComputedStyle(el);
        const lst = String(cs.listStyleType || '').toLowerCase();
        const parentLst = String(getComputedStyle(el.parentElement).listStyleType || '').toLowerCase();
        const alpha = /upper-(alpha|latin)/.test(lst) || (lst === 'none' && /upper-(alpha|latin)/.test(parentLst))
          || String(el.parentElement.getAttribute && el.parentElement.getAttribute('type') || '').toUpperCase() === 'A';
        if (alpha) return orderLetterOf(el);
      }
    } catch (e) { /* ignore */ }
    return '';
  }

  /** 元素是否处在一组"同标签、有文字"的兄弟里（伪元素字母 / 无字母选项的前置条件） */
  function siblingOptionLike(el) {
    const p = el.parentElement;
    if (!p || p === document.body || p === document.documentElement) return false;
    const kids = p.children;
    if (kids.length < 2 || kids.length > 14) return false;
    let sameTag = 0;
    let otherText = 0;
    for (const c of kids) {
      if (c === el) continue;
      if (c.tagName !== el.tagName) continue;
      sameTag += 1;
      const t = String(c.textContent || '').trim();
      if (t && t.length <= 300) otherText += 1;
    }
    return sameTag >= 1 && otherText >= 1;
  }

  /**
   * 没有任何字母前缀、也没有 input/role 的选项组（字母可能是背景图 / 干脆不显示）。
   * 只认证据充分的情况：同父同标签同 class、每个都可点（cursor:pointer 或 class 像 option）、
   * 不在导航/页签区域、前面的题干带明显设问特征。
   */
  function unlabeledOptionGroup(el) {
    const p = el.parentElement;
    if (!p || p === document.body || p === document.documentElement) return false;
    const kids = [];
    for (const c of p.children) {
      if (!visStrict(c)) continue;
      const t = oneLine(c.textContent || '');
      if (!t || t.length > 300) return false;
      kids.push(c);
    }
    if (kids.length < 2 || kids.length > 10 || !kids.includes(el)) return false;
    const sig = (x) => String(x.className || '').trim();
    const mySig = sig(el);
    if (kids.some((c) => sig(c) !== mySig)) return false;
    if (kids.some((c) => c.querySelector && c.querySelector(SEL_INPUT + ',' + ROLE_SEL))) return false;
    for (let a = p, d = 0; a && d < 4; a = a.parentElement, d += 1) {
      const tag = String(a.tagName || '').toLowerCase();
      if (/^(nav|header|footer|aside|menu)$/.test(tag)) return false;
      const c2 = ' ' + String(a.className || '') + ' ';
      if (/(^|[\s_-])(nav|menu|tab|tabs|breadcrumb|pagination|toolbar|footer|header)([\s_-]|$)/i.test(c2)) return false;
    }
    let pointer = 0;
    for (const c of kids) { try { if (getComputedStyle(c).cursor === 'pointer') pointer += 1; } catch (e) { /* ignore */ } }
    const cls = ' ' + String(p.className || '') + ' ' + mySig + ' ';
    const named = /(option|choice|answer|xuanxiang|select-item|opt-item|oi-item)/i.test(cls);
    if (pointer < kids.length && !named) return false;

    // 题干线索：父级前一个兄弟 / 父级自己的前缀文字
    let pre = '';
    let n = p.previousElementSibling;
    for (let d = 0; d < 2 && n; d += 1, n = n.previousElementSibling) {
      pre = oneLine(n.textContent || '') + ' ' + pre;
      if (pre.length > 200) break;
    }
    const own = cleanStem(txt(p)).slice(0, 200);
    const cue = /(下列|以下|哪|什么|如何|是否|正确|错误|属于|不属于|不是|等于|称为|叫做|是指|____|（\s*）|\(\s*\)|？|\?|单选|多选|判断)/;
    return cue.test(pre + ' ' + own);
  }

  /** 选项字母单独占一个子元素（<li><i>A</i><span>4</span></li>）且 innerText 粘成 "A4" 时，
   *  从 DOM 结构上把字母拆出来 */
  function childLetterOf(el) {
    let first = null;
    for (const c of el.children) {
      if (oneLine(c.textContent || '')) { first = c; break; }
    }
    if (!first) return '';
    const ft = oneLine(first.textContent || '');
    const m = ft.match(/^[（(【\[]?\s*([A-Ha-hＡ-Ｈａ-ｈ])\s*[)）】\]]?[.、．。:：)）]?$/);
    if (!m) return '';
    let rest = '';
    for (const c of el.children) if (c !== first) rest += ' ' + (c.textContent || '');
    if (!oneLine(rest)) {
      const full = String(el.textContent || '');
      const i = full.indexOf(String(first.textContent || ''));
      rest = i >= 0 ? full.slice(i + String(first.textContent || '').length) : '';
    }
    if (!oneLine(rest)) return '';
    return normLetter(m[1]);
  }

  function collectAtoms() {
    const out = [];
    const seen = new Set();
    const push = (el, kind, region, extra) => {
      if (!el || seen.has(el) || ours(el)) return;
      seen.add(el);
      const a = { el, kind, region: region || regionOf(el) };
      if (extra) Object.assign(a, extra);
      out.push(a);
    };

    const inputRegions = [];
    for (const el of document.querySelectorAll(SEL_INPUT)) {
      const region = inputRegion(el) || regionOf(el);
      const ok = state.includeHidden || visStrict(el) || Boolean(region && region !== el && visStrict(region));
      if (!ok) continue;
      push(el, el.type === 'checkbox' ? 'check' : 'radio', region);
      if (region && region !== el && region.contains(el)) inputRegions.push(region);
    }
    for (const el of document.querySelectorAll(ROLE_SEL)) {
      if (!vis(el)) continue;
      if (seen.has(el)) continue;
      // role 容器里已经带了原生 input：交给 input 那条路，别重复算成两个选项
      if (el.querySelector && el.querySelector(SEL_INPUT)) continue;
      if (inputRegions.some((r) => r.contains(el))) continue;
      push(el, el.getAttribute('role') === 'checkbox' ? 'check' : 'radio', el);
    }
    // 纯文本选项：
    //   1) 文本前缀 A. / A、/ (A) / 字母单独成元素的 "A 4"
    //   2) CSS ::before/::after 或 list-style:upper-alpha 画的字母
    //   3) 无字母的可点兄弟组（需题干线索充分）
    const textSel = 'div,li,td,dd,dt,span,p,a,label';
    for (const el of document.querySelectorAll(textSel)) {
      if (!vis(el) || seen.has(el)) continue;
      if (el.children.length > 6) continue;
      if (el.querySelector(SEL_INPUT)) continue;
      if (el.closest(ROLE_SEL)) continue;
      // 原生控件自己的选项行：已经由 input 原子覆盖，内部文字别再当独立选项
      if (inputRegions.some((r) => r.contains(el))) continue;
      // 带控件的 label 交给 input 原子；不带控件的 label 允许走纯文本
      const lab = el.closest('label');
      if (lab && labelControl(lab)) continue;
      const par = el.parentElement;
      if (par && par.querySelector(':scope > input[type=radio], :scope > input[type=checkbox]')) continue;
      if (par && par.matches && par.matches(ROLE_SEL)) continue;
      const pre = String(el.textContent || '').trim();
      if (!pre || pre.length > 800) continue;
      const t = txt(el);
      if (!t || t.length > 320) continue;
      const pfx = matchOptionPrefix(t);
      if (!pfx) {
        if (t.length > 200) continue;
        if (!siblingOptionLike(el)) continue;
        const cl = childLetterOf(el);
        if (cl) { push(el, 'node', el, { pseudoLetter: cl }); continue; }
        const pl = pseudoLetterOf(el);
        if (pl) { push(el, 'node', el, { pseudoLetter: pl }); continue; }
        if (unlabeledOptionGroup(el)) push(el, 'node', el, { unlabeled: true });
        continue;
      }
      let deeper = false;
      for (const c of el.children) {
        if (c.children.length === 0 && matchOptionPrefix(txt(c))) { deeper = true; break; }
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
    let t = '';
    const r = atom.region;
    if (r) {
      const n = r.querySelectorAll(SEL_INPUT).length + r.querySelectorAll(ROLE_SEL).length;
      if (n <= 1) t = txt(r);
    }
    if (!t) {
      let s = '';
      let n = atom.el.nextSibling;
      while (n && s.length < 200) {
        s += ' ' + (n.textContent || '');
        n = n.nextSibling;
      }
      t = oneLine(s);
    }
    if (!t) {
      const p = atom.el.parentElement;
      if (p && p.querySelectorAll(SEL_INPUT).length <= 1) t = txt(p);
    }
    if (!t && atom.el && atom.el.getAttribute) {
      t = oneLine(atom.el.getAttribute('aria-label') || atom.el.getAttribute('title') || '');
      if (!t && atom.el.querySelector) {
        const media = atom.el.querySelector('img[alt], math, [aria-label]');
        if (media) t = txt(media) || oneLine(media.getAttribute('alt') || media.getAttribute('aria-label') || '');
      }
    }
    // 字母是 CSS 伪元素 / 单独子元素画出来的：补回前缀，让 srcLetter / cleanOption / 选项文字都一致
    if (atom.pseudoLetter && t) {
      if (!matchOptionPrefix(t)) {
        const re = new RegExp('^[（(【\\[]?\\s*' + atom.pseudoLetter + '\\s*[)）】\\]]?[.、．。:：)）]?\\s*', 'i');
        const cut = oneLine(t.replace(re, ''));
        if (cut && cut !== t) t = cut;
      }
      if (!matchOptionPrefix(t)) t = atom.pseudoLetter + '. ' + t;
    }
    return t;
  }

  function letterOf(atom, raw) {
    if (atom && atom.pseudoLetter) return atom.pseudoLetter;
    const p = matchOptionPrefix(raw);
    if (p) return p.letter;
    const el = atom && atom.el;
    const v = el && el.value != null ? String(el.value).trim() : '';
    if (/^[A-Ha-h]$/.test(v)) return v.toUpperCase();
    const id = el && el.id ? String(el.id) : '';
    const m2 = id.match(/(?:^|[^A-Za-z])([A-Ha-h])$/);
    if (m2) return m2[1].toUpperCase();
    // data-* 里存字母的自绘组件（<div data-v="B">）
    if (el && el.getAttribute) {
      for (const a of ['data-letter', 'data-option', 'data-opt', 'data-value', 'data-val', 'data-key', 'data-v']) {
        const x = String(el.getAttribute(a) || '').trim();
        if (/^[A-Ha-h]$/.test(x)) return x.toUpperCase();
      }
    }
    return '';
  }

  function inferMulti(stem, opts) {
    if (opts.some((o) => o.input && o.input.type === 'checkbox')) return true;
    if (opts.some((o) => o.node && o.node.getAttribute && o.node.getAttribute('role') === 'checkbox')) return true;
    return /多\s*选|多项选择|不定项|选[出择].{0,6}(所有|全部)|all\s+that\s+apply/i.test(String(stem || ''));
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
      // 同一节点/祖先-后代关系上的重复文字才去重；两个独立选项文字恰好相同要保留
      const dup = uniq.find((x) => x.text === o.text &&
        (x.node === o.node || (x.node && o.node && (x.node.contains(o.node) || o.node.contains(x.node)))));
      if (dup) continue;
      uniq.push(o);
    }
    if (uniq.length < 2) return null;
    uniq.forEach((o, i) => { o.letter = String.fromCharCode(65 + i); });

    const mode = inferMulti(info.stem, uniq) ? 'multi' : 'single';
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
        let inp = el.tagName === 'INPUT' ? el : el.querySelector('input[type=radio],input[type=checkbox]');
        if (!inp && el.matches && el.matches('label')) inp = labelControl(el);   // label[for] → 关联 input
        let raw = txt(el) || (inp ? txt(inp.parentElement) : '');
        if (!raw && inp && inp.parentElement) raw = txt(inp.parentElement);
        if (!raw && el.getAttribute) raw = oneLine(el.getAttribute('aria-label') || el.getAttribute('title') || '');
        if (!raw && el.querySelector) {
          const media = el.querySelector('img[alt], math, [aria-label]');
          if (media) raw = txt(media) || oneLine(media.getAttribute('alt') || media.getAttribute('aria-label') || '');
        }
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
        mode: inferMulti(stem, uniq) ? 'multi' : 'single',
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

  /* ---------- 填空 / 简答：没有选项原子，靠"输入框 + 前面的题干"配对 ---------- */

  /** 富文本编辑器的编辑区：同源时能直接拿到文档，跨域时只能靠 frame 内部脚本 */
  function frameEditDoc(fr) {
    let doc = null;
    try { doc = fr.contentDocument; } catch (e) { return null; }
    if (!doc || !doc.body) return null;
    const editable = doc.designMode === 'on' || doc.body.isContentEditable === true;
    return editable ? doc : null;
  }

  /** 跨域 iframe 拿不到 document，只能靠 class 名猜它是不是编辑器外壳 */
  function looksLikeEditor(fr) {
    const hold = fr.parentElement;
    if (!hold) return false;
    for (let n = hold, i = 0; i < 4 && n; i += 1) {
      const cls = ' ' + String(n.className || '') + ' ';
      if (/(editor|edui|tox|cke|wang|tinymce|kindeditor|summernote|quill)/i.test(cls)) return true;
      n = n.parentElement;
    }
    return false;
  }

  function collectTextFieldNodes() {
    const out = [];
    const sel = 'textarea, input[type=text], input[type=number], input:not([type]), [contenteditable=""], [contenteditable=true]';
    for (const el of document.querySelectorAll(sel)) {
      if (!vis(el) || ours(el)) continue;
      if (el.readOnly === true || el.disabled === true) continue;
      const ph = String(el.getAttribute('placeholder') || '');
      if (/搜索|查找|检索|search|filter/i.test(ph)) continue;
      if (el.tagName === 'INPUT' && /^(search|hidden|submit|button|checkbox|radio)$/i.test(el.type)) continue;
      out.push(el);
    }
    for (const fr of document.querySelectorAll('iframe')) {
      if (!vis(fr) || ours(fr)) continue;
      const r = fr.getBoundingClientRect();
      if (r.height < 40) continue;                       // 太矮的一般是广告/统计
      if (frameEditDoc(fr) || looksLikeEditor(fr)) out.push(fr);
    }
    return out;
  }

  /**
   * 往上找"能配出题干"的容器：从输入框的父级开始，第一层切片/兄弟节点就拿到了
   * 非空题干的，就是它。找不到就放弃（宁可不答，也不要拿着错误题干去问模型）。
   */
  function textHost(el) {
    let h = el.parentElement;
    for (let i = 0; i < 5 && h; i += 1) {
      if (h === document.body || h === document.documentElement) break;
      const info = stemBefore(h, [el], el);
      if (info.stem && info.stem.length >= 4 && (info.from === 'slice' || info.from === 'sib')) {
        return { host: h, info };
      }
      h = h.parentElement;
    }
    return null;
  }

  /** 同一个容器里的多个输入框 = 一道多空题，合成一题，答案按顺序填 */
  function collectTextQuestions(taken) {
    const groups = new Map();
    for (const el of collectTextFieldNodes()) {
      if (taken.some((q) => q.host && q.host !== document.body && q.host !== document.documentElement && q.host.contains(el))) continue;
      const found = textHost(el);
      if (!found) continue;
      if (!groups.has(found.host)) groups.set(found.host, { host: found.host, info: found.info, els: [] });
      groups.get(found.host).els.push(el);
      if (groups.size >= 40) break;
    }
    const out = [];
    for (const g of groups.values()) {
      out.push({
        id: hash8(g.info.stem + '\u0001text'),
        stem: g.info.stem,
        options: [],
        host: g.host,
        mode: 'text',
        from: g.info.from,
        field: g.els[0],
        fields: g.els,
        index: 0
      });
    }
    return out;
  }

  function readField(el) {
    if (!el) return '';
    if (el.tagName === 'IFRAME') {
      const doc = frameEditDoc(el);
      return doc ? String(doc.body.textContent || '').trim() : '';
    }
    if (el.isContentEditable) return String(el.textContent || '').trim();
    return String(el.value == null ? '' : el.value).trim();
  }

  /**
   * 往设计模式文档里写：先全选再 insertText。
   * 不能直接 innerHTML —— TinyMCE / UEditor 各自维护一份内部模型，
   * 只有浏览器自己产生的输入（execCommand 走的就是这条）才会同步回去。
   */
  function writeDoc(doc, text) {
    const body = doc.body;
    if (!body) return false;
    try { body.focus(); } catch (e) { /* ignore */ }
    try {
      const sel = doc.getSelection ? doc.getSelection() : null;
      if (sel) {
        const range = doc.createRange();
        range.selectNodeContents(body);
        sel.removeAllRanges();
        sel.addRange(range);
      }
    } catch (e) { /* ignore */ }
    if (doc.queryCommandSupported && doc.queryCommandSupported('insertText')) {
      try { doc.execCommand('insertText', false, text); } catch (e) { /* ignore */ }
    }
    if (!String(body.textContent || '').trim()) {
      try { body.textContent = text; } catch (e) { /* ignore */ }
    }
    try {
      doc.dispatchEvent(new Event('input', { bubbles: true }));
      body.dispatchEvent(new InputEvent('input', { bubbles: true, data: text, inputType: 'insertText' }));
      body.dispatchEvent(new Event('change', { bubbles: true }));
    } catch (e) { /* ignore */ }
    return Boolean(String(body.textContent || '').trim());
  }

  /** 跨域 iframe：只能请它自己的脚本来写（auto.js 本来就注入到了所有 frame） */
  function fillFrameCross(win, text) {
    return new Promise((resolve) => {
      const id = 'f' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
      let settled = false;
      const onMsg = (ev) => {
        const d = ev.data;
        if (!d || d.type !== 'AI_SOUTI_FILL_ACK' || d.id !== id) return;
        settled = true;
        window.removeEventListener('message', onMsg);
        resolve(d.ok === 1);
      };
      window.addEventListener('message', onMsg);
      setTimeout(() => {
        if (settled) return;
        window.removeEventListener('message', onMsg);
        resolve(false);
      }, 1600);
      try { win.postMessage({ type: 'AI_SOUTI_FILL', id, text }, '*'); } catch (e) { resolve(false); }
    });
  }

  /**
   * 写值：走原型 setter，不调 focus、不按键盘、不点输入框。
   * 直接 el.value = v 会被 React / Vue 的受控组件当成"程序赋值"忽略；
   * 原型 setter 相当于绕过覆盖层，再派发 input / change，框架的 onChange 才收得到。
   */
  async function writeField(el, v) {
    if (!el) return false;
    try {
      if (el.tagName === 'IFRAME') {
        const doc = frameEditDoc(el);
        if (doc) return writeDoc(doc, v);
        return fillFrameCross(el.contentWindow, v);
      }
      if (el.isContentEditable) {
        el.textContent = v;
        el.dispatchEvent(new InputEvent('input', { bubbles: true, data: v, inputType: 'insertText' }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
        return true;
      }
      const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      const d = Object.getOwnPropertyDescriptor(proto, 'value');
      d.set.call(el, v);
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    } catch (e) {
      try { el.value = v; return true; } catch (e2) { return false; }
    }
  }

  /** "3，5" → ["3","5"]；模型只给一个答案却要填多个空时，只填第一个 */
  function splitAnswer(text, n) {
    const str = String(text || '').trim();
    if (n <= 1) return [str];
    const parts = str.split(/\s*[,，;；、\/|]\s*|\s{2,}/).map((x) => x.trim()).filter(Boolean);
    if (parts.length >= n) return parts.slice(0, n);
    return parts.length ? parts : [str];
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
    for (const el of document.querySelectorAll(SEL_INPUT + ',' + ROLE_SEL)) {
      if ((el.matches && el.matches(SEL_INPUT)) ? inputVisible(el) : visStrict(el)) visible += 1;
    }
    const optSeen = (o) => {
      if (!o) return false;
      if (o.node && visStrict(o.node)) return true;                 // role / 文本选项节点
      if (o.node && o.node.tagName === 'INPUT' && inputVisible(o.node)) return true;
      return Boolean(o.region && o.region !== o.node && visStrict(o.region));
    };
    state.stats.detected = all.length;
    state.stats.visible = visible;
    state.stats.hiddenQ = all.filter((q) => !q.options.some(optSeen)).length;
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
    if (q.mode === 'text') {
      const els = q.fields && q.fields.length ? q.fields : [q.field];
      return els.every((e) => e && readField(e).length > 0);
    }
    if (!q.options.length) return false;
    // 多选：勾了一个不代表答完（可能只勾了部分正确项），交给 land 按模型答案幂等补齐/去掉多余项
    if (q.mode === 'multi') return false;
    return q.options.some((o) => isSelected(o, q));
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
  /* ---------- 选中态判定：多层证据 ---------- */
  const HIT_TOKEN = /^(?:is[-_])?(?:selected|checked|choosed|active|cur|current|on)$/i;
  const HIT_SUFFIX = /(?:^|[-_])(?:selected|checked|choosed|active)$/i;

  function classTokens(cls) {
    const s = typeof cls === 'string' ? cls : '';
    return s.split(/\s+/).filter(Boolean);
  }

  /** class 里是否带"已选中"语义：selected / is-checked / ant-radio-wrapper-checked / option-active… */
  function classHit(cls) {
    for (const t of classTokens(cls)) {
      if (HIT_TOKEN.test(t)) return true;
      if (HIT_SUFFIX.test(t) && !/un(?:selected|checked)/i.test(t)) return true;
    }
    return false;
  }

  /** aria-checked / aria-selected / data-state / data-checked / class */
  function attrSelected(el) {
    if (!el || !el.getAttribute) return false;
    try {
      if (el.getAttribute('aria-checked') === 'true' || el.getAttribute('aria-selected') === 'true' || el.getAttribute('aria-pressed') === 'true') return true;
      const dc = String(el.getAttribute('data-checked') || el.getAttribute('data-selected') || el.getAttribute('data-active') || '').toLowerCase();
      if (dc === 'true' || dc === '1' || dc === 'checked' || dc === 'selected') return true;
      const st = String(el.getAttribute('data-state') || el.getAttribute('data-status') || el.getAttribute('data-checked') || '').toLowerCase();
      if (st === 'checked' || st === 'on' || st === 'active' || st === 'selected') return true;
      const cls = typeof el.className === 'string' ? el.className : (el.getAttribute('class') || '');
      if (classHit(cls)) return true;
    } catch (e) { /* ignore */ }
    return false;
  }

  /** 选项行内部有没有"已选中"的子节点（Element 的 .is-checked、ant-radio-checked、内嵌 checked input…） */
  function descSelected(root) {
    if (!root || !root.querySelectorAll) return false;
    let k = 0;
    for (const el of root.querySelectorAll('*')) {
      if (++k > 60) break;
      if (el.matches && el.matches('input[type=radio]:checked,input[type=checkbox]:checked')) return true;
      if (attrSelected(el)) return true;
    }
    return false;
  }

  /**
   * 选项自己的"行元素"：class / 背景色通常加在它上面，而不是加在最内层文字 span 上。
   * 注意不能一路爬到题目卡片（卡片上的 active 是"当前题"高亮，不是选中）。
   */
  function optionRow(o) {
    if (!o) return null;
    if (o.input) return o.region || o.input;
    const node = o.node;
    if (!node) return null;
    try {
      const semantic = node.closest('li,label,tr,dd,dt');
      if (semantic && semantic !== document.body && semantic !== document.documentElement) return semantic;
    } catch (e) { /* ignore */ }
    let cur = node;
    for (let d = 0; d < 4; d += 1) {
      const p = cur.parentElement;
      if (!p || p === document.body || p === document.documentElement) return cur;
      const kids = p.children;
      if (kids.length >= 2) {
        let otherText = 0;
        for (const c of kids) {
          if (c === cur) continue;
          if (oneLine(c.textContent || '')) otherText += 1;
        }
        if (otherText === 0) { cur = p; continue; }   // 父级只是包装层（图标/装饰）
        return cur;
      }
      cur = p;
    }
    return cur;
  }

  function visualSig(el) {
    try {
      const s = getComputedStyle(el);
      return [
        s.backgroundColor, s.backgroundImage,
        s.borderTopColor, s.borderBottomColor, s.borderLeftColor, s.borderRightColor,
        s.boxShadow, s.outlineColor, s.color, s.fontWeight
      ].join('|');
    } catch (e) { return ''; }
  }

  /**
   * 样式兜底：选项只有"点完变个颜色/边框"、没有任何 class/aria 时，
   * 拿它和同题其余选项的多数派样式对比（至少 2 个兄弟一致，且不处于 hover）。
   * 旧版"背景色非透明就算选中"会在白底卡片上误判，这里改成了相对多数派比较。
   */
  function styleSelected(o, q) {
    const me = optionRow(o);
    if (!me || !visStrict(me)) return false;
    try { if (me.matches(':hover')) return false; } catch (e) { /* ignore */ }
    const rows = [];
    const pool = q && Array.isArray(q.options) ? q.options : [];
    for (const x of pool) {
      if (x === o) continue;
      const r = optionRow(x);
      if (r && r !== me && !rows.includes(r) && visStrict(r)) rows.push(r);
    }
    if (rows.length < 2) {
      if (pool.length > 1) return false;            // 两道选项时没有"多数派"，不靠样式猜
      const p = me.parentElement;
      if (!p) return false;
      for (const c of p.children) if (c !== me && visStrict(c)) rows.push(c);
      if (rows.length < 2) return false;
    }
    const sigs = [];
    for (const r of rows) {
      try { if (r.matches(':hover')) continue; } catch (e) { /* ignore */ }
      sigs.push(visualSig(r));
    }
    if (sigs.length < 2) return false;
    const freq = new Map();
    for (const s of sigs) freq.set(s, (freq.get(s) || 0) + 1);
    let base = '';
    let n = 0;
    for (const [s, c] of freq) if (c > n) { base = s; n = c; }
    if (n < 2) return false;
    return visualSig(me) !== base;
  }

  function isSelected(o, q) {
    if (!o) return false;
    if (o.input) {
      if (o.input.checked === true) return true;
      const reg = o.region;
      if (reg && reg !== o.input && (attrSelected(reg) || descSelected(reg))) return true;
      return styleSelected(o, q);
    }
    const node = o.node;
    if (!node) return false;
    if (node.checked === true) return true;
    if (attrSelected(node) || descSelected(node)) return true;
    const row = optionRow(o);
    if (row && row !== node) {
      if (attrSelected(row)) return true;
      if (descSelected(row)) return true;
    }
    return styleSelected(o, q);
  }
  const selected = (o, q) => isSelected(o, q);

  /* ---------- 点击目标：优先"人真正会点的那个元素" ---------- */
  function optionTargets(o) {
    const list = [];
    const add = (el) => {
      if (!el || list.includes(el)) return;
      if (typeof el.click !== 'function') return;
      list.push(el);
    };
    if (!o) return list;
    if (o.input) {
      const lab = o.input.closest('label') || labelForInput(o.input);
      if (lab) add(lab);
      if (o.region && o.region !== o.input && o.region !== lab && visStrict(o.region)) add(o.region);
      add(o.input);                                  // 原生 input 兜底：即使 opacity:0 / 0×0 也能触发
    } else {
      add(o.node);
      if (o.region && o.region !== o.node) add(o.region);
    }
    return list;
  }

  /** 组件整块重渲染后，按"同一题 + 同一选项"把旧引用接回新节点 */
  function refreshQuestion(q, cur) {
    if (!q) return null;
    const pick = (again, src) => {
      if (!again || again.options.length !== q.options.length) return null;
      const oldIdx = q.options.indexOf(src);
      const byText = q.options[oldIdx] || src;
      let hit = null;
      if (byText) {
        hit = again.options.find((x) => x.text === byText.text && (x.srcLetter || '') === (byText.srcLetter || ''))
          || again.options.find((x) => x.text === byText.text);
      }
      if (!hit && oldIdx >= 0) hit = again.options[oldIdx] || null;
      q.options = again.options;
      q.host = again.host || q.host;
      q.mode = again.mode || q.mode;
      return hit;
    };
    try {
      // 1) 题目容器还在：只在容器里重抓
      if (q.host && q.host.isConnected) {
        const atoms = collectAtoms().filter((a) => q.host.contains(a.el));
        if (atoms.length >= 2) {
          const again = buildQuestion(atoms);
          const hit = pick(again, cur);
          if (hit) return hit;
        }
      }
      // 2) 整个题目容器被替换了：整页重切，按题干找同一题
      const segs = segmentAtoms(collectAtoms());
      for (const seg of segs) {
        const again = buildQuestion(seg);
        if (!again || again.stem !== q.stem) continue;
        const hit = pick(again, cur);
        if (hit) return hit;
      }
    } catch (e) { /* ignore */ }
    return null;
  }

  function syncOption(q, cur) {
    if (!cur) return null;
    if (cur.node && cur.node.isConnected && (!q.options || q.options.includes(cur))) return cur;
    return refreshQuestion(q, cur) || cur;
  }

  /** 轮询等待选中态变为 want（组件异步渲染 / 过渡动画），节点脱离文档时自动重接 */
  async function waitState(q, cur, want, ms) {
    const until = Date.now() + ms;
    let refreshed = false;
    for (;;) {
      if (cur && cur.node && !cur.node.isConnected && !refreshed) {
        refreshed = true;
        const hit = refreshQuestion(q, cur);
        if (hit) cur = hit;
      }
      if (isSelected(cur, q) === want) return true;
      if (Date.now() >= until) return false;
      await sleep(25);
    }
  }

  /** 只认 pointerdown/mousedown 的组件：按真实事件顺序逐个派发，选中即停（避免 mousedown+click 把复选点两次） */
  async function pointerSelect(q, cur, t) {
    let r;
    try { r = t.getBoundingClientRect(); } catch (e) { return false; }
    if (!r || r.width < 1 || r.height < 1) return false;
    const x = r.left + r.width / 2 + (r.width > 20 ? (Math.random() - 0.5) * r.width * 0.2 : 0);
    const y = r.top + r.height / 2 + (r.height > 14 ? (Math.random() - 0.5) * r.height * 0.2 : 0);
    const base = { bubbles: true, cancelable: true, composed: true, view: window, button: 0, clientX: x, clientY: y };
    const steps = [
      () => new PointerEvent('pointerdown', Object.assign({ pointerId: 1, pointerType: 'mouse', isPrimary: true, buttons: 1 }, base)),
      () => new MouseEvent('mousedown', Object.assign({ buttons: 1, detail: 1 }, base)),
      () => new PointerEvent('pointerup', Object.assign({ pointerId: 1, pointerType: 'mouse', isPrimary: true, buttons: 0 }, base)),
      () => new MouseEvent('mouseup', Object.assign({ buttons: 0, detail: 1 }, base)),
      () => new MouseEvent('click', Object.assign({ buttons: 0, detail: 1 }, base))
    ];
    for (const make of steps) {
      try { t.dispatchEvent(make()); } catch (e) { /* ignore */ }
      await sleep(24);
      cur = syncOption(q, cur) || cur;
      if (isSelected(cur, q)) return true;
    }
    return waitState(q, cur, true, 240);
  }

  async function applyAndVerify(q, o, idxHint, attempts) {
    let cur = syncOption(q, o) || o;
    for (let k = 0; k < attempts; k += 1) {
      if (!cur) return false;
      if (isSelected(cur, q)) return true;            // 已经选中就别再点（复选再点一次会反选）

      // 1) 常规 click：label → 可见选项行 → 原生 input，逐个验证
      const targets = optionTargets(cur);
      for (const t of targets) {
        if (isSelected(cur, q)) return true;
        const live = syncOption(q, cur) || cur;
        const el = t.isConnected ? t : (live.input || live.node);
        if (!el) continue;
        try { el.click(); } catch (e) { /* ignore */ }
        if (await waitState(q, live, true, 280)) return true;
        cur = syncOption(q, live) || live;
      }
      if (isSelected(cur, q)) return true;

      // 2) 只认 pointer/mouse 原始事件：逐个派发，选中即停
      const liveTargets = optionTargets(cur);
      for (const t of liveTargets) {
        if (isSelected(cur, q)) return true;
        const el = t.isConnected ? t : (cur.input || cur.node);
        if (!el) continue;
        if (await pointerSelect(q, cur, el)) return true;
        cur = syncOption(q, cur) || cur;
      }
      if (isSelected(cur, q)) return true;

      // 3) 原生 checkbox：原型 setter + input/change 兜底（写后 120ms 再回读，受控组件回滚就不算数）
      if (cur && cur.input && cur.input.type === 'checkbox' && cur.input.isConnected) {
        if (cur.input.checked !== true) {
          try {
            const d = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'checked');
            d.set.call(cur.input, true);
            cur.input.dispatchEvent(new Event('input', { bubbles: true }));
            cur.input.dispatchEvent(new Event('change', { bubbles: true }));
          } catch (e) { /* ignore */ }
        }
        await sleep(90);
        if (cur.input.isConnected && cur.input.checked === true && isSelected(cur, q)) return true;
      }
      cur = syncOption(q, cur) || cur;
    }
    return false;
  }

  /** 多选：把不该选的已选项取消掉（点一下取消；原生 checkbox 写回 false） */
  async function deselectOption(q, o) {
    let cur = syncOption(q, o) || o;
    for (let k = 0; k < 2; k += 1) {
      if (!cur || !isSelected(cur, q)) return true;
      const targets = optionTargets(cur);
      for (const t of targets) {
        if (!isSelected(cur, q)) return true;
        const el = t.isConnected ? t : (cur.input || cur.node);
        if (!el) continue;
        try { el.click(); } catch (e) { /* ignore */ }
        if (await waitState(q, cur, false, 240)) return true;
        cur = syncOption(q, cur) || cur;
      }
      if (cur && cur.input && cur.input.type === 'checkbox' && cur.input.isConnected && cur.input.checked) {
        try {
          const d = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'checked');
          d.set.call(cur.input, false);
          cur.input.dispatchEvent(new Event('input', { bubbles: true }));
          cur.input.dispatchEvent(new Event('change', { bubbles: true }));
        } catch (e) { /* ignore */ }
        await sleep(70);
        if (!cur.input.checked && !isSelected(cur, q)) return true;
      }
    }
    return !cur || !isSelected(cur, q);
  }

  function normOptText(s) {
    return oneLine(String(s == null ? '' : s)).toLowerCase()
      .replace(/^[a-h]\s*[.、．。:：)）]\s*/, '')
      .replace(/[\s\u3000]+/g, '')
      .replace(/[（）()【】\[\]“”"'‘’·,，。.;；:：!！?？]/g, '');
  }

  function resolveOptions(q, a) {
    const hits = [];
    const byLetter = new Map();
    const bySrc = new Map();
    for (const o of q.options) {
      if (o.letter && !byLetter.has(o.letter)) byLetter.set(o.letter, o);
      if (o.srcLetter && !bySrc.has(o.srcLetter)) bySrc.set(o.srcLetter, o);
    }
    const push = (o) => { if (o && !hits.includes(o)) hits.push(o); };
    for (const L of a.letters || []) {
      // 先按模型看到的顺序字母（A/B/C…），对不上再用页面原字母
      push(byLetter.get(L) || bySrc.get(L));
    }
    // 兜底：模型把字母串写进了 answerText（"B" / "A、C"）
    if (!hits.length && a.text) {
      const rawTxt2 = oneLine(a.text);
      if (/^[A-Ha-h](\s*[,，、/|和与&]?\s*[A-Ha-h])*$/.test(rawTxt2)) {
        for (const L of toLetters(rawTxt2)) push(byLetter.get(L) || bySrc.get(L));
      }
    }
    const allowMulti = q.mode !== 'single' && q.mode !== 'text';
    const matchText = (raw) => {
      const t = normOptText(raw);
      if (!t) return;
      const exact = q.options.filter((o) => normOptText(o.text) === t);
      if (exact.length) {
        if (allowMulti) exact.forEach(push); else push(exact[0]);
        return;
      }
      // 判断题 / 是非题：按选项自己的文字对齐，不假设"正确一定排第一"
      if (q.options.length === 2) {
        const yes = /^(正确|对|是|true|t|√|yes|y)$/;
        const no = /^(错误|错|否|false|f|×|x|✗|no|n)$/;
        if (yes.test(t)) {
          const m = q.options.find((o) => yes.test(normOptText(o.text)));
          if (m) { push(m); return; }
        }
        if (no.test(t)) {
          const m = q.options.find((o) => no.test(normOptText(o.text)));
          if (m) { push(m); return; }
        }
      }
      let best = null;
      let bs = 0;
      for (const o of q.options) {
        const cand = normOptText(o.text);
        if (!cand) continue;
        let s = t === cand ? 1 : sim(t, cand);
        if (s < 0.95 && t.length >= 2 && cand.length >= 2 && (t.includes(cand) || cand.includes(t))) {
          s = Math.max(s, 0.55 + 0.35 * Math.min(t.length, cand.length) / Math.max(t.length, cand.length));
        }
        if (s > bs) { bs = s; best = o; }
      }
      if (best && bs >= 0.55) push(best);
    };
    if (!hits.length && a.text) matchText(a.text);
    return q.mode === 'single' || q.mode === 'text' ? hits.slice(0, 1) : hits;
  }

  function note(q, okFlag, detail) {
    state.log.push({ i: q.index, id: q.id, ok: okFlag, detail });
  }

  async function landText(q, a) {
    const els = (q.fields && q.fields.length ? q.fields : [q.field]).filter(Boolean);
    if (!els.length || !a.text) return false;
    const parts = splitAnswer(a.text, els.length);
    let wrote = 0;
    for (let i = 0; i < els.length; i += 1) {
      const v = parts[i];
      if (v == null || v === '') continue;
      if (await writeField(els[i], v)) {
        wrote += 1;
        await sleep(40);
      }
    }
    if (!wrote) return false;
    await sleep(60);
    // 多空题只填上一部分也算落地，报告里会标出"部分"
    return els.every((e) => readField(e).length > 0) || wrote > 0;
  }

  async function escalate(q, target) {
    if (!state.prefs.autoGui) return false;
    if (!(await ensureNative())) return false;
    const o = target || (q && q.options.length ? q.options[0] : null);
    if (!o) return false;
    // 真实点击要落在"人看得见、会点的那个元素"上：label / 选项行优先于透明的原生 input
    const targets = optionTargets(o);
    const pick = targets.find((el) => visStrict(el)) || o.region || o.node || o.input;
    if (!pick) return false;
    if (!(await guiClick(pick))) return false;
    state.stats.escalated += 1;
    await sleep(90);
    let cur = syncOption(q, o) || o;
    return waitState(q, cur, true, 500);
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
        const els = q.fields && q.fields.length ? q.fields : [q.field];
        note(q, true, els.map((e) => readField(e)).join(' | ').slice(0, 60));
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
    // 多选：先取消"不该选却已经选着"的项，再把正确项补齐（幂等；已选中的正确项不会重复点反选）
    if (q.mode === 'multi') {
      const extras = q.options.filter((x) => !hits.includes(x) && isSelected(x, q));
      for (const x of extras) {
        const done = await deselectOption(q, x);
        if (!done) {
          state.stats.applyFail += 1;
          okAll = false;
        }
      }
    }
    for (const h of hits) {
      // 前面的点击可能触发重渲染，按文字重新接一下当前活着的那个选项
      const same = q.options.find((x) => x.text === h.text && (x.srcLetter || '') === (h.srcLetter || '')) || h;
      const idx = q.options.indexOf(same);
      let ok = await applyAndVerify(q, same, idx < 0 ? 0 : idx, 2);
      if (!ok) {
        state.stats.applyFail += 1;
        const live = syncOption(q, same) || same;
        ok = await escalate(q, live);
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
  /**
   * 单题停留时长（毫秒）——作答节奏的核心。
   * 服务端能看到的不是"你点了什么"，而是"每隔多久点一次"。
   * 96 题 40 秒答完，哪怕答案全对，也是全卷最明显的异常。
   *
   * human：标准模式（当前版）——按题干长度 + 选项数估一个"读题+思考"的基准，
   *        再乘对数正态抖动，偶尔插入长停顿（卡住）和短停顿（秒选），落在 2~42 秒。
   * fast ：快速模式——API 返回答案后立刻填写（这里返回 0），
   *        题间只保留 1~2 秒间隔（见 fastGap）。
   * off  ：极速，几乎立即，只给事件循环留一点空隙（保留给调试接口）。
   */
  function dwell(q) {
    if (state.paceRange) return Math.round(rnd(state.paceRange[0], state.paceRange[1]) * 1000);
    const mode = state.prefs.autoPace || 'human';
    if (mode === 'off') return Math.round(rnd(60, 220));
    if (mode === 'fast') return 0;
    const len = Math.min(String(q.stem || '').length, 600);
    const n = q.options.length || 1;
    const base = 3.4 + len / 28 + n * 0.55;
    const gauss = () => (Math.random() + Math.random() + Math.random() - 1.5) / 1.5;
    let ms = base * Math.max(0.45, 1 + gauss() * 0.5) * 1000;
    const dice = Math.random();
    if (dice < 0.06) ms += rnd(5000, 16000);          // 卡住
    else if (dice < 0.18) ms *= 0.4;                  // 秒选
    return Math.round(clamp(ms, 2200, 42000));
  }

  function isFastPace() {
    return state.prefs.autoPace === 'fast';
  }

  /** 快速模式：落完一题后等 1~2 秒再填下一题 / 翻下一题 */
  function fastGap() {
    return Math.round(rnd(1000, 2000));
  }

  function paceLabel() {
    const m = state.prefs.autoPace;
    if (m === 'fast') return '快速（API 返回即填写，题间 1~2 秒）';
    if (m === 'off') return '极速';
    return '标准（像真人，2~42 秒/题）';
  }

  /** 可打断的等待：Alt+U 立刻停，切后台自动挂起，不把时间算进节奏里 */
  async function sleepPausable(ms) {
    let left = ms;
    while (left > 0) {
      if (state.stop) return;
      if (document.hidden) { await waitForeground(); continue; }
      const step = Math.min(250, left);
      await sleep(step);
      left -= step;
    }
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
        // 标准模式：先"读题"再落答案，页面上看到的 change 事件之间就会拉开间隔
        const wait = dwell(q);
        state.stats.thinkMs = (state.stats.thinkMs || 0) + wait;
        if (wait > 0) await sleepPausable(wait);
        if (state.stop) break;
        const ok = await land(q, a);
        if (ok) {
          if (L) L.cur.qids[q.id] = 1;
          if (state.runIds) state.runIds.add(q.id);
        }
        if (state.stop) break;
        if (isFastPace() && !state.paceRange) {
          // 快速模式：答案已由 API 返回并立即填写，题间只停 1~2 秒就进入下一题
          await sleepPausable(fastGap());
        } else {
          await sleep(Math.round(rnd(180, 520)));
        }
      }
      if (!state.stop && !isFastPace() && state.prefs.autoPace === 'human') await sleepPausable(rnd(300, 900));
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
      // 只包了一个「下一题」按钮的外层 div/span 也会匹配；真正能触发点击的是里面的按钮
      const inner = el.querySelector && el.querySelector('button,a,[role=button],input[type=button],input[type=submit]');
      if (inner && inner !== el && visStrict(inner) && !isDisabled(inner)) {
        let ti = txt(inner);
        if (!ti) ti = String(inner.getAttribute('aria-label') || inner.getAttribute('title') || inner.value || '');
        ti = oneLine(ti).replace(/^[>»→\s]+/, '');
        if (ti && ti.length <= 16 && NEXT_TEXT.test(ti) && !STOP_TEXT.test(ti)) return inner;
      }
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
    if (state.nativeError) return false;          // 已确认不可用，这一轮不再反复探测
    try {
      const p = await chrome.runtime.sendMessage({ type: 'AI_SOUTI_AUTO_NATIVE', op: { kind: 'ping' } });
      if (p && p.ok) {
        state.nativeDown = true;
        if (p.screen && p.screen.w && window.screen.width) state.scale = p.screen.w / window.screen.width;
        return true;
      }
      state.nativeError = (p && p.error) || '宿主没有回应 ping';
    } catch (e) {
      state.nativeError = e.message || '宿主不可达';
    }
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

  function inViewport(r) {
    return r.width >= 2 && r.height >= 2 &&
      r.top >= 0 && r.bottom <= window.innerHeight &&
      r.left >= 0 && r.right <= window.innerWidth;
  }

  /**
   * 目标不在视口里就先滚进来再量。
   * ⚠️ 这里曾经有个危险的写法：直接 clamp 到内容区边缘。
   * 结果就是"目标在下面、点被夹到底边"，落在隔壁那一行上——
   * 页面看到的是"考生选错了"，而我们还以为点成了。
   * 现在宁可不点：滚动后仍不在视口里就返回 false，让上层记失败。
   */
  async function guiClick(el) {
    if (!el) return false;
    if (!(await ensureNative())) return false;
    let r = el.getBoundingClientRect();
    if (!inViewport(r)) {
      try { el.scrollIntoView({ block: 'center', inline: 'center' }); } catch (e) { try { el.scrollIntoView(); } catch (e2) { /* ignore */ } }
      await sleep(140);
      r = el.getBoundingClientRect();
      if (!inViewport(r)) return false;
    }
    const jx = r.width > 26 ? (Math.random() - 0.5) * r.width * 0.5 : 0;
    const jy = r.height > 18 ? (Math.random() - 0.5) * r.height * 0.45 : 0;
    const raw = rectToScreen(r, jx, jy);
    const pt = clampToContent(raw);
    // 夹紧动作超过 8px 说明目标其实在内容区外，这时候宁可放弃
    if (Math.abs(pt.x - raw.x) > 8 || Math.abs(pt.y - raw.y) > 8) return false;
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
    const raw = rectToScreen(r, (nx - 0.5) * r.width, (ny - 0.5) * r.height);
    const pt = clampToContent(raw);
    if (Math.abs(pt.x - raw.x) > 8 || Math.abs(pt.y - raw.y) > 8) return false;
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
      autoPace: ['human', 'fast', 'off'].includes(s.autoPace) ? s.autoPace : 'human',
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
      '节奏：' + (state.paceRange ? '自定义 ' + state.paceRange.join('~') + 's' : paceLabel()) +
        ((isFastPace() && !state.paceRange) ? '' : '，累计思考 ' + Math.round((s.thinkMs || 0) / 1000) + 's（均 ' +
          (state.solved ? Math.round((s.thinkMs || 0) / 1000 / state.solved) : 0) + 's/题）'),
      'GUI 兜底：' + (state.nativeDown
        ? '可用 ' + (state.scale ? state.scale.toFixed(2) : '1.00') + 'x'
        : '不可用（' + (state.nativeError || '这次没触发，未探测') + '）'),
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
    state.stats = { detected: 0, visible: 0, hiddenQ: 0, batch: 0, miss: 0, parseFail: 0, applyFail: 0, escalated: 0, textQ: 0, clicked: 0, skippedScreen: 0, thinkMs: 0 };
    state.paceRange = null;
    state.lastSig = '';
    state.runIds = new Set();
    state.nativeError = '';
    state.nativeDown = false;

    await readPrefs();
    if (o.blurStop != null) state.prefs.autoBlurStop = o.blurStop === true;
    if (Array.isArray(o.pace)) state.paceRange = o.pace.map(Number).filter((x) => isFinite(x) && x >= 0).slice(0, 2);
    else if (typeof o.pace === 'string' && ['human', 'fast', 'off'].includes(o.pace)) state.prefs.autoPace = o.pace;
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

        if (state.prefs.autoPace === 'human') await sleepPausable(rnd(500, 1800));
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
        await sleep(isFastPace() ? 60 : 320);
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
    collectTextQuestions,
    collectTextFieldNodes,
    splitAnswer,
    readField,
    writeDoc,
    dwell,
    sleepPausable,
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

  /* ---------- 富文本编辑器内嵌 frame：父页面发 postMessage，这里负责落地 ---------- */
  try {
    window.addEventListener('message', (ev) => {
      const d = ev.data;
      if (!d || d.type !== 'AI_SOUTI_FILL') return;
      if (ev.source !== window.parent) return;
      const editable = document.designMode === 'on' || (document.body && document.body.isContentEditable === true);
      if (!editable) return;
      let ok = 0;
      try { ok = writeDoc(document, String(d.text || '')) ? 1 : 0; } catch (e) { ok = 0; }
      try { ev.source.postMessage({ type: 'AI_SOUTI_FILL_ACK', id: d.id, ok }, '*'); } catch (e) { /* ignore */ }
    });
  } catch (e) { /* 非扩展环境 */ }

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
