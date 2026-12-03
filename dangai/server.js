'use strict';

// 弹盖 · 房间制联机服务器
// 结算模型：发射即定案。shoot 请求内当场用权威物理算完（实测 0.02ms），
// 同一次响应里返回动画起点快照 + 终局位置，两端各自播动画即可，服务端不等任何人。
// 启动：node server.js   端口：process.env.PORT || 8080

var http = require('http');
var fs = require('fs');
var path = require('path');

var PORT = process.env.PORT || 8080;
var ROOT = __dirname;

// ---------- 物理常量（与单机版一致） ----------
var S = 620, R = 22, PR = 44;
var MAX_SPEED = 3000, FRICTION = 2100;
var REST_WALL = 0.80, REST_PILLAR = 0.86, REST_COVER = 0.35;
var STOP_SPEED = 9, FIXED = 1 / 240, MIN_POWER = 0.02;

var PILLAR = { x: S / 2, y: S / 2, r: PR };

// 小局结束后展示「谁赢了本小局」的时长，倒计时结束自动进下一小局（不询问任何人）
var ROUND_PAUSE = 3000;
// 整场结束后一方点返回首页，房间再保留多久才解散（让对方看到“对方已离开”）
var LEAVE_GRACE = 5000;

function makeCovers() {
  return [
    { x: S * 0.25, y: S / 2, vx: 0, vy: 0, r: R, owner: 0, active: true },
    { x: S * 0.75, y: S / 2, vx: 0, vy: 0, r: R, owner: 1, active: true }
  ];
}

function stepPhysics(covers, dt, collector) {
  var i, c, sp;
  for (i = 0; i < covers.length; i++) {
    c = covers[i];
    if (!c.active) continue;
    sp = Math.hypot(c.vx, c.vy);
    if (sp > 0) {
      var ns = Math.max(0, sp - FRICTION * dt);
      var k = ns / sp; c.vx *= k; c.vy *= k;
    }
    c.x += c.vx * dt; c.y += c.vy * dt;
    if (c.x - c.r < 0) { c.x = c.r; if (c.vx < 0) c.vx = -c.vx * REST_WALL; }
    if (c.x + c.r > S) { c.x = S - c.r; if (c.vx > 0) c.vx = -c.vx * REST_WALL; }
    if (c.y - c.r < 0) { c.y = c.r; if (c.vy < 0) c.vy = -c.vy * REST_WALL; }
    if (c.y > S) c.active = false;
  }
  for (i = 0; i < covers.length; i++) {
    c = covers[i];
    if (!c.active) continue;
    var dx = c.x - PILLAR.x, dy = c.y - PILLAR.y;
    var d = Math.hypot(dx, dy), min = c.r + PILLAR.r;
    if (d < min && d > 0.0001) {
      var nx = dx / d, ny = dy / d;
      c.x = PILLAR.x + nx * min; c.y = PILLAR.y + ny * min;
      var vn = c.vx * nx + c.vy * ny;
      if (vn < 0) { c.vx -= (1 + REST_PILLAR) * vn * nx; c.vy -= (1 + REST_PILLAR) * vn * ny; }
    }
  }
  var a = covers[0], b = covers[1];
  if (a.active && b.active) {
    var ddx = b.x - a.x, ddy = b.y - a.y;
    var dd = Math.hypot(ddx, ddy), mn = a.r + b.r;
    if (dd < mn && dd > 0.0001) {
      var nnx = ddx / dd, nny = ddy / dd;
      var ov = (mn - dd) / 2;
      a.x -= nnx * ov; a.y -= nny * ov;
      b.x += nnx * ov; b.y += nny * ov;
      var rvx = a.vx - b.vx, rvy = a.vy - b.vy;
      var vn2 = rvx * nnx + rvy * nny;
      if (vn2 > 0) {   // V2 修正：原 vn2<0 符号错误导致撞击冲量从不触发
        var imp = -(1 + REST_COVER) * vn2 / 2;
        a.vx += imp * nnx; a.vy += imp * nny;
        b.vx -= imp * nnx; b.vy -= imp * nny;
        if (collector) collector.hit = true;   // 本回合发生碰撞（用于命中计数）
      }
    }
  }
}

