import { effortPicker } from './effort.js';
import { reviewGame } from './review.js';
import { snapshots, fillStats } from './app.js';
import { api } from './api.js';
import { BoardView } from './board.js';
import * as C from './chess-core.js';
import { play } from './sound.js';
import { coinShowdown } from './coinflip.js';
const $=s=>document.querySelector(s), esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const names={w:'White',b:'Black'},labels={legal:'legal',illegal:'forced',ambiguous:'ambiguous',impossible:'void'};
const board=new BoardView($('#duel-board'),{mode:()=> 'none',color:()=> 'w',targets:()=>[],onMove(){},onPremove(){},onCancelPremove(){}});board.setPosition(C.initialState().board,[],{animate:false});board.setInteractive(false);
let game=null,paused=true,busy=false,timer=null,coin=null,token=0,initialized=false,stopping=false;const screen=$('#screen-duel');
const status=t=>$('#duel-status').textContent=t;
const delay=$('#duel-delay');delay.value=localStorage.getItem('sc-duel-delay')||'1000';if(!delay.value)delay.value='1000';delay.onchange=()=>{localStorage.setItem('sc-duel-delay',delay.value);if(timer){clearTimeout(timer);timer=null;schedule();}};
const pickers=$('#duel-pickers');pickers.innerHTML=['w','b'].map(c=>`<div class="duel-picker"><label class="duel-label" for="duel-${c}-provider"><img src="assets/${c}K.png" alt="">${names[c]} bot</label><select id="duel-${c}-provider"><option value="ollama">Ollama</option><option value="cursor">Cursor CLI</option><option value="codex">Codex CLI</option><option value="stockfish">Stockfish 18</option></select><select id="duel-${c}-model" aria-label="${names[c]} model" disabled><option>Choose provider</option></select><div class="duel-picker-foot"><label class="toggle"><input type="checkbox" id="duel-${c}-think"><span class="track"><span class="knob"></span></span>Thinking mode</label><button class="btn-small" id="duel-${c}-refresh">Refresh</button></div><small id="duel-${c}-error"></small></div>`).join('');
const el=(c,k)=>$(`#duel-${c}-${k}`);const generations={w:0,b:0};
const efforts={}, catalogs={};
for(const c of ['w','b']) efforts[c]=effortPicker(el(c,'model'),'duel-'+c);
function updateEffort(c){
  return efforts[c](el(c,'provider').value==='codex' && catalogs[c]?.find(m=>m.id===el(c,'model').value));
}
function ready(){ $('#duel-start').disabled=busy||stopping||!!(game&&!game.result)||['w','b'].some(c=>el(c,'model').disabled||!el(c,'model').value);}
async function models(c){const n=++generations[c],provider=el(c,'provider').value,m=el(c,'model');localStorage.setItem('sc-duel-provider-'+c,provider);efforts[c](null);m.disabled=true;m.replaceChildren(new Option('Discovering models…',''));el(c,'error').textContent='';el(c,'think').parentElement.style.setProperty('display',provider==='ollama'?'flex':'none','important');el(c,'think').disabled=provider!=='ollama';ready();try{const r=await api.models(provider);if(n!==generations[c])return;m.replaceChildren(...r.models.map(x=>new Option(x.label||x.id,x.id)));if(!r.models.length)throw Error('No models found');const saved=localStorage.getItem('sc-duel-model-'+c+'-'+provider);if(r.models.some(x=>x.id===saved))m.value=saved;else if(provider==='stockfish')m.value='1320 Elo';catalogs[c]=r.models;updateEffort(c);m.disabled=!!(game&&!game.result);}catch(e){if(n!==generations[c])return;m.replaceChildren(new Option('No models available',''));el(c,'error').textContent=e.message;}ready();}
for(const c of ['w','b']){el(c,'provider').value=localStorage.getItem('sc-duel-provider-'+c)||'ollama';el(c,'provider').onchange=()=>models(c);el(c,'refresh').onclick=()=>models(c);el(c,'model').onchange=()=>{updateEffort(c);localStorage.setItem('sc-duel-model-'+c+'-'+el(c,'provider').value,el(c,'model').value);ready();};}
function lock(v){for(const c of ['w','b']){el(c,'provider').disabled=v;el(c,'model').disabled=v||!el(c,'model').value;el(c,'refresh').disabled=v;el(c,'think').disabled=v||el(c,'provider').value!=='ollama';}setLive(!!game);ready();}

