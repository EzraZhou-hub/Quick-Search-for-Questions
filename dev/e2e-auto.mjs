// dev/e2e-auto.mjs — 自动答题 v3 的回归套件
// 用法：node dev/e2e-auto.mjs
// 不需要 playwright：自己拉 Chrome（headless），用 CDP 读 window.__result。
import { runPage } from './cdp-run.mjs';

const BASE = 'file:///D:/zhou/Desktop/zhuyao/11/dev/';
const CASES = [
  {
    file: 'auto-selftest.html',
    name: 'basic',
    want: (x) => x.rows.length === 5 && x.run.solved === 5 && x.run.failed.length === 0 &&
      x.checked.join(',') === 'q1=B,q3=A,q3=C,q5=A' && x.picked.join(',') === 'C' && x.ta === '180'
  },
  {
    file: 'auto-selftest2.html',
    name: 'hostile',
    want: (x) => x.rows.length === 4 && x.run.solved === 4 &&
      x.picked.join(',') === 'C. 1000,B. 海豚' && (x.aria || []).length === 1 && x.ta === '12'
  },
  {
    file: 'noise-exam.html',
    name: 'noise',
    want: (x) => x.rows.length === 4 && x.run.solved === 4 &&
      x.rows.every((q) => !/第\s*\d+\s*题|共\s*50\s*题|1分|上一题|答题卡/.test(q.stem)) &&
      x.ta === '80'
  },
  {
    file: 'real-exam.html',
    name: 'real96',
    want: (x) => x.detected === 96 && x.solved === 96 && x.failed === 0 &&
      x.correct === 96 && x.wrong.length === 0 && x.dirty.length === 0 &&
      x.asked === 16 && x.hidden === true
  },
  {
    file: 'many-questions.html',
    name: 'many30',
    want: (x) => x.count === 30 && x.first.every((q) => !/第 \d+ 题|1分|上一题|下一题/.test(q.stem)) && (q0 = x.first[0]).opts.length === 4
  },
  {
    file: 'step-exam.html',
    name: 'step-btn',
    want: (x) => x.solved === 24 && x.screens === 24 && x.correct === 24 &&
      x.failed === 0 && x.submitted === false && x.clicks >= 24
  },
  {
    file: 'step-exam.html?auto=1',
    name: 'step-auto',
    want: (x) => x.solved === 24 && x.screens === 24 && x.correct === 24 &&
      x.failed === 0 && x.submitted === false && x.clicks === 0
  },
  {
    file: 'rule-exam.html',
    name: 'rule',
    want: (x) => x.structAsked === 1 && x.ruleN === 12 && x.ruleRows === 12 &&
      x.solved === 12 && x.failed === 0 && x.correct === 12
  }
];

let q0 = null;
let pass = 0;
let fail = 0;
for (const c of CASES) {
  let r;
  try {
    r = await runPage({ url: BASE + c.file, timeout: 90000 });
  } catch (e) {
    console.log('✗ ' + c.name + ' 启动失败: ' + e.message);
    fail += 1;
    continue;
  }
  const x = r.result || {};
  const ok = r.ok && c.want(x);
  if (ok) pass += 1; else fail += 1;
  const brief = [
    x.detected != null ? 'detected=' + x.detected : '',
    x.rows ? 'rows=' + x.rows.length : '',
    'solved=' + (x.solved != null ? x.solved : (x.run ? x.run.solved : '?')),
    x.correct != null ? 'correct=' + x.correct : '',
    x.asked != null ? 'asked=' + x.asked : '',
    x.structAsked != null ? 'struct=' + x.structAsked : ''
  ].filter(Boolean).join(' ');
  console.log((ok ? '✓ ' : '✗ ') + c.name.padEnd(9) + ' ' + brief);
  if (!ok) {
    console.log('   ' + JSON.stringify(x).slice(0, 600));
    if (r.logs.length) console.log('   logs: ' + r.logs.slice(0, 4).join(' | '));
  }
}
console.log('\n' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