function settled(covers) {
  for (var i = 0; i < covers.length; i++) {
    var c = covers[i];
    if (c.active && Math.hypot(c.vx, c.vy) > STOP_SPEED) return false;
  }
  return true;
}

// ---------- 房间 ----------
var rooms = Object.create(null);

function genCode() {
  var chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  var s = '';
  for (var i = 0; i < 5; i++) s += chars[Math.floor(Math.random() * chars.length)];
  return s;
}

var AVATARS = ['😀','😄','😊','🤓','😎','🥳','🐱','🐶','🦊','🐼','🐯','🦁','🐸','🐵','🦄','🐙'];
function defaultProfile() {
  return { name: '玩家', avatar: AVATARS[Math.floor(Math.random() * AVATARS.length)] };
}

function validBo(n){ n=Number(n); return Number.isInteger(n) && n>=3 && n<=21 && n%2===1; }

function newRoom(bestOf, hostId, profile) {
  if(!validBo(bestOf)) bestOf=3;
  var code = genCode();
  while (rooms[code]) code = genCode();
  var room = {
    code: code,
    bestOf: bestOf || 3,
    winsNeeded: ((bestOf || 3) + 1) / 2,
    seats: [null, null],          // 战斗席：clientId，0=红方 1=蓝方
    audience: [],                 // 观众席：clientId 列表
    profiles: Object.create(null),// clientId -> {name, avatar}
    lastSeen: Object.create(null),
    host: hostId,                 // 房主
    phase: 'waiting',             // waiting|rps|aim|roundEnd|over|drawAsk（发射不再有 simulating 等待态）
    wins: [0, 0],
    hits: [0, 0],                 // 每局双方命中数：自己回合内撞到对方 +1（每回合封顶）
    gameNo: 1,
    round: 0,
    turn: 0,
    firstDrawRequester: null,
    drawRequester: null,
    rps: [null, null],
    rpsResult: null,
    covers: makeCovers(),
    aimAngle: [0, Math.PI],
    // ---- 结算信息（两套，互斥） ----
    roundResult: null,      // 小局结束：{winner:-1|0|1, reason, gameNo, wins}，只提示、不询问
    nextAt: 0,              // 小局结束后自动进入下一小局的时刻（ROUND_PAUSE 倒计时）
    matchResult: null,      // 整场结束：{winner, reason, wins, gameNo}，取代小局提示
    rematch: [false, false],// 整场结束后每人的“再来一局”确认
    left: [false, false],   // 整场结束后每人是否点了返回首页/离开
    destroyAt: 0,           // 房间解散时刻（有人离开后 5 秒）
    winner: null,
    version: 0,
    simTime: 0,
    stillTime: 0,
    acc: 0,
    simSeq: 0,
    sim: null,              // 最近一次发射会话：{seq,shooter,angle,power,start}，仅供两端播动画
    createdAt: Date.now()
  };
  room.profiles[hostId] = profile || defaultProfile();
  room.lastSeen[hostId] = Date.now();
  return room;
}

function online(room, clientId) {
  return !!clientId && (Date.now() - (room.lastSeen[clientId] || 0) < 20000);
}

// 返回 0/1=战斗席，-1=观众席，-2=不在房间
function memberSeat(room, clientId) {
  if (room.seats[0] === clientId) return 0;
  if (room.seats[1] === clientId) return 1;
  if (room.audience.indexOf(clientId) >= 0) return -1;
  return -2;
}
function inRoom(room, clientId) { return memberSeat(room, clientId) >= -1; }
function bothSeatsFilled(room) { return !!(room.seats[0] && room.seats[1]); }
function bothPresent(room) { return bothSeatsFilled(room) && online(room, room.seats[0]) && online(room, room.seats[1]); }

function touch(room, clientId) { room.lastSeen[clientId] = Date.now(); room.version++; }

function detach(room, clientId) {
  for (var i = 0; i < 2; i++) if (room.seats[i] === clientId) room.seats[i] = null;
  var idx = room.audience.indexOf(clientId);
  if (idx >= 0) room.audience.splice(idx, 1);
}

