import { isMuted } from './sound.js';


let enabled=localStorage.getItem('sc-mittens-neural')!=='off';
let current;
const pieces={K:'king',Q:'queen',R:'rook',N:'knight',B:'bishop',P:'pawn'};
function spoken(text){
  return text.replace(/O-O-O/g,'long castles').replace(/O-O/g,'short castles')
    .replace(/\b([KQRNB])?([a-h])?(x)?([a-h])([1-8])(?:=([QRNB]))?([+#])?/g,
      (_,piece,file,take,col,rank,promo,check)=>[pieces[piece],file,take?'takes':piece?'to':'',col.toUpperCase(),rank,promo?'promotes to '+pieces[promo]:'',check==='#'?'checkmate':check?'check':''].filter(Boolean).join(' '));
}
const fadeMs=320;
let fading=null;
function dispose(job){
  cancelAnimationFrame(job.frame);
  clearInterval(job.fadeTimer);
  job.audio.onplaying=job.audio.onended=job.audio.onerror=null;
  job.audio.pause();
  if(job.url)URL.revokeObjectURL(job.url);
  if(fading===job)fading=null;
}
export function quiet(fade=false){
  if(!fade&&fading)dispose(fading);
  const job=current;
  if(!job)return;
  current=null;
  clearTimeout(job.delay);
  job.controller.abort();
  job.host.classList.remove('talking','voiced');
  if(!fade||job.audio.paused||job.audio.ended)return dispose(job);
  if(fading)dispose(fading);
  fading=job;
  const start=performance.now(), volume=job.audio.volume;
  job.fadeTimer=setInterval(()=>{
    const t=Math.min(1,(performance.now()-start)/fadeMs);
    job.audio.volume=volume*Math.cos(t*Math.PI/2)**2;
    if(t>=1)dispose(job);
  },12);
}
function controls(){
  for(const btn of document.querySelectorAll('.mittens-voice')){
    btn.textContent=enabled?'Voice on':'Voice off';
    btn.setAttribute('aria-pressed',String(enabled));
  }
}
async function say(host){
  if(!host.getClientRects().length)return;
  quiet(true);
  if(!enabled||isMuted())return;
  const job=current={host,audio:new Audio(),controller:new AbortController()};
  const failed=()=>{
    if(current!==job)return;
    quiet();
    host.querySelector('.mittens-voice').textContent='Voice unavailable';
    host.querySelector('.mittens-replay').title='Click to retry local speech';
  };
  // Wait briefly when scrubbing so intermediate moves do not trigger synthesis.
  job.delay=setTimeout(()=>playLine(job,failed),140);
}
async function playLine(job,failed){
  const {host}=job;
  try{
    const face=host.dataset.face;
    const response=await fetch('/api/voice',{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({face,text:spoken(host.querySelector('p').textContent).slice(0,360)}),signal:job.controller.signal});
    if(!response.ok)throw Error('Voice unavailable');
    const blob=await response.blob();
    if(current!==job)return;
    const wav=await blob.arrayBuffer();
    if(current!==job)return;
    const pcm=new Int16Array(wav,44); // Local Piper worker writes mono PCM16.
    const rate=new DataView(wav).getUint32(24,true);
    const followVoice=()=>{
      if(current!==job||job.audio.ended)return;
      const start=Math.floor(job.audio.currentTime*rate);
      const end=Math.min(pcm.length,start+Math.floor(rate*.045));
      let power=0;
      for(let j=start;j<end;j+=3)power+=pcm[j]*pcm[j];
      const jaw=Math.min(1,Math.sqrt(3*power/Math.max(1,end-start))/3800);
      host.style.setProperty('--jaw',jaw.toFixed(2));
      host.classList.toggle('voiced',jaw>.09);
      job.frame=requestAnimationFrame(followVoice);
    };
    job.audio.src=job.url=URL.createObjectURL(blob);
    // Lower pitch and vocal resonances together by about one semitone.
    job.audio.preservesPitch=false;
    job.audio.playbackRate=.94;
    job.audio.volume=.84;
    job.audio.onplaying=()=>{if(current===job){controls();host.classList.add('talking');cancelAnimationFrame(job.frame);followVoice();}};
    job.audio.onended=()=>{if(current===job)quiet();};
    job.audio.onerror=failed;
    while(fading&&current===job)await new Promise(resolve=>setTimeout(resolve,16));
    if(current===job)await job.audio.play();
  }catch{failed();}
}

// The eyes, ears, mouth and brows change independently with the position.
function portrait(face){
  const star=face==='star', worried=face==='worried', shocked=face==='shock', laughing=face==='laugh', angry=face==='stern', smug=face==='smug', thinking=face==='focused';
  const eyes=[-1,1].map(side=>`<g transform="translate(${50+side*18} 47) scale(${side} 1)">
    ${laughing?'<path d="M-10 2Q0 -11 10 2" fill="none" stroke="#45291e" stroke-width="4" stroke-linecap="round"/>':
    `<g class="cat-eye"><ellipse rx="${shocked?13:11}" ry="${shocked?14:11}" fill="#fffdf3"/>
    <g class="cat-gaze"><ellipse cx="${smug?4*side:0}" cy="${thinking?-2:1}" rx="${shocked?4:8}" ry="${shocked?7:9}" fill="#51452a"/>
    <ellipse cx="${smug?4*side:0}" cy="1" rx="${shocked?2:5}" ry="7" fill="#221b1b"/><circle cx="-2" cy="-3" r="2.6" fill="white"/>
    ${star?'<path d="M0 -9L3 -3L10 -2L5 3L6 10L0 6L-6 10L-5 3L-10 -2L-3 -3Z" fill="#ffdb58" stroke="#794619"/>':''}</g>
    ${angry||smug?'<path d="M-12 0L12 -7V-14H-12Z" fill="#e8aa73"/><path d="M-12 0L12 -7" stroke="#492917" stroke-width="3"/>':''}</g>`}
    <path d="${worried?'M-10 -18Q-1 -11 9 -11':angry?'M-10 -5L9 -14':shocked?'M-8 -17Q1 -24 9 -17':smug&&side===1?'M-10 -15Q0 -22 10 -16':'M-7 -13Q0 -17 7 -13'}" fill="none" stroke="#9e542a" stroke-width="3" stroke-linecap="round"/></g>`).join('');
  return `<svg viewBox="0 0 100 110" aria-hidden="true">
  <path d="M21 107Q16 65 50 62Q84 65 79 107" fill="#edae76"/><ellipse cx="50" cy="93" rx="17" ry="15" fill="#fff1d9"/>
  <g class="cat-body"><g class="cat-head">
  <g class="cat-ear"><path d="M10 40Q2 -4 13 4L39 23Z" fill="#efb57f" stroke="#ffd9ae" stroke-width="2"/><path fill="#d98279" d="M14 31L11 10L28 21Z"/></g>
  <g transform="translate(100 0) scale(-1 1)"><g class="cat-ear right"><path d="M10 40Q2 -4 13 4L39 23Z" fill="#efb57f" stroke="#ffd9ae" stroke-width="2"/><path fill="#d98279" d="M14 31L11 10L28 21Z"/></g></g>
  <path fill="#efb57f" stroke="#ffd9ae" stroke-width="2" d="M10 40C16 7 84 7 90 40C104 91 -4 91 10 40Z"/>

  <path fill="#bd723e" d="M33 18L41 31L40 16M45 16L50 34L55 16M60 16L59 31L67 18M9 49L22 54L9 55M91 49L78 54L91 55"/>
  <ellipse cx="21" cy="60" rx="8" ry="3" fill="#ed8980" opacity=".65"/><ellipse cx="79" cy="60" rx="8" ry="3" fill="#ed8980" opacity=".65"/>
  <ellipse cx="50" cy="66" rx="25" ry="14" fill="#fff1d9"/>${eyes}
  <path d="M44 56Q50 53 56 56L50 62Z" fill="#bd6259"/>
  <path class="cat-mouth" d="${laughing?'M37 62Q50 67 63 62Q52 92 37 62Z':shocked?'M45 70a5 7 0 1 0 10 0a5 7 0 1 0 -10 0':angry||worried?'M41 70Q50 62 59 70':smug?'M40 66Q53 74 64 61':'M39 64Q44 71 50 62Q56 71 61 64'}" fill="${laughing||shocked?'#632d31':'none'}" stroke="#632d31" stroke-width="2.4" stroke-linecap="round"/>
  <g class="cat-speak"><path d="M42 63Q50 66 58 63Q58 76 50 76Q42 76 42 63" fill="#562433"/><path d="M44 73Q50 68 56 73Q51 79 44 73" fill="#eb8586"/></g>
  <path stroke="#fff4dd" stroke-width="1.6" d="M30 61L2 58M30 65L4 70M70 61L98 58M70 65L96 70"/></g></g>
  <g fill="#ffdfb8" stroke="#bc784b" stroke-width="1.5">${[17,62].map((x,i)=>`<g class="cat-paw paw-${i}"><rect x="${x}" y="90" width="21" height="17" rx="8"/><path d="M${x+7} 106v-5m7 5v-5" stroke-linecap="round"/></g>`).join('')}</g>
  ${star?'<g fill="#ffe371"><path class="cat-glint" d="M4 23L7 32L14 35L7 38L4 47L1 38L-6 35L1 32Z"/><path class="cat-glint" d="M92 54L95 62L103 65L95 68L92 76L89 68L81 65L89 62Z"/></g>':''}
  <text class="cat-sign" x="84" y="22" font-size="24" font-weight="900" stroke="#302e2b" stroke-width="3" paint-order="stroke" fill="#ffda59">${shocked?'!':worried?'…':thinking?'?':smug?'✦':''}</text></svg>`;
}

export function coach(host){
  host.classList.add('mittens');
  host.innerHTML=`<button class="mittens-replay" title="Replay Mittens" aria-label="Replay Mittens"><span></span></button>
    <div class="mittens-bubble"><div><b>Mittens</b><button class="mittens-voice"></button></div><p aria-live="polite"></p></div>`;
  host.querySelector('.mittens-replay').onclick=()=>say(host);
  host.querySelector('.mittens-voice').onclick=()=>{
    enabled=!enabled;localStorage.setItem('sc-mittens-neural',enabled?'on':'off');
    controls();if(enabled)say(host);else quiet();
  };
  controls();
  return (face,text,voice=true)=>{
    host.dataset.face=face;
    host.querySelector('.mittens-replay').innerHTML=portrait(face);
    host.querySelector('p').textContent=text;
    if(voice)say(host);
  };
}
