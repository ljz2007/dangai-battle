'use strict';
// 高延迟下对比：旧守卫（有请求在途就丢弃） vs 新守卫（只丢弃更旧的）
const puppeteer=require('puppeteer-core');const{spawn}=require('child_process');const path=require('path');
const PORT=8074,BASE='http://127.0.0.1:'+PORT;
const EDGE='C://Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function post(p,b){const r=await fetch(BASE+p,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(b)});return{ok:r.ok,data:await r.json()};}
const SNAP=()=>{const m=document.getElementById('msgMask');
  return {locked:document.querySelector('#powerBtn').disabled,hint:document.querySelector('#hint').textContent,
   turnInfo:document.querySelector('#turnInfo').textContent,
   dlg:m&&!m.classList.contains('hidden'),title:(document.getElementById('msgTitle')||{}).textContent,
   code:(document.querySelector('#roomCode')||{}).textContent};};

async function trial(browser, pageName, latencyMs){
  const room=await post('/api/room/create',{clientId:'h-'+pageName,bestOf:21,name:'房主',avatar:'😀'});
  const code=room.data.code;
  const mk=async(lag)=>{const c=await browser.createBrowserContext();const p=await c.newPage();
    await p.setViewport({width:900,height:780});
    if(lag){const cdp=await p.createCDPSession();await cdp.send('Network.enable');
      await cdp.send('Network.emulateNetworkConditions',{offline:false,latency:lag,downloadThroughput:-1,uploadThroughput:-1});}
    await p.goto(BASE+'/'+pageName+'?room='+code,{waitUntil:'networkidle2'});await sleep(900);return p;};
  const A=await mk(0), B=await mk(latencyMs);   // B 端模拟高延迟
  const cid=async p=>p.evaluate(()=>localStorage.getItem('dangai_client_id'));
  const cA=await cid(A), cB=await cid(B);
  await post('/api/action',{code,clientId:cA,type:'sit',seat:0});
  await post('/api/action',{code,clientId:cB,type:'sit',seat:1});
  await sleep(400);
  // 高延迟端能否在合理时间内看到状态更新
  const t0=Date.now();
  let sawSeats=null;
  for(let i=0;i<80;i++){const s=await B.evaluate(SNAP);if(s.code&&s.code.trim()===code){sawSeats=Date.now()-t0;break;}await sleep(200);}
  await post('/api/action',{code,clientId:cA,type:'rps_choice',choice:0});
  await post('/api/action',{code,clientId:cB,type:'rps_choice',choice:1});
  const t1=Date.now();
  for(let i=0;i<120;i++){const s=await A.evaluate(SNAP);if(s.title.indexOf('猜拳结果')>=0)break;await sleep(200);}
  await post('/api/action',{code,clientId:cA,type:'rps_start'});
  const t2=Date.now();
  let aimMs=null;
  for(let i=0;i<120;i++){const s=await B.evaluate(SNAP);if(s.turnInfo.indexOf('轮到')>=0){aimMs=Date.now()-t2;break;}await sleep(200);}
  // 房主发射，观察高延迟端多久切到滚动/解锁
  const t3=Date.now();
  await post('/api/action',{code,clientId:cA,type:'shoot',angle:Math.PI/2,power:0.8});
  let rollMs=null,unlockMs=null;
  for(let i=0;i<150;i++){const s=await B.evaluate(SNAP);
    if(rollMs===null&&s.hint.indexOf('滚动')>=0)rollMs=Date.now()-t3;
    if(!s.locked&&s.turnInfo.indexOf('轮到')>=0){unlockMs=Date.now()-t3;break;}
    await sleep(200);}
  await A.close();await B.close();
  return {code,sawSeats,chkRps:Date.now()-t1,aimMs,rollMs,unlockMs};
}
(async()=>{
  const srv=spawn(process.execPath,[path.join(__dirname,'..','dangai','server.js')],{env:{...process.env,PORT:String(PORT)},stdio:'ignore'});
  await sleep(700);
  const browser=await puppeteer.launch({executablePath:EDGE,headless:'new',args:['--no-sandbox','--mute-audio']});
  for(const [name,label] of [['online_old.html','旧守卫'],['online.html','新守卫·已修']]){
    console.log('=== '+label+'（对手端模拟 400ms 延迟）===');
    for(let k=0;k<2;k++){
      const r=await trial(browser,name,400);
      console.log('  第'+(k+1)+'次: 看到房号 '+r.sawSeats+'ms | 进入瞄准 '+r.aimMs+'ms | 看到滚动 '+(r.rollMs===null?'未看到':r.rollMs+'ms')+' | 可出手 '+(r.unlockMs===null?'一直未解锁':r.unlockMs+'ms'));
    }
  }
  await browser.close();srv.kill();process.exit(0);
})().catch(e=>{console.error('ERR',e.message);process.exit(1);});