function joinRoom(room, clientId, profile) {
  var s = memberSeat(room, clientId);
  if (s === -2) {
    if (room.audience.length >= 30) return -3; // 观众席上限
    room.audience.push(clientId);
    room.profiles[clientId] = profile || defaultProfile();
  }
  room.lastSeen[clientId] = Date.now();
  room.version++;
  return memberSeat(room, clientId);
}

function resetRound(room) {
  room.covers = makeCovers();
  room.aimAngle = [0, Math.PI];
  room.round = 0;
  room.hits = [0, 0];
  room.firstDrawRequester = null;
  room.drawRequester = null;
  room.rps = [null, null];
  room.rpsResult = null;
  room.winner = null;
  room.sim = null;
  room.roundResult = null;
  room.nextAt = 0;
  room.matchResult = null;
  room.rematch = [false, false];
  room.left = [false, false];
  room.destroyAt = 0;
  room.phase = bothSeatsFilled(room) ? 'rps' : 'waiting';
  room.version++;
}
function resetMatch(room) {
  room.wins = [0, 0]; room.gameNo = 1; resetRound(room);
}

function takeSeat(room, clientId, seat) {
  if (seat !== 0 && seat !== 1) return { ok: false, error: '无效座位' };
  if (room.seats[seat] && room.seats[seat] !== clientId) return { ok: false, error: '该座位已有玩家' };
  var prev = memberSeat(room, clientId);
  if (prev === seat) return { ok: true };
  var wasPlayer = (prev === 0 || prev === 1);
  detach(room, clientId);
  room.seats[seat] = clientId;
  if (!room.profiles[clientId]) room.profiles[clientId] = defaultProfile();
  room.lastSeen[clientId] = Date.now();
  room.version++;
  if (wasPlayer) resetMatch(room);            // 有人离开战斗席，比赛重置
  if (bothSeatsFilled(room) && room.phase === 'waiting') { room.phase = 'rps'; room.version++; }
  return { ok: true };
}

function standUp(room, clientId) {
  var s = memberSeat(room, clientId);
  if (s !== 0 && s !== 1) return { ok: false, error: '你不在战斗席' };
  detach(room, clientId);
  room.audience.push(clientId);
  resetMatch(room);
  room.version++;
  return { ok: true };
}

function setProfile(room, clientId, name, avatar) {
  if (!inRoom(room, clientId)) return { ok: false, error: '不在房间' };
  var p = room.profiles[clientId] || (room.profiles[clientId] = defaultProfile());
  if (typeof name === 'string' && name.trim()) p.name = name.trim().slice(0, 12);
  if (typeof avatar === 'string' && avatar) p.avatar = avatar.slice(0, 8);
  room.version++;
  return { ok: true };
}

function setBestOf(room, clientId, bestOf) {
  if (room.host !== clientId) return { ok: false, error: '只有房主能修改赛制' };
  if (!validBo(bestOf)) return { ok: false, error: '无效赛制（需为 3~21 的奇数）' };
  if (room.bestOf === Number(bestOf)) return { ok: true };
  room.bestOf = Number(bestOf);
  room.winsNeeded = (room.bestOf + 1) / 2;
  resetMatch(room);
  room.version++;
  return { ok: true };
}

function memberInfo(room, clientId) {
  if (!clientId) return null;
  var p = room.profiles[clientId] || defaultProfile();
  return { id: clientId, name: p.name, avatar: p.avatar, online: online(room, clientId) };
}

function publicState(room) {
  return {
    code: room.code,
    version: room.version,
    phase: room.phase,
    bestOf: room.bestOf,
    host: room.host,
    wins: room.wins.slice(),
    hits: room.hits.slice(),
    gameNo: room.gameNo,
    round: room.round,
    turn: room.turn,
    rps: room.rps.slice(),
    rpsResult: room.rpsResult,
    covers: room.covers.map(function (c) {
      return { x: c.x, y: c.y, vx: c.vx || 0, vy: c.vy || 0, r: c.r, owner: c.owner, active: c.active };
    }),
    aimAngle: room.aimAngle.slice(),
    // 结算信息（两套互斥）：小局提示 / 整场结算 + 再来一局协商状态
    roundResult: room.roundResult,
    nextAt: room.nextAt,
    matchResult: room.matchResult,
    rematch: room.rematch.slice(),
    left: room.left.slice(),
    destroyAt: room.destroyAt,
    serverNow: Date.now(),      // 供客户端算倒计时，避免本机时钟偏差
    winner: room.winner,
    firstDrawRequester: room.firstDrawRequester,
    drawRequester: room.drawRequester,
    seats: [memberInfo(room, room.seats[0]), memberInfo(room, room.seats[1])],
    audience: room.audience.map(function (id) { return memberInfo(room, id); }),
    seatsFilled: bothSeatsFilled(room),
    sim: room.sim ? {
      seq: room.sim.seq,
      shooter: room.sim.shooter,
      angle: room.sim.angle,
      power: room.sim.power,
      start: room.sim.start.map(function (c) { return { x: c.x, y: c.y, vx: c.vx || 0, vy: c.vy || 0, r: c.r, owner: c.owner, active: c.active }; })
    } : null
  };
}

