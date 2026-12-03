'use strict';
// 本地连续多枪：统计每次「对手可出手」耗时，找出是否会出现长等待
const puppeteer = require('puppeteer-core');
const { spawn } = require('child_process');
const path = require('path');
const PORT = 8076, BASE = 'http://127.0.0.1:' + PORT;
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function post(p, b) { const r = await fetch(BASE + p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) }); return { ok: r.ok, data: await r.json() }; }

const SNAP = () => {
  const mask = document.querySelector('#msgMask');
  return {
    locked: document.querySelector('#powerBtn').disabled,
    hint: document.querySelector('#hint').textContent,
    turnInfo: document.querySelector('#turnInfo').textContent,
    dlg: mask && !mask.classList.contains('hidden'),
    title: (document.querySelector('#msgTitle') || {}).textContent
  };
};

(async () => {
  const srv = spawn(process.execPath, [path.join(__dirname, '..', 'dangai', 'server.js')], { env: { ...process.env, PORT: String(PORT) }, stdio: 'ignore' });
  await sleep(700);
  const room = await post('/api/room/create', { clientId: 'h', bestOf: 21, name: '房主', avatar: '😀' });
  const code = room.data.code;
  const browser = await puppeteer.launch({ executablePath: EDGE, headless: 'new', args: ['--no-sandbox', '--mute-audio'] });
  const mk = async () => {
    const ctx = await browser.createBrowserContext();
    const p = await ctx.newPage();
    await p.setViewport({ width: 900, height: 780 });
    p.on('pageerror', e => console.log('PAGEERR', e.message));
    await p.goto(BASE + '/online.html?room=' + code, { waitUntil: 'networkidle2' });
    await sleep(700);
    return p;
  };
  const A = await mk(), B = await mk();
  const cid = async p => p.evaluate(() => localStorage.getItem('dangai_client_id'));
  const cA = await cid(A), cB = await cid(B);
  await post('/api/action', { code, clientId: cA, type: 'sit', seat: 0 });
  await post('/api/action', { code, clientId: cB, type: 'sit', seat: 1 });
  await sleep(500);
  await post('/api/action', { code, clientId: cA, type: 'rps_choice', choice: 0 });
  await post('/api/action', { code, clientId: cB, type: 'rps_choice', choice: 1 });
  await sleep(400);
  await post('/api/action', { code, clientId: cA, type: 'rps_start' });
  await sleep(900);

  const P = { 0: { page: A, cid: cA }, 1: { page: B, cid: cB } };
  const times = [];
  for (let shot = 0; shot < 14; shot++) {
    // 等本轮进入可出手状态
    let turn = null;
    for (let k = 0; k < 120; k++) {
      const s = await A.evaluate(() => document.querySelector('#turnInfo').textContent);
      const st = await A.evaluate(SNAP);
      if (!st.dlg && s.indexOf('轮到') >= 0) { turn = s.indexOf('房主') >= 0 ? 0 : 1; break; }
      await sleep(200);
    }
    if (turn === null) { console.log('  第' + (shot + 1) + '枪：等不到可出手状态，跳过'); break; }
    const me = P[turn], op = P[1 - turn];
    // 记录出手前对手提示
    const preHint = await op.page.evaluate(SNAP);
    const t0 = Date.now();
    await post('/api/action', { code, clientId: me.cid, type: 'shoot', angle: (turn === 0 ? 1 : -1) * (Math.PI / 2), power: 0.8 });
    // 观察对手端解锁
    let unlock = null, stuckHint = '', sawRoundEnd = false, samples = [];
    for (let k = 0; k < 200; k++) {
      await sleep(100);
      const s = await op.page.evaluate(SNAP);
      if (k % 10 === 0) samples.push(s.hint.replace('……', ''));
      if (s.dlg && (s.title.indexOf('小局') >= 0 || s.title.indexOf('比赛') >= 0)) { sawRoundEnd = true; break; }
      if (unlock === null && !s.locked) { unlock = Date.now() - t0; break; }
    }
    times.push({ shot: shot + 1, turn, unlock, sawRoundEnd, preHint: preHint.hint, samples: samples.slice(0, 5) });
    console.log('  第' + (shot + 1) + '枪 turn=' + turn + ' 解锁=' + (unlock === null ? '未解锁(本枪结束小局:' + sawRoundEnd + ')' : unlock + 'ms'));
    if (unlock !== null && unlock > 5000) {
      console.log('    !! 异常长等待，提示序列:', JSON.stringify(samples));
      break;
    }
    if (sawRoundEnd) await sleep(3600);   // 等 3 秒倒计时进下一小局
  }
  const done = times.filter(t => t.unlock !== null).map(t => t.unlock).sort((a, b) => a - b);
  if (done.length) {
    console.log('\n解锁耗时分布（' + done.length + ' 次）: 最小 ' + done[0] + 'ms, 中位 ' + done[Math.floor(done.length / 2)] + 'ms, 最大 ' + done[done.length - 1] + 'ms');
  }
  await browser.close(); srv.kill(); process.exit(0);
})().catch(e => { console.error('ERR', e.message); process.exit(1); });
