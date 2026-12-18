import { Game, httpError, systemPromptFor, OPENING_PROMPT, COLOR_NAME, defaultCoin, COIN_FACES } from './game.js';
import { interpretAiMove, stripThinking } from './ai-move.js';
import { sqName, sqIndex, positionKey, applyCoinLoss, other } from '../public/js/chess-core.js';

export class Duel extends Game {
  constructor(players) {
    super({ ...players.b, humanColor:'w' });
    this.mode='duel'; this.players=players; this.model=players.w.model+' vs '+players.b.model; this.provider='duel'; this.providerLabel='Bot Vs Bot';
    this.contexts=Object.fromEntries(['w','b'].map(c=>{ const system=systemPromptFor(c); return [c,{system,messages:[{role:'system',content:system}],log:[],pendingPrompt:c==='w'?OPENING_PROMPT:null,session:{gameId:this.id+'-'+c,started:false,sessionId:null}}]; }));
  }
  get aiToMove(){return !this.result&&!this.pendingCoinFlip;}
  async call(providers,c,prompt,coin=false){
    const ctx=this.contexts[c], p=this.players[c]; const messages=[...ctx.messages,{role:'user',content:prompt}]; const t=Date.now();
    try {const reply=await providers[p.provider].chat({...(p.provider==='stockfish'?{state:this.state}:{}),model:p.model,effort:p.effort,messages,systemPrompt:ctx.system,prompt,session:ctx.session,think:!!p.think}); const raw=String(reply.content??''); ctx.messages=[...messages,{role:'assistant',content:raw}]; const log={prompt,raw,thinking:reply.thinking||'',latencyMs:Date.now()-t,at:new Date().toISOString(),color:c,coin};ctx.log.push(log);this.log.push(log);return log;}
    catch(e){const log={prompt,error:e.message,latencyMs:Date.now()-t,color:c,coin};ctx.log.push(log);this.log.push(log);throw httpError(502,e.message);}
  }
  async aiTurn(providers){
    if(!this.aiToMove||this.busy)throw httpError(409,'Duel is not ready for a move');
    this.busy=true;const c=this.state.turn,ctx=this.contexts[c];
    try {const log=await this.call(providers,c,ctx.pendingPrompt||OPENING_PROMPT);if(this.result)return;ctx.pendingPrompt=null;const r=interpretAiMove(this.state,log.raw),m=r.move;
      const entry={ply:this.moves.length,color:c,by:'ai',status:r.status,san:r.san||r.parsed?.token||null,spawn:m?.spawn,from:m?.from!=null?sqName(m.from):null,to:m?sqName(m.to):null,promotion:m?.promotion||null,flags:m?.flags||null,captured:m?.captured||null,rookFrom:m?.rookFrom!=null?sqName(m.rookFrom):null,rookTo:m?.rookTo!=null?sqName(m.rookTo):null,raw:log.raw,latencyMs:log.latencyMs,reason:r.reason||r.note||null};Object.assign(log,{status:r.status,interpreted:entry.san,reason:entry.reason});
      if(m&&this.state.board[m.to]===other(c)+'K'){this.pendingCoinFlip={from:entry.from,to:entry.to,kingPiece:other(c)+'K',attackerPiece:m.piece,color:c,san:entry.san,entry,next:r.state,choice:null};return;}
      this.commit(entry,r.state);
    }finally{this.busy=false;}
  }
  commit(entry,next){this.state=next;this.moves.push(entry);this.positions.push(positionKey(next));this.contexts[other(entry.color)].pendingPrompt=COLOR_NAME[entry.color]+' played '+(entry.san||stripThinking(entry.raw)||'(empty)')+'.';this.checkEnd();}
  async chooseCoin(providers){const p=this.pendingCoinFlip;if(!p||this.result||this.busy)throw httpError(409,'No coin choice available');if(p.choice)return p.choice;this.busy=true;
    try{
      const randomCall=()=>{p.automatic=true;return p.choice=defaultCoin();};
      if(this.players[p.color].provider==='stockfish')return randomCall();
      const l=await this.call(providers,p.color,'You have attempted to capture the opposing king. Call the coin toss: respond only with heads or tails.',true);if(this.result)throw httpError(409,'Game ended');const found=stripThinking(l.raw).toLowerCase().match(/\b(heads|tails)\b/g);if(!found||new Set(found).size!==1)return randomCall();return p.choice=found[0];}finally{this.busy=false;}}
  coinFlip(choice,flip=defaultCoin){const p=this.pendingCoinFlip;if(!p||this.result||this.busy||choice!==p.choice||!COIN_FACES.includes(choice))throw httpError(409,'Wait for the capturing bot to call the coin');const result=flip();const won=result===choice;const coinFlip={choice,result,won,automatic:!!p.automatic,...(!won?{counterCaptured:p.attackerPiece}:{})};this.pendingCoinFlip=null;this.commit({...p.entry,captured:won?p.kingPiece:null,coinFlip},won?p.next:applyCoinLoss(this.state,sqIndex(p.from)));return coinFlip;}
  humanMove(){throw httpError(409,'Bots only');}
  resign(){this.abandon();}
  statsFor(c){const moves=this.moves.filter(m=>m.color===c),logs=this.contexts[c].log.filter(l=>!l.coin),count=s=>moves.filter(m=>m.status===s).length,total=logs.filter(l=>!l.error).reduce((a,l)=>a+l.latencyMs,0),n=logs.filter(l=>!l.error).length;return {totalMoves:moves.length,legal:count('legal'),illegal:count('illegal'),impossible:count('impossible'),ambiguous:count('ambiguous'),accuracy:moves.length?Math.round(count('legal')/moves.length*1000)/10:null,avgResponseMs:n?Math.round(total/n):null,totalResponseMs:total,providerErrors:logs.filter(l=>l.error).length};}
  resultText(){return !this.result?'In progress':this.result.reason==='abandoned'?'Abandoned':(this.result.winner?this.players[this.result.winner].model+' won':'Draw')+' · '+this.result.label;}
  details(){return {mode:'duel',players:this.players,botStats:{w:this.statsFor('w'),b:this.statsFor('b')},conversations:Object.fromEntries(['w','b'].map(c=>{const {session,...ctx}=this.contexts[c];return [c,ctx];}))};}
  toPublic(){const p=super.toPublic(),f=this.pendingCoinFlip;return {...p,...this.details(),pendingCoinFlip:f?{from:f.from,to:f.to,kingPiece:f.kingPiece,attackerPiece:f.attackerPiece,color:f.color,san:f.san,choice:f.choice}:null};}
  toRecord(){return {...super.toRecord(),...this.details()};}
}
