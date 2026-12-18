import { coach, quiet } from './coach.js';
import { BoardView } from './board.js';
import { fromFen, legalMoves, makeMove, sqName } from './chess-core.js';

const modal = document.createElement('dialog');
modal.id = 'review';
modal.setAttribute('aria-label','Game review');
modal.innerHTML = `
<header><strong>Game Review</strong><small>Stockfish 18 · Local analysis</small><button data-action="close" aria-label="Close review">×</button></header>
<div class="rv-loading" role="status"></div>
<div class="rv-layout" hidden>
  <div class="rv-stage">
    <div class="rv-player" data-color="b"><img src="assets/bK.png" alt=""><b></b><small>Black</small></div>
    <div class="rv-position"><div class="rv-meter"><i></i><b></b></div><div class="review-board"></div></div>
    <div class="rv-player" data-color="w"><img src="assets/wK.png" alt=""><b></b><small>White</small></div>
  </div>
  <aside>
    <div class="rv-tabs"><button data-action="summary">Overview</button><button data-action="moves">Moves</button></div>
    <div class="rv-chart" title="White advantage above the center line. Click to review a move."></div>
    <div class="rv-summary"></div>
    <div class="rv-detail" hidden>
      <article aria-live="polite"><strong></strong><div id="review-coach"></div><div class="rv-options"><button data-action="compare">Show best</button><button data-action="retry">Retry move</button></div></article>
      <div class="rv-list"></div>
      <div class="rv-nav"><button data-action="first" aria-label="First move">|‹</button><button data-action="prev" aria-label="Previous move">‹</button><span></span><button data-action="next" aria-label="Next move">›</button><button data-action="last" aria-label="Last move">›|</button></div>
    </div>
    <button class="rv-go" data-action="key"></button>
  </aside>
</div>`;
document.body.append(modal);
const $ = s=>modal.querySelector(s);
const tell=coach($('#review-coach'));
const button = key=>$('[data-action="'+key+'"]');
const palette = {
  Brilliant:['!!','#42daca'],Great:['!','#71b9ff'],Tricky:['!?','#cd99ff'],
  Best:['★','#97cb58'],Good:['✓','#79bfa4'],Inaccuracy:['?!','#f2ca52'],
  Mistake:['?','#ff9947'],Blunder:['??','#ff675d'],Forced:['!','#d993ff'],Void:['∅','#b3b1b0']
};
const style = grade=>palette[grade]||['◆','#85b9eb'];
const number = i=>Math.floor(i/2)+1+(i%2?'…':'.');
const color = c=>c==='w'?'White':'Black';
let rows=[], index=0, request=0, mode='summary', choices=[], moments=[];
const board = new BoardView($('.review-board'),{
  mode:()=>mode==='retry'?'move':'none', color:()=>rows[index]?.color,
  targets:from=>choices.filter(m=>m.from===from).map(m=>m.to),
  async onMove(from,to){
    const current=request, original=index;
    let m=choices.find(x=>x.from===from&&x.to===to);
    if(m?.promotion){
      const promo=await board.promotionPicker(to,rows[index].color);
      if(current!==request||index!==original||mode!=='retry')return;
      m=choices.find(x=>x.from===from&&x.to===to&&x.promotion===promo);
    }
    if(m&&uci(m)===rows[index].bestUci) show(index,'solved');
    else {
      show(index,'retry');
      if(m)tell('stern','That’s legal, but I have a different move in mind. Try again!');
    }
  }
});
function uci(m){return sqName(m.from)+sqName(m.to)+(m.promotion||'').toLowerCase();}
function score(cp){
  if(cp==null)return '—';
  if(Math.abs(cp)>90000)return (cp<0?'−':'')+'M'+(100000-Math.abs(cp));
  return (cp>0?'+':'')+(cp/100).toFixed(1);
}
function height(cp){return 50+46*Math.tanh(cp/450);}
function graph(){
  const chart=$('.rv-chart');
  const bars=rows.map((r,i)=>{
    const y=100-height(r.afterScore);
    const x=i*1000/rows.length,w=1000/rows.length;
    return r.afterScore==null?'':`<rect x="${x}" y="${y}" width="${w+.3}" height="${100-y}" fill="#dededb"/>`;
  }).join('');
  chart.innerHTML=`<svg viewBox="0 0 1000 100" preserveAspectRatio="none">${bars}<path d="M0 50H1000" stroke="#888" stroke-dasharray="6 6"/></svg><i></i>`;
  for(const i of moments){
    const mark=document.createElement('b');
    mark.style.left=(i+.5)*100/rows.length+'%';
    mark.style.background=style(rows[i].grade)[1];
    mark.style.top=(100-height(rows[i].afterScore))+'%';
    chart.append(mark);
  }
  chart.onclick=e=>show(Math.floor((e.clientX-chart.getBoundingClientRect().left)*rows.length/chart.clientWidth));
}
function summary(){
  const panel=$('.rv-summary');
  panel.innerHTML='<div class="rv-count"><small>MOVE QUALITY</small><b>White</b><b>Black</b></div>';
  for(const grade of [...new Set([...Object.keys(palette),...rows.map(r=>r.grade)])]){
    const matches=rows.filter(r=>r.grade===grade);
    if(!matches.length&&!['Brilliant','Great','Tricky','Best','Mistake','Blunder'].includes(grade))continue;
    const line=document.createElement('button');
    line.className='rv-count';
    const [icon,tint]=style(grade);
    line.innerHTML='<span><i></i></span><b></b><b></b>';
    line.querySelector('i').textContent=icon;
    line.querySelector('i').style.background=tint;
    line.querySelector('span').append(grade);
    line.querySelectorAll('b').forEach((b,i)=>b.textContent=matches.filter(r=>r.color===(i?'b':'w')).length);
    line.disabled=!matches.length;
    line.onclick=()=>show(rows.findIndex(r=>r.grade===grade));
    panel.append(line);
  }
  const note=document.createElement('small');
  note.textContent='Brilliant rewards sound sacrifices. Great finds the only strong move. Tricky leaves only one strong reply. Accuracy estimates how well each player preserved their winning chances. Forced and void turns score zero. Unscored positions are excluded.';
  panel.append(note);
}
function moveList(){
  const list=$('.rv-list');
  list.replaceChildren();
  rows.forEach((r,i)=>{
    if(i%2===0){
      const n=document.createElement('small');
      n.textContent=number(i);list.append(n);
    }
    const b=document.createElement('button');
    const [icon,tint]=style(r.grade);
    b.innerHTML='<span></span><i></i>';
    b.firstChild.textContent=r.played;
    b.lastChild.textContent=icon;b.lastChild.style.background=tint;
    b.title=r.grade;b.dataset.index=i;b.onclick=()=>show(i);
    list.append(b);
  });
}
function explain(r){
  if(r.insight)return r.insight;
  if(r.grade==='Blunder'&&r.reply?.endsWith('#'))return 'Oh no! '+r.reply+' is mate in one. Can you find a move that stops it?';
  if(r.grade==='Void')return 'No piece moved. '+(r.reason||'The turn was lost.')+'.';
  if(r.grade==='Forced')return 'This move broke the rules and was forced onto the board.';
  if(r.grade.startsWith('Coin'))return r.grade==='Coin won'?'The king was captured.':'The king survived and took the attacker.';
  if(r.grade==='Best')return 'Stockfish agrees with this move.'+(r.reply?' The strongest reply is '+r.reply+'.':'');
  if(r.grade==='Variant')return 'This position falls outside standard chess. No reliable evaluation is available.';
  if(r.grade==='King available')return 'The king was exposed to capture.';
  const loss=r.loss==='Mate'?'This changes a forced mate.':Number(r.loss)>0?'This costs about '+Number(r.loss).toFixed(2)+' pawns.':'The moves scored about the same.';
  return loss+(r.reply?' Watch for '+r.reply+' in response.':'');
}
function show(i,view='played'){
  const adjacent=mode==='played'&&view==='played'&&Math.abs(index-i)===1;
  index=Math.max(0,Math.min(rows.length-1,i));mode=view;
  const r=rows[index],overview=view==='summary', retry=view==='retry',best=view==='best'||view==='solved';
  const position=fromFen(r.fen);
  choices=legalMoves(position);
  const suggestion=choices.find(m=>uci(m)===r.bestUci);
  const last=best&&suggestion?[suggestion.from,suggestion.to]:retry?null:r.last;
  const state=retry?position:best&&suggestion?makeMove(position,suggestion):fromFen(r.afterFen);
  board.setInteractive(false);board.clearAnnotations();
  board.setPosition(state.board,[],{animate:adjacent});
  board.setHighlights({last});board.setInteractive(retry);
  $('.rv-mark')?.remove();
  if(last&&!overview){
    const mark=document.createElement('span');
    const [icon,tint]=style(best?'Best':r.grade);
    const [x,y]=board.colRow(last[1]);
    mark.className='rv-mark';mark.style.background=tint;mark.textContent=icon;
    mark.style.left=(x+.84)*12.5+'%';mark.style.top=(y+.16)*12.5+'%';
    $('.review-board').append(mark);
  }
  const cp=retry||best?r.beforeScore:r.afterScore;
  $('.rv-meter i').style.height=height(cp)+'%';
  $('.rv-meter b').textContent=score(cp);
  $('.rv-meter').title='White evaluation '+score(cp);
  $('.rv-chart i').style.left=(index+.5)*100/rows.length+'%';
  $('.rv-summary').hidden=!overview;$('.rv-detail').hidden=overview;
  button('summary').ariaPressed=String(overview);button('moves').ariaPressed=String(!overview);
  button('key').textContent=overview?'Start review':moments.length?'Next key move':'Back to overview';
  if(overview){quiet();return;}
  $('article strong').style.color=style(best?'Best':r.grade)[1];
  $('article strong').textContent=retry?color(r.color)+' to move':(view==='solved'?'Correct!  ':'')+number(index)+' '+(best?r.best:r.played)+' · '+(best?'Best':r.grade);
  const moods={Brilliant:'star',Great:'happy',Best:'happy',Tricky:'smug',Blunder:'shock',
    Void:'laugh',Mistake:'stern',Forced:'stern',Inaccuracy:'worried','Coin lost':'shock','Coin won':'star'};
  const expression=retry?'focused':view==='solved'?'star':best?'happy':moods[r.grade]||'focused';
  const feedback=retry?'Find the best move on the board.':best?'Stockfish recommends '+r.best+(r.bestReply?' followed by '+r.bestReply:'')+'.':explain(r);
  tell(expression,(view==='solved'?'Purrfect! ':r.grade==='Brilliant'&&!best&&!retry?'Brilliant! ':'')+feedback);
  button('compare').hidden=!suggestion||(!best&&!retry&&r.played===r.best);
  button('compare').textContent=best?'Show played':retry?'Reveal best':'Best · '+r.best;
  button('retry').hidden=!suggestion||r.grade==='King available'||r.grade.startsWith('Coin');
  button('retry').textContent=retry?'Cancel':'Retry move';
  $('.rv-list .active')?.classList.remove('active');
  const active=$('[data-index="'+index+'"]');active.classList.add('active');
  const list=$('.rv-list');
  list.scrollTop=active.offsetTop-list.clientHeight/2+active.clientHeight/2;
  $('.rv-nav span').textContent=(index+1)+' / '+rows.length;
  button('first').disabled=button('prev').disabled=index===0;
  button('last').disabled=button('next').disabled=index===rows.length-1;
}
const actions={
 close:()=>modal.close(),summary:()=>show(rows.length-1,'summary'),moves:()=>show(mode==='summary'?0:index),
 first:()=>show(0),last:()=>show(rows.length-1),prev:()=>show(index-1),next:()=>show(index+1),
 compare:()=>show(index,['best','solved'].includes(mode)?'played':'best'),
 retry:()=>show(index,mode==='retry'?'played':'retry'),
 key:()=>mode==='summary'?show(moments[0]??0):moments.length?show(moments.find(i=>i>index)??moments[0]):actions.summary()
};
for(const [name,fn] of Object.entries(actions))button(name).onclick=fn;
modal.onkeydown=e=>{
  e.stopPropagation();
  const key={ArrowLeft:'prev',ArrowRight:'next',Home:'first',End:'last'}[e.key];
  if(key&&rows.length){e.preventDefault();if(mode==='summary'&&key==='next')show(0);else actions[key]();}
};
modal.onclose=()=>{quiet();request++;rows=[];board.setInteractive(false);};
export async function reviewGame(id){
  quiet();const key=++request;
  $('.rv-layout').hidden=true;$('.rv-loading').hidden=false;
  $('.rv-loading').textContent='Stockfish is analysing the game locally…';
  modal.showModal();
  try{
    const response=await fetch('/api/review/'+encodeURIComponent(id),{method:'POST'});
    const data=await response.json();
    if(key!==request)return;
    if(data.error)throw Error(data.error);
    if(!data.rows?.length)throw Error('No moves to review.');
    if(!data.rows[0].afterFen)throw Error('Restart Stupid Chess to load the updated review engine.');
    rows=data.rows;
    for(const c of ['w','b']){
      const player=$('[data-color="'+c+'"]');
      player.querySelector('b').textContent=data.players[c];
      const score=data.accuracy?.[c];
      player.querySelector('small').textContent=color(c)+' · Accuracy '+(score==null?'—':score.toFixed(1)+'%');
    }
    moments=rows.flatMap((r,i)=>['Brilliant','Great','Tricky','Blunder','Mistake','Void','Forced','Coin lost','Coin won'].includes(r.grade)?[i]:[]);
    $('.rv-loading').hidden=true;$('.rv-layout').hidden=false;
    graph();summary();moveList();actions.summary();
    $('.rv-summary').scrollTop=0;
  }catch(e){if(key===request)$('.rv-loading').textContent=e.message;}
}
