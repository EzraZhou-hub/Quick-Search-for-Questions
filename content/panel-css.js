/* AI 搜题助手 · 面板样式（注入到 Shadow DOM，完全与页面样式隔离）
 * 尺寸按「紧凑浮窗」设计：默认 332 × min(58vh, 470px)，尽量少遮挡页面。
 * 想再调大小，直接改 .panel 的 width / height 即可。 */
(function () {
  if (window.AISOUTI_CSS) return;

  window.AISOUTI_CSS = `
* { box-sizing: border-box; }
[hidden] { display: none !important; }

.root {
  --bg: #ffffff;
  --bg-soft: #f5f8fd;
  --fg: #0f172a;
  --fg-2: #334155;
  --muted: #7b8aa0;
  --line: #e7ecf5;
  --accent: #2f6bff;
  --accent-2: #7c3aed;
  --accent-soft: #f1f5ff;
  --shadow: 0 18px 46px rgba(15, 23, 42, .2), 0 2px 8px rgba(15, 23, 42, .06);
  --bar: linear-gradient(180deg, rgba(246, 249, 254, .95), rgba(255, 255, 255, 0));
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif;
  font-size: 13.5px;
  line-height: 1.6;
  color: var(--fg);
  -webkit-font-smoothing: antialiased;
}

@media (prefers-color-scheme: dark) {
  .root {
    --bg: #0e1726;
    --bg-soft: #0a1220;
    --fg: #e8eef8;
    --fg-2: #c3cede;
    --muted: #8b9bb4;
    --line: #1e2c42;
    --accent: #5b8cff;
    --accent-2: #a07bff;
    --accent-soft: #14213a;
    --shadow: 0 18px 46px rgba(0, 0, 0, .55), 0 0 0 1px rgba(255, 255, 255, .06);
    --bar: linear-gradient(180deg, rgba(255, 255, 255, .055), rgba(255, 255, 255, 0));
  }
}

/* ---------------- 面板 ---------------- */
.panel {
  position: fixed;
  right: 14px;
  top: 64px;
  width: 332px;
  max-width: calc(100vw - 24px);
  height: min(58vh, 470px);
  display: flex;
  flex-direction: column;
  background: var(--bg);
  border: 1px solid rgba(15, 23, 42, .07);
  border-radius: 13px;
  box-shadow: var(--shadow);
  overflow: hidden;
  pointer-events: auto;
  animation: ai-pop .18s ease;
}
@keyframes ai-pop {
  from { opacity: 0; transform: translateY(8px) scale(.995); }
  to { opacity: 1; transform: none; }
}
.panel.min { height: auto; }
.panel.min .body,
.panel.min .composer,
.panel.min .status { display: none; }

.bar {
  display: flex;
  align-items: center;
  gap: 4px;
  flex: none;
  padding: 7px 6px 7px 10px;
  border-bottom: 1px solid var(--line);
  cursor: grab;
  user-select: none;
  background: var(--bar);
}
.bar:active { cursor: grabbing; }
.brand { display: flex; align-items: center; gap: 6px; margin-right: auto; min-width: 0; }
.logo {
  width: 22px; height: 22px; flex: none;
  border-radius: 7px;
  background: linear-gradient(135deg, #3b82f6, #7c3aed);
  color: #fff; font-size: 9px; font-weight: 800; letter-spacing: .4px;
  display: grid; place-items: center;
  box-shadow: 0 2px 6px rgba(59, 130, 246, .38);
}
.title { font-size: 12.5px; font-weight: 650; letter-spacing: .2px; white-space: nowrap; }
.chip {
  font-size: 10px; color: var(--muted);
  background: var(--bg-soft); border: 1px solid var(--line);
  padding: 1px 6px; border-radius: 999px;
  max-width: 104px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.acts { display: flex; align-items: center; gap: 0; }
.btn-ico {
  width: 26px; height: 26px; border-radius: 7px; border: 0;
  background: transparent; color: var(--muted);
  display: grid; place-items: center; cursor: pointer;
  pointer-events: auto; transition: background .15s, color .15s;
}
.btn-ico:hover { background: var(--bg-soft); color: var(--fg); }
.btn-ico svg { display: block; }

/* ---------------- 内容区 ---------------- */
.body {
  flex: 1; min-height: 0;
  overflow-y: auto; overflow-x: hidden;
  padding: 10px 11px 4px;
  overscroll-behavior: contain;
}
.body::-webkit-scrollbar { width: 6px; }
.body::-webkit-scrollbar-thumb { background: rgba(120, 135, 155, .28); border-radius: 3px; }
.body::-webkit-scrollbar-track { background: transparent; }

.qcard {
  border: 1px solid rgba(47, 107, 255, .16);
  background: var(--accent-soft);
  border-radius: 10px;
  padding: 8px 9px;
  margin-bottom: 10px;
}
.qhead {
  font-size: 10px; color: var(--muted);
  letter-spacing: .4px; margin-bottom: 4px;
  display: flex; align-items: center; gap: 4px;
}
.qthumb {
  display: block; width: 100%; max-height: 104px;
  object-fit: contain; border-radius: 7px; background: #fff;
  border: 1px solid rgba(15, 23, 42, .05);
}
.qtext {
  font-size: 12px; color: var(--fg-2);
  max-height: 72px; overflow: auto; white-space: pre-wrap; word-break: break-word;
}

/* 追问轮次 */
.turn {
  padding-bottom: 10px;
  margin-bottom: 10px;
  border-bottom: 1px dashed var(--line);
}
.turn:last-child { border-bottom: 0; margin-bottom: 4px; padding-bottom: 0; }
.turn-q {
  display: flex; gap: 5px;
  font-size: 12px; color: var(--muted);
  background: var(--bg-soft);
  border-radius: 7px;
  padding: 5px 8px;
  margin-bottom: 6px;
  word-break: break-word;
}
.turn-q b { color: var(--accent); font-weight: 650; flex: none; }

/* ---------------- Markdown ---------------- */
.md { font-size: 13px; color: var(--fg); word-break: break-word; }
.md > :first-child { margin-top: 0; }
.md h1, .md h2, .md h3 {
  font-size: 13.5px; font-weight: 650;
  margin: 12px 0 6px;
  display: flex; align-items: center; gap: 5px;
  line-height: 1.35;
}
.md h1::before, .md h2::before, .md h3::before {
  content: ''; width: 3px; height: 12px; flex: none;
  border-radius: 2px;
  background: linear-gradient(180deg, var(--accent), var(--accent-2));
}
.md h4, .md h5, .md h6 { font-size: 12.5px; margin: 10px 0 5px; font-weight: 650; }
.md p { margin: 6px 0; }
.md ul, .md ol { margin: 6px 0; padding-left: 18px; }
.md li { margin: 2px 0; }
.md li > ul, .md li > ol { margin: 3px 0; }
.md strong { font-weight: 650; }
.md em { font-style: italic; }
.md del { color: var(--muted); }
.md code {
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 11.5px;
  background: var(--bg-soft);
  border: 1px solid var(--line);
  padding: 1px 4px; border-radius: 4px;
}
.md pre {
  background: var(--bg-soft); border: 1px solid var(--line);
  border-radius: 9px; padding: 8px 10px; margin: 8px 0;
  overflow-x: auto;
}
.md pre code { background: none; border: 0; padding: 0; font-size: 11.5px; line-height: 1.55; }
.md blockquote {
  margin: 8px 0; padding: 6px 9px;
  border-left: 3px solid var(--line);
  background: var(--bg-soft);
  border-radius: 0 7px 7px 0;
  color: var(--muted);
}
.md table { width: 100%; border-collapse: collapse; margin: 8px 0; font-size: 12px; display: block; overflow-x: auto; }
.md th, .md td { border: 1px solid var(--line); padding: 4px 6px; text-align: left; vertical-align: top; min-width: 42px; }
.md th { background: var(--bg-soft); font-weight: 600; }
.md a { color: var(--accent); text-decoration: none; }
.md a:hover { text-decoration: underline; }
.md hr { border: 0; border-top: 1px solid var(--line); margin: 12px 0; }
.md img { max-width: 100%; border-radius: 7px; }

.md math { font-size: 1.06em; }
.md math[display="block"] { display: block; margin: 8px 0; overflow-x: auto; overflow-y: hidden; }
.md .math-block { margin: 8px 0; overflow-x: auto; overflow-y: hidden; padding: 2px 0; }
.md .tex-boxed {
  border: 1.4px solid currentColor;
  border-radius: 4px;
  padding: 1px 6px;
  margin: 0 2px;
}
.tex-raw {
  font-family: ui-monospace, Consolas, monospace;
  font-size: 11.5px;
  color: var(--muted);
  background: var(--bg-soft);
  padding: 0 4px; border-radius: 4px;
}

.caret {
  display: inline-block; width: 7px; height: 14px;
  margin-left: 3px; border-radius: 2px;
  background: var(--accent); vertical-align: -2px;
  animation: ai-blink 1.05s steps(1) infinite;
}
@keyframes ai-blink { 50% { opacity: 0; } }

/* ---------------- 工具条 / 状态 ---------------- */
.tools { display: flex; flex-wrap: wrap; gap: 6px; margin: 4px 0 8px; }
.tbtn {
  display: inline-flex; align-items: center; gap: 4px;
  height: 26px; padding: 0 8px;
  border: 1px solid var(--line); border-radius: 7px;
  background: var(--bg); color: var(--fg-2);
  font-size: 11.5px; font-family: inherit; cursor: pointer;
  transition: background .15s, color .15s, border-color .15s;
}
.tbtn:hover { background: var(--bg-soft); color: var(--fg); border-color: rgba(47, 107, 255, .3); }
.tbtn svg { display: block; }

.status {
  flex: none;
  display: flex; align-items: center; justify-content: space-between; gap: 6px;
  padding: 0 11px 6px;
  font-size: 10.5px; color: var(--muted);
  min-height: 16px;
}
.status .dot { display: inline-block; width: 5px; height: 5px; border-radius: 50%; background: #22c55e; margin-right: 4px; vertical-align: 1px; }
.status .dot.busy { background: var(--accent); animation: ai-blink 1s steps(1) infinite; }
.status .dot.err { background: #ef4444; }
.status > span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.status > span:first-child { flex: 1; min-width: 0; }
.status > span:last-child { max-width: 45%; }

/* ---------------- 追问输入 ---------------- */
.composer {
  flex: none;
  display: flex; align-items: flex-end; gap: 6px;
  padding: 8px 10px 10px;
  border-top: 1px solid var(--line);
  background: var(--bg);
}
.composer textarea {
  flex: 1; resize: none;
  border: 1px solid var(--line); border-radius: 8px;
  padding: 6px 9px;
  font: inherit; font-size: 12.5px; line-height: 1.45;
  background: var(--bg-soft); color: var(--fg);
  max-height: 84px; outline: none;
  transition: border-color .15s, box-shadow .15s, background .15s;
}
.composer textarea::placeholder { color: var(--muted); }
.composer textarea:focus {
  border-color: rgba(47, 107, 255, .5);
  background: var(--bg);
  box-shadow: 0 0 0 3px rgba(47, 107, 255, .1);
}
.send {
  width: 30px; height: 30px; flex: none;
  border: 0; border-radius: 8px;
  background: linear-gradient(135deg, #3b82f6, #6366f1);
  color: #fff; display: grid; place-items: center; cursor: pointer;
  box-shadow: 0 3px 10px rgba(59, 130, 246, .32);
  transition: transform .12s, box-shadow .15s;
}
.send:hover { transform: translateY(-1px); box-shadow: 0 6px 16px rgba(59, 130, 246, .4); }
.send:disabled { opacity: .45; cursor: not-allowed; box-shadow: none; transform: none; }
.send.stop { background: linear-gradient(135deg, #ef4444, #f97316); box-shadow: 0 4px 12px rgba(239, 68, 68, .3); }

/* ---------------- 空态 / 骨架 / 错误 ---------------- */
.empty { padding: 12px 4px 14px; color: var(--muted); font-size: 12px; text-align: center; }
.empty .big { font-size: 13px; color: var(--fg-2); font-weight: 600; margin-bottom: 6px; }
.empty .row { margin: 4px 0; }
.kbd {
  display: inline-block;
  font-family: ui-monospace, Consolas, monospace; font-size: 10.5px;
  padding: 1px 5px; margin: 0 2px;
  border: 1px solid var(--line); border-bottom-width: 2px;
  border-radius: 5px; background: var(--bg-soft); color: var(--fg-2);
}
.skel {
  height: 11px; border-radius: 6px; margin: 10px 0;
  background: linear-gradient(90deg, rgba(120, 135, 155, .1), rgba(120, 135, 155, .22), rgba(120, 135, 155, .1));
  background-size: 200% 100%;
  animation: ai-shimmer 1.2s linear infinite;
}
.skel.w60 { width: 60%; }
.skel.w85 { width: 85%; }
@keyframes ai-shimmer { from { background-position: 200% 0; } to { background-position: -200% 0; } }

.err {
  border: 1px solid rgba(239, 68, 68, .25);
  background: rgba(239, 68, 68, .06);
  border-radius: 10px; padding: 10px;
  font-size: 12.5px;
}
.err-t { font-weight: 650; color: #dc2626; margin-bottom: 4px; display: flex; align-items: center; gap: 5px; }
.err-m { color: var(--fg-2); font-size: 12px; word-break: break-word; }
.err .tbtn { margin-top: 8px; }

/* ---------------- 历史抽屉 ---------------- */
.drawer {
  position: absolute; inset: 0;
  z-index: 6;
  display: flex; flex-direction: column;
  background: var(--bg);
  opacity: 0; transform: translateY(10px);
  pointer-events: none;
  transition: opacity .18s ease, transform .18s ease;
}
.drawer.open { opacity: 1; transform: none; pointer-events: auto; }
.drawer-head {
  display: flex; align-items: center; justify-content: space-between;
  padding: 10px 9px 10px 11px;
  border-bottom: 1px solid var(--line);
  font-size: 12.5px; font-weight: 650; flex: none;
}
.drawer-head .acts { gap: 4px; }
.hlist { flex: 1; overflow-y: auto; padding: 6px; }
.hitem {
  padding: 8px 9px;
  margin-bottom: 5px;
  border-radius: 9px;
  border: 1px solid var(--line);
  background: var(--bg);
  cursor: pointer;
  transition: background .15s, border-color .15s;
}
.hitem:hover { background: var(--bg-soft); border-color: rgba(47, 107, 255, .3); }
.hitem .ht {
  font-size: 12px; color: var(--fg); line-height: 1.5;
  display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden;
}
.hitem .hd { font-size: 10px; color: var(--muted); margin-top: 2px; }
.hitem .hthumb { width: 100%; max-height: 60px; object-fit: cover; border-radius: 6px; margin-bottom: 4px; }

/* ---------------- Toast ---------------- */
.toast {
  position: fixed; left: 50%; bottom: 26px;
  transform: translateX(-50%) translateY(6px);
  max-width: min(320px, calc(100vw - 32px));
  background: rgba(15, 23, 42, .93);
  color: #fff; font-size: 12px; line-height: 1.5;
  padding: 7px 12px; border-radius: 999px;
  opacity: 0; pointer-events: none;
  transition: opacity .2s, transform .2s;
  z-index: 2147483647; text-align: center;
  box-shadow: 0 10px 30px rgba(15, 23, 42, .3);
}
.toast.show { opacity: 1; transform: translateX(-50%); }

/* ---------------- 框选层 ---------------- */
.sel {
  position: fixed; inset: 0;
  z-index: 2147483646;
  cursor: crosshair;
  pointer-events: auto;
  background: rgba(8, 15, 30, .12);
}
.sel-tip {
  position: fixed; top: 18px; left: 50%; transform: translateX(-50%);
  display: flex; align-items: center; gap: 7px;
  background: rgba(15, 23, 42, .92); color: #fff;
  font-size: 12.5px; padding: 7px 14px; border-radius: 999px;
  box-shadow: 0 10px 30px rgba(0, 0, 0, .3);
  white-space: nowrap;
}
.sel-tip .kbd { background: rgba(255, 255, 255, .16); border-color: rgba(255, 255, 255, .22); color: #fff; }
.sel-box {
  position: fixed;
  border: 2px solid #3b82f6;
  border-radius: 6px;
  box-shadow: 0 0 0 100vmax rgba(8, 15, 30, .46);
  pointer-events: none;
  display: none;
}
.sel-size {
  position: fixed;
  background: #3b82f6; color: #fff;
  font-size: 10.5px; padding: 2px 6px; border-radius: 5px;
  pointer-events: none; display: none;
  font-family: ui-monospace, Consolas, monospace;
}

/* ---------------- 划词气泡 ---------------- */
.bubble {
  position: fixed;
  display: flex; align-items: center; gap: 5px;
  height: 30px; padding: 0 11px 0 7px;
  border: 0; border-radius: 999px;
  background: #101826; color: #fff;
  font-size: 12px; font-family: inherit;
  box-shadow: 0 8px 22px rgba(15, 23, 42, .35);
  cursor: pointer; pointer-events: auto;
  z-index: 2147483645;
  transition: transform .12s, background .15s;
}
.bubble:hover { transform: translateY(-1px); background: #1b2740; }
.bubble .b-logo {
  width: 17px; height: 17px; border-radius: 5px;
  background: linear-gradient(135deg, #3b82f6, #7c3aed);
  display: grid; place-items: center;
  font-size: 7.5px; font-weight: 800; letter-spacing: .3px;
}
`;
})();
