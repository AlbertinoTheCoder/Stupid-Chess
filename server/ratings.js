import { VALUES, legalMoves, makeMove, moveToSan } from '../public/js/chess-core.js';

// Scores are in centipawns from the moving side's perspective.
const chance = cp => 1 / (1 + Math.exp(-cp / 275));
export function accuracy(rows, color) {
  const values = [];
  for (const r of rows) {
    if (r.color !== color) continue;
    if (['Void','Forced'].includes(r.grade)) { values.push(0); continue; }
    if (!Number.isFinite(r.beforeScore) || !Number.isFinite(r.afterScore) || r.loss == null) continue;
    const sign = color === 'w' ? 1 : -1;
    const drop = Math.max(0, chance(sign*r.beforeScore) - chance(sign*r.afterScore));
    values.push(100 * Math.exp(-5 * drop));
  }
  return values.length ? Math.round(values.reduce((a,b)=>a+b,0)/values.length*10)/10 : null;
}

export function offer(s, m) {
  const value = VALUES[m.piece[1]];
  const gain = m.captured ? VALUES[m.captured[1]] : 0;
  if (value-gain < 2 || m.promotion) return false;
  const next = makeMove(s,m);
  const take = legalMoves(next).find(take=>{
    if (take.to !== m.to) return false;
    const back = legalMoves(makeMove(next,take)).some(reply=>reply.to===m.to);
    return value-gain-(back?VALUES[take.piece[1]]:0) >= 2;
  });
  return take ? moveToSan(next,take) : null;
}

export function classify(rows) {
  for (let i=0;i<rows.length;i++) {
    const row=rows[i], next=rows[i+1];
    if (!['Good','Best'].includes(row.grade)) continue;
    if (row.sacrifice && row.grade==='Best') {
      row.grade='Brilliant';
      row.insight='Stockfish’s top choice offers material. '+row.sacrifice+' can take the piece, but the position still holds up.';
    } else if (row.grade==='Best' && row.onlyMove) {
      row.grade='Great';
      row.insight='This was the only strong move. Even the next choice, '+row.alternative+', scores at least 1.5 pawns worse.';
    } else if (next?.onlyMove && Number(row.loss)<=0.25 && row.reply===next.best) {
      row.grade='Tricky';
      row.insight='This leaves only one strong reply, '+next.best+'. Even '+next.alternative+' loses at least 1.5 pawns compared with it.';
    }
  }
}

