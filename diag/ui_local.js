'use strict';
// 单机版：一局只加一分；小局只提示+3秒倒计时；整场才出再来一局/返回主页
const puppeteer = require('puppeteer-core');
const { spawn } = require('child_process');
const path = require('path');
const PORT = 8083, BASE = 'http://127.0.0.1:' + PORT;
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const sleep = ms => new Promise(r => setTimeout(r, ms));
let pass = 0, fail = 0;
const chk = (n, c, x) => { if (c) { pass++; console.log('  ✓', n); } else { fail++; console.log('  ✗', n, x === undefined ? '' : '→ ' + JSON.stringify(x)); } };
const SNAP = () => {
  const mask = document.getElementById('msgMask');
  return {
    open: mask ? !mask.classList.contains('hidden') : false,
    title: (document.getElementById('msgTitle') || {}).textContent || '',
    body: (document.getElementById('msgBody') || {}).innerText || '',
    btns: [].slice.call(document.querySelectorAll('#msgRow .btn')).map(b => ({ t: b.textContent.trim(), d: b.disabled }))
  };
};
async function main() {
  const srv = spawn(process.execPath, [path.join(__dirname, '..', 'dangai', 'server.js')], { env: { ...process.env, PORT: String(PORT) }, stdio: 'ignore' });
  await sleep(900);
  const browser = await puppeteer.launch({ executablePath: EDGE, headless: 'new', args: ['--no-sandbox', '--mute-audio'] });
  const page = await (await browser.createBrowserContext()).newPage();
  await page.setViewport({ width: 460, height: 900 });
  const errs = [];
  page.on('pageerror', e => errs.push(e.message));
  await page.goto(BASE + '/index.html', { waitUntil: 'networkidle2' });
  await sleep(400);
  const snap = () => page.evaluate(SNAP);

  await page.click('#modeLocal'); await sleep(200);
  await page.click('.playcard[data-play="duo"]'); await sleep(200);
  await page.click('#formatConfirm'); await sleep(350);

  // 猜拳：玩家1 石头、玩家2 剪刀 → 玩家1 先手 → 开始对局
  const pick = async i => { await page.evaluate(i => document.querySelectorAll('#msgRow .btn')[i].click(), i); await sleep(280); };
  const startMatch = async () => { await pick(0); await pick(1); await pick(0); await sleep(250); };

  // 朝开口方向满力发射：发射方自己掉出，另一方得分
  const shootSelfOut = async () => {
    const box = await page.evaluate(() => { const r = document.getElementById('cv').getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; });
    const toS = (lx, ly) => ({ x: box.x + (lx + 120) / 860 * box.w, y: box.y + (ly + 120) / 860 * box.h });
    const h = toS(155 - 96, 310), to = toS(155, 50);   // 手柄在盖子左侧（初始朝右），拖到正上方 → 朝下打
    await page.mouse.move(h.x, h.y); await page.mouse.down();
    await page.mouse.move(to.x, to.y, { steps: 8 }); await page.mouse.up(); await sleep(150);
    const pb = await page.evaluate(() => { const r = document.getElementById('powerBtn').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
    await page.mouse.move(pb.x, pb.y); await page.mouse.down(); await sleep(1600); await page.mouse.up();
  };
  const waitTitle = async (re, ms = 9000) => {
    const t0 = Date.now(); let s = null;
    while (Date.now() - t0 < ms) { s = await snap(); if (s.open && re.test(s.title)) return s; await sleep(120); }
    return s;
  };

  await startMatch();
  await shootSelfOut();
  let s = await waitTitle(/小局/);
  chk('第 1 小局后弹「小局结束」', /小局/.test(s.title), s.title);
  chk('写明谁赢了本小局', /赢得本小局/.test(s.body), s.body);
  const flat = s.body.replace(/\s+/g, ' ');
  chk('比分只有 0 : 1（一局只加一分）', /0 : 1/.test(flat) && !/0 : 2/.test(flat), s.body);
  chk('没有「再来一局」按钮', !s.btns.some(b => b.t.indexOf('再来一局') >= 0), s.btns);
  chk('有 3 秒倒计时', /第 2 小局将在 \d 秒后开始/.test(flat), s.body);

  const rps = await waitTitle(/猜拳/, 7000);
  chk('3 秒后自动进入第 2 小局猜拳', /猜拳/.test(rps.title), rps.title);

  await startMatch();
  await shootSelfOut();
  s = await waitTitle(/比赛结束/);
  chk('第 2 小局后弹「比赛结束」', /比赛结束/.test(s.title), s.title);
  chk('整场才算 0 : 2', /0 : 2/.test(s.body.replace(/\s+/g, ' ')), s.body);
  chk('有「再来一局」和「返回主页」', s.btns.length === 2 && s.btns[0].t.indexOf('再来一局') >= 0 && s.btns[1].t.indexOf('返回主页') >= 0, s.btns);
  await sleep(4200);
  const stillOver = await snap();
  chk('整场结束后不会再被自动推进', /比赛结束/.test(stillOver.title) && stillOver.open, stillOver.title);
  chk('无页面脚本错误', errs.length === 0, errs.slice(0, 3));

  console.log('\n通过 ' + pass + ' 项，失败 ' + fail + ' 项');
  await browser.close(); srv.kill(); process.exit(fail ? 1 : 0);
}
main().catch(e => { console.error('ERR', e); process.exit(1); });
