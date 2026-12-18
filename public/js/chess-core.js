// Stupid Chess — chess core (shared by server + browser).
// Robust to corrupted positions: missing kings, extra kings, pawns on back ranks, etc.

export const FILES = 'abcdefgh';
export const sqName = (i) => FILES[i & 7] + ((i >> 3) + 1);
export const sqIndex = (name) => {
  if (typeof name !== 'string' || name.length !== 2) return -1;
  const f = FILES.indexOf(name[0]); const r = name.charCodeAt(1) - 49;
  return f < 0 || r < 0 || r > 7 ? -1 : r * 8 + f;
};
export const fileOf = (i) => i & 7;
export const rankOf = (i) => i >> 3;
export const colorOf = (p) => (p ? p[0] : null);
export const typeOf = (p) => (p ? p[1] : null);
export const other = (c) => (c === 'w' ? 'b' : 'w');
export const VALUES = { P: 1, N: 3, B: 3, R: 5, Q: 9, K: 0 };

export function initialState() {
  return fromFen('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1');
}

export function cloneState(s) {
  return { board: s.board.slice(), turn: s.turn, castling: { ...s.castling }, ep: s.ep, halfmove: s.halfmove, fullmove: s.fullmove };
}

// FEN is used INTERNALLY ONLY (tests, repetition keys). It is never sent to a model.
export function fromFen(fen) {
  const [pos, turn = 'w', cast = '-', ep = '-', hm = '0', fm = '1'] = fen.trim().split(/\s+/);
  const board = new Array(64).fill(null);
  const rows = pos.split('/');
  for (let r = 0; r < 8; r++) {
    let f = 0;
    for (const ch of rows[r] || '') {
      if (/\d/.test(ch)) f += +ch;
      else { const color = ch === ch.toUpperCase() ? 'w' : 'b'; board[(7 - r) * 8 + f] = color + ch.toUpperCase(); f++; }
    }
  }
  return {
    board, turn,
    castling: { wK: cast.includes('K'), wQ: cast.includes('Q'), bK: cast.includes('k'), bQ: cast.includes('q') },
    ep: ep === '-' ? null : sqIndex(ep), halfmove: +hm || 0, fullmove: +fm || 1,
  };
}

export function toFen(s) {
  let out = '';
  for (let r = 7; r >= 0; r--) {
    let empty = 0;
    for (let f = 0; f < 8; f++) {
      const p = s.board[r * 8 + f];
      if (!p) { empty++; continue; }
      if (empty) { out += empty; empty = 0; }
      out += p[0] === 'w' ? p[1] : p[1].toLowerCase();
    }
    if (empty) out += empty;
    if (r) out += '/';
  }
  const c = s.castling;
  const cast = (c.wK ? 'K' : '') + (c.wQ ? 'Q' : '') + (c.bK ? 'k' : '') + (c.bQ ? 'q' : '') || '-';
  return out + ' ' + s.turn + ' ' + cast + ' ' + (s.ep == null ? '-' : sqName(s.ep)) + ' ' + s.halfmove + ' ' + s.fullmove;
}

const KN = [[1, 2], [2, 1], [2, -1], [1, -2], [-1, -2], [-2, -1], [-2, 1], [-1, 2]];
const KG = [[1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]];
const DIAG = [[1, 1], [1, -1], [-1, 1], [-1, -1]];
const ORTH = [[1, 0], [-1, 0], [0, 1], [0, -1]];
const at = (f, r) => (f < 0 || f > 7 || r < 0 || r > 7 ? -1 : r * 8 + f);

export function kingSquares(s, color) {
  const out = [];
  for (let i = 0; i < 64; i++) if (s.board[i] === color + 'K') out.push(i);
  return out;
}

