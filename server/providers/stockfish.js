import { classify, offer } from '../ratings.js';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { initialState, gameStatus, material, legalMoves, makeMove, applyCoinLoss, passTurn, inCheck, other, sqName, sqIndex, moveToSan, toFen, kingSquares } from '../../public/js/chess-core.js';

const bin = fileURLToPath(new URL('../../node_modules/stockfish/bin/stockfish-18-lite-single.js', import.meta.url));
const uci = m => sqName(m.from)+sqName(m.to)+(m.promotion||'').toLowerCase();
const capture = m => m.captured?.[1] === 'K';
function safe(s) {
  return ['w','b'].every(c => kingSquares(s,c).length===1 && s.board.filter(p=>p?.[0]===c).length<=16)
    && !inCheck(s,other(s.turn)) && !s.board.some((p,i)=>p?.[1]==='P' && (i<8||i>=56));
}

async function engine(elo, run) {
  const proc=spawn(process.execPath,[bin],{windowsHide:true,stdio:['pipe','pipe','ignore']});
  const lines=createInterface({input:proc.stdout});
  let pending;
  function failed(){pending?.reject(Error('Stockfish stopped. Check the local stockfish package.'));}
  proc.on('error',failed); proc.stdin.on('error',failed); proc.on('exit',failed);
  lines.on('line',line=>{
    if(!pending)return;
    const score=line.match(/score (cp|mate) (-?\d+)/);
    if(score) pending.reply=line.match(/ pv [a-h][1-8][a-h][1-8][qrbn]? ([a-h][1-8][a-h][1-8][qrbn]?)/)?.[1];
    if(score) pending.score=score[1]==='cp'?+score[2]:Math.sign(+score[2])*(100000-Math.abs(+score[2]));
    if(line.startsWith(pending.end)) pending.resolve({move:line.split(' ')[1],score:pending.score,reply:pending.reply});
  });
  async function ask(commands,end){
    let timer;
    try {
      return await new Promise((resolve,reject)=>{
        pending={resolve,reject,end};
        timer=setTimeout(()=>reject(Error('Stockfish timed out')),15000);
        proc.stdin.write(commands+'\n');
      });
    } finally {clearTimeout(timer);pending=null;}
  }
  try {
    await ask('uci','uciok');
    const limit=elo?'setoption name UCI_LimitStrength value true\nsetoption name UCI_Elo value '+elo+'\n':'';
    await ask(limit+'isready','readyok');
    return await run((s,only,limits='depth 12 nodes 30000')=>ask('position fen '+toFen(s)+'\ngo '+(elo?'movetime 250':limits)+(only?' searchmoves '+only:''),'bestmove'));
  } finally {lines.close();proc.kill();}
}

// Evaluate from the opponent's perspective after every candidate, then invert.
async function worstMove(state,moves){
  if(moves.length===1)return moves[0];
  return engine(null,async search=>{
    let lowest=Infinity, worst;
    for(const move of moves){
      const next=makeMove(state,move);
      const end=gameStatus(next);
      let value;
      if(end.over){
        value=end.winner==null?0:end.winner===state.turn?100000:-100000;
      }else if(safe(next)){
        const reply=await search(next,null,'depth 6');
        if(!Number.isFinite(reply.score))throw Error('Stockfish could not score '+uci(move));
        value=-reply.score;
      }else{
        // Nonstandard boards produced by forced moves can be invalid UCI input.
        value=material(next).diff*(state.turn==='w'?100:-100);
      }
      if(value<lowest){lowest=value;worst=move;}
    }
    return worst;
  });
}

