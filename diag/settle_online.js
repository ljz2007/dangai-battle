'use strict';
// 结算流程验收：小局提示 / 3 秒自动进下一小局 / 整场结算 / 再来一局双方确认 / 一方离开 5 秒解散


const BASE = 'https://dangai-battle.app.workbuddy.host';
const SC = 'SYEOFWKG5U';
let COOKIE = '';
async function bootstrap(){ const r=await fetch(BASE+'/?sharecode='+SC); const sc=r.headers.getSetCookie?r.headers.getSetCookie():(r.headers.raw?r.headers.raw()['set-cookie']:[]); COOKIE=(sc||[]).map(function(c){return String(c).split(';')[0];}).join('; '); }
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function post(p, b) { const r = await fetch(BASE + p, { method: 'POST', headers: { 'Content-Type': 'application/json', 'Cookie': COOKIE }, body: JSON.stringify(b) }); return { ok: r.ok, status: r.status, data: await r.json() }; }
async function get(p) { const r = await fetch(BASE + p, { headers: { 'Cookie': COOKIE } }); return { ok: r.ok, status: r.status, data: await r.json() }; }

let pass = 0, fail = 0;
function chk(name, cond, extra) {
  if (cond) { pass++; console.log('  ✓', name); }
  else { fail++; console.log('  ✗', name, extra === undefined ? '' : '→ ' + JSON.stringify(extra)); }
}

async function main() {
  await bootstrap();
  const room = await post('/api/room/create', { clientId: 'A', bestOf: 3, name: '红红', avatar: '😀' });
  const code = room.data.code;
  await post('/api/room/join', { clientId: 'B', code, name: '蓝蓝', avatar: '🐶' });
  const act = (w, t, e) => post('/api/action', Object.assign({ code, clientId: w, type: t }, e || {}));
  const state = async () => (await get('/api/state?code=' + code + '&clientId=A')).data.state;

  await act('A', 'sit', { seat: 0 }); await act('B', 'sit', { seat: 1 });

  // 打完一小局：猜拳（石头 vs 剪刀 → A 先手），A 往开口方向自杀式一发，B 得分
  async function playRound(selfShoot) {
    let s = await state();
    if (s.phase === 'rps') {
      await act('A', 'rps_choice', { choice: 0 });
      await act('B', 'rps_choice', { choice: 1 });
      s = await state();
      if (s.rpsResult && s.rpsResult.win === -1) { await act('A', 'rps_choice', { choice: 0 }); await act('B', 'rps_choice', { choice: 2 }); }
      await act('A', 'rps_start');
      s = await state();
    }
    const who = s.turn === 0 ? 'A' : 'B';
    await act(who, 'shoot', { angle: Math.PI / 2, power: 0.95 });   // 朝开口打，发射方自己掉出
    return state();
  }

  console.log('\n【1】第一小局结束');
  let s = await playRound();
  chk('进入小局结束态 roundEnd', s.phase === 'roundEnd', s.phase);
  chk('只加 1 分（0:1）', s.wins[0] === 0 && s.wins[1] === 1, s.wins);
  chk('有小局结算信息', !!s.roundResult, s.roundResult);
  chk('小局信息写对了赢家', s.roundResult && s.roundResult.winner === 1, s.roundResult);
  chk('此时没有整场结算信息（不弹再来一局）', s.matchResult === null, s.matchResult);
  const gap = s.nextAt - s.serverNow;
  chk('自动进下一小局的倒计时 ≈3 秒', gap > 2500 && gap <= 3100, gap);
  chk('小局提示里带比分', s.roundResult && s.roundResult.wins.join(':') === '0:1', s.roundResult && s.roundResult.wins);

  console.log('\n【2】3 秒后自动进入第二小局');
  await sleep(4000);
  s = await state();
  chk('已进入下一小局的猜拳', s.phase === 'rps', s.phase);
  chk('小局数 +1', s.gameNo === 2, s.gameNo);
  chk('小局结算信息已清空', s.roundResult === null, s.roundResult);
  chk('比分保留 0:1', s.wins[0] === 0 && s.wins[1] === 1, s.wins);

  console.log('\n【3】第二小局结束 = 满足胜利条件');
  s = await playRound();
  chk('直接进入整场结束 over', s.phase === 'over', s.phase);
  chk('整场结算取代小局结算', s.matchResult !== null && s.roundResult === null, { m: s.matchResult, r: s.roundResult });
  chk('整场赢家 = 蓝蓝(B)', s.matchResult && s.matchResult.winner === 1, s.matchResult);
  chk('最终比分 0:2', s.wins.join(':') === '0:2', s.wins);
  chk('没有自动推进倒计时', !s.nextAt, s.nextAt);

  console.log('\n【4】再来一局：单方确认不重开');
  await act('A', 'rematch');
  s = await state();
  chk('A 的确认被记录', s.rematch[0] === true && s.rematch[1] === false, s.rematch);
  chk('仍停在整场结算（等对方）', s.phase === 'over' && s.wins.join(':') === '0:2', { phase: s.phase, wins: s.wins });
  s = (await get('/api/state?code=' + code + '&clientId=B')).data.state;
  chk('B 能看到“对方还想再来一局”', s.rematch[0] === true, s.rematch);
  chk('重复确认不会出错', (await act('A', 'rematch')).ok);

  console.log('\n【5】双方确认 → 重开一场');
  await act('B', 'rematch');
  s = await state();
  chk('比分清零', s.wins.join(':') === '0:0', s.wins);
  chk('回到第 1 小局', s.gameNo === 1, s.gameNo);
  chk('进入猜拳重新开始', s.phase === 'rps', s.phase);
  chk('整场结算信息清空', s.matchResult === null && s.roundResult === null);
  chk('协商状态复位', s.rematch.join('') === 'falsefalse' && s.left.join('') === 'falsefalse', { re: s.rematch, left: s.left });

  console.log('\n【6】重开后第一小局仍然只加 1 分（不会一局 2:0）');
  s = await playRound();
  chk('比分 0:1 而非 0:2', s.wins.join(':') === '0:1', s.wins);
  chk('停在小局提示', s.phase === 'roundEnd', s.phase);

  console.log('\n【7】一方点返回首页 → 对方看到已离开 + 5 秒后房间解散');
  await sleep(4000);
  s = await playRound();                        // 第二小局，B 再得一分 → 整场结束
  chk('再次进入整场结束', s.phase === 'over' && s.wins.join(':') === '0:2', { p: s.phase, w: s.wins });
  await act('B', 'bye');                        // 蓝蓝点返回首页
  s = (await get('/api/state?code=' + code + '&clientId=A')).data.state;
  chk('A 看到对方已离开', s.left[1] === true, s.left);
  chk('房间设定 5 秒后解散', s.destroyAt > 0 && s.destroyAt - s.serverNow <= 5000, s.destroyAt - s.serverNow);
  const byeState = s;
  await act('A', 'rematch');
  s = (await state()).phase;
  chk('对方已离开后不能再开一局', s === 'over', s);
  await sleep(5600);
  const gone = await get('/api/state?code=' + code + '&clientId=A');
  chk('房间已销毁（404）', gone.status === 404, gone.status);

  console.log('\n通过 ' + pass + ' 项，失败 ' + fail + ' 项');

  process.exit(fail ? 1 : 0);
}
main().catch(e => { console.error(e); process.exit(1); });
