'use strict';
// 线上耐心版验收：每步都等按钮真正出现且可点，完整走完 建房→就座→猜拳→发射→结算
const puppeteer = require('puppeteer-core');
const BASE = 'https://dangai-battle.app.workbuddy.host';
const SC = 'SYEOFWKG5U';
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const sleep = ms => new Promise(r => setTimeout(r, ms));
let pass = 0, fail = 0;
const chk = (n, c, x) => { if (c) { pass++; console.log('  ✓', n); } else { fail++; console.log('  ✗', n, x === undefined ? '' : '→ ' + JSON.stringify(x)); } };

const SNAP = () => {
  const c = document.querySelector('#cv'), ctx = c.getContext('2d');
  const d = ctx.getImageData(0, 0, c.width, c.height).data;
  let red = 0, blue = 0;
  for (let p = 0; p < d.length; p += 4 * 97) {
    const r = d[p], g = d[p + 1], b = d[p + 2];
    if (r > 150 && g < 110 && b < 110) red++;
    if (b > 150 && r < 120 && g < 160) blue++;
  }
  const mask = document.querySelector('#msgMask');
  const vis = id => { const e = document.getElementById(id); return e && !e.classList.contains('hidden'); };
  return {
    red, blue,
    view: vis('game') ? 'game' : vis('room') ? 'room' : 'lobby',
    locked: document.querySelector('#powerBtn').disabled,
    hint: document.querySelector('#hint').textContent,
    turnInfo: document.querySelector('#turnInfo').textContent,
    dlg: mask && !mask.classList.contains('hidden'),
    title: (document.querySelector('#msgTitle') || {}).textContent,
    body: (document.querySelector('#msgBody') || {}).textContent.replace(/\s+/g, ' ').slice(0, 200),
    btns: [].slice.call(document.querySelectorAll('#msgRow .dbtn')).map(b => ({ t: b.textContent.trim(), off: b.disabled })),
    code: (document.querySelector('#roomCode') || {}).textContent
  };
};

async function waitSnap(page, cond, ms = 20000, tag = '') {
  const t0 = Date.now(); let s = null;
  while (Date.now() - t0 < ms) { s = await page.evaluate(SNAP); if (cond(s)) return s; await sleep(200); }
  if (tag) console.log('    超时[' + tag + ']:', JSON.stringify(s));
  return s;
}