function pname(room, i) {
  var id = room.seats[i];
  return (id && room.profiles[id]) ? room.profiles[id].name : ('玩家' + (i + 1));
}

// 进入下一小局：只清盘面，比分保留（resetRound 不动 wins）
function resetRoundForNext(room) { resetRound(room); }

// 整场结束后双方都同意再来一局：清零比分重开一场
function startNewMatch(room) {
  room.wins = [0, 0];
  room.gameNo = 1;
  room.winner = null;
  room.matchResult = null;
  room.rematch = [false, false];
  room.left = [false, false];
  room.destroyAt = 0;
  resetRound(room);
}

function applyRps(room) {
  var a = room.rps[0], b = room.rps[1];
  if (a === null || b === null) return;
  var win = -1;
  if (a !== b) {
    if ((a === 0 && b === 1) || (a === 1 && b === 2) || (a === 2 && b === 0)) win = 0;
    else win = 1;
  }
  var rpsNames = ['石头', '剪刀', '布'];
  room.rpsResult = {
    win: win,
    text: win === -1
      ? '双方都出「' + rpsNames[a] + '」，平局，重新猜拳。'
      : pname(room, win) + ' 出「' + (win === 0 ? rpsNames[a] : rpsNames[b]) + '」获胜，由 ' + pname(room, win) + ' 先手。'
  };
  if (win === -1) { room.rps = [null, null]; }
  else room.turn = win;
  room.phase = 'rps';
  room.version++;
}

// ---------- 判局：小局与整场两套结算，互斥出现 ----------
// 小局结束 → 只告知「谁赢了本小局」+ 3 秒后自动进下一小局（phase=roundEnd）
// 整场结束 → 取代小局提示，告知「谁赢了整场」并提供再来一局/返回首页（phase=over）
function award(room, winner, reason) {
  if (room.phase !== 'aim') return;          // 只允许在回合进行中判局，杜绝重复计分
  room.wins[winner]++;
  if (room.wins[winner] >= room.winsNeeded) {
    room.phase = 'over';
    room.winner = winner;
    room.roundResult = null;
    room.nextAt = 0;
    room.matchResult = {
      winner: winner,
      reason: reason,
      wins: room.wins.slice(),
      gameNo: room.gameNo
    };
    // 整场结束：清空协商状态，等待两人各自决定
    room.rematch = [false, false];
    room.left = [false, false];
    room.destroyAt = 0;
  } else {
    room.phase = 'roundEnd';
    room.roundResult = {
      winner: winner,
      reason: reason,
      gameNo: room.gameNo,
      wins: room.wins.slice()
    };
    room.nextAt = Date.now() + ROUND_PAUSE;
  }
  room.version++;
}

function drawGame(room, reason) {
  if (room.phase !== 'aim' && room.phase !== 'drawAsk') return;
  room.phase = 'roundEnd';
  room.roundResult = {
    winner: -1,
    reason: reason,
    gameNo: room.gameNo,
    wins: room.wins.slice()
  };
  room.nextAt = Date.now() + ROUND_PAUSE;
  room.version++;
}

