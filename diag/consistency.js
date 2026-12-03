'use strict';
// 1) 命中计数 2) 客户端动画终点 vs 服务端终局 是否一致
const { spawn } = require('child_process'); const path = require('path');
const PORT=8095, BASE='http://127.0.0.1:'+PORT;
const S=620,R=22,PR=44,MAX_SPEED=3000,FRICTION=2100,REST_WALL=.8,REST_PILLAR=.86,REST_COVER=.35,STOP_SPEED=9,FIXED=1/240;
const PILLAR={x:S/2,y:S/2,r:PR};
function step(cs,dt){for(const c of cs){if(!c.active)continue;const sp=Math.hypot(c.vx,c.vy);if(sp>0){const ns=Math.max(0,sp-FRICTION*dt),k=ns/sp;c.vx*=k;c.vy*=k;}c.x+=c.vx*dt;c.y+=c.vy*dt;
 if(c.x-c.r<0){c.x=c.r;if(c.vx<0)c.vx=-c.vx*REST_WALL;}if(c.x+c.r>S){c.x=S-c.r;if(c.vx>0)c.vx=-c.vx*REST_WALL;}if(c.y-c.r<0){c.y=c.r;if(c.vy<0)c.vy=-c.vy*REST_WALL;}if(c.y>S)c.active=false;}
for(const c of cs){if(!c.active)continue;const dx=c.x-PILLAR.x,dy=c.y-PILLAR.y,d=Math.hypot(dx,dy),min=c.r+PILLAR.r;if(d<min&&d>1e-4){const nx=dx/d,ny=dy/d;c.x=PILLAR.x+nx*min;c.y=PILLAR.y+ny*min;const vn=c.vx*nx+c.vy*ny;if(vn<0){c.vx-=(1+REST_PILLAR)*vn*nx;c.vy-=(1+REST_PILLAR)*vn*ny;}}}
const a=cs[0],b=cs[1];if(a.active&&b.active){const ddx=b.x-a.x,ddy=b.y-a.y,dd=Math.hypot(ddx,ddy),mn=a.r+b.r;if(dd<mn&&dd>1e-4){const nx=ddx/dd,ny=ddy/dd,ov=(mn-dd)/2;a.x-=nx*ov;a.y-=ny*ov;b.x+=nx*ov;b.y+=ny*ov;const rvx=a.vx-b.vx,rvy=a.vy-b.vy,vn2=rvx*nx+rvy*ny;if(vn2>0){const imp=-(1+REST_COVER)*vn2/2;a.vx+=imp*nx;a.vy+=imp*ny;b.vx-=imp*nx;b.vy-=imp*ny;}}}}
const settled=cs=>cs.every(c=>!c.active||Math.hypot(c.vx,c.vy)<=STOP_SPEED);
// 客户端 startLocalSim + loop 的等价实现
function clientSim(start,angle,power,shooter){
  const cs=start.map(c=>({x:c.x,y:c.y,vx:c.vx||0,vy:c.vy||0,r:c.r,owner:c.owner,active:c.active}));
  const sc=cs.filter(c=>c.owner===shooter)[0];const sp=MAX_SPEED*power;
  sc.vx=Math.cos(angle)*sp;sc.vy=Math.sin(angle)*sp;
  let acc=0,t=0,still=0,g=0;
  while(t<16&&still<0.35&&g<20000){acc+=1/60;t+=1/60;g++;let k=0;while(acc>=FIXED&&k<30){step(cs,FIXED);acc-=FIXED;k++;}if(!settled(cs))still=0;else still+=1/60;}
  return cs;
}
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function post(p,b){const r=await fetch(BASE+p,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(b)});return{ok:r.ok,data:await r.json()};}
async function get(p){const r=await fetch(BASE+p);return{ok:r.ok,data:await r.json()};}
async function main(){
  const srv=spawn(process.execPath,[path.join(__dirname,'..','dangai','server.js')],{env:{...process.env,PORT:String(PORT)},stdio:'ignore'});
  await sleep(700);
  const room=await post('/api/room/create',{clientId:'A',bestOf:21,name:'A',avatar:'😀'});const code=room.data.code;
  await post('/api/room/join',{clientId:'B',code,name:'B',avatar:'🐶'});
  const act=(w,t,e)=>post('/api/action',Object.assign({code,clientId:w,type:t},e||{}));
  const state=async()=>(await get('/api/state?code='+code+'&clientId=A')).data.state;
  await act('A','sit',{seat:0});await act('B','sit',{seat:1});
  await act('A','rps_choice',{choice:0});await act('B','rps_choice',{choice:1});
  await act('A','rps_start');
  let s=await state();
  console.log('先手 seat =',s.turn);
  // 正对着打三枪，检验命中与一致性
  let maxDelta=0, hitOK=0;
  for(let i=0;i<3;i++){
    s=await state();
    if(s.phase!=='aim'){console.log('非 aim:',s.phase);break;}
    const cov=s.covers.filter(c=>c.owner===s.turn)[0];
    const opp=s.covers.filter(c=>c.owner!==s.turn)[0];
    const ang=Math.atan2(opp.y-cov.y,opp.x-cov.x), pw=0.95;
    const who=s.turn===0?'A':'B';
    const r=await act(who,'shoot',{angle:ang,power:pw});
    const ns=r.data.state;
    const local=clientSim(ns.sim.start,ang,pw,s.turn);
    // 与服务端终局逐点比较
    let d=0;
    ns.covers.forEach((c,idx)=>{ if(c.active&&local[idx].active) d=Math.max(d,Math.hypot(c.x-local[idx].x,c.y-local[idx].y)); });
    maxDelta=Math.max(maxDelta,d);
    console.log(`  第${i+1}枪 seat${s.turn} 命中后 hits=${JSON.stringify(ns.hits)} 本地vs权威最大偏差=${d.toFixed(4)}px  phase=${ns.phase}`);
    if(ns.hits[s.turn]>s.hits[s.turn]) hitOK++;
    await sleep(100);
  }
  console.log('命中计数生效次数:',hitOK);
  console.log('动画终点与权威终局最大偏差:',maxDelta.toFixed(4),'px');
  srv.kill();process.exit(0);
}
main().catch(e=>{console.error(e);process.exit(1);});