// Is square sq attacked by any piece of color 'by'?
export function isAttacked(s, sq, by) {
  const b = s.board; const f = fileOf(sq), r = rankOf(sq);
  const pr = by === 'w' ? r - 1 : r + 1; // attacking pawn sits one rank "behind"
  for (const df of [-1, 1]) { const i = at(f + df, pr); if (i >= 0 && b[i] === by + 'P') return true; }
  for (const [df, dr] of KN) { const i = at(f + df, r + dr); if (i >= 0 && b[i] === by + 'N') return true; }
  for (const [df, dr] of KG) { const i = at(f + df, r + dr); if (i >= 0 && b[i] === by + 'K') return true; }
  for (const [dirs, types] of [[DIAG, 'BQ'], [ORTH, 'RQ']]) {
    for (const [df, dr] of dirs) {
      let ff = f + df, rr = r + dr;
      while (true) {
        const i = at(ff, rr); if (i < 0) break;
        const p = b[i];
        if (p) { if (p[0] === by && types.includes(p[1])) return true; break; }
        ff += df; rr += dr;
      }
    }
  }
  return false;
}

export function inCheck(s, color) {
  return kingSquares(s, color).some((k) => isAttacked(s, k, other(color)));
}

function pushPawn(moves, from, to, piece, captured, flags) {
  const r = rankOf(to);
  if ((piece[0] === 'w' && r === 7) || (piece[0] === 'b' && r === 0)) {
    for (const pr of ['Q', 'R', 'B', 'N']) moves.push({ from, to, piece, captured, promotion: pr, flags: flags + 'p' });
  } else moves.push({ from, to, piece, captured, flags });
}

// Pseudo-legal moves for the side to move. King captures ARE generated (corrupted positions can leave a king en prise).
export function pseudoMoves(s, color = s.turn) {
  const b = s.board; const moves = [];
  for (let from = 0; from < 64; from++) {
    const p = b[from]; if (!p || p[0] !== color) continue;
    const t = p[1], f = fileOf(from), r = rankOf(from);
    if (t === 'P') {
      const dir = color === 'w' ? 1 : -1; const start = color === 'w' ? 1 : 6;
      const one = at(f, r + dir);
      if (one >= 0 && !b[one]) {
        pushPawn(moves, from, one, p, null, 'n');
        const two = at(f, r + 2 * dir);
        if (r === start && two >= 0 && !b[two]) moves.push({ from, to: two, piece: p, captured: null, flags: 'b' });
      }
      for (const df of [-1, 1]) {
        const to = at(f + df, r + dir); if (to < 0) continue;
        if (b[to] && b[to][0] !== color) pushPawn(moves, from, to, p, b[to], 'c');
        else if (!b[to] && to === s.ep) {
          const capSq = at(f + df, r);
          if (b[capSq] === other(color) + 'P') moves.push({ from, to, piece: p, captured: b[capSq], flags: 'e' });
        }
      }
    } else if (t === 'N' || t === 'K') {
      for (const [df, dr] of t === 'N' ? KN : KG) {
        const to = at(f + df, r + dr); if (to < 0) continue;
        if (!b[to]) moves.push({ from, to, piece: p, captured: null, flags: 'n' });
        else if (b[to][0] !== color) moves.push({ from, to, piece: p, captured: b[to], flags: 'c' });
      }
      if (t === 'K') addCastles(s, color, from, moves);
    } else {
      const dirs = t === 'B' ? DIAG : t === 'R' ? ORTH : DIAG.concat(ORTH);
      for (const [df, dr] of dirs) {
        let ff = f + df, rr = r + dr;
        while (true) {
          const to = at(ff, rr); if (to < 0) break;
          if (!b[to]) moves.push({ from, to, piece: p, captured: null, flags: 'n' });
          else { if (b[to][0] !== color) moves.push({ from, to, piece: p, captured: b[to], flags: 'c' }); break; }
          ff += df; rr += dr;
        }
      }
    }
  }
  return moves;
}