export const stockfish={
  id:'stockfish',label:'Stockfish 18',
  listModels:()=>[{id:'Bad Stockfish',label:'Bad Stockfish',detail:'Worst move'},...[200,300,400,500,600,700,800,900,1000,1100,1200,1300,1320,1400,1500,1600,1700,1800,1900,2000,2100,2200,2300,2400,2500,2600,2700,2800,2900,3000,3100,3190].map(n=>({id:n+' Elo',label:n+' Elo'+(n<1320?' · simulated':'')}))],
  async chat({model,state}){
    if(!stockfish.listModels().some(m=>m.id===model))throw Error('Choose a Stockfish Elo');
    const moves=legalMoves(state);
    if(model==='Bad Stockfish')return {content:uci(await worstMove(state,moves))};
    // Standard chess engines cannot search a position with a capturable king.
    let m=moves.find(capture);
    if(!m && safe(state)){
      const answer=await engine(Math.max(1320,parseInt(model)),search=>search(state));
      m=moves.find(x=>uci(x)===answer.move);
      if(!m)throw Error('Stockfish returned no matching legal move');
    }
    // Below UCI_Elo's floor, introduce progressively more legal mistakes.
    const target=parseInt(model);
    if(m && !capture(m) && target<1320 && moves.length>1 && Math.random()<(1320-target)/1320){
      const alternatives=moves.filter(move=>move!==m);
      m=alternatives[Math.floor(Math.random()*alternatives.length)];
    }
    if(!m)m=moves[0];
    return {content:uci(m)};
  }
};

function replySan(s,move,answer){
  if(!answer.reply)return null;
  const next=makeMove(s,move);
  const reply=legalMoves(next).find(m=>uci(m)===answer.reply);
  return reply?moveToSan(next,reply):null;
}

export function review(game){
  return engine(null,async search=>{
    let s=initialState();
    const rows=[];
    for(const entry of game.moves){
      const from=entry.from?sqIndex(entry.from):null,to=entry.to?sqIndex(entry.to):null;
      const moves=legalMoves(s);
      const played=moves.find(m=>m.from===from&&m.to===to&&(m.promotion||null)===(entry.promotion||null));
      const sign=s.turn==='w'?1:-1;
      const row={last:from==null?null:[from,to],reason:entry.reason,color:s.turn,played:entry.san||'Pass',best:'—',grade:'Variant',loss:null,fen:toFen(s)};
      const king=moves.find(capture);
      if(king){row.best=moveToSan(s,king);row.bestUci=uci(king);row.grade='King available';}
      else if(safe(s)&&moves.length){
        const top=await search(s);
        const best=moves.find(m=>uci(m)===top.move);
        if(best){
          row.best=moveToSan(s,best);
          row.bestUci=uci(best);
          row.beforeScore=sign*top.score;
          row.bestReply=replySan(s,best,top);
          // Compare against the best alternative, excluding the principal move.
          if(played && moves.length>1 && top.score>=-100 && top.score<=450 &&
             (played===best || (rows.length && ['Good','Best'].includes(rows.at(-1).grade)))) {
            const alternatives=moves.filter(m=>m!==best);
            const second=await search(s,alternatives.map(uci).join(' '));
            const candidate=alternatives.find(m=>uci(m)===second.move);
            if(candidate && top.score-second.score>=150){
              row.onlyMove=true;
              row.alternative=moveToSan(s,candidate);
            }
          }
          if(played===best && top.score>=-50 && top.score<=350 && moves.length>1)
            row.sacrifice=offer(s,played);
          if(!played)row.grade=from==null&&!entry.spawn?'Void':'Forced';
          else if(played===best){row.grade='Best';row.loss=0;row.afterScore=row.beforeScore;row.reply=row.bestReply;}
          else {
            const actual=await search(s,uci(played));
            if(actual.move===uci(played)&&actual.score!=null&&top.score!=null){
              row.afterScore=sign*actual.score;
              row.reply=replySan(s,played,actual);
              const loss=Math.max(0,top.score-actual.score);
              row.loss=loss>90000?'Mate':(loss/100).toFixed(2);
              row.grade=loss>=200?'Blunder':loss>=100?'Mistake':loss>=50?'Inaccuracy':'Good';
            }
          }
        }
      }
      if(entry.coinFlip)row.grade=entry.coinFlip.won?'Coin won':'Coin lost';
      rows.push(row);
      if(entry.spawn&&!entry.coinFlip)row.grade='Forced';
      s=from==null&&!entry.spawn?passTurn(s):entry.coinFlip&&!entry.coinFlip.won?applyCoinLoss(s,from??-1):makeMove(s,{...entry,from,to});
      row.afterFen=toFen(s);
    }
    classify(rows);
    return rows;
  });
}
