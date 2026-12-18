// Interprets a blindfolded model's raw answer against the REAL board.
// Classification (internal only, never sent to the model):
//   legal      - a legal move in the current position
//   illegal    - not legal, but unambiguously representable -> FORCED onto the board
//   ambiguous  - several of the model's pieces could be meant -> the FIRST candidate is still played on the board
//                (a legal one if any legal move fits, otherwise a forced one), and it stays counted as ambiguous
//   impossible - off-board, nonexistent piece, irrelevant text, unparseable -> turn consumed
import { legalMoves, makeMove, passTurn, moveToSan, sqIndex, sqName, fileOf, rankOf, FILES, kingSquares, premoveTargets } from '../public/js/chess-core.js';

const FIGURINES = { '♔': 'K', '♕': 'Q', '♖': 'R', '♗': 'B', '♘': 'N', '♙': '', '♚': 'K', '♛': 'Q', '♜': 'R', '♝': 'B', '♞': 'N', '♟': '' };

export function stripThinking(text) {
  return String(text ?? '').replace(/<think>[\s\S]*?<\/think>/gi, '').replace(/<think>[\s\S]*$/i, '').trim();
}

const CASTLE_RE = /^(O-O-O|0-0-0|O-O|0-0)$/i;
const COORD_RE = /^([KQRBNP])?([a-z])(\d{1,2})[-x:]?([a-z])(\d{1,2})(?:=?\(?([QRBNqrbn])\)?)?$/; // e2e4, e7-e5, Nb1-c3, Ng8xf6, e7e8q
const SAN_RE = /^([KQRBNP])?([a-hnrqk])?(\d{1,2})?([x:])?([a-z])(\d{1,2})(?:=?\(?([QRBN])\)?)?(?:e\.?p\.?)?$/;

