'use strict';
// 截图存档：小局弹窗 / 整场弹窗 / 等待对方确认 / 对方还想再来一局 / 对方已离开
const puppeteer = require('puppeteer-core');
const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');
const PORT = 8085, BASE = 'http://127.0.0.1:' + PORT;
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function post(p, b) { const r = await fetch(BASE + p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) }); return { ok: r.ok, data: await r.json() }; }
async function get(p) { const r = await fetch(BASE + p); return { ok: r.ok, data: await r.json() }; }

async function main() {
  const outDir = path.join(__dirname, 'shots');
  fs.mkdirSync(outDir, { recursive: true });
  const srv = spawn(process.execPath, [path.join(__dirname, '..', 'dangai', 'server.js')], { env: { ...process.env, PORT: String(PORT) }, stdio: 'ignore' });
  await sleep(600);
  const room = await post('/api/room/create', { clientId: 'h', bestOf: 3, name: '红红', avatar: '😀' });
  const code = room.data.code;
  const browser = await puppeteer.launch({ executablePath: EDGE, headless: 'new', args: ['--no-sandbox', '--mute-audio'] });
  const mk = async () => {
    const ctx = await browser.createBrowserContext(); const page = await ctx.newPage();
    await page.setViewport({ width: 430, height: 860, deviceScaleFactor: 2 });
    await page.goto(BASE + '/online.html?room=' + code, { waitUntil: 'networkidle2' }); await sleep(600);
    return { page, cid: await page.evaluate(() => localStorage.getItem('dangai_client_id')) };
  };
  const A = await mk(), B = await mk();
  const act = (w, t, e) => post('/api/action', Object.assign({ code, clientId: w, type: t }, e || {}));
  const state = async () => (await get('/api/state?code=' + code + '&clientId=' + A.cid)).data.state;
  const shot = (p, n) => p.screenshot({ path: path.join(outDir, n + '.png') });
  const clickBtn = (p, t) => p.evaluate(t => {
    const b = [].slice.call(document.querySelectorAll('#msgRow .dbtn')).filter(x => x.textContent.trim().indexOf(t) >= 0 && !x.disabled)[0];
    if (b) b.click(); return !!b;
  }, t);
  await act(A.cid, 'sit', { seat: 0 }); await act(B.cid, 'sit', { seat: 1 });
  const playRound = async () => {
    let s = await state();
    if (s.phase === 'rps') {
      await act(A.cid, 'rps_choice', { choice: 0 }); await act(B.cid, 'rps_choice', { choice: 1 });
      s = await state();
      if (s.rpsResult && s.rpsResult.win === -1) { await act(A.cid, 'rps_choice', { choice: 0 }); await act(B.cid, 'rps_choice', { choice: 2 }); }
      await act(A.cid, 'rps_start'); s = await state();
    }
    await act(s.turn === 0 ? A.cid : B.cid, 'shoot', { angle: Math.PI / 2, power: 0.95 });
    return state();
  };

  await playRound();
  await sleep(900);
  await shot(A.page, '1-小局结束');
  await sleep(3600);
  await shot(A.page, '2-下一小局开始');
  await playRound();          // 第二小局 → 整场结束
  await sleep(900);
  await shot(A.page, '3-整场结束');
  await clickBtn(A.page, '再来一局');
  await sleep(700);
  await shot(A.page, '4-等待对方确认');
  await shot(B.page, '5-对方还想再来一局');
  await clickBtn(B.page, '返回首页');
  await sleep(800);
  await shot(A.page, '6-对方已离开');
  console.log('已保存到', outDir);
  await browser.close(); srv.kill(); process.exit(0);
}
main().catch(e => { console.error(e); process.exit(1); });
