(() => {
  const n = globalThis.__NEEDLE__;
  const cands = [...document.querySelectorAll('button,a,[role=button],input[type=button],input[type=submit],li,span,div')]
    .filter(e => { const t = ((e.innerText || e.value || '') + '').trim(); return t && t.length <= 30 && t.indexOf(n) >= 0; });
  if (!cands.length) return { ok: false, why: 'not-found', needle: n };
  const el = cands[cands.length - 1];
  el.scrollIntoView({ block: 'center' });
  el.click();
  return { ok: true, text: ((el.innerText || el.value) + '').trim(), tag: el.tagName };
})()