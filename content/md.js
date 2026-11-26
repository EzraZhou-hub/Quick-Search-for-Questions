/* AI 搜题助手 · 轻量 Markdown + LaTeX(MathML) 渲染器
 * 零依赖、零 CDN：先把 HTML 全部转义，再生成受控标签，因此模型输出里的
 * <img onerror=...> 之类内容只会变成纯文本，不存在注入风险。
 * 公式通过 Chrome 内置的 MathML Core（Chrome 109+）渲染，无需外部字体。
 */
(function () {
  'use strict';
  if (window.AISoutiMD) return;

  const ESC_MAP = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  function esc(s) {
    return String(s).replace(/[&<>"']/g, (c) => ESC_MAP[c]);
  }

  /* ============================ LaTeX → MathML ============================ */

  const GREEK = {
    alpha: 'α', beta: 'β', gamma: 'γ', delta: 'δ', epsilon: 'ϵ', varepsilon: 'ε',
    zeta: 'ζ', eta: 'η', theta: 'θ', vartheta: 'ϑ', iota: 'ι', kappa: 'κ',
    lambda: 'λ', mu: 'μ', nu: 'ν', xi: 'ξ', omicron: 'ο', pi: 'π', varpi: 'ϖ',
    rho: 'ρ', varrho: 'ϱ', sigma: 'σ', varsigma: 'ς', tau: 'τ', upsilon: 'υ',
    phi: 'ϕ', varphi: 'φ', chi: 'χ', psi: 'ψ', omega: 'ω',
    Gamma: 'Γ', Delta: 'Δ', Theta: 'Θ', Lambda: 'Λ', Xi: 'Ξ', Pi: 'Π',
    Sigma: 'Σ', Upsilon: 'Υ', Phi: 'Φ', Psi: 'Ψ', Omega: 'Ω'
  };

  const BIG_OPS = {
    sum: '∑', prod: '∏', coprod: '∐', int: '∫', iint: '∬', iiint: '∭',
    oint: '∮', bigcup: '⋃', bigcap: '⋂', bigoplus: '⨁', bigotimes: '⨂'
  };

  const FUNCS = {
    sin: 'sin', cos: 'cos', tan: 'tan', cot: 'cot', sec: 'sec', csc: 'csc',
    arcsin: 'arcsin', arccos: 'arccos', arctan: 'arctan', sinh: 'sinh',
    cosh: 'cosh', tanh: 'tanh', log: 'log', ln: 'ln', lg: 'lg', exp: 'exp',
    lim: 'lim', max: 'max', min: 'min', sup: 'sup', inf: 'inf', det: 'det',
    dim: 'dim', gcd: 'gcd', mod: 'mod', arg: 'arg', deg: 'deg'
  };

  const OPS = {
    pm: '±', mp: '∓', times: '×', div: '÷', cdot: '⋅', ast: '∗', star: '⋆',
    circ: '∘', bullet: '∙', le: '≤', leq: '≤', ge: '≥', geq: '≥', ne: '≠',
    neq: '≠', approx: '≈', equiv: '≡', sim: '∼', simeq: '≃', cong: '≅',
    propto: '∝', ll: '≪', gg: '≫', infty: '∞', partial: '∂', nabla: '∇',
    to: '→', rightarrow: '→', leftarrow: '←', Rightarrow: '⇒', Leftarrow: '⇐',
    leftrightarrow: '↔', Leftrightarrow: '⇔', mapsto: '↦', implies: '⟹',
    iff: '⟺', uparrow: '↑', downarrow: '↓', in: '∈', notin: '∉', ni: '∋',
    subset: '⊂', subseteq: '⊆', supset: '⊃', supseteq: '⊇', cup: '∪',
    cap: '∩', emptyset: '∅', varnothing: '∅', setminus: '∖', forall: '∀',
    exists: '∃', neg: '¬', lnot: '¬', land: '∧', wedge: '∧', lor: '∨',
    vee: '∨', oplus: '⊕', otimes: '⊗', angle: '∠', perp: '⊥', parallel: '∥',
    triangle: '△', square: '□', degree: '°', prime: '′', ldots: '…',
    cdots: '⋯', dots: '…', vdots: '⋮', ddots: '⋱', therefore: '∴',
    because: '∵', hbar: 'ℏ', ell: 'ℓ', Re: 'ℜ', Im: 'ℑ', aleph: 'ℵ'
  };

  const DELIMS = {
    '(': '(', ')': ')', '[': '[', ']': ']', '|': '|', '/': '/', '.': '',
    '{': '{', '}': '}', '\\{': '{', '\\}': '}', '\\|': '‖',
    lvert: '|', rvert: '|', lVert: '‖', rVert: '‖', vert: '|', Vert: '‖',
    langle: '⟨', rangle: '⟩', lfloor: '⌊', rfloor: '⌋', lceil: '⌈', rceil: '⌉'
  };

  const ACCENTS = {
    vec: '→', hat: '^', widehat: '^', bar: '¯', tilde: '~', widetilde: '~',
    dot: '˙', ddot: '¨', check: 'ˇ', breve: '˘', acute: '´', grave: '`'
  };

  function splitTop(str, sep) {
    const out = [];
    let depth = 0;
    let cur = '';
    let i = 0;
    while (i < str.length) {
      if (str[i] === '\\' && str[i + 1] === '{') {
        cur += '\\{';
        i += 2;
        continue;
      }
      if (str[i] === '\\' && str[i + 1] === '}') {
        cur += '\\}';
        i += 2;
        continue;
      }
      if (depth === 0 && str.startsWith(sep, i)) {
        out.push(cur);
        cur = '';
        i += sep.length;
        continue;
      }
      if (str[i] === '{') depth++;
      else if (str[i] === '}') depth = Math.max(0, depth - 1);
      cur += str[i];
      i++;
    }
    out.push(cur);
    return out;
  }

  function applyVariant(html, variant) {
    if (!variant || variant === 'italic') return html;
    return html.replace(/<mi>/g, '<mi mathvariant="' + variant + '">')
      .replace(/<mn>/g, '<mn mathvariant="' + variant + '">');
  }

  class TexParser {
    constructor(src) {
      this.s = String(src || '');
      this.i = 0;
    }

    skipSpace() {
      while (this.i < this.s.length && /\s/.test(this.s[this.i])) this.i++;
    }

    readBraced() {
      // 调用时 this.s[this.i] === '{'
      let depth = 0;
      const start = this.i + 1;
      while (this.i < this.s.length) {
        const c = this.s[this.i];
        if (c === '\\') {
          this.i += 2;
          continue;
        }
        if (c === '{') depth++;
        else if (c === '}') {
          depth--;
          if (depth === 0) {
            const body = this.s.slice(start, this.i);
            this.i++;
            return body;
          }
        }
        this.i++;
      }
      throw new Error('unbalanced braces');
    }

    readRawArg() {
      this.skipSpace();
      if (this.s[this.i] === '{') return this.readBraced();
      if (this.i >= this.s.length) return '';
      const c = this.s[this.i++];
      return c;
    }

    readArg() {
      this.skipSpace();
      if (this.i >= this.s.length) return '';
      if (this.s[this.i] === '{') return this.renderRaw(this.readBraced());
      return this.parseAtom();
    }

    readDelimiter() {
      this.skipSpace();
      if (this.i >= this.s.length) return '';
      if (this.s[this.i] === '\\') {
        const m = /^\\([A-Za-z]+|.)/.exec(this.s.slice(this.i));
        if (m) {
          this.i += m[0].length;
          const key = m[1];
          if (Object.prototype.hasOwnProperty.call(DELIMS, key)) return DELIMS[key];
          if (key === '{') return '{';
          if (key === '}') return '}';
          if (key === '|') return '‖';
          return key;
        }
      }
      const ch = this.s[this.i++];
      if (ch === '.' || ch === ' ') return '';
      return ch;
    }

    readUntilRight() {
      const start = this.i;
      let depth = 0;
      while (this.i < this.s.length) {
        if (this.s.startsWith('\\left', this.i) && !/[A-Za-z]/.test(this.s[this.i + 5] || '')) {
          depth++;
          this.i += 5;
          continue;
        }
        if (this.s.startsWith('\\right', this.i) && !/[A-Za-z]/.test(this.s[this.i + 6] || '')) {
          if (depth === 0) {
            const body = this.s.slice(start, this.i);
            this.i += 6;
            return body;
          }
          depth--;
          this.i += 6;
          continue;
        }
        this.i++;
      }
      throw new Error('unclosed \\left');
    }

    readEnvBody(env) {
      const open = '\\begin{' + env + '}';
      const close = '\\end{' + env + '}';
      const start = this.i;
      let depth = 1;
      while (this.i < this.s.length) {
        if (this.s.startsWith(close, this.i)) {
          depth--;
          if (depth === 0) {
            const body = this.s.slice(start, this.i);
            this.i += close.length;
            return body;
          }
          this.i += close.length;
          continue;
        }
        if (this.s.startsWith(open, this.i)) {
          depth++;
          this.i += open.length;
          continue;
        }
        this.i++;
      }
      throw new Error('unclosed environment');
    }

    renderRaw(raw) {
      return new TexParser(raw).parseRow(null);
    }

    parseRow(stopChar) {
      let out = '';
      let guard = 0;
      while (this.i < this.s.length) {
        if (++guard > 20000) throw new Error('formula too long');
        this.skipSpace();
        if (this.i >= this.s.length) break;
        const c = this.s[this.i];
        if (stopChar && c === stopChar) break;
        if (c === '}' && !stopChar) break;
        if (c === '\\' && this.s[this.i + 1] === '\\') {
          this.i += 2;
          out += '<mspace linebreak="newline"/>';
          continue;
        }
        if (c === '^' || c === '_') {
          this.i++;
          continue;
        }
        const node = this.parseAtom();
        if (!node) continue;

        let sub = '';
        let sup = '';
        while (true) {
          this.skipSpace();
          const ch = this.s[this.i];
          if (ch === '^') {
            this.i++;
            sup = this.readArg();
          } else if (ch === '_') {
            this.i++;
            sub = this.readArg();
          } else {
            break;
          }
        }

        if (sub && sup) {
          const tag = /largeop="true"|movablelimits="true"/.test(node) ? 'munderover' : 'msubsup';
          out += '<' + tag + '>' + node + sub + sup + '</' + tag + '>';
        } else if (sup) {
          out += '<msup>' + node + sup + '</msup>';
        } else if (sub) {
          out += /largeop="true"|movablelimits="true"/.test(node)
            ? '<munder>' + node + sub + '</munder>'
            : '<msub>' + node + sub + '</msub>';
        } else {
          out += node;
        }
      }
      return out;
    }

    parseAtom() {
      this.skipSpace();
      if (this.i >= this.s.length) return '';
      const c = this.s[this.i];

      if (c === '{') return this.renderRaw(this.readBraced());
      if (c === '}' || c === '&') {
        this.i++;
        return '';
      }
      if (c === '\\') return this.parseCommand();

      if (/[0-9]/.test(c)) {
        const m = /^[0-9]+(?:\.[0-9]+)?/.exec(this.s.slice(this.i));
        this.i += m[0].length;
        return '<mn>' + m[0] + '</mn>';
      }

      const m2 = /^[A-Za-z]+/.exec(this.s.slice(this.i));
      if (m2) {
        this.i += m2[0].length;
        return '<mi>' + m2[0] + '</mi>';
      }

      this.i++;
      if (c === '-') return '<mo>−</mo>';
      if (c === '*') return '<mo>∗</mo>';
      if (c === "'") return '<mo>′</mo>';
      if (c === '~') return '<mspace width="0.25em"/>';
      if ('+-=<>()[]|/,;:!?.%'.indexOf(c) >= 0) return '<mo>' + esc(c) + '</mo>';
      return '<mtext>' + esc(c) + '</mtext>';
    }

    parseCommand() {
      this.i++; // 吃掉反斜杠
      if (this.i >= this.s.length) return '';

      const m = /^[A-Za-z]+/.exec(this.s.slice(this.i));
      if (!m) {
        const ch = this.s[this.i++];
        if (ch === ' ') return '<mspace width="0.28em"/>';
        if (ch === ',') return '<mspace width="0.17em"/>';
        if (ch === ';') return '<mspace width="0.28em"/>';
        if (ch === ':') return '<mspace width="0.22em"/>';
        if (ch === '!') return '<mspace width="-0.17em"/>';
        if (ch === '{' || ch === '}') return '<mo stretchy="false">' + ch + '</mo>';
        if ('$%&#_'.indexOf(ch) >= 0) return '<mo>' + esc(ch) + '</mo>';
        return '<mo>' + esc(ch) + '</mo>';
      }

      const name = m[0];
      this.i += name.length;

      switch (name) {
        case 'frac':
        case 'dfrac':
        case 'tfrac':
        case 'cfrac': {
          const a = this.readArg();
          const b = this.readArg();
          return '<mfrac>' + a + b + '</mfrac>';
        }
        case 'binom': {
          const a = this.readArg();
          const b = this.readArg();
          return '<mrow><mo fence="true" stretchy="true">(</mo><mfrac linethickness="0">' +
            a + b + '</mfrac><mo fence="true" stretchy="true">)</mo></mrow>';
        }
        case 'boxed':
        case 'fbox':
          return '<mrow class="tex-boxed">' + this.readArg() + '</mrow>';
        case 'sqrt': {
          this.skipSpace();
          let idx = '';
          if (this.s[this.i] === '[') {
            const end = this.s.indexOf(']', this.i);
            if (end > this.i) {
              idx = this.renderRaw(this.s.slice(this.i + 1, end));
              this.i = end + 1;
            }
          }
          const body = this.readArg();
          return idx ? '<mroot>' + body + idx + '</mroot>' : '<msqrt>' + body + '</msqrt>';
        }
        case 'left': {
          const open = this.readDelimiter();
          const body = this.readUntilRight();
          const close = this.readDelimiter();
          return '<mrow><mo fence="true" stretchy="true">' + esc(open) + '</mo>' +
            this.renderRaw(body) +
            '<mo fence="true" stretchy="true">' + esc(close) + '</mo></mrow>';
        }
        case 'right':
          return '';
        case 'text':
        case 'mbox':
        case 'textrm':
        case 'textnormal':
        case 'hbox':
          return '<mtext>' + esc(this.readRawArg()) + '</mtext>';
        case 'mathrm':
        case 'mathbf':
        case 'mathit':
        case 'mathsf':
        case 'mathtt':
        case 'boldsymbol':
        case 'operatorname': {
          const inner = this.readArg();
          const variant = name === 'mathbf' || name === 'boldsymbol'
            ? 'bold'
            : name === 'mathit'
              ? 'italic'
              : 'normal';
          return applyVariant(inner, variant);
        }
        case 'overline':
          return '<mover accent="true">' + this.readArg() + '<mo stretchy="true">‾</mo></mover>';
        case 'underline':
          return '<munder accentunder="true">' + this.readArg() + '<mo stretchy="true">_</mo></munder>';
        case 'vec':
        case 'hat':
        case 'widehat':
        case 'bar':
        case 'tilde':
        case 'widetilde':
        case 'dot':
        case 'ddot':
        case 'check':
        case 'breve':
        case 'acute':
        case 'grave': {
          const body = this.readArg();
          const mark = ACCENTS[name] || '¯';
          return '<mover accent="true">' + body + '<mo stretchy="true">' + mark + '</mo></mover>';
        }
        case 'begin': {
          const env = this.readRawArg();
          const body = this.readEnvBody(env);
          return this.renderEnv(env, body);
        }
        case 'end':
          this.readRawArg();
          return '';
        case 'big':
        case 'Big':
        case 'bigg':
        case 'Bigg':
        case 'bigl':
        case 'Bigl':
        case 'bigr':
        case 'Bigr':
        case 'biggl':
        case 'Biggl':
        case 'biggr':
        case 'Biggr': {
          const d = this.readDelimiter();
          return '<mo fence="true" stretchy="false">' + esc(d) + '</mo>';
        }
        case 'limits':
        case 'nolimits':
        case 'displaystyle':
        case 'textstyle':
        case 'scriptstyle':
        case 'hline':
        case 'quad':
          return name === 'quad' ? '<mspace width="1em"/>' : '';
        case 'qquad':
          return '<mspace width="2em"/>';
        case 'not':
          return '<mo>≠</mo>';
        default:
          break;
      }

      if (Object.prototype.hasOwnProperty.call(BIG_OPS, name)) {
        const ch = BIG_OPS[name];
        const limits = name === 'sum' || name === 'prod' || name === 'coprod';
        return '<mo largeop="true" symmetric="true" movablelimits="' + (limits ? 'true' : 'false') +
          '">' + ch + '</mo>';
      }
      if (Object.prototype.hasOwnProperty.call(FUNCS, name)) {
        return '<mi mathvariant="normal">' + FUNCS[name] + '</mi>';
      }
      if (Object.prototype.hasOwnProperty.call(GREEK, name)) {
        return '<mi>' + GREEK[name] + '</mi>';
      }
      if (Object.prototype.hasOwnProperty.call(OPS, name)) {
        return '<mo>' + OPS[name] + '</mo>';
      }
      return '<mtext>' + esc('\\' + name) + '</mtext>';
    }

    renderEnv(env, body) {
      const rows = splitTop(body, '\\\\')
        .filter((row) => row.trim() !== '')
        .map((row) => {
          const cells = splitTop(row, '&');
          return '<mtr>' + cells.map((cell) => '<mtd>' + this.renderRaw(cell) + '</mtd>').join('') + '</mtr>';
        })
        .join('');

      const inner = env === 'cases' || env === 'aligned' || env === 'align' || env === 'align*'
        ? '<mtable columnalign="left left">' + rows + '</mtable>'
        : '<mtable columnalign="center">' + rows + '</mtable>';

      const wrap = (l, r) => '<mrow><mo fence="true" stretchy="true">' + l + '</mo>' +
        inner + '<mo fence="true" stretchy="true">' + r + '</mo></mrow>';

      if (env === 'pmatrix') return wrap('(', ')');
      if (env === 'bmatrix') return wrap('[', ']');
      if (env === 'vmatrix') return wrap('|', '|');
      if (env === 'Bmatrix') return wrap('{', '}');
      if (env === 'cases') return wrap('{', '');
      return inner;
    }
  }

  function renderTex(tex, display) {
    const src = String(tex == null ? '' : tex).trim();
    if (!src) return '';
    try {
      const body = new TexParser(src).parseRow(null);
      return '<math xmlns="http://www.w3.org/1998/Math/MathML" display="' +
        (display ? 'block' : 'inline') + '"><mrow>' + body + '</mrow></math>';
    } catch (e) {
      return '<span class="tex-raw">' + esc(src) + '</span>';
    }
  }

  /* ============================== Markdown ============================== */

  function inline(src) {
    const store = [];
    const stash = (html) => {
      store.push(html);
      return '\u0000' + (store.length - 1) + '\u0000';
    };

    let s = String(src == null ? '' : src);

    // 行内代码
    s = s.replace(/`([^`\n]+)`/g, (m, code) => stash('<code>' + esc(code) + '</code>'));

    // 公式
    s = s.replace(/\$\$([\s\S]+?)\$\$/g, (m, tex) => stash(renderTex(tex, false)));
    s = s.replace(/\\\[([\s\S]+?)\\\]/g, (m, tex) => stash(renderTex(tex, false)));
    s = s.replace(/\\\(([\s\S]+?)\\\)/g, (m, tex) => stash(renderTex(tex, false)));
    s = s.replace(/(^|[^\\$])\$([^$\n]+?)\$/g, (m, lead, tex) => {
      // 纯数字（如价格 $5、$1,200）不当公式，其余按行内公式处理
      if (/^[\d.,\s]+$/.test(tex)) return m;
      return lead + stash(renderTex(tex, false));
    });

    s = esc(s);

    // 链接（只允许安全协议）
    s = s.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (m, text, href) => {
      const url = href.replace(/&amp;/g, '&');
      if (!/^(https?:\/\/|mailto:|\/|#)/i.test(url)) return text;
      return '<a href="' + href + '" target="_blank" rel="noopener noreferrer">' + text + '</a>';
    });

    s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    s = s.replace(/__([^_]+)__/g, '<strong>$1</strong>');
    s = s.replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<em>$2</em>');
    s = s.replace(/~~([^~]+)~~/g, '<del>$1</del>');
    s = s.split('\n').join('<br>');

    s = s.replace(/\u0000(\d+)\u0000/g, (m, idx) => store[Number(idx)] || '');
    return s;
  }

  function splitRow(line) {
    let s = String(line).trim();
    if (s.startsWith('|')) s = s.slice(1);
    if (s.endsWith('|')) s = s.slice(0, -1);
    const cells = [];
    let cur = '';
    for (let i = 0; i < s.length; i++) {
      if (s[i] === '\\' && s[i + 1] === '|') {
        cur += '|';
        i++;
        continue;
      }
      if (s[i] === '|') {
        cells.push(cur);
        cur = '';
        continue;
      }
      cur += s[i];
    }
    cells.push(cur);
    return cells;
  }

  function isTableStart(lines, i) {
    if (i + 1 >= lines.length) return false;
    if (!lines[i].includes('|')) return false;
    const sep = lines[i + 1].trim();
    if (!sep.includes('-')) return false;
    return /^\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?$/.test(sep);
  }

  function isBlockStart(lines, i) {
    const line = lines[i];
    if (/^\s*$/.test(line)) return true;
    if (/^\s*```/.test(line)) return true;
    if (/^\s*\$\$\s*$/.test(line)) return true;
    if (/^\s*\\\[\s*$/.test(line)) return true;
    if (/^\s{0,3}#{1,6}\s+/.test(line)) return true;
    if (/^\s{0,3}([-*_])(\s*\1){2,}\s*$/.test(line)) return true;
    if (/^\s{0,3}>/.test(line)) return true;
    if (/^\s*([-*+]|\d+[.)])\s+/.test(line)) return true;
    if (isTableStart(lines, i)) return true;
    return false;
  }

  function parseList(lines, start) {
    const items = [];
    let i = start;
    let baseIndent = null;
    let ordered = false;

    while (i < lines.length) {
      const line = lines[i];

      if (/^\s*$/.test(line)) {
        let j = i + 1;
        while (j < lines.length && /^\s*$/.test(lines[j])) j++;
        const nm = j < lines.length ? /^(\s*)([-*+]|\d+[.)])\s+/.exec(lines[j]) : null;
        if (nm && baseIndent !== null && nm[1].length >= baseIndent) {
          i = j;
          continue;
        }
        break;
      }

      const m = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/.exec(line);
      if (m) {
        const indent = m[1].length;
        if (baseIndent === null) {
          baseIndent = indent;
          ordered = /^\d/.test(m[2]);
        }
        if (indent < baseIndent) break;
        if (indent > baseIndent) {
          const nested = parseList(lines, i);
          if (items.length) items[items.length - 1].children.push(nested.html);
          i = nested.next;
          continue;
        }
        if (/^\d/.test(m[2]) !== ordered) break;
        items.push({ text: m[3], children: [] });
        i++;
        continue;
      }

      if (items.length && line.search(/\S/) > (baseIndent || 0)) {
        items[items.length - 1].text += '\n' + line.trim();
        i++;
        continue;
      }
      break;
    }

    const tag = ordered ? 'ol' : 'ul';
    const html = '<' + tag + '>' + items.map((it) =>
      '<li>' + inline(it.text) + (it.children.length ? it.children.join('') : '') + '</li>'
    ).join('') + '</' + tag + '>';

    return { html, next: i };
  }

  function parseTable(lines, i) {
    const header = splitRow(lines[i]);
    const align = splitRow(lines[i + 1]).map((cell) => {
      const t = cell.trim();
      if (/^:-+:$/.test(t)) return 'center';
      if (/^-+:$/.test(t)) return 'right';
      if (/^:-+$/.test(t)) return 'left';
      return '';
    });

    let j = i + 2;
    const rows = [];
    while (j < lines.length && lines[j].includes('|') && !/^\s*$/.test(lines[j])) {
      rows.push(splitRow(lines[j]));
      j++;
    }

    const th = header.map((cell, k) =>
      '<th' + (align[k] ? ' style="text-align:' + align[k] + '"' : '') + '>' + inline(cell.trim()) + '</th>'
    ).join('');
    const tb = rows.map((row) =>
      '<tr>' + row.map((cell, k) =>
        '<td' + (align[k] ? ' style="text-align:' + align[k] + '"' : '') + '>' + inline(cell.trim()) + '</td>'
      ).join('') + '</tr>'
    ).join('');

    return { html: '<table><thead><tr>' + th + '</tr></thead><tbody>' + tb + '</tbody></table>', next: j };
  }

  function renderMarkdown(src) {
    const text = String(src == null ? '' : src).replace(/\r\n?/g, '\n');
    const lines = text.split('\n');
    const out = [];
    let i = 0;

    while (i < lines.length) {
      const line = lines[i];

      if (/^\s*$/.test(line)) {
        i++;
        continue;
      }

      // 围栏代码块
      let m = /^\s*```(.*)$/.exec(line);
      if (m) {
        const lang = m[1].trim();
        const buf = [];
        i++;
        while (i < lines.length && !/^\s*```/.test(lines[i])) {
          buf.push(lines[i]);
          i++;
        }
        i++;
        out.push(
          '<pre><code' + (lang ? ' data-lang="' + esc(lang) + '"' : '') + '>' +
          esc(buf.join('\n')) + '</code></pre>'
        );
        continue;
      }

      // 独立公式块
      if (/^\s*\$\$\s*$/.test(line) || /^\s*\\\[\s*$/.test(line)) {
        const isDollar = /^\s*\$\$/.test(line);
        const buf = [];
        i++;
        while (i < lines.length && !(isDollar ? /^\s*\$\$\s*$/.test(lines[i]) : /^\s*\\\]\s*$/.test(lines[i]))) {
          buf.push(lines[i]);
          i++;
        }
        i++;
        out.push('<div class="math-block">' + renderTex(buf.join('\n'), true) + '</div>');
        continue;
      }
      const inlineMathBlock = /^\s*\$\$(.+?)\$\$\s*$/.exec(line);
      if (inlineMathBlock) {
        out.push('<div class="math-block">' + renderTex(inlineMathBlock[1], true) + '</div>');
        i++;
        continue;
      }

      // 标题
      m = /^\s{0,3}(#{1,6})\s+(.*)$/.exec(line);
      if (m) {
        const level = m[1].length;
        out.push('<h' + level + '>' + inline(m[2].replace(/\s+#+\s*$/, '')) + '</h' + level + '>');
        i++;
        continue;
      }

      // 分割线
      if (/^\s{0,3}([-*_])(\s*\1){2,}\s*$/.test(line)) {
        out.push('<hr>');
        i++;
        continue;
      }

      // 引用
      if (/^\s{0,3}>/.test(line)) {
        const buf = [];
        while (i < lines.length && /^\s{0,3}>/.test(lines[i])) {
          buf.push(lines[i].replace(/^\s{0,3}>\s?/, ''));
          i++;
        }
        out.push('<blockquote>' + renderMarkdown(buf.join('\n')) + '</blockquote>');
        continue;
      }

      // 表格
      if (isTableStart(lines, i)) {
        const table = parseTable(lines, i);
        out.push(table.html);
        i = table.next;
        continue;
      }

      // 列表
      if (/^\s*([-*+]|\d+[.)])\s+/.test(line)) {
        const list = parseList(lines, i);
        out.push(list.html);
        i = list.next;
        continue;
      }

      // 段落
      const buf = [line];
      i++;
      while (i < lines.length && !isBlockStart(lines, i)) {
        buf.push(lines[i]);
        i++;
      }
      out.push('<p>' + inline(buf.join('\n')) + '</p>');
    }

    return out.join('\n');
  }

  window.AISoutiMD = { render: renderMarkdown, renderTex, escapeHtml: esc };
})();