function addCastles(s, color, from, moves) {
  const home = color === 'w' ? 4 : 60; if (from !== home) return;
  const b = s.board; const opp = other(color);
  if (kingSquares(s, color).length !== 1) return; // castling in a multi-king mess is not a thing
  const sides = [['K', home + 3, [home + 1, home + 2], [home + 1, home + 2], home + 2],
                 ['Q', home - 4, [home - 1, home - 2, home - 3], [home - 1, home - 2], home - 2]];
  for (const [side, rookSq, empty, safe, to] of sides) {
    if (!s.castling[color + side] || b[rookSq] !== color + 'R') continue;
    if (empty.some((i) => b[i])) continue;
    if (isAttacked(s, home, opp) || safe.some((i) => isAttacked(s, i, opp))) continue;
    moves.push({ from, to, piece: color + 'K', captured: null, flags: side === 'K' ? 'k' : 'q' });
  }
}

export function legalMoves(s, color = s.turn) {
  const st = color === s.turn ? s : { ...s, turn: color };
  return pseudoMoves(st, color).filter((m) => {
    if (m.captured && m.captured[1] === 'K') return true; // taking a king always "works"
    const n = makeMove(st, m);
    return !inCheck(n, color);
  });
}

function updateCastlingRights(c, sq) {
  if (sq === 4) { c.wK = false; c.wQ = false; }
  if (sq === 60) { c.bK = false; c.bQ = false; }
  if (sq === 0) c.wQ = false; if (sq === 7) c.wK = false;
  if (sq === 56) c.bQ = false; if (sq === 63) c.bK = false;
}

// Apply a move object (legal or forced). Returns a NEW state. Never throws on weird boards.
export function makeMove(s, m) {
  const n = cloneState(s); const b = n.board;
  const piece = m.spawn || b[m.from];
  if (!piece) return n;
  const color = piece[0];
  let captured = b[m.to];
  if (m.flags && m.flags.includes('e')) { const capSq = m.to + (color === 'w' ? -8 : 8); captured = b[capSq]; b[capSq] = null; }
  b[m.to] = m.promotion ? color + m.promotion : piece;
  if (!m.spawn) b[m.from] = null;
  if (m.flags === 'k' || m.flags === 'q') {
    const home = m.from; const rFrom = m.flags === 'k' ? home + 3 : home - 4; const rTo = m.flags === 'k' ? home + 1 : home - 1;
    if (b[rFrom] && b[rFrom][1] === 'R') { b[rTo] = b[rFrom]; b[rFrom] = null; }
  }
  updateCastlingRights(n.castling, m.from); updateCastlingRights(n.castling, m.to);
  n.ep = null;
  if (!m.spawn && piece[1] === 'P' && Math.abs(m.to - m.from) === 16 && fileOf(m.to) === fileOf(m.from)) n.ep = (m.to + m.from) / 2;
  n.halfmove = m.spawn || piece[1] === 'P' || captured ? 0 : n.halfmove + 1;
  if (n.turn === 'b') n.fullmove++;
  n.turn = other(n.turn);
  return n;
}

// Coin-flip LOSS after the human tried to take the king: the king "jumps back" onto its own square and takes the
// attacker. Net effect on the real board: the attacking piece vanishes from its origin, the king never moved.
export function applyCoinLoss(s, from) {
  const n = cloneState(s);
  if (from >= 0) n.board[from] = null;
  updateCastlingRights(n.castling, from);
  n.ep = null; n.halfmove = 0;
  if (n.turn === 'b') n.fullmove++;
  n.turn = other(n.turn);
  return n;
}

// The side to move forfeits its turn without moving (used when the AI answer can't be played).
export function passTurn(s) {
  const n = cloneState(s); n.ep = null; n.halfmove++; if (n.turn === 'b') n.fullmove++; n.turn = other(n.turn); return n;
}