const side=$('.duel-side'), setup=$('.duel-setup');
const stats=$('#duel-stats'), history=$('#duel-history');
let selected='w', view=null;
function copyPanel(source,target) {
  const panel=$(source).cloneNode(true);
  for(const node of panel.querySelectorAll('[id]')) node.id='duel-'+node.id;
  target.append(...panel.childNodes);
}
copyPanel('#screen-game .stats',stats);
copyPanel('#screen-game .moves-panel',history);
function setLive(active) {
  side.classList.toggle('playing',active);
  if(active) $('#live-delay').append(delay);
  else setup.insertBefore(delay,$('#duel-start'));
  $('#duel-review').hidden=!game?.result;
  $('#duel-review').onclick=()=>reviewGame(game.id);
  $('#duel-pause').disabled=!!game?.result;
  $('#duel-stop').textContent=game?.result?'New duel':'End duel';
  if(!active) {
    view=null;
    board.setPosition(C.initialState().board,[],{animate:false});
    board.setHighlights();
    for(const name of Object.values(names)){
      $('#duel-'+name.toLowerCase()).textContent=name+' bot';
      $('#duel-'+name.toLowerCase()+'-info').textContent='Blindfolded';
    }
  }
}
delay.setAttribute('aria-label','Time between moves');
setLive(false);
function updateStats(){
  fillStats({...game.players[selected],resultText:game.resultText,result:game.result,humanColor:selected},
    game.botStats[selected],selector=>$('#duel-'+selector.slice(1)));
  for(const btn of stats.querySelectorAll('button')) btn.setAttribute('aria-pressed',btn.dataset.side===selected);
}
for(const btn of stats.querySelectorAll('button')) btn.onclick=()=>{selected=btn.dataset.side;updateStats();};

const list=$('#duel-moves');
function showMoves(){
  const current=view??game.moves.length-1;
  const cell=m=>{
    if(!m)return '<div class="mv empty"></div>';
    const badge=m.status==='legal'?'':'<span class="pill '+({illegal:'bad',ambiguous:'warn',impossible:'void'})[m.status]+'">'+labels[m.status]+'</span>';
    return `<button class="mv ai st-${m.status} ${current===m.ply?'viewing':''}" data-ply="${m.ply}" title="${esc(m.raw)}"><span class="san">${esc(m.san||'∅')}</span>${badge}${m.coinFlip?' 🪙 '+m.coinFlip.result:''}</button>`;
  };
  let rows='';
  for(let i=0;i<game.moves.length;i+=2)
    rows+='<div class="mv-row '+(i%4?'alt':'')+'"><span class="mv-num">'+(1+i/2)+'.</span>'+cell(game.moves[i])+cell(game.moves[i+1])+'</div>';
  list.innerHTML=rows||'<div class="moves-empty">Waiting for the opening move…</div>';
  if(current<0)list.scrollTop=0;
  else list.querySelector('.viewing')?.scrollIntoView({block:'nearest'});
  for(const btn of history.querySelectorAll('.navp')){
    const back=['start','prev'].includes(btn.dataset.navPly);
    btn.disabled=busy||(back?current<0:view===null);
  }
}
function seek(ply){
  if(busy||!game)return;
  const last=game.moves.length-1;
  view=ply>=last?null:Math.max(-1,ply);
  if(view!==null&&!game.result)setPause(true);
  const pos=snapshots(game)[(view??last)+1];
  board.setPosition(pos.state.board,[],{animate:false});
  board.setHighlights({last:pos.last});
  showMoves();
}
history.onclick=e=>{
  const btn=e.target.closest('button');
  if(!btn||!game)return;
  const last=game.moves.length-1, current=view??last;
  seek(btn.dataset.ply!=null?+btn.dataset.ply:{start:-1,prev:current-1,next:current+1,live:last}[btn.dataset.navPly]);
};
function render(){if(!game)return;for(const c of ['w','b']){const side=c==='w'?'white':'black',p=game.players[c];$('#duel-'+side).textContent=p.model;$('#duel-'+side+'-info').textContent=p.providerLabel+' · '+(game.result?'finished':game.state.turn===c?'to move':'waiting');}
updateStats();showMoves();
const cv=$('#duel-convos');cv.innerHTML=['w','b'].map(c=>`<h4>${names[c]} · ${esc(game.players[c].model)}</h4><div class="cv-msg sys"><pre>${esc(game.conversations[c].system)}</pre></div>`+game.conversations[c].log.map(l=>`<div class="cv-msg user"><pre>${esc(l.prompt)}</pre></div><div class="cv-msg ${l.error?'err':'ai'}"><pre>${esc(l.error||l.raw)}</pre></div>`).join('')).join('');}
function showBoard(r){const m=r.moves.at(-1),h=[];if(m?.from&&!m.coinFlip?.counterCaptured){const f=C.sqIndex(m.from);h.push([f,C.sqIndex(m.to)]);if(m.rookFrom)h.push([C.sqIndex(m.rookFrom),C.sqIndex(m.rookTo)]);else if(['k','q'].includes(m.flags))h.push(m.flags==='k'?[f+3,f+1]:[f-4,f-1]);}board.setPosition(r.state.board,h);board.setHighlights({last:h[0]||null});if(m?.spawn){board.summon(C.sqIndex(m.to));play('summon');}else if(m?.status==='impossible'){board.shake();play('void');}else if(m?.status==='illegal'){board.flash(C.sqIndex(m.to),'glitch');play('illegal');}else if(m)play(m.captured?'capture':'move');}
function schedule(){clearTimeout(timer);timer=null;if(paused||busy||!game||game.result||!screen.classList.contains('active'))return;timer=setTimeout(()=>{timer=null;step();},+delay.value);}
function setPause(v){if(!v&&view!==null)seek(Infinity);paused=v;$('#duel-pause').textContent=v?'Resume':'Pause';if(v){clearTimeout(timer);timer=null;status(busy?'Pausing after current move…':'Paused');}else{status('Running');schedule();}}
// Count each bot's own turns. Resume allows another three attempts.
function pauseOnVoidStreak(){
  const last = game.moves.at(-1);
  if (!last || last.status !== 'impossible') return false;
  let count = 0;
  for (let i = game.moves.length - 1; i >= 0; i--) {
    const move = game.moves[i];
    if (move.color !== last.color) continue;
    if (move.status !== 'impossible') break;
    count++;
  }
  if (count % 3 !== 0) return false;
  setPause(true);
  status('Paused · ' + names[last.color] + ' made ' + count + ' VOID moves in a row. Resume or end the duel.');
  return true;
}
async function step(){if(paused||busy||!game||game.result)return;const id=game.id,t=token;busy=true;history.querySelectorAll(".navp").forEach(b=>b.disabled=true);try{if(!game.pendingCoinFlip){status(names[game.state.turn]+' · thinking…');const r=await api.ai(id,game.moves.length);if(t!==token)return;game=r;if(!r.pendingCoinFlip)showBoard(r);render();
    if(!r.pendingCoinFlip && r.moves.at(-1)?.spawn){
      status(r.moves.at(-1).reason);
      await new Promise(resolve=>setTimeout(resolve,720));
      if(t!==token)return;
    }}if(game.pendingCoinFlip){if(!screen.classList.contains('active'))return;const p=game.pendingCoinFlip;status(names[p.color]+' · calling the coin…');const {choice,automatic}=await api.coinChoice(id);if(t!==token||!screen.classList.contains('active'))return;status(names[p.color]+' called '+choice);coin=coinShowdown({frame:$('#duel-frame'),board,kingSq:C.sqIndex(p.to),kingPiece:p.kingPiece,attackerFrom:C.sqIndex(p.from),attackerPiece:p.attackerPiece,automatic,autoChoice:choice,choose:()=>api.coinFlip(id,choice)});const out=await coin.promise;coin=null;if(t!==token||!out)return;if(out.error)throw out.error;game=out.game;board.setPosition(game.state.board,[],{animate:false});render();}if(game.result){status(game.resultText);play('end');lock(false);}else if(!pauseOnVoidStreak()) status(paused?'Paused':names[game.state.turn]+' to move');}catch(e){if(t===token){setPause(true);status(e.message+' · Resume to retry');}}finally{if(t===token){busy=false;if(game)showMoves();ready();schedule();}}}
