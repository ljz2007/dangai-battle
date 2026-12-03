'use strict';
const puppeteer=require('puppeteer-core');const{spawn}=require('child_process');const path=require('path');
const PORT=8092,BASE='http://127.0.0.1:'+PORT,EDGE='C://Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function post(p,b){const r=await fetch(BASE+p,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(b)});return{ok:r.ok,data:await r.json()};}
async function get(p){const r=await fetch(BASE+p);return{ok:r.ok,data:await r.json()};}
const pix=()=>{const c=document.querySelector('#cv'),ctx=c.getContext('2d'),d=ctx.getImageData(0,0,c.width,c.height).data;let red=0,blue=0;for(let p=0;p<d.length;p+=4*97){const r=d[p],g=d[p+1],b=d[p+2];if(r>150&&g<110&&b<110)red++;if(b>150&&r<120&&g<160)blue++;}return{red,blue,locked:document.querySelector('#powerBtn').disabled,hint:document.querySelector('#hint').textContent};};
async function main(){
  const srv=spawn(process.execPath,[path.join(__dirname,'..','dangai','server.js')],{env:{...process.env,PORT:String(PORT)},stdio:'ignore'});
  await sleep(600);
  const room=await post('/api/room/create',{clientId:'h',bestOf:21,name:'H',avatar:'😀'});const code=room.data.code;
  const browser=await puppeteer.launch({executablePath:EDGE,headless:'new',args:['--no-sandbox','--mute-audio']});
  const mk=async()=>{const ctx=await browser.createBrowserContext();const page=await ctx.newPage();await page.setViewport({width:900,height:760});
    const errs=[];page.on('pageerror',e=>errs.push(e.message));page.on('console',m=>{if(m.type()==='error'&&!/404/.test(m.text()))errs.push(m.text());});
    await page.goto(BASE+'/online.html?room='+code,{waitUntil:'networkidle2'});await sleep(600);
    return{page,cid:await page.evaluate(()=>localStorage.getItem('dangai_client_id')),errs};};
  const P=[await mk(),await mk()];
  await post('/api/action',{code,clientId:P[0].cid,type:'sit',seat:0});
  await post('/api/action',{code,clientId:P[1].cid,type:'sit',seat:1});
  await post('/api/action',{code,clientId:P[0].cid,type:'rps_choice',choice:0});
  await post('/api/action',{code,clientId:P[1].cid,type:'rps_choice',choice:1});
  await sleep(300);await post('/api/action',{code,clientId:P[0].cid,type:'rps_start'});await sleep(700);

  for(let i=0;i<4;i++){
    let s=(await get('/api/state?code='+code+'&clientId='+P[0].cid)).data.state;
    if(s.phase!=='aim'){console.log('非 aim 阶段，跳过:',s.phase);break;}
    const seat=s.turn,cur=P[seat],otr=P[1-seat];
    await cur.page.bringToFront();
    // 先拖方向（避开正前方圆柱）
    const box=await (await cur.page.$('#cv')).boundingBox();
    const startPt={x:box.x+box.width*(seat===0?0.25:0.75),y:box.y+box.height*0.5};
    await cur.page.mouse.move(startPt.x,startPt.y);
    const handle=await cur.page.evaluate(()=>null);
    // 直接蓄力发射（方向用默认）
    const pb=await (await cur.page.$('#powerBtn')).boundingBox();
    const t0=Date.now();
    await cur.page.mouse.move(pb.x+pb.width/2,pb.y+pb.height/2);
    await cur.page.mouse.down();await sleep(1000);await cur.page.mouse.up();
    let unlock=null,animFrames=0,missing=0;
    for(let k=0;k<80;k++){
      await sleep(100);
      const a=await otr.page.evaluate(pix);
      if(a.hint.indexOf('滚动')>=0){animFrames++;if(a.red===0||a.blue===0)missing++;}
      if(unlock===null&&!a.locked&&k>2)unlock=Date.now()-t0;
      if(unlock!==null&&k>6)break;
    }
    const after=(await get('/api/state?code='+code+'&clientId='+P[0].cid)).data.state;
    console.log(`第${i+1}枪 seat${seat}: 对手解锁 ${unlock}ms, 动画采样 ${animFrames} 帧(缺棋子 ${missing}), 之后 round=${after.round} turn=${after.turn} covers=${JSON.stringify(after.covers.map(c=>[c.owner,c.active,Math.round(c.x),Math.round(c.y)]))}`);
    await sleep(300);
  }
  console.log('页面报错:',P[0].errs.concat(P[1].errs).slice(0,4).length?P[0].errs.concat(P[1].errs).slice(0,4):'无');
  await browser.close();srv.kill();process.exit(0);
}
main().catch(e=>{console.error('ERR',e);process.exit(1);});
