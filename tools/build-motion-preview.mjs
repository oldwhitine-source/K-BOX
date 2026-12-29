// Make a portable, read-only demo from the checked-in cards. No live credentials or services.
import fs from 'node:fs';

const read = file => fs.readFileSync(new URL('../' + file, import.meta.url), 'utf8');
const samples = Object.fromEntries(['cards', 'categories'].map(name =>
  ['/api/' + name, JSON.parse(read('content/' + name + '.json'))]));
const page = read('prototype/index.html')
  .replace('<title>见识盒 · 抽知识卡</title>', '<title>见识盒 · 动效实验</title>')
  .replace('<link rel="stylesheet" href="/style.css">', () => `<style>
    ${read('prototype/style.css')}
    #edit-card { visibility: hidden; }
    header label { font-size: 13px; display: flex; align-items: center; gap: 8px; }
    #preview-effect { font: inherit; color: #222; padding: 7px 10px; border-radius: 16px; }
    @media (max-width: 370px) { header label span { display: none; } }
  </style>`)
  .replace('<script src="/app.js" defer></script>', '')
  .replace('href="/"', 'href="#"')
  .replace('<a class="nav-link" href="/my-box">我的盒</a>', `<label>
    <span>动效实验</span><select id="preview-effect" class="glass" aria-label="翻卡特效">
      <option value="">随机</option>
      <optgroup label="黑白系列">
        <option value="rays">放射</option>
        <option value="screen">网点</option>
        <option value="orbit">轨道</option>
        <option value="tide">墨浪</option>
        <option value="flare">星芒</option>
        <option value="ripple">波纹</option>
        <option value="pixel">像素</option>
        <option value="bolt">闪电</option>
      </optgroup>
      <optgroup label="彩蛋">
        <option value="ribbon">彩条</option>
      </optgroup>
    </select>
  </label>`)
  .replace('抽一张知识卡，让几分钟多一点收获。', '点击或左右滑动翻卡，右上角可切换特效。')
  .replace('</body>', () => `<script>
  (() => {
    'use strict';
    const samples = ${JSON.stringify(samples).replaceAll('<', '\\u003c')};
    const fetch = async path => Response.json(samples[path] ?? {}, {status: samples[path] ? 200 : 404});
    ${read('prototype/app.js')}
  })();
  </script></body>`);
const output = new URL('../content/private/见识盒-动效实验.html', import.meta.url);
fs.mkdirSync(new URL('.', output), {recursive:true});
fs.writeFileSync(output, page);
console.log('已生成 content/private/见识盒-动效实验.html');
