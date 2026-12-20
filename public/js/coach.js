import { isMuted } from './sound.js';
import { createCat } from './cat-rig.js';

const rigs=new WeakMap();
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
  rigs.get(job.host)?.hush();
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
  const rig=rigs.get(host);
  // Mime the line when speech is off, so the reaction still reads.
  const mime=()=>rig.chatter(Math.min(2600,500+host.querySelector('p').textContent.length*28));
  if(!enabled||isMuted())return mime();
  const job=current={host,audio:new Audio(),controller:new AbortController()};
  const failed=()=>{
    if(current!==job)return;
    quiet();
    mime();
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
      rigs.get(host).jaw(jaw);
      job.frame=requestAnimationFrame(followVoice);
    };
    job.audio.src=job.url=URL.createObjectURL(blob);
    // Lower pitch and vocal resonances together by about one semitone.
    job.audio.preservesPitch=false;
    job.audio.playbackRate=.94;
    job.audio.volume=.84;
    job.audio.onplaying=()=>{if(current===job){controls();cancelAnimationFrame(job.frame);followVoice();}};
    job.audio.onended=()=>{if(current===job)quiet();};
    job.audio.onerror=failed;
    while(fading&&current===job)await new Promise(resolve=>setTimeout(resolve,16));
    if(current===job)await job.audio.play();
  }catch{failed();}
}

export function coach(host){
  host.classList.add('mittens');
  host.innerHTML=`<button class="mittens-replay" title="Replay Mittens" aria-label="Replay Mittens"></button>
    <div class="mittens-bubble"><div class="mittens-head"><i></i><b></b><span></span></div><p aria-live="polite"></p><button class="mittens-voice"></button></div>`;
  const rig=createCat(host.querySelector('.mittens-replay'));
  rigs.set(host,rig);
  host.querySelector('.mittens-replay').onclick=()=>{rig.react();say(host);};
  host.querySelector('.mittens-voice').onclick=()=>{
    enabled=!enabled;localStorage.setItem('sc-mittens-neural',enabled?'on':'off');
    controls();if(enabled)say(host);else quiet();
  };
  controls();
  const [icon,title,score]=host.querySelector('.mittens-head').children;
  // head: {icon,tint,title,score,dark}. Omit it to keep the current headline.
  return (face,text,voice=true,head)=>{
    if(head){
      icon.hidden=!head.icon;icon.textContent=head.icon||'';icon.style.background=head.tint||'';
      title.textContent=head.title;
      score.hidden=!head.score;score.textContent=head.score||'';score.classList.toggle('dark',!!head.dark);
    }
    host.dataset.face=face;
    rig.setFace(face);
    host.querySelector('p').textContent=text;
    if(voice)say(host);
  };
}