function finishTurn(room) {
  if (room.phase !== 'aim') return;           // 只有回合进行中才可能判局
  if (!bothSeatsFilled(room)) return;
  var shooter = room.turn;
  var self = room.covers.filter(function (c) { return c.owner === shooter; })[0];
  var opp = room.covers.filter(function (c) { return c.owner !== shooter; })[0];
  var selfOut = !self || !self.active;
  var oppOut = !opp || !opp.active;

  if (room.round >= 60) {
    if (room.hits[0] > room.hits[1]) award(room, 0, '满60回合，命中 ' + room.hits[0] + ':' + room.hits[1] + '，命中多者获胜');
    else if (room.hits[1] > room.hits[0]) award(room, 1, '满60回合，命中 ' + room.hits[0] + ':' + room.hits[1] + '，命中多者获胜');
    else drawGame(room, '满60回合，双方命中相同（' + room.hits[0] + ':' + room.hits[1] + '），本局判平');
    return;
  }
  if (selfOut && oppOut) { award(room, 1 - shooter, '双方同时掉出开口，发射方判负'); return; }
  if (selfOut) { award(room, 1 - shooter, pname(room, shooter) + '自己掉出开口'); return; }
  if (oppOut) { award(room, shooter, pname(room, shooter) + '把对方弹出开口'); return; }
  room.turn = 1 - shooter;
  room.phase = 'aim';
  room.version++;
}

// ---------- 结算：shoot 当场算完，不等任何上报 ----------
// 复制一次完整物理演算，得到权威终局（发射请求内立即调用）
function simulateOutcome(start, angle, power, shooter) {
  var covers = start.map(function (c) {
    return { x: c.x, y: c.y, vx: c.vx, vy: c.vy, r: c.r, owner: c.owner, active: c.active };
  });
  // 按发射方座位设初速，与客户端 startLocalSim 一致（快照里所有盖子速度为 0）
  var shooterCover = covers.filter(function (c) { return c.owner === shooter; })[0];
  if (shooterCover) {
    var sp = MAX_SPEED * power;
    shooterCover.vx = Math.cos(angle) * sp; shooterCover.vy = Math.sin(angle) * sp;
  }
  var acc = 0, t = 0, still = 0, guard = 0;
  var col = { hit: false };
  while (t < 16 && still < 0.35 && guard < 20000) {
    acc += 1 / 60; t += 1 / 60; guard++;
    var g = 0;
    while (acc >= FIXED && g < 30) { stepPhysics(covers, FIXED, col); acc -= FIXED; g++; }
    if (!settled(covers)) still = 0; else still += 1 / 60;
  }
  return { covers: covers, hit: col.hit };
}

// 发射即定案：算完直接落到房间状态，并把命中计入发射方
function resolveShot(room, seat, start, angle, power) {
  var outcome = simulateOutcome(start, angle, power, seat);
  if (outcome.hit) room.hits[seat] = (room.hits[seat] || 0) + 1;
  room.covers = outcome.covers;
  return outcome;
}

