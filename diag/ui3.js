'use strict';
// 真实浏览器双开：小局提示 → 3 秒自动进下一小局 → 整场结算 → 再来一局协商 → 一方离开解散房间
const puppeteer = require('puppeteer-core');
const { spawn } = require('child_process');
const path = require('path');
const PORT = 8086, BASE = 'http://127.0.0.1:' + PORT;
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function post(p, b) { const r = await fetch(BASE + p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) }); return { ok: r.ok, data: await r.json() }; }
async function get(p) { const r = await fetch(BASE + p); return { ok: r.ok, data: await r.json() }; }

let pass = 0, fail = 0;
const chk = (n, c, x) => { if (c) { pass++; console.log('  ✓', n); } else { fail++; console.log('  ✗', n, x === undefined ? '' : '→ ' + JSON.stringify(x)); } };

const SNAP = () => {
  const mask = document.querySelector('#msgMask');
  const noteEl = document.querySelector('#msgNote');
  return {
    open: mask ? !mask.classList.contains('hidden') : false,
    title: (document.querySelector('#msgTitle') || {}).textContent || '',
    body: (document.querySelector('#msgBody') || {}).innerText || '',
    btns: [].slice.call(document.querySelectorAll('#msgRow .dbtn')).map(b => ({ t: b.textContent.trim(), disabled: b.disabled })),
    note: noteEl ? noteEl.innerText : ''
  };
};

