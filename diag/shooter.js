'use strict';
// 只测「发射方」的本地演算：完全按 release() 的方式用 st.covers（无 vx/vy）启动
const S=620,R=22,PR=44,MAX_SPEED=3000,FRICTION=2100,REST_WALL=.8,REST_PILLAR=.86,REST_COVER=.35,STOP_SPEED=9,FIXED=1/240;
const PILLAR={x:S/2,y:S/2,r:PR};
function step(cs,dt){for(const c of cs){if(!c.active)continue;const sp=Math.hypot(c.vx,c.vy);if(sp>0){const ns=Math.max(0,sp-FRICTION*dt),k=ns/sp;c.vx*=k;c.vy*=k;}c.x+=c.vx*dt;c.y+=c.vy*dt;
 if(c.x-c.r<0){c.x=c.r;if(c.vx<0)c.vx=-c.vx*REST_WALL;}if(c.x+c.r>S){c.x=S-c.r;if(c.vx>0)c.vx=-c.vx*REST_WALL;}if(c.y-c.r<0){c.y=c.r;if(c.vy<0)c.vy=-c.vy*REST_WALL;}if(c.y>S)c.active=false;}
for(const c of cs){if(!c.active)continue;const dx=c.x-PILLAR.x,dy=c.y-PILLAR.y,d=Math.hypot(dx,dy),min=c.r+PILLAR.r;if(d<min&&d>1e-4){const nx=dx/d,ny=dy/d;c.x=PILLAR.x+nx*min;c.y=PILLAR.y+ny*min;const vn=c.vx*nx+c.vy*ny;if(vn<0){c.vx-=(1+REST_PILLAR)*vn*nx;c.vy-=(1+REST_PILLAR)*vn*ny;}}}
const a=cs[0],b=cs[1];if(a.active&&b.active){const ddx=b.x-a.x,ddy=b.y-a.y,dd=Math.hypot(ddx,ddy),mn=a.r+b.r;if(dd<mn&&dd>1e-4){const nx=ddx/dd,ny=ddy/dd,ov=(mn-dd)/2;a.x-=nx*ov;a.y-=ny*ov;b.x+=nx*ov;b.y+=ny*ov;const rvx=a.vx-b.vx,rvy=a.vy-b.vy,vn2=rvx*nx+rvy*ny;if(vn2>0){const imp=-(1+REST_COVER)*vn2/2;a.vx+=imp*nx;a.vy+=imp*ny;b.vx-=imp*nx;b.vy-=imp*ny;}}}}
const settled=cs=>cs.every(c=>!c.active||Math.hypot(c.vx,c.vy)<=STOP_SPEED);
// 服务端下发的 st.covers（无 vx/vy）
const stCovers=[{x:155,y:310,r:22,owner:0,active:true},{x:465,y:310,r:22,owner:1,active:true}];
const snapshot=JSON.parse(JSON.stringify(stCovers));
const covers=snapshot.map(c=>({x:c.x,y:c.y,vx:c.vx,vy:c.vy,r:c.r,owner:c.owner,active:c.active}));
console.log('复制快照后 vx/vy =',covers.map(c=>[c.vx,c.vy]),' -> NaN?',covers.map(c=>Number.isNaN(c.vx)));
const ang=Math.PI/2,power=.9,sp=MAX_SPEED*power;
const sc=covers.find(c=>c.owner===0); sc.vx=Math.cos(ang)*sp; sc.vy=Math.sin(ang)*sp;
let acc=0,t=0,still=0,g0=0;
while(t<3&&still<.35){acc+=1/60;t+=1/60;let g=0;while(acc>=FIXED&&g<30){step(covers,FIXED);acc-=FIXED;g++;}
 if(!settled(covers))still=0;else still+=1/60;
 if(g0++%30===0)console.log('t='+t.toFixed(2),JSON.stringify(covers.map(c=>[c.owner,c.active,Number.isNaN(c.x)?'NaN':Math.round(c.x),Number.isNaN(c.y)?'NaN':Math.round(c.y)])));}
console.log('耗时',t.toFixed(2),'s  最终:',JSON.stringify(covers.map(c=>[c.owner,c.active,Number.isNaN(c.x)?'NaN':Math.round(c.x),Number.isNaN(c.y)?'NaN':Math.round(c.y)])));
console.log('上报摘要:',JSON.stringify(covers.map(c=>({active:!!c.active,x:Math.round(c.x*2)/2,y:Math.round(c.y*2)/2}))));
