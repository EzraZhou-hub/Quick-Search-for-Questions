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
    file: 'fill-exam.html',
    name: 'fill',
    want: (x) => x.detected === 5 && x.solved === 5 && x.failed === 0 &&
      x.single === '1000' && x.multi.join(',') === '3,3' &&
      /HTTPS/.test(x.ed) && x.checked.join(',') === 'q1=B,q5=B'
  },
  {
    file: 'rte-exam.html',
    name: 'rte',
    want: (x) => x.detected === 2 && x.solved === 2 && x.failed === 0 &&
      /HTTPS/.test(x.dom) && x.same === true && x.checked.join(',') === 'q1=B'
  },
  {
    file: 'istrusted-exam.html',
    name: 'istrusted',
    want: (x) => x.detected === 4 && x.solved === 4 && x.correct === 4 && x.failed === 0 &&
      x.escalated >= 4 && x.rejected > 0 && x.nativeDown === true
  },
  {
    file: 'pace-check.html',
    name: 'pace',
    want: (x) => x.short.p50 >= 4000 && x.short.p50 <= 9000 &&
      x.long.p50 > x.short.p50 * 1.6 && x.short.max <= 42000 && x.long.max <= 42000
  },
  {
    file: 'leak-audit.html',
    name: 'leak',
    want: (x) => x.on === true && x.rows.length >= 18 && x.rows.every((r) => r.ok)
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
  },
  {
    file: 'fast-exam.html',
    name: 'fast',
    want: (x) => x.detected === 5 && x.solved === 5 && x.failed === 0 && x.correct === 5 &&
      x.lands === 5 && x.fastDwell === 0 && x.humanMin >= 2200 && x.humanMax <= 42000 &&
      x.firstDelay >= 0 && x.firstDelay <= 350 &&
      x.gaps.length === 4 && x.gaps.every((g) => g >= 930 && g <= 2350) &&
      /快速/.test(x.report) && x.total <= 11000
  },
  {
    file: 'fast-step.html',
    name: 'fast-step',
    want: (x) => x.solved === 4 && x.failed === 0 && x.correct === 4 && x.lands === 4 &&
      x.clicks === 4 && x.maxApiDelay >= 0 && x.maxApiDelay <= 350 &&
      x.gaps.length === 3 && x.gaps.every((g) => g >= 980 && g <= 2400) && x.total <= 10000
  },
  {
    file: 'opt-exam.html',
    name: 'opt',
    want: (x) => x.detected === 12 && x.solved === 12 && x.failed === 0 &&
      x.rows.length === 12 &&
      x.rows[0].opts.join('|') === 'A:A:4|B:B:7|C:C:9|D:D:15' &&
      x.rows[1].opts.join('|') === 'A:A:100|B:B:500|C:C:1000|D:D:10000' &&
      x.rows[2].opts.join('|') === 'A:A:鲨鱼|B:B:海豚|C:C:鳄鱼|D:D:青蛙' &&
      x.rows[3].opts.join('|') === 'A:A:服务器错误|B:B:资源不存在|C:C:重定向|D:D:请求超时' &&
      x.rows[5].mode === 'multi' && x.rows[4].mode === 'single' &&
      x.q1 === 'B' && x.q2 === 'C1000' && x.q3 === '海豚' && x.q4 === '资源不存在' &&
      x.q5 === '正确' && x.q6 === '2,8' && x.q7 === 'B,C' &&
      x.q8 === 'C. 传输层' && x.q9 === 'B. 100℃' && x.q10 === 'B. O(log n)' &&
      x.q11 === 'MySQL' && x.q12 === 'B. 3×10⁸ m/s'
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
