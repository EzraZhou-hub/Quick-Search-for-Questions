(async () => {
  const ops = globalThis.__OPS__ || [];
  const ctrls = [...document.querySelectorAll('input,textarea,select,[contenteditable=true]')].filter(e => e.type !== 'hidden');
  const fire = (el) => { el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); };
  const setNative = (el, val) => {
    const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype
      : el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
    const d = Object.getOwnPropertyDescriptor(proto, 'value');
    if (d && d.set) d.set.call(el, val); else el.value = val;
  };
  const log = [];
  for (const op of ops) {
    const el = ctrls[op.index];
    if (!el) { log.push({ op: op, ok: false, why: 'no control' }); continue; }
    if (op.type === 'radio' || op.type === 'check') {
      if (el.checked) { log.push({ op: op, ok: true, why: 'already-checked' }); continue; }
      el.click();
      log.push({ op: op, ok: el.checked, why: 'clicked' });
    } else if (op.type === 'text') {
      if (el.isContentEditable) { el.focus({ preventScroll: true }); el.textContent = op.value; }
      else { el.focus({ preventScroll: true }); setNative(el, op.value); }
      fire(el); el.blur();
      log.push({ op: op, ok: (el.value == null ? el.textContent : el.value) === op.value, got: (el.value == null ? el.textContent : el.value || '').slice(0, 60) });
    } else if (op.type === 'select') {
      setNative(el, op.value); fire(el);
      log.push({ op: op, ok: el.value === op.value, got: el.value });
    } else if (op.type === 'blur') {
      el.blur(); log.push({ op: op, ok: true });
    }
  }
  return log;
})()