function handleAction(room, clientId, msg) {
  var t = msg.type;
  var seat = memberSeat(room, clientId);
  var r;

  // ---- 房间/席位操作（观众也可） ----
  if (t === 'sit') { r = takeSeat(room, clientId, Number(msg.seat)); if (!r.ok) room.lastError = r.error; return; }
  if (t === 'stand') { r = standUp(room, clientId); if (!r.ok) room.lastError = r.error; return; }
  if (t === 'profile') { r = setProfile(room, clientId, msg.name, msg.avatar); if (!r.ok) room.lastError = r.error; return; }
  if (t === 'setBestOf') { r = setBestOf(room, clientId, msg.bestOf); if (!r.ok) room.lastError = r.error; return; }

  // ---- 对局操作（仅战斗席玩家） ----
  if (seat !== 0 && seat !== 1) return;

  if (t === 'rps_choice') {
    if (room.phase !== 'rps' || room.rpsResult || room.rps[seat] !== null) return;
    room.rps[seat] = msg.choice;
    room.version++;
    applyRps(room);
    return;
  }
  if (t === 'rps_start') {
    if (room.phase !== 'rps' || !room.rpsResult) return;
    if (room.rpsResult.win === -1) { room.rpsResult = null; room.rps = [null, null]; room.version++; }
    else { room.rpsResult = null; room.phase = 'aim'; room.version++; }
    return;
  }
  if (t === 'aim') {
    if (room.phase !== 'aim' || room.turn !== seat) return;
    room.aimAngle[seat] = msg.angle;
    room.version++;
    return;
  }
  if (t === 'shoot') {
    if (room.phase !== 'aim' || room.turn !== seat) return;
    var c = room.covers.filter(function (x) { return x.owner === seat; })[0];
    if (!c || !c.active) return;
    var p = Math.max(MIN_POWER, Number(msg.power));   // 无随机扰动，确定性
    var ang = Number(msg.angle);
    room.round++;
    room.simSeq++;
    // 起始快照（给两端播动画），vx/vy 一并带上，避免客户端复制出 undefined
    var start = room.covers.map(function (x) {
      return { x: x.x, y: x.y, vx: 0, vy: 0, r: x.r, owner: x.owner, active: x.active };
    });
    room.sim = { seq: room.simSeq, shooter: seat, angle: ang, power: p, start: start };
    room.version++;
    // 当场算完，不等待任何上报；换手/判局也在这次请求里完成
    resolveShot(room, seat, start, ang, p);
    room.version++;
    finishTurn(room);
    return;
  }
  if (t === 'draw_request') {
    if (room.phase !== 'aim' || room.turn !== seat || room.round < 30) return;
    room.drawRequester = seat;
    room.phase = 'drawAsk';
    room.version++;
    return;
  }
  if (t === 'draw_reply') {
    if (room.phase !== 'drawAsk' || seat === room.drawRequester) return;
    if (msg.agree) drawGame(room, '双方同意平局');
    else {
      if (room.firstDrawRequester === null) room.firstDrawRequester = room.drawRequester;
      room.drawRequester = null;
      room.phase = 'aim'; room.turn = room.firstDrawRequester;
      room.version++;
    }
    return;
  }
  if (t === 'rematch' || t === 'next') {
    // 再来一局：双方都确认才重开一场；单方确认只记录，等另一方
    if (room.phase !== 'over') return;
    if (room.left[seat] || room.rematch[seat]) return;
    room.rematch[seat] = true;
    room.version++;
    if (room.rematch[0] && room.rematch[1]) startNewMatch(room);
    return;
  }
  if (t === 'bye') {
    // 整场结束后点“返回首页”：告知对方我已离开，房间保留 5 秒后解散
    if (room.phase !== 'over') return;
    if (room.left[seat]) return;
    room.left[seat] = true;
    if (!room.destroyAt) room.destroyAt = Date.now() + LEAVE_GRACE;
    room.version++;
    return;
  }
}

// ---------- 兜底循环：清理过期/已解散房间 + 小局提示倒计时到点自动进下一小局 ----------
setInterval(function () {
  var now = Date.now();
  Object.keys(rooms).forEach(function (code) {
    var room = rooms[code];
    if (now - room.createdAt > 1000 * 60 * 60 * 6) { delete rooms[code]; return; }
    // 整场结束后有人返回首页 → 给另一方 5 秒看到“对方已离开”，然后解散房间
    if (room.destroyAt && now >= room.destroyAt) { delete rooms[code]; return; }
    // 小局提示（谁赢了本小局）显示满 ROUND_PAUSE → 自动进入下一小局，不询问任何人
    if (room.phase === 'roundEnd' && room.nextAt && now >= room.nextAt) {
      room.nextAt = 0;
      room.gameNo++;
      resetRoundForNext(room);
    }
  });
}, 1000 / 2);

// ---------- HTTP ----------
var MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.md': 'text/markdown; charset=utf-8', '.json': 'application/json; charset=utf-8', '.css': 'text/css; charset=utf-8' };

function sendJSON(res, code, obj) {
  var body = JSON.stringify(obj);
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(body);
}

function readBody(req, cb) {
  var buf = '';
  req.on('data', function (d) { buf += d; if (buf.length > 100000) req.destroy(); });
  req.on('end', function () {
    try { cb(null, JSON.parse(buf || '{}')); } catch (e) { cb(e); }
  });
}

function cleanProfile(body) {
  var p = {};
  if (body && typeof body.name === 'string' && body.name.trim()) p.name = body.name.trim().slice(0, 12);
  if (body && typeof body.avatar === 'string' && body.avatar) p.avatar = body.avatar.slice(0, 8);
  return p;
}

