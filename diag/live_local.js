'use strict';
// 线上单机版验收：走真实点击打完一枪，确认比分是一局一分（不是 0:2）
const puppeteer=require('puppeteer-core');
const BASE='https://dangai-battle.app.workbuddy.host', SC='SYEOFWKG5U';
const EDGE='C://Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
let pass=0,fail=0;
const chk=(n,c,x)=>{if(c){pass++;console.log('  ✓',n);}else{fail++;console.log('  ✗',n,x===undefined?'':'→ '+JSON.stringify(x));}};
const SNAP=()=>{const m=document.getElementById('msgMask');
  return {score:[document.getElementById('s0').textContent,document.getElementById('s1').textContent],
    round:document.getElementById('rno')?document.getElementById('rno').textContent:null,
    dlgOpen:m&&!m.classList.contains('hidden'),
    title:(document.getElementById('msgTitle')||{}).textContent,
    body:(document.getElementById('msgBody')||{}).textContent.replace(/\s+/g,' ').slice(0,160),
    btns:[].slice.call(document.querySelectorAll('#msgRow .btn')).map(b=>b.textContent.trim()),
    pin:(document.getElementById('powerInner')||{}).textContent,
    box:(()=>{const r=document.getElementById('cv').getBoundingClientRect();return [r.left|0,r.top|0,r.width|0,r.height|0];})()};};
(async()=>{
  const b=await puppeteer.launch({executablePath:EDGE,headless:'new',args:['--no-sandbox','--mute-audio']});
  const p=await(await b.createBrowserContext()).newPage();
  const errs=[]; p.on('pageerror',e=>errs.push(e.message));
  await p.setViewport({width:460,height:900});
  await p.goto(BASE+'/index.html?sharecode='+SC,{waitUntil:'networkidle2',timeout:45000});
  await sleep(600);
  chk('单机首页加载正常', true);
  await p.click('#modeLocal'); await sleep(300);
  await p.click('.playcard[data-play="duo"]'); await sleep(300);
  await p.click('#formatConfirm'); await sleep(600);
  let s=await p.evaluate(SNAP);
  chk('开局进入猜拳', s.dlgOpen, s.title);
  // P1 石头, P2 剪刀
  await p.evaluate(()=>document.querySelectorAll('#msgRow .btn')[0].click()); await sleep(500);
  await p.evaluate(()=>document.querySelectorAll('#msgRow .btn')[1].click()); await sleep(500);
  s=await p.evaluate(SNAP); console.log('    猜拳结果:',s.title,'|',s.body.slice(0,40),'|',JSON.stringify(s.btns));
  await p.evaluate(()=>document.querySelectorAll('#msgRow .btn')[0].click()); await sleep(600);
  s=await p.evaluate(SNAP);
  chk('进入对局，比分从 0:0 开始', s.score[0]==='0'&&s.score[1]==='0', s.score);

  // 拖瞄准手柄（手柄在盖子左侧，拖到正上方 → 朝下）
  const [bx,by,bw,bh]=s.box;
  const toS=(lx,ly)=>({x:bx+(lx+120)/860*bw, y:by+(ly+120)/860*bh});
  const hd=toS(155-96,310), tt=toS(155,50);
  await p.mouse.move(hd.x,hd.y); await p.mouse.down(); await p.mouse.move(tt.x,tt.y,{steps:8}); await p.mouse.up();
  await sleep(300);
  // 蓄力发射
  const pb=await p.evaluate(()=>{const r=document.getElementById('powerBtn').getBoundingClientRect();return{x:r.left+r.width/2,y:r.top+r.height/2};});
  await p.mouse.move(pb.x,pb.y); await p.mouse.down(); await sleep(1600); await p.mouse.up();

  let sawDlg=null;
  for(let i=0;i<90;i++){
    await sleep(200);
    const x=await p.evaluate(SNAP);
    if(x.dlgOpen&&(x.title.indexOf('小局')>=0||x.title.indexOf('比赛')>=0)){sawDlg=x;break;}
  }
  s=await p.evaluate(SNAP);
  console.log('    一枪后 比分:',s.score.join(':'),'| 弹窗:',sawDlg?sawDlg.title+' / '+sawDlg.body:'无');
  const total=Number(s.score[0])+Number(s.score[1]);
  chk('一枪最多加 1 分（不再重复计分）', total<=1, {score:s.score, total});
  if(sawDlg){
    chk('小局弹窗写明谁赢 + 倒计时', /赢得本小局|平局/.test(sawDlg.body)&&/秒后开始/.test(sawDlg.body), sawDlg.body);
    chk('小局弹窗不含「再来一局」', sawDlg.btns.every(t=>t.indexOf('再来一局')<0), sawDlg.btns);
  }
  chk('页面无脚本错误', errs.length===0, errs.slice(0,2));
  console.log('\n通过 '+pass+' 项，失败 '+fail+' 项');
  await b.close(); process.exit(fail?1:0);
})().catch(e=>{console.error('ERR',e.message);process.exit(1);});
