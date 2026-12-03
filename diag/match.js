'use strict';
// 整场流程：打到 over，验证比分累计、小局自动推进、再来一局清零
const { spawn } = require('child_process'); const path = require('path');
const PORT=8093, BASE='http://127.0.0.1:'+PORT;
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function post(p,b){const r=await fetch(BASE+p,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(b)});return{ok:r.ok,data:await r.json()};}
async function get(p){const r=await fetch(BASE+p);return{ok:r.ok,data:await r.json()};}
async function main(){
  const srv=spawn(process.execPath,[path.join(__dirname,'..','dangai','server.js')],{env:{...process.env,PORT:String(PORT)},stdio:'ignore'});
  await sleep(600);
  const room=await post('/api/room/create',{clientId:'A',bestOf:3,name:'A',avatar:'😀'});const code=room.data.code;
  await post('/api/room/join',{clientId:'B',code,name:'B',avatar:'🐶'});
  const act=(w,t,e)=>post('/api/action',Object.assign({code,clientId:w,type:t},e||{}));
  const state=async()=>(await get('/api/state?code='+code+'&clientId=A')).data.state;
  await act('A','sit',{seat:0});await act('B','sit',{seat:1});
  let s, shotCount=0, roundEnds=0, seenOver=false;
  for(let step=0;step<400;step++){
    s=await state();
    if(s.phase==='rps'){
      await act('A','rps_choice',{choice:step%3});
      await act('B','rps_choice',{choice:(step+1)%3});
      const t=await state();
      if(t.rpsResult&&t.rpsResult.win===-1){ await act('A','rps_choice',{choice:0}); await act('B','rps_choice',{choice:2}); }
      await act('A','rps_start');
      continue;
    }
    if(s.phase==='roundEnd'){ roundEnds++; await sleep(1700); continue; }
    if(s.phase==='over'){ seenOver=true; break; }
    if(s.phase==='aim'){
      const who=s.turn===0?'A':'B';
      const cov=s.covers.filter(c=>c.owner===s.turn)[0];
      const opp=s.covers.filter(c=>c.owner!==s.turn)[0];
      if(!cov||!cov.active||!opp||!opp.active){ await sleep(120); continue; }
      // 绕过圆柱：偏移角，力度偏大
      const base=Math.atan2(opp.y-cov.y,opp.x-cov.x);
      const ang=base+((shotCount%2)?0.28:-0.28);
      await act(who,'shoot',{angle:ang,power:0.75+Math.random()*0.2});
      shotCount++;
      await sleep(40);
    }
  }
  const fin=await state();
  console.log('出手次数:',shotCount,' 小局结束次数:',roundEnds);
  console.log('终局 phase=',fin.phase,'比分=',fin.wins,'winner=',fin.winner,'小局=',fin.gameNo);
  console.log('是否能看到 over:',seenOver);
  // 再来一局
  await act('A','next');
  const reset=await state();
  console.log('点再来一局后 比分=',reset.wins,' 小局=',reset.gameNo,' phase=',reset.phase);
  srv.kill();process.exit(0);
}
main().catch(e=>{console.error(e);process.exit(1);});
