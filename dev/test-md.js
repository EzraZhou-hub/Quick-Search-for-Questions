/* 本地自测：用 Node 跑 md.js 的渲染结果，输出一份 HTML 预览供截图检查。 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const root = path.resolve(__dirname, '..');
const ctx = { window: {}, console };
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(path.join(root, 'content/md.js'), 'utf8'), ctx);
const MD = ctx.window.AISoutiMD;

const sample = [
  '## 答案',
  '',
  '选 **B**。',
  '',
  '## 解析',
  '',
  '由动能定理可得 $$W = \\Delta E_k = \\frac{1}{2}mv^2 - 0$$，其中 $v = \\sqrt{2gh}$。',
  '',
  '1. 先求合外力：$F = mg\\sin\\theta - \\mu mg\\cos\\theta$',
  '2. 再求加速度：$a = g(\\sin\\theta - \\mu\\cos\\theta) \\approx 2.45\\,\\mathrm{m/s^2}$',
  '3. 由 $x = \\frac{1}{2}at^2$ 得 $t = \\sqrt{\\frac{2x}{a}}$',
  '',
  '$$\\sum_{i=1}^{n} x_i^2 \\quad \\int_0^{1} \\frac{1}{1+x^2}\\,dx = \\frac{\\pi}{4}$$',
  '',
  '矩阵形式：$\\begin{pmatrix} a & b \\\\ c & d \\end{pmatrix}\\begin{pmatrix} x \\\\ y \\end{pmatrix}=\\begin{pmatrix} ax+by \\\\ cx+dy \\end{pmatrix}$',
  '',
  '| 物理量 | 符号 | 单位 |',
  '| :--- | :---: | ---: |',
  '| 速度 | $v$ | m/s |',
  '| 加速度 | $a$ | m/s² |',
  '',
  '> 易错点：摩擦力的方向要与**相对运动方向**相反。',
  '',
  '```python',
  'def solve(g=9.8, h=5):',
  '    return (2 * g * h) ** 0.5',
  '```',
  '',
  '所以最终结果为 $\\boxed{5.6\\,\\mathrm{m/s}}$，注意单位换算。'
].join('\n');

const html = `<!DOCTYPE html><html lang="zh"><head><meta charset="utf-8">
<style>
  body{margin:0;background:#f1f5f9;font-family:-apple-system,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif;}
  .card{width:440px;margin:24px auto;background:#fff;border-radius:16px;padding:16px 8px 24px;box-shadow:0 24px 60px rgba(15,23,42,.18);}
  .inner{padding:0 8px;color:#0f172a;font-size:14px;line-height:1.62;}
  h2{font-size:14.5px;margin:16px 0 8px;display:flex;align-items:center;gap:6px;}
  h2::before{content:'';width:3px;height:14px;border-radius:2px;background:linear-gradient(180deg,#2f6bff,#7c3aed);}
  p{margin:8px 0}
  ul,ol{margin:8px 0;padding-left:20px}
  code{font-family:ui-monospace,Consolas,monospace;font-size:12.5px;background:#f6f8fc;border:1px solid #e6ebf3;padding:1px 5px;border-radius:5px}
  pre{background:#f6f8fc;border:1px solid #e6ebf3;border-radius:10px;padding:10px 12px;overflow:auto}
  pre code{background:none;border:0;padding:0;font-size:12px}
  blockquote{margin:10px 0;padding:6px 10px;border-left:3px solid #e6ebf3;color:#64748b;background:#f8fafc;border-radius:0 8px 8px 0}
  table{width:100%;border-collapse:collapse;margin:10px 0;font-size:13px}
  th,td{border:1px solid #e6ebf3;padding:5px 8px;text-align:left}
  th{background:#f6f8fc;font-weight:600}
  math{font-size:1.05em}
  math[display="block"]{display:block;margin:10px 0}
</style></head><body>
<div class="card"><div class="inner">${MD.render(sample)}</div></div>
</body></html>`;

fs.writeFileSync(path.join(__dirname, 'preview-render.html'), html, 'utf8');
console.log(html.slice(0, 1200));
console.log('\n--- length:', html.length);
