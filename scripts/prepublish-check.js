#!/usr/bin/env node
/* 发布前自查：把"会被一起发出去的文件"过一遍，找 API Key / 令牌 / 个人信息。
 *
 * 用法：
 *   node scripts/prepublish-check.js
 *   退出码 0 = 干净，1 = 有命中（自己确认是不是误报）
 */
'use strict';

const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const SKIP_DIRS = new Set(['.git', 'node_modules', 'tmp', 'dist', 'build']);
const SKIP_EXT = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.ico', '.zip', '.crx', '.pdf']);

/* 只扫「会被发布」的文件：优先用 git ls-files（未提交的不会发出去，但默认也扫一遍工作区） */
function listFiles() {
  let tracked = [];
  try {
    const out = execSync('git ls-files', { cwd: ROOT, encoding: 'utf8' });
    tracked = out.split(/\r?\n/).filter(Boolean);
  } catch (e) {
    tracked = [];
  }
  if (tracked.length) return tracked;

  const out = [];
  (function walk(dir) {
    for (const name of fs.readdirSync(dir)) {
      const full = path.join(dir, name);
      const rel = path.relative(ROOT, full).replace(/\\/g, '/');
      if (SKIP_DIRS.has(name)) continue;
      const stat = fs.statSync(full);
      if (stat.isDirectory()) walk(full);
      else out.push(rel);
    }
  })(ROOT);
  return out;
}

const RULES = [
  { name: 'API Key 形态 (sk-…)', re: /sk-[A-Za-z0-9_-]{16,}/g },
  { name: 'Authorization 头里的令牌', re: /Bearer\s+[A-Za-z0-9._-]{16,}/g },
  { name: '疑似硬编码 apiKey', re: /(?:api[_-]?key|secret[_-]?key|access[_-]?token)\s*[:=]\s*['"][^'"]{12,}['"]/gi },
  { name: '长十六进制串（32+）', re: /\b[a-f0-9]{32,}\b/gi },
  { name: '邮箱', re: /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g },
  { name: '中国大陆手机号', re: /(?<!\d)1[3-9]\d{9}(?!\d)/g }
];

/* 这些是正常的示例/占位，不算泄露 */
const ALLOW = [
  /sk-\.\.\./,
  /sk-xxx/i,
  /example@/i,
  /@example\.com/i,
  /placeholder/i
];
const isAllowed = (line) => ALLOW.some((re) => re.test(line));

const files = listFiles().filter((f) => !SKIP_EXT.has(path.extname(f).toLowerCase()));
let hits = 0;

for (const rel of files) {
  const full = path.join(ROOT, rel);
  let text;
  try {
    if (fs.statSync(full).size > 2 * 1024 * 1024) continue;
    text = fs.readFileSync(full, 'utf8');
  } catch (e) {
    continue;
  }
  const lines = text.split(/\r?\n/);
  lines.forEach((line, i) => {
    for (const rule of RULES) {
      rule.re.lastIndex = 0;
      if (!rule.re.test(line)) continue;
      if (isAllowed(line)) continue;
      hits += 1;
      console.log('  ✗ ' + rel + ':' + (i + 1) + '  [' + rule.name + ']');
      console.log('      ' + line.trim().slice(0, 160));
    }
  });
}

console.log('');
console.log('扫描文件数：' + files.length);
if (hits) {
  console.log('命中 ' + hits + ' 处，先确认是不是误报，再决定是否发布。');
  process.exit(1);
}
console.log('没有发现密钥或个人信息，可以放心发布。');
