// exam.mjs — 零切屏答题编排
import fs from 'node:fs';
import { connect } from './cdp.mjs';
const page = (f) => fs.readFileSync(new URL('./page/' + f, import.meta.url), 'utf8');

const cmd = process.argv[2];
const { cdp, target } = await connect(process.env.MATCH || '');
try {
  if (cmd === 'read' || cmd === 'dump') {
    const d = await cdp.eval(page('read.js'));
    console.log(JSON.stringify({ target: { url: target.url, title: target.title }, ...d }, null, 1));
    if (cmd === 'dump') { await cdp.shot('shot.png'); console.error('shot -> shot.png'); }
  } else if (cmd === 'apply') {
    const ops = JSON.parse(fs.readFileSync(process.argv[3], 'utf8'));
    await cdp.eval('globalThis.__OPS__=' + JSON.stringify(ops));
    console.log(JSON.stringify(await cdp.eval(page('apply.js')), null, 1));
  } else if (cmd === 'click') {
    await cdp.eval('globalThis.__NEEDLE__=' + JSON.stringify(process.argv[3]));
    console.log(JSON.stringify(await cdp.eval(page('click.js')), null, 1));
  } else if (cmd === 'shot') {
    console.log(await cdp.shot(process.argv[3] || 'shot.png'));
  } else if (cmd === 'status') {
    console.log(JSON.stringify(await cdp.eval('({hidden:document.hidden,vis:document.visibilityState,focus:document.hasFocus(),ev:window.__ev||null,title:document.title,url:location.href})'), null, 1));
  } else {
    console.log('read | dump | apply <ops.json> | click <text> | shot <file.png> | status');
  }
} finally { cdp.close(); }