async function main() {
  const srv = spawn(process.execPath, [path.join(__dirname, '..', 'dangai', 'server.js')], { env: { ...process.env, PORT: String(PORT) }, stdio: 'ignore' });
  await sleep(600);
  const room = await post('/api/room/create', { clientId: 'host-u', bestOf: 3, name: '红红', avatar: '😀' });
  const code = room.data.code;

  const browser = await puppeteer.launch({ executablePath: EDGE, headless: 'new', args: ['--no-sandbox', '--disable-dev-shm-usage', '--mute-audio'] });
  const mk = async () => {
    const ctx = await browser.createBrowserContext();
    const page = await ctx.newPage();
    await page.setViewport({ width: 460, height: 900 });
    const errs = [];
    page.on('pageerror', e => errs.push(e.message));
    page.on('console', m => { if (m.type() === 'error' && !/404|favicon/.test(m.text())) errs.push(m.text()); });
    await page.goto(BASE + '/online.html?room=' + code, { waitUntil: 'networkidle2' });
    await sleep(600);
    const cid = await page.evaluate(() => localStorage.getItem('dangai_client_id'));
    return { page, cid, errs };
  };
  const A = await mk(), B = await mk();
  console.log('两个客户端:', A.cid.slice(0, 6), B.cid.slice(0, 6));

  const act = (w, t, e) => post('/api/action', Object.assign({ code, clientId: w, type: t }, e || {}));
  const state = async () => (await get('/api/state?code=' + code + '&clientId=' + A.cid)).data.state;

  await act(A.cid, 'sit', { seat: 0 });
  await act(B.cid, 'sit', { seat: 1 });

  const snap = async p => p.evaluate(SNAP);
  const waitDialog = async (p, title, ms = 6000) => {
    const t0 = Date.now();
    while (Date.now() - t0 < ms) { const s = await snap(p); if (s.open && s.title.indexOf(title) >= 0) return s; await sleep(120); }
    return await snap(p);
  };
  // 等到页面上的弹窗满足条件（弹窗是异步重建的，不能一到就取快照）
  const waitFor = async (p, cond, ms = 6000) => {
    const t0 = Date.now(); let last = null;
    while (Date.now() - t0 < ms) { last = await snap(p); if (cond(last)) return last; await sleep(100); }
    return last;
  };
  // 等按钮真正可点再点（弹窗是异步重建的）
  const clickBtn = async (p, text, ms = 6000) => {
    const t0 = Date.now();
    while (Date.now() - t0 < ms) {
      const ok = await p.evaluate(t => {
        const bs = [].slice.call(document.querySelectorAll('#msgRow .dbtn'));
        const b = bs.filter(x => x.textContent.trim().indexOf(t) >= 0 && !x.disabled)[0];
        if (!b) return false; b.click(); return true;
      }, text);
      if (ok) return true;
      await sleep(120);
    }
    return false;
  };
  const playRound = async () => {
    let s = await state();
    if (s.phase === 'rps') {
      await act(A.cid, 'rps_choice', { choice: 0 });
      await act(B.cid, 'rps_choice', { choice: 1 });
      s = await state();
      if (s.rpsResult && s.rpsResult.win === -1) { await act(A.cid, 'rps_choice', { choice: 0 }); await act(B.cid, 'rps_choice', { choice: 2 }); }
      await act(A.cid, 'rps_start');
      s = await state();
    }
    const who = s.turn === 0 ? A.cid : B.cid;
    await act(who, 'shoot', { angle: Math.PI / 2, power: 0.95 });
    return state();
  };

  console.log('\n【1】小局结束的弹窗');
  await playRound();
  // 页面此时应该在看小局提示（B 端更清楚，A 端是被判负的一方）
  let sa = await waitDialog(A.page, '小局结束');
  chk('弹窗标题是「小局结束」', sa.title === '小局结束', sa.title);
  chk('写明谁赢了本小局', /赢得本小局/.test(sa.body), sa.body);
  chk('带当前比分', /当前比分\s*0\s*:\s*1/.test(sa.body.replace(/\s+/g, ' ')), sa.body);
  chk('没有「再来一局」按钮', !sa.btns.some(b => b.t.indexOf('再来一局') >= 0), sa.btns);
  chk('按钮是禁用的「即将开始下一小局」', sa.btns.length === 1 && sa.btns[0].disabled && sa.btns[0].t.indexOf('下一小局') >= 0, sa.btns);
  chk('有进入下一小局的倒计时', /第\s*2\s*小局将在\s*\d\s*秒后开始/.test(sa.body.replace(/\s+/g, ' ')), sa.body);
  const cd1 = (sa.body.match(/将在\s*(\d)\s*秒/) || [])[1];
  await sleep(1100);
  const sa2 = await snap(A.page);
  const cd2 = (sa2.body.match(/将在\s*(\d)\s*秒/) || [])[1];
  chk('倒计时在走', Number(cd2) < Number(cd1), { cd1, cd2 });

  console.log('\n【2】3 秒后自动进入下一小局');
  const rpsDlg = await waitDialog(A.page, '猜拳', 6000);
  chk('自动切到下一小局的猜拳弹窗', rpsDlg.title.indexOf('猜拳') >= 0, rpsDlg.title);

  console.log('\n【3】整场结束的弹窗');
  let s = await playRound();     // 第二小局，B 再得一分
  chk('服务端进入整场结束', s.phase === 'over' && s.wins.join(':') === '0:2', { p: s.phase, w: s.wins });
  const ova = await waitDialog(A.page, '比赛结束');
  chk('弹窗标题是「比赛结束」', ova.title === '比赛结束', ova.title);
  chk('写明谁赢了整场', /赢得整场比赛/.test(ova.body), ova.body);
  chk('带最终比分 0 : 2', /0\s*:\s*2/.test(ova.body.replace(/\s+/g, ' ')), ova.body);
  chk('有「再来一局」和「返回首页」两个按钮', ova.btns.length === 2 && ova.btns[0].t.indexOf('再来一局') >= 0 && ova.btns[1].t.indexOf('返回首页') >= 0, ova.btns);
  chk('两个按钮都可点', ova.btns.every(b => !b.disabled), ova.btns);

  console.log('\n【4】一方确认再来一局');
  chk('A 能点到「再来一局」', await clickBtn(A.page, '再来一局'));
  const afterA = await waitFor(A.page, s => s.btns[0] && s.btns[0].t.indexOf('等待对方确认') >= 0);
  chk('确认方按钮变成「等待对方确认」且禁用', afterA.btns[0].t.indexOf('等待对方确认') >= 0 && afterA.btns[0].disabled, afterA.btns);
  chk('确认方仍保留返回首页的退路', afterA.btns.some(b => b.t.indexOf('返回首页') >= 0 && !b.disabled), afterA.btns);
  const bWait = await waitFor(B.page, s => /对方还想再来一局/.test(s.note));
  chk('另一方按钮仍是「再来一局」可点', bWait.btns.some(b => b.t.indexOf('再来一局') >= 0 && !b.disabled), bWait.btns);
  chk('另一方看到「对方还想再来一局」小字', /对方还想再来一局/.test(bWait.note), bWait.note);
  chk('此时还没重开', (await state()).wins.join(':') === '0:2', (await state()).wins);

  console.log('\n【5】另一方也确认 → 重开一场');
  chk('B 能点到「再来一局」', await clickBtn(B.page, '再来一局'));
  await sleep(600);
  s = await state();
  chk('比分清零重开', s.wins.join(':') === '0:0' && s.phase === 'rps', { w: s.wins, p: s.phase });
  const reopenA = await waitDialog(A.page, '猜拳');
  chk('A 端回到新一场的猜拳', reopenA.title.indexOf('猜拳') >= 0, reopenA.title);

  console.log('\n【6】一方返回首页 → 另一方看到已离开 + 5 秒解散');
  await playRound();                      // 新一场第一小局
  await sleep(4000);                      // 等自动进入第二小局
  await playRound();                      // 第二小局 → 整场结束（0:2）
  const ova2 = await waitDialog(A.page, '比赛结束');
  chk('再次进入整场结算', ova2.title === '比赛结束', ova2.title);
  chk('B 端能点到「返回首页」', await clickBtn(B.page, '返回首页'));
  const leftDlg = await waitFor(A.page, s => s.btns.some(b => b.t.indexOf('对方已离开') >= 0));
  chk('A 的按钮变成「对方已离开」且禁用', leftDlg.btns.some(b => b.t.indexOf('对方已离开') >= 0 && b.disabled), leftDlg.btns);
  chk('A 看到房间将在 N 秒后解散', /房间将在\s*\d\s*秒后解散/.test(leftDlg.note), leftDlg.note);
  chk('A 不能再点再来一局', !leftDlg.btns.some(b => b.t.indexOf('再来一局') >= 0 && !b.disabled), leftDlg.btns);
  await sleep(6000);
  const goneDlg = await snap(A.page);
  chk('房间销毁后提示「房间已解散」', goneDlg.open && goneDlg.title.indexOf('房间已解散') >= 0, goneDlg.title);

  const errs = A.errs.concat(B.errs);
  chk('无页面脚本错误', errs.length === 0, errs.slice(0, 4));

  console.log('\n通过 ' + pass + ' 项，失败 ' + fail + ' 项');
  await browser.close(); srv.kill(); process.exit(fail ? 1 : 0);
}
main().catch(e => { console.error('ERR', e); process.exit(1); });
