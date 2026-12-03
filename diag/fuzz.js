'use strict';
// 物理内核模糊测试：统计「停稳耗时」分布，找出长时间不停稳/NaN 的情况
const fs=require('fs');
const src=fs.readFileSync('dangai/server.js','utf8');
const pick=n=>{const i=src.indexOf('function '+n);const j=src.indexOf('\nfunction ',i+10);const k=src.indexOf('\n// ----------',i+10);return src.slice(i,Math.min(j<0?1e9:j,k<0?1e9:k));};
const code=[pick('makeCovers'),pick('stepPhysics'),pick('settled'),pick('simulateOutcome')].join('\n');
const fn=new Function('exports',`'use strict';
var S=620,R=22,PR=44,MAX_SPEED=3000,FRICTION=2100,REST_WALL=0.80,REST_PILLAR=0.86,REST_COVER=0.35,STOP_SPEED=9,FIXED=1/240;
var PILLAR={x:S/2,y:S/2,r:PR};
${code}
exports.simulateOutcome=simulateOutcome;exports.makeCovers=makeCovers;exports.stepPhysics=stepPhysics;exports.settled=settled;`);
const api={};fn(api);

// 自行跑一遍并记录真实停稳耗时
function settleTime(start,angle,power,shooter){
  const cs=start.map(c=>({...c}));
  const sc=cs.filter(c=>c.owner===shooter)[0];
  const sp=3000*power; sc.vx=Math.cos(angle)*sp; sc.vy=Math.sin(angle)*sp;
  let t=0,still=0;
  for(let i=0;i<240*17;i++){
    api.stepPhysics(cs,1/240); t+=1/240;
    if(api.settled(cs)){ still+=1/240; if(still>0.35) return {t,cs}; } else still=0;
  }
  return {t, cs, never:true};
}
let over2=0, over4=0, never=0, worst=0, worstCase=null, nan=0;
const N=1500;
const buckets={};
for(let i=0;i<N;i++){
  const st=api.makeCovers().map(c=>({...c}));
  const ang=(i/N)*Math.PI*2 + Math.random()*0.05;
  const pw=0.15+Math.random()*0.85;
  const sh=i%2;
  const r=settleTime(st,ang,pw,sh);
  const t=r.t;
  if(t>worst){worst=t;worstCase={ang:ang.toFixed(3),pw:pw.toFixed(3),sh};}
  if(t>3.5)over2++;
  if(t>6)over4++;
  if(r.never)never++;
  if(r.cs.some(c=>c.active&&(Number.isNaN(c.x)||Number.isNaN(c.y))))nan++;
  const b=Math.floor(t*2)/2; buckets[b]=(buckets[b]||0)+1;
}
console.log('样本',N,'次发射');
console.log('停稳耗时 >3.5s 的:',over2,'次 (',(over2/N*100).toFixed(1),'%)');
console.log('停稳耗时 >6s 的:  ',over4,'次 (',(over4/N*100).toFixed(1),'%)');
console.log('到 17s 仍未停稳: ',never,'次');
console.log('出现 NaN 的:     ',nan,'次');
console.log('最坏耗时:',worst.toFixed(2),'s',JSON.stringify(worstCase));
const keys=Object.keys(buckets).map(Number).sort((a,b)=>a-b);
console.log('耗时分布(秒:次数):',keys.map(k=>k+':'+buckets[k]).join('  '));
