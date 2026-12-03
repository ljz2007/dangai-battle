'use strict';
const puppeteer=require('puppeteer-core');
const BASE='https://dangai-battle.app.workbuddy.host', SC='SYEOFWKG5U';
const EDGE='C://Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const SNAP=()=>{const mask=document.querySelector('#msgMask');
  const vis=id=>{const e=document.getElementById(id);return e&&!e.classList.contains('hidden');};
  return {view:vis('game')?'game':vis('room')?'room':vis('lobby')?'lobby':'?',
    turnInfo:document.querySelector('#turnInfo').textContent,
    hint:document.querySelector('#hint').textContent,
    dialogOpen:mask&&!mask.classList.contains('hidden'),
    title:(document.querySelector('#msgTitle')||{}).textContent,
    btns:[].slice.call(document.querySelectorAll('#msgRow .dbtn')).map(b=>b.textContent.trim()),
    roomCode:(document.querySelector('#roomCode')||{}).textContent,
    myName:(document.querySelector('#myName')||{}).textContent};};
(async()=>{
  const b=await puppeteer.launch({executablePath:EDGE,headless:'new',args:['--no-sandbox','--mute-audio']});
  const mk=async()=>{const c=await b.createBrowserContext();const p=await c.newPage();await p.setViewport({width:900,height:780});
    p.on('pageerror',e=>console.log('PAGEERR',e.message));return p;};
  const A=await mk(),B=await mk();
  await A.goto(BASE+'/online.html?sharecode='+SC,{waitUntil:'networkidle2'});await sleep(900);
  await A.click('#createBtn');await sleep(1500);
  let s=await A.evaluate(SNAP); console.log('建房后:',JSON.stringify(s));
  const code=s.roomCode.trim();
  await A.click('#seat0');await sleep(1000);
  s=await A.evaluate(SNAP); console.log('A就座后:',JSON.stringify(s));
  await B.goto(BASE+'/online.html?room='+code+'&sharecode='+SC,{waitUntil:'networkidle2'});await sleep(1500);
  s=await B.evaluate(SNAP); console.log('B进房后:',JSON.stringify(s));
  await B.click('#seat1');await sleep(1500);
  s=await A.evaluate(SNAP); console.log('B就座后 A端:',JSON.stringify(s));

  const st=async(p)=>p.evaluate(async c=>{
    const cid=localStorage.getItem('dangai_client_id');
    const r=await fetch('/api/state?code='+c+'&clientId='+cid);
    const j=await r.json();
    return {status:r.status, phase:j.state&&j.state.phase, turn:j.state&&j.state.turn, seat:j.seat,
            rps:j.state&&j.state.rps, wins:j.state&&j.state.wins, version:j.state&&j.state.version};
  },code);
  console.log('服务端状态 A:',JSON.stringify(await st(A)));
  console.log('服务端状态 B:',JSON.stringify(await st(B)));

  // 双方出拳
  const click=async(p,kw)=>p.evaluate(k=>{const x=[].slice.call(document.querySelectorAll('#msgRow .dbtn')).find(y=>y.textContent.indexOf(k)>=0&&!y.disabled);if(!x)return false;x.click();return true;},kw);
  console.log('A 出石头:',await click(A,'石头'),' B 出剪刀:',await click(B,'剪刀'));
  await sleep(1500);
  console.log('出拳后 服务端:',JSON.stringify(await st(A)));
  s=await A.evaluate(SNAP); console.log('出拳后 A端:',JSON.stringify(s));
  console.log('A 点开始对局:',await click(A,'开始对局'));
  await sleep(1500);
  console.log('开始后 服务端:',JSON.stringify(await st(A)));
  s=await A.evaluate(SNAP); console.log('开始后 A端:',JSON.stringify(s));
  await sleep(2000);
  s=await A.evaluate(SNAP); console.log('再等2s A端:',JSON.stringify(s));
  console.log('再等2s 服务端:',JSON.stringify(await st(A)));
  await b.close();process.exit(0);
})().catch(e=>{console.error('ERR',e.message);process.exit(1);});
