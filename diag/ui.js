'use strict';
// 真实浏览器双开实测：动画播放、棋子不消失、力度盘解锁耗时、无“结果不一致”弹窗
const puppeteer = require('puppeteer-core');
const { spawn } = require('child_process');
const path = require('path');
const PORT = 8094, BASE = 'http://127.0.0.1:' + PORT;
const EDGE = 'C://Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function post(p, b) { const r = await fetch(BASE + p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) }); return { ok: r.ok, data: await r.json() }; }
async function get(p) { const r = await fetch(BASE + p); return { ok: r.ok, data: await r.json() }; }

async function main() {
  const srv = spawn(process.execPath, [path.join(__dirname, '..', 'dangai', 'server.js')], { env: { ...process.env, PORT: String(PORT) }, stdio: 'ignore' });
  await sleep(600);
  const room = await post('/api/room/create', { clientId: 'host-x', bestOf: 21, name: 'H', avatar: '😀' });
  const code = room.data.code;

  const browser = await puppeteer.launch({
    executablePath: EDGE, headless: 'new',
    args: ['--no-sandbox', '--disable-dev-shm-usage', '--mute-audio']
  });
  const mk = async () => {
    const ctx = await browser.createBrowserContext();
    const page = await ctx.newPage();
    await page.setViewport({ width: 900, height: 760 });
    const errs = [];
    page.on('pageerror', e => errs.push('pageerror: ' + e.message));
    page.on('console', m => { if (m.type() === 'error') errs.push('console: ' + m.text()); });
    await page.goto(BASE + '/online.html?room=' + code, { waitUntil: 'networkidle2' });
    await sleep(700);
    const cid = await page.evaluate(() => localStorage.getItem('dangai_client_id'));
    return { page, cid, errs };
  };
  const A = await mk(); const B = await mk();
  if (A.cid === B.cid) console.log('!! 两个页面 clientId 相同，隔离失败');
  console.log('两个客户端 id:', A.cid.slice(0, 8), B.cid.slice(0, 8));

  await post('/api/action', { code, clientId: A.cid, type: 'sit', seat: 0 });
  await post('/api/action', { code, clientId: B.cid, type: 'sit', seat: 1 });
  await post('/api/action', { code, clientId: A.cid, type: 'rps_choice', choice: 0 });
  await post('/api/action', { code, clientId: B.cid, type: 'rps_choice', choice: 1 });
  await sleep(400);
  await post('/api/action', { code, clientId: A.cid, type: 'rps_start' });
  await sleep(800);

  let s = (await get('/api/state?code=' + code + '&clientId=' + A.cid)).data.state;
  console.log('phase=', s.phase, 'turn=', s.turn);
  const shooter = s.turn === 0 ? A : B;
  const other = s.turn === 0 ? B : A;

  // 记录 canvas 上两个盖子的可见性（通过页面内读取 sim 状态）
  await shooter.page.bringToFront();
  const btn = await shooter.page.$('#powerBtn');
  const box = await btn.boundingBox();

  const t0 = Date.now();
  await shooter.page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await shooter.page.mouse.down();
  await sleep(1200);
  // 蓄力中检查动画帧：此时还没发射
  await shooter.page.mouse.up();
  console.log('松手发射，开始计时');

  let unlockAt = null, sawAnim = false, badFrame = false, sawDialog = false;
  for (let i = 0; i < 160; i++) {
    await sleep(100);
    const snap = await other.page.evaluate(() => {
      const c = document.querySelector('#cv');
      const ctx = c.getContext('2d');
      // 采样桌面上非背景像素，判断两个盖子是否都在画面上
      const d = ctx.getImageData(0, 0, c.width, c.height).data;
      let red = 0, blue = 0;
      for (let p = 0; p < d.length; p += 4 * 97) {
        const r = d[p], g = d[p + 1], b = d[p + 2];
        if (r > 150 && g < 110 && b < 110) red++;
        if (b > 150 && r < 120 && g < 160) blue++;
      }
      const mask = document.querySelector('#msgMask');
      return {
        locked: document.querySelector('#powerBtn').disabled,
        hint: document.querySelector('#hint').textContent,
        dialogOpen: !mask.classList.contains('hidden'),
        dialogText: document.querySelector('#msgTitle').textContent + '|' + document.querySelector('#msgBody').textContent.slice(0, 60),
        red, blue
      };
    });
    if (snap.hint.indexOf('滚动') >= 0) sawAnim = true;
    if (snap.hint.indexOf('滚动') >= 0 && (snap.red === 0 || snap.blue === 0)) badFrame = true;  // 动画中缺棋子
    if (snap.dialogOpen && snap.dialogText.indexOf('不一致') >= 0) sawDialog = true;
    if (unlockAt === null && !snap.locked && i > 2) unlockAt = Date.now() - t0;
    if (unlockAt !== null && i > 12) break;
  }
  console.log('力度盘解锁耗时:', unlockAt, 'ms');
  console.log('播到动画帧:', sawAnim, ' 动画中缺少棋子:', badFrame);
  console.log('出现“结果不一致”弹窗:', sawDialog);

  // 对手端看动画
  const otherSees = await other.page.evaluate(() => ({ hint: document.querySelector('#hint').textContent }));
  console.log('对手端提示:', otherSees.hint);

  const after = (await get('/api/state?code=' + code + '&clientId=' + A.cid)).data.state;
  console.log('服务端终局:', JSON.stringify(after.covers.map(c => [c.owner, c.active, Math.round(c.x), Math.round(c.y)])), 'round=', after.round, 'turn=', after.turn);
  const draw = await shooter.page.evaluate(() => {
    const c = document.querySelector('#cv'); const ctx = c.getContext('2d');
    const d = ctx.getImageData(0, 0, c.width, c.height).data;
    let red = 0, blue = 0;
    for (let p = 0; p < d.length; p += 4 * 97) { const r = d[p], g = d[p + 1], b = d[p + 2];
      if (r > 150 && g < 110 && b < 110) red++; if (b > 150 && r < 120 && g < 160) blue++; }
    return { red, blue };
  });
  console.log('停稳后画面上红/蓝像素:', draw);
  console.log('页面报错:', A.errs.concat(B.errs).slice(0, 5).length ? A.errs.concat(B.errs).slice(0, 5) : '无');
  await browser.close(); srv.kill(); process.exit(0);
}
main().catch(e => { console.error('ERR', e); process.exit(1); });
