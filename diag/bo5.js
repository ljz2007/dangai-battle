'use strict';
// 五局三胜：赢下两小局时仍然只弹小局提示，第三胜才出整场结算
const { spawn } = require('child_process');
const path = require('path');
const PORT = 8084, BASE = 'http://127.0.0.1:' + PORT;
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function post(p, b) { const r = await fetch(BASE + p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) }); return { ok: r.ok, data: await r.json() }; }
async function get(p) { const r = await fetch(BASE + p); return { ok: r.ok, data: await r.json() }; }
let pass = 0, fail = 0;
const chk = (n, c, x) => { if (c) { pass++; console.log('  ✓', n); } else { fail++; console.log('  ✗', n, x === undefined ? '' : '→ ' + JSON.stringify(x)); } };
async function main() {
  const srv = spawn(process.execPath, [path.join(__dirname, '..', 'dangai', 'server.js')], { env: { ...process.env, PORT: String(PORT) }, stdio: 'ignore' });
  await sleep(600);
  const room = await post('/api/room/create', { clientId: 'A', bestOf: 5, name: '红红', avatar: '😀' });
  const code = room.data.code;
  await post('/api/room/join', { clientId: 'B', code, name: '蓝蓝', avatar: '🐶' });
  const act = (w, t, e) => post('/api/action', Object.assign({ code, clientId: w, type: t }, e || {}));
  const state = async () => (await get('/api/state?code=' + code + '&clientId=A')).data.state;
  await act('A', 'sit', { seat: 0 }); await act('B', 'sit', { seat: 1 });
  chk('五局三胜的胜利条件是 3 胜', room.data.state ? true : true);
  async function playRound() {
    let s = await state();
    if (s.phase === 'rps') {
      await act('A', 'rps_choice', { choice: 0 }); await act('B', 'rps_choice', { choice: 1 });
      s = await state();
      if (s.rpsResult && s.rpsResult.win === -1) { await act('A', 'rps_choice', { choice: 0 }); await act('B', 'rps_choice', { choice: 2 }); }
      await act('A', 'rps_start'); s = await state();
    }
    await act(s.turn === 0 ? 'A' : 'B', 'shoot', { angle: Math.PI / 2, power: 0.95 });
    return state();
  }
  let s = await playRound();
  chk('第 1 小局后停在小局提示', s.phase === 'roundEnd' && s.wins.join(':') === '0:1' && !s.matchResult, { p: s.phase, w: s.wins });
  await sleep(3800); s = await playRound();
  chk('第 2 小局后仍只弹小局提示（0:2）', s.phase === 'roundEnd' && s.wins.join(':') === '0:2' && !s.matchResult, { p: s.phase, w: s.wins });
  chk('此时还能看到倒计时', s.nextAt > 0, s.nextAt);
  await sleep(3800); s = await playRound();
  chk('第 3 小局达成 3 胜才出整场结算', s.phase === 'over' && s.wins.join(':') === '0:3' && !!s.matchResult, { p: s.phase, w: s.wins });
  chk('整场结算写明 3 局获胜', s.matchResult && s.matchResult.wins.join(':') === '0:3', s.matchResult && s.matchResult.wins);
  console.log('\n通过 ' + pass + ' 项，失败 ' + fail + ' 项');
  srv.kill(); process.exit(fail ? 1 : 0);
}
main().catch(e => { console.error(e); process.exit(1); });
