'use strict';
// 新协议实测：shoot 一次请求即定案。量「出手 → 可再次操作」的真实耗时，
// 并检查棋子是否出现 NaN/消失、比分与命中是否正常累计。
const { spawn } = require('child_process');
const path = require('path');
const PORT = 8096, BASE = 'http://127.0.0.1:' + PORT;
const S = 620;
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function post(p, b) {
  const t0 = process.hrtime.bigint();
  const r = await fetch(BASE + p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) });
  const data = await r.json();
  return { ok: r.ok, data, ms: Number(process.hrtime.bigint() - t0) / 1e6 };
}
async function get(p) { const r = await fetch(BASE + p); return { ok: r.ok, data: await r.json() }; }

function badCovers(covers, tag) {
  const errs = [];
  (covers || []).forEach((c, i) => {
    if (!Number.isFinite(c.x) || !Number.isFinite(c.y)) errs.push(`${tag}: 第${i}个盖子坐标非数值 ${c.x},${c.y}`);
    if (!c.active && !(c.y > S)) errs.push(`${tag}: 第${i}个盖子消失了但仍在桌面内 y=${c.y}`);
    if (c.active && (c.x < 0 || c.x > S || c.y > S)) errs.push(`${tag}: 第${i}个盖子越界 ${c.x},${c.y}`);
  });
  return errs;
}

async function main() {
  const srv = spawn(process.execPath, [path.join(__dirname, '..', 'dangai', 'server.js')], { env: Object.assign({}, process.env, { PORT: String(PORT) }), stdio: 'ignore' });
  await sleep(700);
  const room = await post('/api/room/create', { clientId: 'A', bestOf: 3, name: 'A', avatar: '😀' });
  const code = room.data.code;
  await post('/api/room/join', { clientId: 'B', code, name: 'B', avatar: '🐶' });
  await post('/api/action', { code, clientId: 'A', type: 'sit', seat: 0 });
  await post('/api/action', { code, clientId: 'B', type: 'sit', seat: 1 });

  const act = (who, type, extra) => post('/api/action', Object.assign({ code, clientId: who, type }, extra || {}));
  const state = async () => (await get('/api/state?code=' + code + '&clientId=A')).data.state;

  let s = await state();
  let errs = [], waitTimes = [], shots = 0, nullSeen = 0;

  for (let round = 0; round < 3; round++) {
    // 猜拳
    await act('A', 'rps_choice', { choice: 0 });
    await act('B', 'rps_choice', { choice: 1 });
    s = await state();
    if (s.rpsResult) await act('A', 'rps_start');
    s = await state();

    let guard = 0;
    while (s.phase === 'aim' && guard++ < 40) {
      const who = s.turn === 0 ? 'A' : 'B';
      const cov = s.covers.filter(c => c.owner === s.turn)[0];
      if (!cov || !cov.active) break;
      errs = errs.concat(badCovers(s.covers, '出手前'));
      // 朝对面偏一点打，制造碰撞
      const opp = s.covers.filter(c => c.owner !== s.turn)[0];
      const ang = Math.atan2(opp.y - cov.y, opp.x - cov.x) + (Math.random() - 0.5) * 0.25;
      const pw = 0.45 + Math.random() * 0.5;
      const r = await act(who, 'shoot', { angle: ang, power: pw });
      shots++;
      waitTimes.push(r.ms);
      const ns = r.data.state;
      if (ns.covers.some(c => c.x === null || c.y === null || !Number.isFinite(c.x) || !Number.isFinite(c.y))) nullSeen++;
      errs = errs.concat(badCovers(ns.covers, '出手后'));
      // 定案校验：响应里就应该已经换手（或本局结束）
      if (ns.phase === 'aim' && ns.turn === s.turn) errs.push('出手后没有换手：还轮到发射方');
      if (ns.round !== s.round + 1) errs.push(`回合数没加：${s.round} -> ${ns.round}`);
      s = ns;
      await sleep(60);
    }
    if (s.phase === 'roundEnd') { await sleep(1800); s = await state(); }
    if (s.phase === 'over') break;
  }

  const fin = await state();
  waitTimes.sort((a, b) => a - b);
  console.log('=== 新协议实测 ===');
  console.log('总出手次数:', shots);
  console.log('出手→定案耗时: 中位数', waitTimes[Math.floor(waitTimes.length / 2)].toFixed(1), 'ms  最大', waitTimes[waitTimes.length - 1].toFixed(1), 'ms');
  console.log('出现 null/非数值坐标的次数:', nullSeen);
  console.log('最终 phase=', fin.phase, ' 比分=', fin.wins, ' 命中=', fin.hits, ' 小局=', fin.gameNo);
  console.log('最终 covers=', JSON.stringify(fin.covers.map(c => [c.owner, c.active, Math.round(c.x), Math.round(c.y)])));
  console.log('异常项:', errs.length ? errs.slice(0, 8) : '无');
  srv.kill(); process.exit(0);
}
main().catch(e => { console.error('ERR', e); process.exit(1); });
