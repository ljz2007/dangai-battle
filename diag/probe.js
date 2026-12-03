'use strict';
// 单枪细粒度探针：记录双方 sim 启动/上报时间，服务端 reports 变化
const { spawn } = require('child_process');
const path = require('path');
const PORT = 8098, BASE = 'http://127.0.0.1:' + PORT;
const S=620,R=22,PR=44,MAX_SPEED=3000,FRICTION=2100,REST_WALL=.8,REST_PILLAR=.86,REST_COVER=.35,STOP_SPEED=9,FIXED=1/240;
const PILLAR={x:S/2,y:S/2,r:PR};
function step(cs,dt){for(const c of cs){if(!c.active)continue;const sp=Math.hypot(c.vx,c.vy);if(sp>0){const ns=Math.max(0,sp-FRICTION*dt),k=ns/sp;c.vx*=k;c.vy*=k;}c.x+=c.vx*dt;c.y+=c.vy*dt;if(c.x-c.r<0){c.x=c.r;if(c.vx<0)c.vx=-c.vx*REST_WALL;}if(c.x+c.r>S){c.x=S-c.r;if(c.vx>0)c.vx=-c.vx*REST_WALL;}if(c.y-c.r<0){c.y=c.r;if(c.vy<0)c.vy=-c.vy*REST_WALL;}if(c.y>S)c.active=false;}
for(const c of cs){if(!c.active)continue;const dx=c.x-PILLAR.x,dy=c.y-PILLAR.y,d=Math.hypot(dx,dy),min=c.r+PILLAR.r;if(d<min&&d>1e-4){const nx=dx/d,ny=dy/d;c.x=PILLAR.x+nx*min;c.y=PILLAR.y+ny*min;const vn=c.vx*nx+c.vy*ny;if(vn<0){c.vx-=(1+REST_PILLAR)*vn*nx;c.vy-=(1+REST_PILLAR)*vn*ny;}}}
const a=cs[0],b=cs[1];if(a.active&&b.active){const ddx=b.x-a.x,ddy=b.y-a.y,dd=Math.hypot(ddx,ddy),mn=a.r+b.r;if(dd<mn&&dd>1e-4){const nx=ddx/dd,ny=ddy/dd,ov=(mn-dd)/2;a.x-=nx*ov;a.y-=ny*ov;b.x+=nx*ov;b.y+=ny*ov;const rvx=a.vx-b.vx,rvy=a.vy-b.vy,vn2=rvx*nx+rvy*ny;if(vn2>0){const imp=-(1+REST_COVER)*vn2/2;a.vx+=imp*nx;a.vy+=imp*ny;b.vx-=imp*nx;b.vy-=imp*ny;}}}}
const settled=cs=>cs.every(c=>!c.active||Math.hypot(c.vx,c.vy)<=STOP_SPEED);
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function post(p,b){const r=await fetch(BASE+p,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(b)});return{ok:r.ok,data:await r.json()};}
async function get(p){const r=await fetch(BASE+p);return{ok:r.ok,data:await r.json()};}
const T0=Date.now(); const log=(...a)=>console.log(String(Date.now()-T0).padStart(6),...a);
class Bot{
  constructor(id){this.id=id;this.sim=null;this.lastSeq=-1;this.raf=0;}
  start(){this.timer=setInterval(()=>this.tick(),150);}
  async act(type,extra){const r=await post('/api/action',Object.assign({code:this.code,clientId:this.id,type},extra||{}));if(r.ok)this.st=r.data.state;return r;}
  report(){const s=this.sim;if(!s)return;const seq=s.seq>=0?s.seq:(this.st&&this.st.sim?this.st.sim.seq:-1);log(this.id,'report() intent seq=',seq,'sim.seq=',s.seq);if(seq<0)return;s.seq=seq;s.reported=true;
    const res=s.covers.map(c=>({active:!!c.active,x:Math.round(c.x*2)/2,y:Math.round(c.y*2)/2}));this.act('sim_result',{seq,result:res});}
  animate(dt){const s=this.sim;if(!s||!s.active)return;s.acc+=dt;let g=0;while(s.acc>=FIXED&&g<30){step(s.covers,FIXED);s.acc-=FIXED;g++;}s.simTime+=dt;if(!settled(s.covers))s.stillTime=0;else s.stillTime+=dt;
    if((s.stillTime>0.35||s.simTime>16)&&!s.digestSent){s.digestSent=true;log(this.id,'settled simTime=',s.simTime.toFixed(2));this.report();}}
  tick(){const now=Date.now();if(this.raf){this.animate(Math.min(.05,(now-this.raf)/1000));}this.raf=now;
    if(!this.code)return;
    get('/api/state?code='+this.code+'&clientId='+this.id).then(r=>{if(!r.ok)return;this.st=r.data.state;this.seat=r.data.seat;const st=this.st;
      if(st.sim&&st.phase==='simulating'){const self=this.sim&&this.sim.active&&this.sim.seq<0;
        if(st.sim.seq!==this.lastSeq&&!self){this.sim={active:true,acc:0,simTime:0,stillTime:0,seq:st.sim.seq,digestSent:false,reported:false,covers:st.sim.start.map(c=>({...c}))};const sc=this.sim.covers.find(c=>c.owner===st.sim.shooter);const sp=MAX_SPEED*st.sim.power;sc.vx=Math.cos(st.sim.angle)*sp;sc.vy=Math.sin(st.sim.angle)*sp;this.lastSeq=st.sim.seq;log(this.id,'start new sim seq=',st.sim.seq);}
        else if(self&&st.sim.seq>=0){this.sim.seq=st.sim.seq;this.lastSeq=st.sim.seq;log(this.id,'backfill seq=',st.sim.seq);if(this.sim.digestSent&&!this.sim.reported){this.sim.reported=true;this.report();}}}
      else if(st.phase!=='simulating'&&this.sim&&this.sim.active){this.sim.active=false;this.sim=null;}
    });}
}
async function main(){
  const srv=spawn(process.execPath,[path.join(__dirname,'..','dangai','server.js')],{env:{...process.env,PORT:String(PORT)},stdio:'ignore'});
  await sleep(700);
  const A=new Bot('A'),B=new Bot('B');
  const room=await post('/api/room/create',{clientId:'A',bestOf:3,name:'A',avatar:'😀'});const code=room.data.code;A.code=B.code=code;
  await post('/api/room/join',{clientId:'B',code,name:'B',avatar:'🐶'});
  await A.act('sit',{seat:0});await B.act('sit',{seat:1});
  A.start();B.start();await sleep(300);
  await A.act('rps_choice',{choice:0});await B.act('rps_choice',{choice:1});await sleep(300);
  log('phase',A.st.phase,'rpsResult',JSON.stringify(A.st.rpsResult));
  await A.act('rps_start');await sleep(300);
  log('phase',A.st.phase,'turn',A.st.turn);
  const sh=A.st.turn===0?A:B;
  sh.sim={active:true,acc:0,simTime:0,stillTime:0,seq:-1,digestSent:false,reported:false,covers:A.st.covers.map(c=>({...c}))};
  const sc=sh.sim.covers.find(c=>c.owner===sh.seat);sc.vx=0;sc.vy=3000*0.9;
  log('shooter',sh.id,'shoot');
  await sh.act('shoot',{angle:Math.PI/2,power:.9});
  for(let i=0;i<50;i++){await sleep(200);const s=(await get('/api/state?code='+code+'&clientId=A')).data.state;
    log('  state phase=',s.phase,'reports=',JSON.stringify(s.sim?s.sim.reports.map(x=>!!x):null),'covers=',JSON.stringify(s.covers.map(c=>[c.owner,c.active,Math.round(c.x),Math.round(c.y)])));
    if(s.phase!=='simulating')break;}
  A.timer&&clearInterval(A.timer);B.timer&&clearInterval(B.timer);srv.kill();process.exit(0);
}
main().catch(e=>{console.error(e);process.exit(1);});
