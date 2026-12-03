'use strict';
const fs=require('fs');
const src=fs.readFileSync('dangai/server.js','utf8');
const pick=n=>{const i=src.indexOf('function '+n);const j=src.indexOf('\nfunction ',i+10);const k=src.indexOf('\n// ----------',i+10);let e=Math.min(j<0?1e9:j,k<0?1e9:k);return src.slice(i,e);};
const code=[pick('makeCovers'),pick('stepPhysics'),pick('settled'),pick('simulateOutcome')].join('\n');
const fn=new Function('exports',`'use strict';
var S=620,R=22,PR=44,MAX_SPEED=3000,FRICTION=2100,REST_WALL=0.80,REST_PILLAR=0.86,REST_COVER=0.35,STOP_SPEED=9,FIXED=1/240;
var PILLAR={x:S/2,y:S/2,r:PR};
${code}
exports.simulateOutcome=simulateOutcome;exports.makeCovers=makeCovers;`);
const api={};fn(api);
const start=api.makeCovers().map(c=>({...c}));
console.log('起始:',JSON.stringify(start.map(c=>[c.owner,c.x,c.y])));
for(const pw of [0.3,0.5,0.7,0.95]){
  const s=start.map(c=>({...c}));
  const r=api.simulateOutcome(s,0,pw,0);
  console.log(`power=${pw} hit=${r.hit} 终局=`,JSON.stringify(r.covers.map(c=>[c.owner,c.active,Math.round(c.x),Math.round(c.y)])));
}
