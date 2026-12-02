// examctl.mjs — 通过本地桥操作当前标签页（不切屏、不抢焦点）
import fs from 'node:fs';
const API = 'http://127.0.0.1:9445';
const page = (f) => fs.readFileSync(new URL('./page/' + f, import.meta.url), 'utf8');

async function call(method, params) {
  const r = await fetch(API + '/cmd', { method: 'POST', body: JSON.stringify({ method, params }) });
  const j = await r.json();
  if (!j.ok) throw new Error(j.error);
  return j.result;
}

const cmd = process.argv[2] || 'help';
try {
  if (cmd === 'health') {
    console.log(JSON.stringify(await (await fetch(API + '/health')).json()));
  } else if (cmd === 'tabs') {
    console.log(JSON.stringify(await call('tabs'), null, 1));
  } else if (cmd === 'attach') {
    console.log(JSON.stringify(await call('attach', { match: process.argv[3] || '' }), null, 1));
    await call('send', { cdpMethod: 'Emulation.setFocusEmulationEnabled', cdpParams: { enabled: true } }).catch(() => {});
    await call('send', { cdpMethod: 'Page.setWebLifecycleState', cdpParams: { state: 'active' } }).catch(() => {});
  } else if (cmd === 'detach') {
    console.log(JSON.stringify(await call('detach')));
  } else if (cmd === 'read' || cmd === 'dump') {
    const d = await call('eval', { expression: page('read.js') });
    console.log(JSON.stringify(d, null, 1));
    if (cmd === 'dump') {
      const s = await call('send', { cdpMethod: 'Page.captureScreenshot', cdpParams: { format: 'png' } });
      fs.writeFileSync('shot.png', Buffer.from(s.data, 'base64'));
      console.error('shot -> shot.png');
    }
  } else if (cmd === 'apply') {
    const ops = JSON.parse(fs.readFileSync(process.argv[3], 'utf8'));
    await call('eval', { expression: 'globalThis.__OPS__=' + JSON.stringify(ops) });
    console.log(JSON.stringify(await call('eval', { expression: page('apply.js') }), null, 1));
  } else if (cmd === 'click') {
    await call('eval', { expression: 'globalThis.__NEEDLE__=' + JSON.stringify(process.argv[3]) });
    console.log(JSON.stringify(await call('eval', { expression: page('click.js') }), null, 1));
  } else if (cmd === 'shot') {
    const s = await call('send', { cdpMethod: 'Page.captureScreenshot', cdpParams: { format: 'png' } });
    fs.writeFileSync(process.argv[3] || 'shot.png', Buffer.from(s.data, 'base64'));
    console.log(process.argv[3] || 'shot.png');
  } else if (cmd === 'status') {
    console.log(JSON.stringify(await call('eval', { expression: '({hidden:document.hidden,vis:document.visibilityState,focus:document.hasFocus(),ev:window.__ev||null,title:document.title,url:location.href})' }), null, 1));
  } else {
    console.log('health | tabs | attach [match] | detach | read | dump | apply <ops.json> | click <text> | shot [file] | status');
  }
} catch (e) { console.error('ERR: ' + e.message); process.exit(1); }
