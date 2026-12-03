'use strict';
// 复刻真实客户端的数据流：startLocalSim 直接吃服务端下发的 covers（无 vx/vy）
const { spawn } = require('child_process'); const path = require('path');
const PORT=8097, BASE='http://127.0.0.1:'+PORT;
const S=620,R=22,PR=44,MAX_SPEED=3000,FRICTION=2100,REST_WALL=.8,REST_PILLAR=.86,REST_COVER=.35,STOP_SPEED=9,FIXED=1/240;
const PILLAR={x:S/2,y:S/2,r:PR};
function step(cs,dt){for(const c of cs){if(!c.active)continue;const sp=Math.hypot(c.vx,c.vy);if(sp>0){const ns=Math.max(0,sp-FRICTION*dt),k=ns/sp;c.vx*=k;c.vy*=k;}c.x+=c.vx*dt;c.y+=c.vy*dt;
 if(c.x-c.r<0){c.x=c.r;if(c.vx<0)c.vx=-c.vx*REST_WALL;}if(c.x+c.r>S){c.x=S-c.r;if(c.vx>0)c.vx=-c.vx*REST_WALL;}if(c.y-c.r<0){c.y=c.r;if(c.vy<0)c.vy=-c.vy*REST_WALL;}if(c.y>S)c.active=false;}
for(const c of cs){if(!c.active)continue;const dx=c.x-PILLAR.x,dy=c.y-PILLAR.y,d=Math.hypot(dx,dy),min=c.r+PILLAR.r;if(d<min&&d>1e-4){const nx=dx/d,ny=dy/d;c.x=PILLAR.x+nx*min;c.y=PILLAR.y+ny*min;const vn=c.vx*nx+c.vy*ny;if(vn<0){c.vx-=(1+REST_PILLAR)*vn*nx;c.vy-=(1+REST_PILLAR)*vn*ny;}}}
const a=cs[0],b=cs[1];if(a.active&&b.active){const ddx=b.x-a.x,ddy=b.y-a.y,dd=Math.hypot(ddx,ddy),mn=a.r+b.r;if(dd<mn&&dd>1e-4){const nx=ddx/dd,ny=ddy/dd,ov=(mn-dd)/2;a.x-=nx*ov;a.y-=ny*ov;b.x+=nx*ov;b.y+=ny*ov;const rvx=a.vx-b.vx,rvy=a.vy-b.vy,vn2=rvx*nx+rvy*ny;if(vn2>0){const imp=-(1+REST_COVER)*vn2/2;a.vx+=imp*nx;a.vy+=imp*ny;b.vx-=imp*nx;b.vy-=imp*ny;}}}}
const settled=cs=>cs.every(c=>!c.active||Math.hypot(c.vx,c.vy)<=STOP_SPEED);
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function post(p,b){const r=await fetch(BASE+p,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(b)});return{ok:r.ok,data:await r.json()};}
async function get(p){const r=await fetch(BASE+p);return{ok:r.ok,data:await r.json()};}
// ==== 与 online.html 的 startLocalSim 完全一致 ====
function startLocalSim(snapshot,angle,power,shooter){
  const covers=snapshot.map(c=>({x:c.x,y:c.y,vx:c.vx,vy:c.vy,r:c.r,owner:c.owner,active:c.active}));
  const shooterCover=covers.filter(c=>c.owner===shooter)[0];
  const sp=MAX_SPEED*power; shooterCover.vx=Math.cos(angle)*sp; shooterCover.vy=Math.sin(angle)*sp;
  return {active:true,covers,acc:0,simTime:0,stillTime:0,digestSent:false};
}
function runSim(snapshot,angle,power,shooter){
  const sim=startLocalSim(snapshot,angle,power,shooter);
  let t=0,still=0;
  while(t<16&&still<0.35){ sim.acc+=1/60; t+=1/60; let g=0;
    while(sim.acc>=FIXED&&g<30){step(sim.covers,FIXED);sim.acc-=FIXED;g++;}
    if(!settled(sim.covers))still=0;else still+=1/60; }
  return {covers:sim.covers,t};
}
const digest=cs=>cs.map(c=>({active:!!c.active,x:Math.round(c.x*2)/2,y:Math.round(c.y*2)/2}));
async function main(){
  const srv=spawn(process.execPath,[path.join(__dirname,'..','dangai','server.js')],{env:{...process.env,PORT:String(PORT)},stdio:'ignore'});
  await sleep(700);
  const room=await post('/api/room/create',{clientId:'A',bestOf:3,name:'A',avatar:'😀'});const code=room.data.code;
  await post('/api/room/join',{clientId:'B',code,name:'B',avatar:'🐶'});
  await post('/api/action',{code,clientId:'A',type:'sit',seat:0});
  await post('/api/action',{code,clientId:'B',type:'sit',seat:1});
  await post('/api/action',{code,clientId:'A',type:'rps_choice',choice:0});
  const r0=await post('/api/action',{code,clientId:'B',type:'rps_choice',choice:1});
  await post('/api/action',{code,clientId:'A',type:'rps_start'});
  const st0=(await get('/api/state?code='+code+'&clientId=A')).data.state;
  const shooter=st0.turn, angle=Math.PI/2, power=0.9;
  await post('/api/action',{code,clientId:'A',type:'shoot',angle,power});
  let s=(await get('/api/state?code='+code+'&clientId=A')).data.state;
  console.log('服务端下发 sim.start[0]=',JSON.stringify(s.sim.start[0]));
  // 双方各自按真实客户端方式演算
  const ra=runSim(s.sim.start,angle,power,shooter);
  const rb=runSim(s.sim.start,angle,power,shooter);
  console.log('A 演算结果:',JSON.stringify(digest(ra.covers)),' simTime=',ra.t.toFixed(2));
  console.log('B 演算结果:',JSON.stringify(digest(rb.covers)),' simTime=',rb.t.toFixed(2));
  console.log('A 本地 x 值:',ra.covers.map(c=>c.x),' 速度:',ra.covers.map(c=>Math.hypot(c.vx,c.vy)));
  await post('/api/action',{code,clientId:'A',type:'sim_result',seq:s.sim.seq,result:digest(ra.covers)});
  await post('/api/action',{code,clientId:'B',type:'sim_result',seq:s.sim.seq,result:digest(rb.covers)});
  await sleep(300);
  s=(await get('/api/state?code='+code+'&clientId=A')).data.state;
  console.log('\n=== 结算后服务端权威 covers ===');
  console.log(JSON.stringify(s.covers));
  console.log('phase=',s.phase,' lastMismatch=',s.lastMismatch,' hits=',s.hits);
  srv.kill();process.exit(0);
}
main().catch(e=>{console.error(e);process.exit(1);});
