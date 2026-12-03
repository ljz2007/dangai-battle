'use strict';
// 用服务端同一份物理，量一次权威结算的耗时
const fs=require('fs');
const src=fs.readFileSync('dangai/server.js','utf8');
// 抽出服务端物理相关代码执行
const pick=(name)=>{const i=src.indexOf('function '+name);const j=src.indexOf('\nfunction ',i+10);return src.slice(i, j<0?src.length:j);};
const code=[pick('makeCovers'),pick('stepPhysics'),pick('settled'),pick('simulateOutcome')].join('\n');
const sandbox={Math,Number,console};
const fn=new Function('exports',`'use strict';
var S=620,R=22,PR=44,MAX_SPEED=3000,FRICTION=2100,REST_WALL=0.80,REST_PILLAR=0.86,REST_COVER=0.35,STOP_SPEED=9,FIXED=1/240,MIN_POWER=0.02;
var PILLAR={x:S/2,y:S/2,r:PR};
${code}
exports.simulateOutcome=simulateOutcome;exports.makeCovers=makeCovers;`);
const api={};fn(api);
const {simulateOutcome,makeCovers}=api;

let times=[],worst=0,worstInfo=null,longSims=0;
for(let i=0;i<400;i++){
  const start=makeCovers().map(c=>({...c}));
  const ang=Math.random()*Math.PI*2, pw=0.3+Math.random()*0.7;
  const t0=process.hrtime.bigint();
  const r=simulateOutcome(start,ang,pw,i%2);
  const ms=Number(process.hrtime.bigint()-t0)/1e6;
  times.push(ms);
  if(ms>worst){worst=ms;worstInfo={ang:ang.toFixed(2),pw:pw.toFixed(2)};}
}
times.sort((a,b)=>a-b);
console.log('样本 400 次权威结算');
console.log('  中位数 ', times[200].toFixed(2),'ms');
console.log('  p95    ', times[380].toFixed(2),'ms');
console.log('  最大   ', worst.toFixed(2),'ms', JSON.stringify(worstInfo));
console.log('  平均   ', (times.reduce((a,b)=>a+b,0)/times.length).toFixed(2),'ms');
