'use strict';
// 诊断用：两个无头客户端复刻 online.html 的“本地演算 + 上报比对”协议，
// 测量「发射 → 可以再次操作」的耗时，并检查棋子异常消失。
const { spawn } = require('child_process');
const path = require('path');

const PORT = 8099;
const BASE = 'http://127.0.0.1:' + PORT;

// ---- 与服务端逐字一致的物理 ----
const S = 620, R = 22, PR = 44, MAX_SPEED = 3000, FRICTION = 2100;
const REST_WALL = 0.80, REST_PILLAR = 0.86, REST_COVER = 0.35;
const STOP_SPEED = 9, FIXED = 1 / 240;
const PILLAR = { x: S / 2, y: S / 2, r: PR };

function step(covers, dt) {
  for (let i = 0; i < covers.length; i++) {
    const c = covers[i];
    if (!c.active) continue;
    const sp = Math.hypot(c.vx, c.vy);
    if (sp > 0) { const ns = Math.max(0, sp - FRICTION * dt); const k = ns / sp; c.vx *= k; c.vy *= k; }
    c.x += c.vx * dt; c.y += c.vy * dt;
    if (c.x - c.r < 0) { c.x = c.r; if (c.vx < 0) c.vx = -c.vx * REST_WALL; }
    if (c.x + c.r > S) { c.x = S - c.r; if (c.vx > 0) c.vx = -c.vx * REST_WALL; }
    if (c.y - c.r < 0) { c.y = c.r; if (c.vy < 0) c.vy = -c.vy * REST_WALL; }
    if (c.y > S) c.active = false;
  }
  for (let i = 0; i < covers.length; i++) {
    const c = covers[i]; if (!c.active) continue;
    const dx = c.x - PILLAR.x, dy = c.y - PILLAR.y, d = Math.hypot(dx, dy), min = c.r + PILLAR.r;
    if (d < min && d > 0.0001) {
      const nx = dx / d, ny = dy / d;
      c.x = PILLAR.x + nx * min; c.y = PILLAR.y + ny * min;
      const vn = c.vx * nx + c.vy * ny;
      if (vn < 0) { c.vx -= (1 + REST_PILLAR) * vn * nx; c.vy -= (1 + REST_PILLAR) * vn * ny; }
    }
  }
  const a = covers[0], b = covers[1];
  if (a.active && b.active) {
    const ddx = b.x - a.x, ddy = b.y - a.y, dd = Math.hypot(ddx, ddy), mn = a.r + b.r;
    if (dd < mn && dd > 0.0001) {
      const nnx = ddx / dd, nny = ddy / dd, ov = (mn - dd) / 2;
      a.x -= nnx * ov; a.y -= nny * ov; b.x += nnx * ov; b.y += nny * ov;
      const rvx = a.vx - b.vx, rvy = a.vy - b.vy, vn2 = rvx * nnx + rvy * nny;
      if (vn2 > 0) {
        const imp = -(1 + REST_COVER) * vn2 / 2;
        a.vx += imp * nnx; a.vy += imp * nny; b.vx -= imp * nnx; b.vy -= imp * nny;
      }
    }
  }
}
const settled = cs => cs.every(c => !c.active || Math.hypot(c.vx, c.vy) <= STOP_SPEED);

// ---- HTTP ----
async function post(p, body) {
  const r = await fetch(BASE + p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  return { ok: r.ok, data: await r.json() };
}
async function get(p) {
  const r = await fetch(BASE + p);
  return { ok: r.ok, data: await r.json() };
}

class Bot {
  constructor(id, silence) { this.id = id; this.silence = silence; this.sim = null; this.lastSeq = -1; this.reports = 0; this.shots = 0; }
  start() { this.timer = setInterval(() => this.tick(), 150); }
  stop() { clearInterval(this.timer); }
  async act(type, extra) {
    const r = await post('/api/action', Object.assign({ code: this.code, clientId: this.id, type }, extra || {}));
    if (r.ok) this.st = r.data.state;
    return r;
  }
  report() {
    if (!this.sim) return;
    const seq = this.sim.seq >= 0 ? this.sim.seq : (this.st && this.st.sim ? this.st.sim.seq : -1);
    if (seq < 0) return;
    this.sim.seq = seq; this.sim.reported = true; this.reports++;
    const result = this.sim.covers.map(c => ({ active: !!c.active, x: Math.round(c.x * 2) / 2, y: Math.round(c.y * 2) / 2 }));
    this.act('sim_result', { seq, result });
  }
  animate(dt) {
    const s = this.sim; if (!s || !s.active) return;
    s.acc += dt;
    let g = 0;
    while (s.acc >= FIXED && g < 30) { step(s.covers, FIXED); s.acc -= FIXED; g++; }
    s.simTime += dt;
    if (!settled(s.covers)) s.stillTime = 0; else s.stillTime += dt;
    if ((s.stillTime > 0.35 || s.simTime > 16) && !s.digestSent) { s.digestSent = true; if (!this.silence) this.report(); }
  }
  tick() {
    if (this.raf) { const dt = Math.min(0.05, (Date.now() - this.raf) / 1000); this.raf = Date.now(); this.animate(dt); }
    else this.raf = Date.now();
    if (!this.code) return;
    get('/api/state?code=' + this.code + '&clientId=' + this.id).then(r => {
      if (!r.ok) return;
      this.st = r.data.state; this.seat = r.data.seat;
      const st = this.st;
      if (st.sim && st.phase === 'simulating') {
        const selfLaunched = this.sim && this.sim.active && this.sim.seq < 0;
        if (st.sim.seq !== this.lastSeq && !selfLaunched) {
          this.sim = {
            active: true, acc: 0, simTime: 0, stillTime: 0, seq: st.sim.seq, digestSent: false, reported: false,
            covers: st.sim.start.map(c => ({ x: c.x, y: c.y, vx: c.vx, vy: c.vy, r: c.r, owner: c.owner, active: c.active }))
          };
          const sc = this.sim.covers.find(c => c.owner === st.sim.shooter);
          const sp = MAX_SPEED * st.sim.power;
          sc.vx = Math.cos(st.sim.angle) * sp; sc.vy = Math.sin(st.sim.angle) * sp;
          this.lastSeq = st.sim.seq;
        } else if (selfLaunched && st.sim.seq >= 0) {
          this.sim.seq = st.sim.seq; this.lastSeq = st.sim.seq;
          if (this.sim.digestSent && !this.sim.reported && !this.silence) { this.sim.reported = true; this.report(); }
        }
      } else if (st.phase !== 'simulating' && this.sim && this.sim.active) {
        this.sim.active = false; this.sim = null;
      }
    });
  }
}

const sleep = ms => new Promise(r => setTimeout(r, ms));
async function waitFor(fn, timeout = 25000, stepMs = 50) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeout) { const v = await fn(); if (v) return { v, ms: Date.now() - t0 }; await sleep(stepMs); }
  return { v: null, ms: Date.now() - t0 };
}

