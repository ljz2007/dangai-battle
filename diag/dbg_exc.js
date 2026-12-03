'use strict';
const puppeteer=require('puppeteer-core');
const BASE='https://dangai-battle.app.workbuddy.host', SC='SYEOFWKG5U';
const EDGE='C://Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const SNAP=()=>{const vis=id=>{const e=document.getElementById(id);return e&&!e.classList.contains('hidden');};
  return {view:vis('game')?'game':vis('room')?'room':'lobby',turnInfo:document.querySelector('#turnInfo').textContent,roomCode:document.querySelector('#roomCode').textContent};};
(async()=>{
  const b=await puppeteer.launch({executablePath:EDGE,headless:'new',args:['--no-sandbox','--mute-audio']});
  const mk=async(tag)=>{const c=await b.createBrowserContext();const p=await c.newPage();await p.setViewport({width:900,height:780});
    p.on('pageerror',e=>console.log('['+tag+'] PAGEERR',e.message));
    const cdp=await p.createCDPSession(); await cdp.send('Debugger.enable');
    await cdp.send('Debugger.setPauseOnExceptions',{state:'all'});
    cdp.on('Debugger.paused',async ev=>{
      const d=ev.data&&(ev.data.description||ev.data.value);
      if(d) console.log('['+tag+'] 抛出异常:',String(d).split('\n')[0]);
      const f=(ev.callFrames||[])[0];
      if(f) console.log('    位置:',f.functionName||'(anonymous)', (f.url||'').split('/').pop()+':'+f.location.lineNumber);
      try{await cdp.send('Debugger.resume');}catch(e){}
    });
    return p;};
  const A=await mk('A'), B=await mk('B');
  await A.goto(BASE+'/online.html?sharecode='+SC,{waitUntil:'networkidle2'});await sleep(700);
  await A.click('#createBtn');await sleep(1500);
  let s=await A.evaluate(SNAP); const code=s.roomCode.trim(); console.log('房号',code,'A端',JSON.stringify(s));
  await A.click('#seat0');await sleep(800);
  console.log('--- B 进房并就座 ---');
  await B.goto(BASE+'/online.html?room='+code+'&sharecode='+SC,{waitUntil:'networkidle2'});await sleep(1500);
  await B.click('#seat1');await sleep(2500);
  console.log('A端:',JSON.stringify(await A.evaluate(SNAP)));
  console.log('B端:',JSON.stringify(await B.evaluate(SNAP)));
  await sleep(2000);
  console.log('再等2s A端:',JSON.stringify(await A.evaluate(SNAP)));
  console.log('再等2s B端:',JSON.stringify(await B.evaluate(SNAP)));
  await b.close();process.exit(0);
})().catch(e=>{console.error('ERR',e.message);process.exit(1);});