function cleanToken(w) {
  let t = w;
  for (const [g, l] of Object.entries(FIGURINES)) t = t.split(g).join(l);
  t = t.replace(/^[\s"'\x60*_([{<]+/, '').replace(/[\s"'\x60*_)\]}>.,;!?]+$/, '');
  t = t.replace(/^\d+\.+(\.\.)?/, '').replace(/^…/, ''); // "1.e4", "12...Nf6"
  t = t.replace(/[+#!?]+$/, '');
  t = t.replace(/[–—−]/g, '-');
  return t;
}

// Parse the first move-like token. Returns null when the text has nothing move-shaped.
export function parseMoveText(raw) {
  const text = stripThinking(raw);
  const words = text.split(/\s+/).filter(Boolean);
  for (const w of words) {
    const t = cleanToken(w);
    if (!t) continue;
    if (CASTLE_RE.test(t)) return { kind: 'castle', side: t.replace(/0/g, 'O').toUpperCase() === 'O-O-O' ? 'Q' : 'K', token: t };
    let m = COORD_RE.exec(t);
    if (m) return { kind: 'coord', piece: m[1] || null, from: m[2] + m[3], to: m[4] + m[5], promotion: m[6] ? m[6].toUpperCase() : null, token: t };
    m = SAN_RE.exec(t);
    if (m) {
      // A lone word like "a" or "I" can't reach here (needs file+rank). Reject words like "is2"? fine.
      if (!m[1] && m[2] && 'nrqk'.includes(m[2])) { m[1] = m[2].toUpperCase(); m[2] = undefined; } // "nf3" -> Nf3
      return { kind: 'san', piece: m[1] || 'P', fromFile: m[2] || null, fromRank: m[3] || null, capture: !!m[4], to: m[5] + m[6], promotion: m[7] || null, token: t };
    }
  }
  return null;
}

const onBoard = (name) => sqIndex(name) >= 0;

function buildForced(s, from, to, promotion) {
  const piece = s.board[from];
  const color = piece[0];
  const lastRank = color === 'w' ? 7 : 0;
  const promo = piece[1] === 'P' && rankOf(to) === lastRank ? (promotion || 'Q') : null;
  return { from, to, piece, captured: s.board[to], promotion: promo, flags: 'f' };
}

// Main entry. s = current state with s.turn === AI color.
export function interpretAiMove(s, raw) {
  const color = s.turn;
  const parsed = parseMoveText(raw);
  const result = (status, extra = {}) => ({ status, parsed, ...extra });
  if (!parsed) return result('impossible', { reason: stripThinking(raw) ? 'No chess move found in the response' : 'Empty response', state: passTurn(s) });

  // A named piece missing from the entire side can be invented, across providers.
  const typeToSpawn = parsed.piece;
  if (typeToSpawn && 'PNBRQ'.includes(typeToSpawn) && onBoard(parsed.to)
      && !s.board.includes(color + typeToSpawn)
      && (parsed.kind !== 'coord' || (onBoard(parsed.from) && !s.board[sqIndex(parsed.from)] && parsed.from !== parsed.to))
      && (!parsed.fromRank || (+parsed.fromRank >= 1 && +parsed.fromRank <= 8))) {
    const to = sqIndex(parsed.to);
    const spawn = color + typeToSpawn;
    const promotion = typeToSpawn === 'P' && rankOf(to) === (color === 'w' ? 7 : 0) ? parsed.promotion || 'Q' : null;
    const move = { from:null, to, piece:spawn, spawn, captured:s.board[to], flags:'f', promotion };
    return result('illegal', { move, san:parsed.token, state:makeMove(s,move),
      reason:'Spawned a missing '+({P:'pawn',N:'knight',B:'bishop',R:'rook',Q:'queen'})[typeToSpawn]+' on '+parsed.to });
  }
  const legal = legalMoves(s);
  const asLegal = (m, note) => result('legal', { move: m, san: moveToSan(s, m), state: makeMove(s, m), note });

  if (parsed.kind === 'castle') {
    const flag = parsed.side === 'K' ? 'k' : 'q';
    const lm = legal.find((m) => m.flags === flag);
    if (lm) return asLegal(lm);
    const home = color === 'w' ? 4 : 60;
    const rookSq = parsed.side === 'K' ? home + 3 : home - 4;
    if (s.board[home] === color + 'K' && s.board[rookSq] === color + 'R') {
      const to = parsed.side === 'K' ? home + 2 : home - 2;
      const rTo = parsed.side === 'K' ? home + 1 : home - 1;
      // Force: king two squares, rook jumps over. Whatever sat there is wiped out.
      const n = makeMove(s, { from: home, to, piece: color + 'K', captured: s.board[to], flags: flag });
      return result('illegal', { move: { from: home, to, piece: color + 'K', flags: flag, rookFrom: rookSq, rookTo: rTo, captured: s.board[to] || s.board[rTo] }, san: parsed.token, state: n, reason: 'Castling not legal here; forced anyway' });
    }
    return result('impossible', { reason: 'Castling pieces are not on their home squares', state: passTurn(s) });
  }

  if (parsed.kind === 'coord') {
    if (!onBoard(parsed.from) || !onBoard(parsed.to)) return result('impossible', { reason: 'Square outside the board', state: passTurn(s) });
    const from = sqIndex(parsed.from), to = sqIndex(parsed.to);
    const cands = legal.filter((m) => m.from === from && m.to === to && (!parsed.piece || m.piece[1] === parsed.piece) && (!m.promotion || m.promotion === (parsed.promotion || 'Q')));
    if (cands.length) return asLegal(cands[0]);
    const p = s.board[from];
    if (!p) return result('impossible', { reason: 'No piece on ' + parsed.from, state: passTurn(s) });
    if (p[0] !== color) return result('impossible', { reason: 'Piece on ' + parsed.from + ' belongs to the opponent', state: passTurn(s) });
    if (parsed.piece && parsed.piece !== p[1]) return result('impossible', { reason: 'Claims a ' + parsed.piece + ' on ' + parsed.from + ' but its piece there is a ' + p[1], state: passTurn(s) });
    if (from === to) return result('impossible', { reason: 'Source and destination are the same', state: passTurn(s) });
    const fm = buildForced(s, from, to, parsed.promotion);
    return result('illegal', { move: fm, san: parsed.token, state: makeMove(s, fm), reason: 'Rule-breaking move forced onto the board' });
  }

  // SAN
  if (!onBoard(parsed.to)) return result('impossible', { reason: 'Destination ' + parsed.to + ' is outside the board', state: passTurn(s) });
  if (parsed.fromFile && !FILES.includes(parsed.fromFile)) return result('impossible', { reason: 'File ' + parsed.fromFile + ' does not exist', state: passTurn(s) });
  if (parsed.fromRank && !(+parsed.fromRank >= 1 && +parsed.fromRank <= 8)) return result('impossible', { reason: 'Rank ' + parsed.fromRank + ' does not exist', state: passTurn(s) });
  const to = sqIndex(parsed.to);
  const type = parsed.piece;
  const fits = (from) => {
    if (parsed.fromFile && FILES[fileOf(from)] !== parsed.fromFile) return false;
    if (parsed.fromRank && String(rankOf(from) + 1) !== parsed.fromRank) return false;
    // Pawn push without capture marker/file: source must be on the destination file (SAN semantics).
    if (type === 'P' && !parsed.fromFile && fileOf(from) !== fileOf(to)) return false;
    return true;
  };
  const legalMatches = legal.filter((m) => m.piece === color + type && m.to === to && fits(m.from) && (!m.promotion || m.promotion === (parsed.promotion || 'Q')));
  const uniqueSources = [...new Set(legalMatches.map((m) => m.from))];
  if (uniqueSources.length === 1) return asLegal(legalMatches[0], parsed.capture !== !!legalMatches[0].captured ? 'capture marker mismatch ignored' : undefined);
  if (uniqueSources.length > 1) {
    const m = legalMatches[0];
    return result('ambiguous', { move: m, san: parsed.token, state: makeMove(s, m), reason: 'Several legal ' + type + ' moves fit ' + parsed.token + ' (' + uniqueSources.map(sqName).join(', ') + '); played the first: ' + sqName(m.from) + '-' + sqName(m.to) });
  }

  const owned = [];
  for (let i = 0; i < 64; i++) if (s.board[i] === color + type && fits(i) && i !== to) owned.push(i);
  if (!owned.length) {
    const any = s.board.some((p) => p === color + type);
    return result('impossible', { reason: any ? 'No matching ' + type + ' can be identified for ' + parsed.token : 'Model has no ' + type + ' on the board', state: passTurn(s) });
  }
  // Prefer the piece whose movement PATTERN reaches the square (ignoring blockers/check/own pieces).
  // e.g. "Bc4" with bishops on c1 and f1: only f1 sits on that diagonal -> that's the one it meant.
  const geo = owned.filter((i) => premoveTargets(s, i).includes(to));
  let src = null;
  if (geo.length === 1) src = geo[0];
  else if (geo.length === 0 && owned.length === 1) src = owned[0]; // its only piece of that kind, teleporting
  if (src == null) {
    const cands = geo.length ? geo : owned;
    const am = buildForced(s, cands[0], to, parsed.promotion);
    return result('ambiguous', { move: am, san: parsed.token, state: makeMove(s, am), reason: 'Could be any of ' + cands.map(sqName).join(', ') + '; played the first: ' + sqName(cands[0]) + '-' + sqName(to) });
  }
  const fm = buildForced(s, src, to, parsed.promotion);
  return result('illegal', { move: fm, san: parsed.token, state: makeMove(s, fm), reason: 'Rule-breaking move forced onto the board' });
}

export { kingSquares };
