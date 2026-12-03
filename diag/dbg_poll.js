'use strict';
const puppeteer=require('puppeteer-core');
const BASE='https://dangai-battle.app.workbuddy.host', SC='SYEOFWKG5U';
const EDGE='C://Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
(async()=>{
  const b=await puppeteer.launch({executablePath:EDGE,headless:'new',args:['--no-sandbox','--mute-audio']});
  const c=await b.createBrowserContext();const A=await c.newPage();
  await A.setViewport({width:900,height:780});
  A.on('pageerror',e=>console.log('PAGEERR',e.message));
  A.on('console',m=>console.log('CONSOLE',m.type(),m.text().slice(0,150)));
  A.on('response',async r=>{const u=r.url();if(u.indexOf('/api/')>=0)console.log('  RESP',r.status(),u.replace(BASE,''));});
  await A.goto(BASE+'/online.html?sharecode='+SC,{waitUntil:'networkidle2'});await sleep(600);
  console.log('--- 点创建房间 ---');
  await A.click('#createBtn');
  await sleep(2500);
  const info=await A.evaluate(()=>({
    hint:document.querySelector('#hint').textContent,
    roomCode:document.querySelector('#roomCode').textContent,
    view:['lobby','room','game'].filter(id=>!document.getElementById(id).classList.contains('hidden')),
    sc:localStorage.getItem('dangai_sharecode'),
    cid:(localStorage.getItem('dangai_client_id')||'').slice(0,10)
  }));
  console.log('页面:',JSON.stringify(info));
  await b.close();process.exit(0);
})().catch(e=>{console.error('ERR',e.message);process.exit(1);});