async function main() {
  const browser = await puppeteer.launch({ executablePath: EDGE, headless: 'new', args: ['--no-sandbox', '--mute-audio'] });
  const errs = [];
  const mk = async tag => {
    const ctx = await browser.createBrowserContext();
    const p = await ctx.newPage();
    await p.setViewport({ width: 900, height: 780 });
    p.on('pageerror', e => errs.push(tag + ' pageerror: ' + e.message));
    return p;
  };
  const A = await mk('A'), B = await mk('B');

  // 建房 + 就座
  await A.goto(BASE + '/online.html?sharecode=' + SC, { waitUntil: 'networkidle2', timeout: 45000 });
  await sleep(700);
  await A.click('#createBtn');
  const r1 = await waitSnap(A, s => s.view === 'room' && /^[A-Z0-9]{5}$/.test(s.code.trim()), 15000, '建房');
  chk('创建房间成功', r1.view === 'room' && /^[A-Z0-9]{5}$/.test(r1.code.trim()), r1.code);
  const code = r1.code.trim();
  console.log('    房号:', code);
  await A.click('#seat0');
  await sleep(800);

  // B 进房就座
  await B.goto(BASE + '/online.html?room=' + code + '&sharecode=' + SC, { waitUntil: 'networkidle2', timeout: 45000 });
  const r2 = await waitSnap(B, s => s.view === 'room', 15000, 'B进房');
  chk('邀请链接自动进房', r2.view === 'room', r2.view);
  await B.click('#seat1');
  await sleep(1000);

  // 猜拳：两页交替处理，直到双方进入瞄准态
  let aimA = null, aimB = null;
  for (let i = 0; i < 70; i++) {
    // A 出石头、B 出剪刀，避免一直平局
    await A.evaluate(() => {
      const bs = [].slice.call(document.querySelectorAll('#msgRow .dbtn'));
      const c = bs.find(x => x.textContent.indexOf('石头') >= 0 && !x.disabled);
      if (c) { c.click(); return; }
      const st = bs.find(x => x.textContent.indexOf('开始对局') >= 0 && !x.disabled);
      if (st) st.click();
    });
    await B.evaluate(() => {
      const bs = [].slice.call(document.querySelectorAll('#msgRow .dbtn'));
      const c = bs.find(x => x.textContent.indexOf('剪刀') >= 0 && !x.disabled);
      if (c) { c.click(); return; }
      const st = bs.find(x => x.textContent.indexOf('开始对局') >= 0 && !x.disabled);
      if (st) st.click();
    });
    await sleep(350);
    const sa = await A.evaluate(SNAP), sb = await B.evaluate(SNAP);
    aimA = sa; aimB = sb;
    const ok = x => x.view === 'game' && x.turnInfo.indexOf('轮到') >= 0 && !x.dlg;
    if (ok(sa) && ok(sb)) break;
  }
  chk('猜拳完成，双方进入瞄准态', aimA.turnInfo.indexOf('轮到') >= 0 && !aimA.dlg, { turn: aimA.turnInfo, dlg: aimA.title });
  console.log('    轮次:', aimA.turnInfo, '| B端:', aimB.turnInfo);

  // 发射
  const shooter = aimA.turnInfo.indexOf('（你）') >= 0 ? A : B;   // A 端带“（你）”说明轮到 A
  const other = shooter === A ? B : A;
  const pre = await other.evaluate(SNAP);
  chk('对手端在对方回合锁定', pre.locked === true, pre.locked);
  console.log('    由', shooter === A ? 'A' : 'B', '发射（A 端轮次文字：' + aimA.turnInfo + '）');

  await shooter.bringToFront();
  const pb = await (await shooter.$('#powerBtn')).boundingBox();
  const t0 = Date.now();
  await shooter.mouse.move(pb.x + pb.width / 2, pb.y + pb.height / 2);
  await shooter.mouse.down();
  await sleep(1100);
  await shooter.mouse.up();

  let unlock = null, anim = 0, missing = 0, end = null;
  const trace = [];
  for (let i = 0; i < 160; i++) {
    await sleep(100);
    const s = await other.evaluate(SNAP);
    if (i % 5 === 0) trace.push(Math.round((Date.now() - t0) / 100) / 10 + 's:' + (s.locked ? '锁' : '开') + '/' + s.hint.slice(0, 4));
    if (s.hint.indexOf('滚动') >= 0) { anim++; if (s.red === 0 || s.blue === 0) missing++; }
    if (s.dlg && (s.title.indexOf('小局') >= 0 || s.title.indexOf('比赛') >= 0)) { end = s; break; }
    if (unlock === null && !s.locked && i > 2) unlock = Date.now() - t0;
    if (unlock !== null && i > 18) break;
  }
  chk('对手端看到滚动动画', anim > 0, anim);
  chk('动画期间棋子未消失', missing === 0, { anim, missing });
  chk('对手端及时解锁（<6s）', unlock !== null && unlock < 6000, unlock);
  console.log('    解锁耗时:', unlock, 'ms');
  if (unlock === null || unlock > 5000) console.log('    !! 等待轨迹:', trace.join(' '));

  if (end) {
    console.log('    小局弹窗:', end.title, '|', end.body);
    console.log('    按钮:', JSON.stringify(end.btns));
    chk('小局弹窗不含「再来一局」', end.btns.every(b => b.t.indexOf('再来一局') < 0), end.btns);
  } else {
    console.log('    本枪未结束小局（正常，继续对打）');
  }
  chk('页面无脚本错误', errs.length === 0, errs.slice(0, 3));

  console.log('\n通过 ' + pass + ' 项，失败 ' + fail + ' 项');
  await browser.close();
  process.exit(fail ? 1 : 0);
}
main().catch(e => { console.error('ERR', e.message); process.exit(1); });