async function main() {
  const srv = spawn(process.execPath, [path.join(__dirname, '..', 'dangai', 'server.js')], { env: Object.assign({}, process.env, { PORT: String(PORT) }), stdio: 'ignore' });
  await sleep(700);

  const a = new Bot('botA'), b = new Bot('botB');
  const room = await post('/api/room/create', { clientId: a.id, bestOf: 3, name: 'A', avatar: '😀' });
  const code = room.data.code;
  a.code = b.code = code;
  await post('/api/room/join', { clientId: b.id, code, name: 'B', avatar: '🐶' });
  await a.act('sit', { seat: 0 });
  await b.act('sit', { seat: 1 });
  a.start(); b.start();
  await sleep(300);
  await a.act('rps_choice', { choice: 0 });
  await b.act('rps_choice', { choice: 1 });
  await sleep(200);
  // 谁赢了猜拳谁先手
  const whoseTurn = () => a.st.turn;
  await waitFor(() => a.st && a.st.rpsResult);
  await a.act('rps_start');
  await sleep(300);
  const shooter = whoseTurn() === 0 ? a : b;
  console.log('先手 =', whoseTurn() === 0 ? 'A(red)' : 'B(blue)', 'phase=', a.st.phase);

  // ---- 场景1：双方都上报 ----
  const times = [];
  for (let i = 0; i < 3; i++) {
    // 确保轮到 shooter
    let guard = 0;
    while (a.st.turn !== shooter.seat && guard++ < 20) {
      // 对方也打一枪
      break;
    }
    const sh = a.st.turn === 0 ? a : b;
    const t0 = Date.now();
    sh.sim = {
      active: true, acc: 0, simTime: 0, stillTime: 0, seq: -1, digestSent: false, reported: false,
      covers: a.st.covers.map(c => ({ x: c.x, y: c.y, vx: c.vx, vy: c.vy, r: c.r, owner: c.owner, active: c.active }))
    };
    const sc = sh.sim.covers.find(c => c.owner === sh.seat);
    const ang = Math.PI / 2 + (i - 1) * 0.15, pw = 0.9;
    const sp = MAX_SPEED * pw;
    sc.vx = Math.cos(ang) * sp; sc.vy = Math.sin(ang) * sp;
    await sh.act('shoot', { angle: ang, power: pw });
    const r = await waitFor(() => a.st.phase !== 'simulating');
    times.push(r.ms);
    console.log(`  第${i + 1}枪: 发射→可操作 ${r.ms}ms  phase=${a.st.phase} 覆盖=${JSON.stringify(a.st.covers.map(c => [c.owner, c.active, Math.round(c.x), Math.round(c.y)]))}  mismatch=${a.st.lastMismatch}`);
    await sleep(1800); // 等自动进下一局/猜拳
    if (a.st.phase === 'rps') { await a.act('rps_choice', { choice: 0 }); await b.act('rps_choice', { choice: 1 }); await waitFor(() => a.st && a.st.rpsResult); await a.act('rps_start'); }
  }
  console.log('场景1 平均耗时:', Math.round(times.reduce((x, y) => x + y, 0) / times.length), 'ms', times);

  // ---- 场景2：对手不上报（模拟后台标签页） ----
  a.stop(); b.stop();
  b.silence = true; a.silence = false;
  a.start(); b.start();
  const sh2 = a.st.turn === 0 ? a : b;
  const t1 = Date.now();
  sh2.sim = {
    active: true, acc: 0, simTime: 0, stillTime: 0, seq: -1, digestSent: false, reported: false,
    covers: a.st.covers.map(c => ({ x: c.x, y: c.y, vx: c.vx, vy: c.vy, r: c.r, owner: c.owner, active: c.active }))
  };
  const sc2 = sh2.sim.covers.find(c => c.owner === sh2.seat);
  sc2.vx = Math.cos(Math.PI / 2) * 3000 * 0.9; sc2.vy = Math.sin(Math.PI / 2) * 3000 * 0.9;
  await sh2.act('shoot', { angle: Math.PI / 2, power: 0.9 });
  const r2 = await waitFor(() => a.st.phase !== 'simulating', 30000);
  console.log('场景2（对手不上报）耗时:', r2.ms, 'ms  phase=', a.st.phase);
  console.log('服务端 sim.reports:', JSON.stringify(a.st.sim ? a.st.sim.reports.map(x => !!x) : null));

  a.stop(); b.stop(); srv.kill();
  process.exit(0);
}
main().catch(e => { console.error('ERR', e); process.exit(1); });
