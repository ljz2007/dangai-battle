'use strict';
// 三局两胜全流程观测：每一步都记录 phase / 小局 / 比分，检验“一局就 2:0”
const { spawn } = require('child_process');
const path = require('path');
const PORT = 8088, BASE = 'http://127.0.0.1:' + PORT;
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function post(p, b) { const r = await fetch(BASE + p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) }); return { ok: r.ok, data: await r.json() }; }
async function get(p) { const r = await fetch(BASE + p); return { ok: r.ok, data: await r.json() }; }

async function main() {
  const srv = spawn(process.execPath, [path.join(__dirname, '..', 'dangai', 'server.js')], { env: { ...process.env, PORT: String(PORT) }, stdio: 'ignore' });
  await sleep(600);
  const room = await post('/api/room/create', { clientId: 'A', bestOf: 3, name: 'A', avatar: '😀' });
  const code = room.data.code;
  await post('/api/room/join', { clientId: 'B', code, name: 'B', avatar: '🐶' });
  const act = (w, t, e) => post('/api/action', Object.assign({ code, clientId: w, type: t }, e || {}));
  const state = async () => (await get('/api/state?code=' + code + '&clientId=A')).data.state;

  await act('A', 'sit', { seat: 0 }); await act('B', 'sit', { seat: 1 });
  await act('A', 'rps_choice', { choice: 0 }); await act('B', 'rps_choice', { choice: 1 });
  await act('A', 'rps_start');

  let last = '';
  const log = async (tag) => {
    const s = await state();
    const line = `phase=${s.phase} gameNo=${s.gameNo} round=${s.round} wins=${s.wins.join(':')} turn=${s.turn} nextAt=${s.nextAt ? Math.round(s.nextAt - Date.now()) : 0}`;
    if (line !== last) { console.log(tag.padEnd(14), line); last = line; }
    return s;
  };

  let shots = 0;
  for (let step = 0; step < 600; step++) {
    let s = await state();
    if (s.phase === 'rps') {
      await act('A', 'rps_choice', { choice: 0 });
      await act('B', 'rps_choice', { choice: 1 });
      const t = await state();
      if (t.rpsResult && t.rpsResult.win === -1) { await act('A', 'rps_choice', { choice: 0 }); await act('B', 'rps_choice', { choice: 2 }); }
      await act('A', 'rps_start');
      await log('rps->aim');
      continue;
    }
    if (s.phase === 'roundEnd') {
      // 观察自动推进：记录这条提示里写了什么
      if (s.lastEvent) console.log('   小局弹窗内容:', JSON.stringify(s.lastEvent.title), '|', s.lastEvent.body.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim());
      await sleep(600);
      continue;
    }
    if (s.phase === 'over') {
      console.log('   整场弹窗内容:', JSON.stringify(s.lastEvent && s.lastEvent.title), '|', s.lastEvent && s.lastEvent.body.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim());
      break;
    }
    if (s.phase === 'aim') {
      const who = s.turn === 0 ? 'A' : 'B';
      const cov = s.covers.filter(c => c.owner === s.turn)[0];
      const opp = s.covers.filter(c => c.owner !== s.turn)[0];
      if (!cov || !cov.active || !opp || !opp.active) { await sleep(80); continue; }
      const base = Math.atan2(opp.y - cov.y, opp.x - cov.x);
      const ang = base + ((shots % 2) ? 0.30 : -0.30);
      const before = s.wins.join(':');
      await act(who, 'shoot', { angle: ang, power: 0.75 + Math.random() * 0.2 });
      shots++;
      const after = await state();
      if (after.wins.join(':') !== before) {
        console.log(`>>> 第${shots}枪 ${who} 后比分 ${before} -> ${after.wins.join(':')}  phase=${after.phase} gameNo=${after.gameNo}`);
      }
      await log('shot');
    }
  }
  const fin = await state();
  console.log('结束: phase=', fin.phase, 'wins=', fin.wins, 'gameNo=', fin.gameNo, 'winner=', fin.winner);
  srv.kill(); process.exit(0);
}
main().catch(e => { console.error(e); process.exit(1); });