function withMe(room, clientId, extra) {
  var seat = memberSeat(room, clientId);
  var profile = room.profiles[clientId] || defaultProfile();
  var res = { state: publicState(room), seat: seat, profile: profile };
  for (var k in extra) res[k] = extra[k];
  return res;
}

var server = http.createServer(function (req, res) {
  var u = new URL(req.url, 'http://localhost');
  var p = u.pathname;

  if (p === '/api/room/create' && req.method === 'POST') {
    return readBody(req, function (err, body) {
      if (err) return sendJSON(res, 400, { error: 'bad request' });
      var bo = validBo(body.bestOf) ? Number(body.bestOf) : 3;
      var prof = defaultProfile();
      var cp = cleanProfile(body);
      if (cp.name) prof.name = cp.name;
      if (cp.avatar) prof.avatar = cp.avatar;
      var room = newRoom(bo, body.clientId, prof);
      rooms[room.code] = room;
      joinRoom(room, body.clientId, prof); // 房主先进观众席，自己选座位
      sendJSON(res, 200, { code: room.code, seat: memberSeat(room, body.clientId), profile: prof, state: publicState(room) });
    });
  }

  if (p === '/api/room/join' && req.method === 'POST') {
    return readBody(req, function (err, body) {
      if (err) return sendJSON(res, 400, { error: 'bad request' });
      var code = String(body.code || '').toUpperCase().trim();
      var room = rooms[code];
      if (!room) return sendJSON(res, 404, { error: '房间不存在' });
      var seat = joinRoom(room, body.clientId, cleanProfile(body));
      if (seat === -3) return sendJSON(res, 403, { error: '观众席已满' });
      sendJSON(res, 200, withMe(room, body.clientId, { code: code }));
    });
  }

  if (p === '/api/room/rejoin' && req.method === 'POST') {
    return readBody(req, function (err, body) {
      if (err) return sendJSON(res, 400, { error: 'bad request' });
      var code = String(body.code || '').toUpperCase().trim();
      var room = rooms[code];
      if (!room) return sendJSON(res, 404, { error: '房间不存在' });
      if (!inRoom(room, body.clientId)) return sendJSON(res, 403, { error: '不是该房间成员' });
      touch(room, body.clientId);
      sendJSON(res, 200, withMe(room, body.clientId, { code: code }));
    });
  }

  if (p === '/api/state' && req.method === 'GET') {
    var code = String(u.searchParams.get('code') || '').toUpperCase().trim();
    var clientId = u.searchParams.get('clientId') || '';
    var room = rooms[code];
    if (!room) return sendJSON(res, 404, { error: '房间不存在' });
    if (inRoom(room, clientId)) room.lastSeen[clientId] = Date.now(); // 轮询保持在线，但不增加 version
    return sendJSON(res, 200, withMe(room, clientId, {}));
  }

  if (p === '/api/action' && req.method === 'POST') {
    return readBody(req, function (err, body) {
      if (err) return sendJSON(res, 400, { error: 'bad request' });
      var code = String(body.code || '').toUpperCase().trim();
      var room = rooms[code];
      if (!room) return sendJSON(res, 404, { error: '房间不存在' });
      if (!inRoom(room, body.clientId)) return sendJSON(res, 403, { error: '不是该房间成员' });
      room.lastError = null;
      handleAction(room, body.clientId, body);
      sendJSON(res, 200, withMe(room, body.clientId, room.lastError ? { error: room.lastError } : {}));
    });
  }

  if (p === '/api/ping' && req.method === 'GET') return sendJSON(res, 200, { ok: true, rooms: Object.keys(rooms).length });

  // 静态文件
  var file = p === '/' ? '/index.html' : p;
  var full = path.join(ROOT, path.normalize(file).replace(/^(\.\.[/\\])+/, ''));
  if (full.indexOf(ROOT) !== 0) { res.writeHead(403); return res.end('forbidden'); }
  fs.readFile(full, function (err, data) {
    if (err) { res.writeHead(404); return res.end('not found'); }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(full)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    res.end(data);
  });
});

server.listen(PORT, '0.0.0.0', function () {
  console.log('弹盖服务器已启动: http://0.0.0.0:' + PORT);
});