$('#duel-start').onclick=async()=>{if(busy||stopping)return;busy=true;ready();try{const players=Object.fromEntries(['w','b'].map(c=>[c,{provider:el(c,'provider').value,model:el(c,'model').value,effort:updateEffort(c),think:!el(c,'think').disabled&&el(c,'think').checked}]));game=await api.newGame({mode:'duel',players});token++;view=null;selected='w';board.setPosition(game.state.board,[],{animate:false});board.setHighlights();render();lock(true);paused=false;$('#duel-pause').textContent='Pause';status('Starting duel');play('start');}catch(e){status(e.message);}finally{busy=false;if(game)showMoves();ready();schedule();}};
$('#duel-pause').onclick=()=>setPause(!paused);$('#duel-flip').onclick=()=>board.setOrientation(board.orientation==='w'?'b':'w');
$('#duel-stop').onclick=async()=>{if(!game||stopping)return;if(game.result){game=null;lock(false);status('Choose both models');return;}stopping=true;setPause(true);token++;coin?.abort();coin=null;busy=false;try{await api.abandon(game.id);game=null;status('Duel ended · benchmark saved if moves were played');}catch(e){status(e.message); }finally{stopping=false;lock(!!(game&&!game.result));}};
new MutationObserver(()=>{if(screen.classList.contains('active')){if(!initialized){initialized=true;models('w');models('b');}}else if(game&&!game.result)setPause(true);}).observe(screen,{attributes:true,attributeFilter:['class']});
