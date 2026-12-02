(() => {
  const out = { url: location.href, title: document.title, detector: null, controls: [], text: '' };
  const norm = (e, n) => (e ? (e.innerText || e.textContent || '').split(/\s+/).join(' ').trim().slice(0, n) : '');
  out.text = (document.body.innerText || '').replace(/\n{3,}/g, '\n\n').slice(0, 8000);
  const ctrls = [...document.querySelectorAll('input,textarea,select,[contenteditable=true]')].filter(e => e.type !== 'hidden');
  ctrls.forEach((el, i) => {
    let own = '';
    if (el.id) { const l = document.querySelector('label[for="' + CSS.escape(el.id) + '"]'); if (l) own = norm(l, 120); }
    if (!own) { const l = el.closest('label'); if (l) own = norm(l, 120); }
    if (!own) own = norm(el.parentElement, 120);
    let blk = '', p = el;
    for (let k = 0; k < 4 && p; k++) { p = p.parentElement; if (p) { const t = norm(p, 300); if (t.length > own.length + 5) { blk = t; break; } } }
    const r = el.getBoundingClientRect();
    out.controls.push({ i: i, tag: el.tagName.toLowerCase(), type: el.type || (el.isContentEditable ? 'contenteditable' : ''),
      name: el.name || '', value: el.value == null ? '' : el.value, checked: !!el.checked,
      label: own, block: blk, visible: r.width > 0 && r.height > 0, disabled: !!el.disabled });
  });
  out.detector = { hidden: document.hidden, visibilityState: document.visibilityState,
    hasFocus: document.hasFocus(), active: document.activeElement ? document.activeElement.tagName : null,
    counters: window.__ev || null };
  return out;
})()