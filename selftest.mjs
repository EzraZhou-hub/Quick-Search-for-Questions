// selftest.mjs — 在真实 Chrome 里新建临时标签验证「零切屏」全链路
import fs from 'node:fs';
import { Cdp, PORT } from './tools/cdp.mjs';

const j = async (p) => (await fetch('http://127.0.0.1:' + PORT + p)).json();
const ver = await j('/json/version');
const b = await Cdp.open(ver.webSocketDebuggerUrl);
const mockUrl = 'file:///' + process.cwd().replace(/\\/g, '/') + '/mock/exam.html';
const { targetId } = await b.send('Target.createTarget', { url: mockUrl });
b.close();
await new Promise(r => setTimeout(r, 2000));

const list = await j('/json/list');
const t = list.find(x => x.id === targetId);
if (!t) { console.log('target failed'); process.exit(1); }
const c = await Cdp.open(t.webSocketDebuggerUrl);
await c.harden();

const page = (f) => fs.readFileSync(new URL('./tools/page/' + f, import.meta.url), 'utf8');
const info = await c.eval(page('read.js'));
console.log('题目块前 200 字:', (info.text || '').slice(0, 200).replace(/\n/g, ' | '));
console.log('控件数:', info.controls.length);
console.log('控件摘要:', JSON.stringify(info.controls.map(x => ({ i: x.i, type: x.type, v: x.value, label: x.label.slice(0, 22) }))));

const ops = [
  { index: 1, type: 'radio' },   // q1 B
  { index: 6, type: 'radio' },   // q2 C
  { index: 8, type: 'check' },   // q3 A
  { index: 10, type: 'check' },  // q3 C
  { index: 13, type: 'text', value: '递归查询由本地DNS服务器替客户端逐级询问并返回最终结果；迭代查询则由服务器返回下一级服务器地址，由客户端自行继续查询。' },
  { index: 16, type: 'radio' }   // q5 B
];
await c.eval('globalThis.__OPS__=' + JSON.stringify(ops));
console.log('写入结果:', JSON.stringify(await c.eval(page('apply.js'))));

await new Promise(r => setTimeout(r, 1200));
const after = await c.eval('({hidden:document.hidden,vis:document.visibilityState,focus:document.hasFocus(),ev:window.__ev,detectorText:document.getElementById("detector").textContent})');
console.log('探测器状态:', JSON.stringify(after));

await c.shot('selftest.png');
c.close();
await fetch('http://127.0.0.1:' + PORT + '/json/close/' + targetId).catch(() => {});
console.log('selftest.png 已生成，临时标签已关闭');