export function moveToSan(s, m) {
  let san;
  if (m.flags === 'k') san = 'O-O';
  else if (m.flags === 'q') san = 'O-O-O';
  else {
    const t = m.piece[1]; const cap = !!m.captured;
    if (t === 'P') {
      san = (cap ? FILES[fileOf(m.from)] + 'x' : '') + sqName(m.to) + (m.promotion ? '=' + m.promotion : '');
    } else {
      const others = legalMoves(s).filter((o) => o.piece === m.piece && o.to === m.to && o.from !== m.from);
      let dis = '';
      if (others.length) {
        const sameFile = others.some((o) => fileOf(o.from) === fileOf(m.from));
        const sameRank = others.some((o) => rankOf(o.from) === rankOf(m.from));
        if (!sameFile) dis = FILES[fileOf(m.from)];
        else if (!sameRank) dis = String(rankOf(m.from) + 1);
        else dis = sqName(m.from);
      }
      san = t + dis + (cap ? 'x' : '') + sqName(m.to);
    }
  }
  const n = makeMove(s, m);
  if (kingSquares(n, n.turn).length === 0) return san;
  if (inCheck(n, n.turn)) san += legalMoves(n).length === 0 ? '#' : '+';
  return san;
}

function insufficientMaterial(s) {
  const pcs = s.board.filter(Boolean).filter((p) => p[1] !== 'K');
  if (pcs.some((p) => 'PRQ'.includes(p[1]))) return false;
  if (pcs.length <= 1) return true;
  if (pcs.every((p) => p[1] === 'B')) {
    const colors = new Set();
    s.board.forEach((p, i) => { if (p && p[1] === 'B') colors.add((fileOf(i) + rankOf(i)) % 2); });
    return colors.size === 1;
  }
  return false;
}

export const positionKey = (s) => toFen(s).split(' ').slice(0, 4).join(' ');

// Game status for the side to move. history = array of positionKeys seen so far (for repetition).
export function gameStatus(s, history = []) {
  const wk = kingSquares(s, 'w').length, bk = kingSquares(s, 'b').length;
  if (!wk || !bk) return { over: true, reason: 'king-captured', winner: !wk && !bk ? null : !wk ? 'b' : 'w' };
  const moves = legalMoves(s);
  const check = inCheck(s, s.turn);
  if (!moves.length) return check ? { over: true, reason: 'checkmate', winner: other(s.turn) } : { over: true, reason: 'stalemate', winner: null };
  if (insufficientMaterial(s)) return { over: true, reason: 'insufficient-material', winner: null };
  if (s.halfmove >= 100) return { over: true, reason: 'fifty-move', winner: null };
  const key = positionKey(s);
  if (history.filter((k) => k === key).length >= 3) return { over: true, reason: 'threefold', winner: null };
  return { over: false, check };
}

export function material(s) {
  const count = { w: {}, b: {} }; let w = 0, bl = 0;
  for (const p of s.board) { if (!p) continue; count[p[0]][p[1]] = (count[p[0]][p[1]] || 0) + 1; if (p[0] === 'w') w += VALUES[p[1]]; else bl += VALUES[p[1]]; }
  return { count, w, b: bl, diff: w - bl };
}

// Geometric premove targets (ignores blockers, like Chess.com premoves).
export function premoveTargets(s, from) {
  const p = s.board[from]; if (!p) return [];
  const color = p[0], t = p[1], f = fileOf(from), r = rankOf(from); const out = new Set();
  const add = (ff, rr) => { const i = at(ff, rr); if (i >= 0) out.add(i); };
  if (t === 'P') {
    const dir = color === 'w' ? 1 : -1; add(f, r + dir); add(f - 1, r + dir); add(f + 1, r + dir);
    if (r === (color === 'w' ? 1 : 6)) add(f, r + 2 * dir);
  } else if (t === 'N') KN.forEach(([a, c]) => add(f + a, r + c));
  else if (t === 'K') { KG.forEach(([a, c]) => add(f + a, r + c)); if (from === (color === 'w' ? 4 : 60)) { add(f + 2, r); add(f - 2, r); } }
  else {
    const dirs = t === 'B' ? DIAG : t === 'R' ? ORTH : DIAG.concat(ORTH);
    for (const [df, dr] of dirs) for (let k = 1; k < 8; k++) add(f + df * k, r + dr * k);
  }
  return [...out];
}

export function perft(s, depth) {
  if (depth === 0) return 1;
  let n = 0;
  for (const m of legalMoves(s)) n += depth === 1 ? 1 : perft(makeMove(s, m), depth - 1);
  return n;
}
