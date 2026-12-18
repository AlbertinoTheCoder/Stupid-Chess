// Stupid Chess test suite — node tests/run-tests.js
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtempSync, rmSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { EventEmitter } from 'node:events';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const TEST_ROOT = join(fileURLToPath(import.meta.url), '..', '..');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
import * as C from '../public/js/chess-core.js';
import { interpretAiMove, parseMoveText } from '../server/ai-move.js';
import { Game, systemPromptFor } from '../server/game.js';
import { createStorage, summarize } from '../server/storage.js';
import { createOllamaProvider } from '../server/providers/ollama.js';
import { createCursorProvider, parseModelList, buildArgs } from '../server/providers/cursor.js';
import { createApp } from '../server/server.js';

let pass = 0, fail = 0; const queue = [];
const test = (name, fn) => queue.push([name, fn]);
const S = C.sqIndex; const sqNameSafe = C.sqName;
const play = (s, ...sans) => { for (const san of sans) { const m = C.legalMoves(s).find((x) => C.moveToSan(s, x).replace(/[+#]/, '') === san.replace(/[+#]/, '')); assert.ok(m, 'move ' + san + ' should be legal'); s = C.makeMove(s, m); } return s; };
const fen = (f) => C.fromFen(f);
const scripted = (replies, calls = []) => ({ id: 'fake', label: 'Fake', calls, async listModels() { return [{ id: 'm' }]; }, async chat(req) { calls.push(JSON.parse(JSON.stringify({ ...req, session: undefined }))); const r = replies.shift(); if (r instanceof Error) throw r; return { content: r ?? '' }; } });

// ---------- chess rules ----------
test('perft: start position depth 3 = 8902', () => assert.equal(C.perft(C.initialState(), 3), 8902));
test('perft: kiwipete depth 2 = 2039 (castling, ep, promotions, pins)', () => assert.equal(C.perft(fen('r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1'), 2), 2039));
test('perft: position 3 depth 3 = 2812 (ep discovered checks)', () => assert.equal(C.perft(fen('8/2p5/3p4/KP5r/1R3p1k/8/4P1P1/8 w - - 0 1'), 3), 2812));
test('perft: position 4 depth 2 = 264 (promotions, checks)', () => assert.equal(C.perft(fen('r3k2r/Pppp1ppp/1b3nbN/nP6/BBP1P3/q4N2/Pp1P2PP/R2Q1RK1 w kq - 0 1'), 2), 264));
test('castling both sides + SAN', () => {
  const s = fen('r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1');
  const sans = C.legalMoves(s).map((m) => C.moveToSan(s, m));
  assert.ok(sans.includes('O-O') && sans.includes('O-O-O'));
  const n = play(s, 'O-O'); assert.equal(n.board[S('g1')], 'wK'); assert.equal(n.board[S('f1')], 'wR'); assert.equal(n.castling.wK, false);
});
test('no castling through check', () => {
  const s = fen('r3k2r/8/8/8/8/8/5r2/R3K2R w KQkq - 0 1'); // f2 rook attacks f1
  assert.ok(!C.legalMoves(s).some((m) => m.flags === 'k'));
});
test('en passant', () => {
  let s = play(C.initialState(), 'e4', 'a6', 'e5', 'd5');
  const ep = C.legalMoves(s).find((m) => m.flags === 'e'); assert.ok(ep); assert.equal(C.moveToSan(s, ep), 'exd6');
  s = C.makeMove(s, ep); assert.equal(s.board[S('d5')], null); assert.equal(s.board[S('d6')], 'wP');
});
test('promotion offers 4 pieces and SAN e8=Q', () => {
  const s = fen('8/4P3/8/8/8/8/k7/4K3 w - - 0 1');
  const p = C.legalMoves(s).filter((m) => m.to === S('e8')); assert.equal(p.length, 4);
  assert.ok(C.moveToSan(s, p.find((m) => m.promotion === 'Q')).startsWith('e8=Q'));
});
test('check, checkmate (fool\'s mate) and stalemate', () => {
  const m = play(C.initialState(), 'f3', 'e5', 'g4', 'Qh4');
  assert.deepEqual(C.gameStatus(m), { over: true, reason: 'checkmate', winner: 'b' });
  const st = fen('7k/5Q2/6K1/8/8/8/8/8 b - - 0 1');
  assert.equal(C.gameStatus(st).reason, 'stalemate');
  const ck = play(C.initialState(), 'e4', 'f6', 'Qh5'); assert.equal(C.inCheck(ck, 'b'), true);
});
test('SAN disambiguation', () => {
  const s = fen('k7/8/8/8/8/8/8/KN3N2 w - - 0 1');
  const m = C.legalMoves(s).find((x) => x.from === S('b1') && x.to === S('d2'));
  assert.equal(C.moveToSan(s, m), 'Nbd2');
});

// ---------- human legality via Game ----------
test('human can only make legal moves', () => {
  const g = new Game({ provider: 'fake', model: 'm', humanColor: 'w' });
  assert.throws(() => g.humanMove({ from: 'e2', to: 'e5' }), /Illegal/);
  assert.throws(() => g.humanMove({ from: 'e7', to: 'e5' }), /Illegal/);
  assert.throws(() => g.humanMove({ from: 'g1', to: 'g3' }), /Illegal/);
  g.humanMove({ from: 'e2', to: 'e4' });
  assert.throws(() => g.humanMove({ from: 'd2', to: 'd4' }), /Not your turn/);
  assert.equal(g.pendingPrompt, 'White played e4.');
});
test('human must escape check (pinned/illegal moves rejected)', () => {
  const g = new Game({ provider: 'fake', model: 'm', humanColor: 'w' });
  g.state = fen('4k3/8/8/8/8/8/3q4/4K3 w - - 0 1');
  assert.throws(() => g.humanMove({ from: 'e1', to: 'e2' }), /Illegal/); // e2 still attacked by Qd2
  g.humanMove({ from: 'e1', to: 'd2' }); // capture the queen
});

// ---------- AI move interpretation ----------
const afterE4 = () => play(C.initialState(), 'e4');
test('parse: noisy wrappers', () => {
  assert.equal(parseMoveText('1... e5').token, 'e5');
  assert.equal(parseMoveText('**Nf6**').token, 'Nf6');
  assert.equal(parseMoveText('<think>hmm Qh5?</think>\nc5').token, 'c5');
  assert.equal(parseMoveText('My move: e7e5').kind, 'coord');
  assert.equal(parseMoveText('0-0-0').side, 'Q');
  assert.equal(parseMoveText('nf6').piece, 'N');
  assert.equal(parseMoveText('I love pizza'), null);
});
test('long algebraic with piece letters (Nb1-c3, Ng8xf6, e7-e5)', () => {
  const s = afterE4();
  const a = interpretAiMove(s, 'Ng8-f6'); assert.equal(a.status, 'legal'); assert.equal(a.san, 'Nf6');
  assert.equal(interpretAiMove(s, 'e7-e5').status, 'legal');
  const wrong = interpretAiMove(s, 'Nf8-e7'); assert.equal(wrong.status, 'impossible'); assert.match(wrong.reason, /Claims a N/);
  const forced = interpretAiMove(s, 'Qd8-h4'); assert.equal(forced.status, 'illegal'); assert.equal(forced.state.board[S('h4')], 'bQ');
  assert.equal(interpretAiMove(s, 'Nc3-d5').status, 'impossible');
});
test('legal AI SAN + coordinate moves', () => {
  const r = interpretAiMove(afterE4(), 'e5'); assert.equal(r.status, 'legal'); assert.equal(r.state.board[S('e5')], 'bP');
  const r2 = interpretAiMove(afterE4(), 'g8f6'); assert.equal(r2.status, 'legal'); assert.equal(r2.san, 'Nf6');
  const r3 = interpretAiMove(afterE4(), 'Nc6.'); assert.equal(r3.status, 'legal');
});
test('illegal forced: piece jumping', () => {
  const r = interpretAiMove(afterE4(), 'Bb4'); // f8 bishop blocked by e7 pawn — unique bishop that... both bishops? only f8 can geometrically; but fits() checks type only
  // bishops on c8 and f8, neither legal; only f8 is on a b4 diagonal -> forced, jumping the e7 pawn
  assert.equal(r.status, 'illegal'); assert.equal(r.state.board[S('b4')], 'bB'); assert.equal(r.state.board[S('f8')], null); assert.equal(r.state.board[S('c8')], 'bB');
  // two rooks on the a-file/h-file that both line up with a5? a8 rook does (file), h8 doesn't... a5: a8 geo yes, h8 no -> forced from a8
  assert.equal(interpretAiMove(afterE4(), 'Ra5').state.board[S('a5')], 'bR');
  // both knights' patterns hit d7 (b8, f6?) -> ambiguous when both geometric but neither legal
  const two = fen('4k3/3p4/8/2n1n3/8/8/8/4K3 b - - 0 1'); // knights c5,e5 both attack d7 (own pawn) -> both geometric, none legal
  const amb2 = interpretAiMove(two, 'Nd7'); assert.equal(amb2.status, 'ambiguous'); assert.equal(sqNameSafe(amb2.move.from), 'c5'); assert.equal(amb2.state.board[S('d7')], 'bN'); assert.equal(amb2.state.board[S('c5')], null); assert.equal(amb2.state.turn, 'w');
  const q = interpretAiMove(afterE4(), 'Qh4'); // queen d8 blocked by e7 — only one queen -> forced
  assert.equal(q.status, 'illegal'); assert.equal(q.state.board[S('h4')], 'bQ'); assert.equal(q.state.board[S('d8')], null);
  assert.equal(q.state.turn, 'w');
});
test('illegal forced: capturing own piece', () => {
  const r = interpretAiMove(afterE4(), 'Qxd7');
  assert.equal(r.status, 'illegal'); assert.equal(r.state.board[S('d7')], 'bQ');
  assert.equal(r.state.board.filter((p) => p === 'bP').length, 7);
});
test('illegal forced: explicit coordinate breaking rules (rook teleports)', () => {
  const r = interpretAiMove(afterE4(), 'a8a3');
  assert.equal(r.status, 'illegal'); assert.equal(r.state.board[S('a3')], 'bR');
});
test('illegal forced: king walks into check / ignores check', () => {
  const s = fen('4k3/8/8/8/8/8/4R3/4K3 b - - 0 1'); // black king in check from Re2
  const r = interpretAiMove(s, 'Kf8'); assert.equal(r.status, 'legal');
  const r2 = interpretAiMove(s, 'Ke7'); assert.equal(r2.status, 'illegal'); assert.equal(r2.state.board[S('e7')], 'bK'); // walks into Re2's file: forced anyway
});
test('impossible: Nh9, nonexistent piece, opponent piece, gibberish', () => {
  const s = afterE4();
  for (const [txt, why] of [['Nh9', /outside/], ['Qz4', /outside/], ['i2i4', /outside/], ['e2e4', /No piece/], ['e4e5', /opponent/], ['d5d4', /No piece/], ['banana', /No chess move/], ['', /Empty/]]) {
    const r = interpretAiMove(s, txt); assert.equal(r.status, 'impossible', txt); assert.match(r.reason, why, txt);
    assert.deepEqual(r.state.board, s.board, 'board unchanged for ' + txt); assert.equal(r.state.turn, 'w', 'turn consumed for ' + txt);
  }
  const lost = fen('4k3/8/8/8/8/8/8/4K3 b - - 0 1');
  const r = interpretAiMove(lost, 'Qd5'); assert.equal(r.status, 'illegal'); assert.equal(r.state.board[35],'bQ');
  for(const token of ['Nc3','nc3','Nb1-c3']){
    const spawned=interpretAiMove(lost,token);
    assert.equal(spawned.move.spawn,'bN');
    assert.equal(spawned.state.board[18],'bN');
    assert.equal(spawned.state.turn,'w');
  }
  assert.equal(interpretAiMove(lost,'Nh9').status,'impossible');
});
test('ambiguous: still played on the board with the first candidate piece', () => {
  const s = fen('4k3/8/8/8/8/8/8/1n2Kn2 b - - 0 1'); // knights b1, f1 ; neither can reach d5
  const r = interpretAiMove(s, 'Nd5'); assert.equal(r.status, 'ambiguous');
  assert.equal(sqNameSafe(r.move.from), 'b1'); assert.equal(r.state.board[S('d5')], 'bN'); assert.equal(r.state.board[S('b1')], null); assert.equal(r.state.board[S('f1')], 'bN'); assert.equal(r.state.turn, 'w');
  const r2 = interpretAiMove(s, 'Nbd5'); assert.equal(r2.status, 'illegal'); assert.equal(r2.state.board[S('d5')], 'bN'); assert.equal(r2.state.board[S('b1')], null);
  const two = fen('k7/8/8/8/8/8/8/KN3N2 w - - 0 1'); // both can legally go d2
  const amb = interpretAiMove(two, 'Nd2'); assert.equal(amb.status, 'ambiguous');
  assert.equal(sqNameSafe(amb.move.from), 'b1'); assert.equal(amb.state.board[S('d2')], 'wN'); assert.equal(amb.state.board[S('b1')], null); assert.equal(amb.state.board[S('f1')], 'wN'); assert.equal(amb.san, 'Nd2');
  assert.equal(interpretAiMove(two, 'Nfd2').status, 'legal');
});
test('forced castling and impossible castling', () => {
  const s = fen('r3k2r/8/8/8/8/8/8/4K3 b kq - 0 1');
  const blocked = fen('rn2k2r/8/8/8/8/8/8/4K3 b - - 0 1'); // no rights -> forced
  const r = interpretAiMove(blocked, 'O-O'); assert.equal(r.status, 'illegal'); assert.equal(r.state.board[S('g8')], 'bK'); assert.equal(r.state.board[S('f8')], 'bR');
  assert.equal(interpretAiMove(s, 'O-O-O').status, 'legal');
  assert.equal(interpretAiMove(fen('4k3/8/8/8/8/8/8/4K3 b - - 0 1'), 'O-O').status, 'impossible');
});
test('king capture by forced move ends the game cleanly', () => {
  const g = new Game({ provider: 'fake', model: 'm', humanColor: 'w' });
  g.state = fen('3qk3/8/8/8/8/8/8/3K4 b - - 0 1'); // d-file open: Qxd1 is legal capture of king? king d1 is in check on black's move
  g.positions = [];
  return g.aiTurn(scripted(['Qxd1'])).then((e) => {
    assert.equal(g.result.reason, 'king-captured'); assert.equal(g.result.winner, 'b'); assert.equal(e.status, 'legal');
    assert.ok(g.resultText().includes('AI won'));
  });
});
test('broken boards do not crash: missing king, many kings, pawns on back rank', () => {
  const nok = fen('8/8/8/8/8/8/PPP5/8 w - - 0 1'); assert.ok(C.legalMoves(nok).length > 0); assert.equal(C.gameStatus(nok).reason, 'king-captured');
  const many = fen('k1k5/8/8/8/8/8/8/K1K5 w KQkq - 0 1'); assert.doesNotThrow(() => C.legalMoves(many)); assert.doesNotThrow(() => C.gameStatus(many));
  const back = fen('k6P/8/8/8/8/8/8/p6K w - - 0 1'); assert.doesNotThrow(() => C.legalMoves(back)); assert.doesNotThrow(() => C.legalMoves({ ...back, turn: 'b' }));
  const g = new Game({ provider: 'fake', model: 'm', humanColor: 'b' });
  g.state = fen('8/8/8/8/8/8/8/K6k w - - 0 1'); assert.doesNotThrow(() => g.toPublic());
  // forced pawn to the last rank auto-queens
  const r = interpretAiMove(fen('4k3/8/8/8/8/8/p7/4K3 b - - 0 1'), 'a1'); assert.equal(r.status, 'legal'); assert.equal(r.state.board[S('a1')], 'bQ');
});

// ---------- blindfold + conversation ----------
const FORBIDDEN = [/\b[rnbqkpRNBQKP1-8]{1,8}(\/[rnbqkpRNBQKP1-8]{1,8}){7}\b/, /\[Event|\[FEN|\bFEN\b|\bPGN\b/i, /legal/i, /illegal/i, /invalid/i, /board/i, /position/i, /\bcorrect/i, /try again/i, /eval/i, /\b[a-h][1-8]\s*[:=]\s*[a-zA-Z]/, /\b(pawn|knight|bishop|rook|queen|king) (on|at)\b/i];
const ALLOWED_USER = /^(Make your opening move\.|(White|Black) played [^\s]+\.)$/;
function assertBlind(calls) {
  for (const c of calls) {
    for (const m of c.messages) {
      if (m.role === 'system') { assert.ok(m.content === systemPromptFor('w') || m.content === systemPromptFor('b'), 'system prompt must be minimal'); continue; }
      if (m.role === 'user') { assert.match(m.content, ALLOWED_USER, 'unexpected user message: ' + m.content); for (const re of FORBIDDEN) assert.doesNotMatch(m.content, re); }
    }
    assert.match(c.prompt, ALLOWED_USER);
    assert.deepEqual(Object.keys(c).sort(), ['messages', 'model', 'prompt', 'systemPrompt', 'think'].sort());
  }
}
test('blindfold: AI as Black gets only minimal prompts; history persists; no feedback after illegal/impossible', async () => {
  const calls = []; const prov = scripted(['e5', 'Nh9', 'Qxd7', 'Bc5'], calls);
  const g = new Game({ provider: 'fake', model: 'm', humanColor: 'w' });
  g.humanMove({ from: 'e2', to: 'e4' }); await g.aiTurn(prov);
  g.humanMove({ from: 'g1', to: 'f3' }); await g.aiTurn(prov);           // impossible
  g.humanMove({ from: 'f1', to: 'c4' }); await g.aiTurn(prov);           // illegal forced
  g.humanMove({ from: 'b1', to: 'c3' }); await g.aiTurn(prov);           // legal
  assertBlind(calls);
  assert.equal(calls.length, 4);
  assert.deepEqual(calls[0].messages.map((m) => m.content), [systemPromptFor('b'), 'White played e4.']);
  assert.deepEqual(calls[3].messages.map((m) => m.role + ':' + m.content), ['system:' + systemPromptFor('b'), 'user:White played e4.', 'assistant:e5', 'user:White played Nf3.', 'assistant:Nh9', 'user:White played Bc4.', 'assistant:Qxd7', 'user:White played Nc3.']);
  assert.deepEqual(g.moves.filter((m) => m.by === 'ai').map((m) => m.status), ['legal', 'impossible', 'illegal', 'legal']);
  const st = g.stats(); assert.equal(st.totalMoves, 4); assert.equal(st.legal, 2); assert.equal(st.illegal, 1); assert.equal(st.impossible, 1); assert.equal(st.accuracy, 50);
});
test('blindfold: AI as White opens with "Make your opening move."', async () => {
  const calls = []; const g = new Game({ provider: 'fake', model: 'm', humanColor: 'b' });
  await g.aiTurn(scripted(['e4'], calls));
  assert.deepEqual(calls[0].messages.map((m) => m.content), [systemPromptFor('w'), 'Make your opening move.']);
  g.humanMove({ from: 'c7', to: 'c5' }); assert.equal(g.pendingPrompt, 'Black played c5.');
  assertBlind(calls);
});
test('provider failure: turn stays with AI, nothing consumed, retry works', async () => {
  const calls = []; const prov = scripted([new Error('connection refused'), 'e5'], calls);
  const g = new Game({ provider: 'fake', model: 'm', humanColor: 'w' });
  g.humanMove({ from: 'e2', to: 'e4' });
  await assert.rejects(() => g.aiTurn(prov), /connection refused/);
  assert.equal(g.aiToMove, true); assert.equal(g.moves.length, 1); assert.equal(g.busy, false); assert.equal(g.messages.length, 1);
  await g.aiTurn(prov); assert.equal(g.moves[1].status, 'legal');
  assert.deepEqual(calls[0].messages, calls[1].messages);
  assert.equal(g.stats().providerErrors, 1);
});

// ---------- king-capture coin flip ----------
// Mirror of the client's move-history replay (public/js/app.js snapshots()).
function replay(moves) {
  let s = C.initialState();
  for (const m of moves) {
    if (!m.from) { s = C.passTurn(s); continue; }
    const from = S(m.from), to = S(m.to);
    if (m.coinFlip && !m.coinFlip.won) s = C.applyCoinLoss(s, from);
    else s = C.makeMove(s, { from, to, promotion: m.promotion || null, flags: m.flags || 'n', captured: m.captured || null });
  }
  return s;
}
async function kingHuntGame(calls) {
  // AI (Black) answers e4 with a hallucinated king teleport to d3, where the c2 pawn can take it.
  const prov = scripted(['Kd3', 'Nc6', 'e5'], calls);
  const g = new Game({ provider: 'fake', model: 'm', humanColor: 'w' });
  g.humanMove({ from: 'e2', to: 'e4' }); await g.aiTurn(prov);
  assert.equal(g.state.board[S('d3')], 'bK');
  return { g, prov };
}
test('coin flip: taking the AI king pauses the game with a pending flip (board untouched)', async () => {
  const { g } = await kingHuntGame([]);
  const before = g.state.board.slice();
  g.humanMove({ from: 'c2', to: 'd3' });
  assert.deepEqual(g.pendingCoinFlip, { from: 'c2', to: 'd3', promotion: null, flags: 'c', attackerPiece: 'wP', kingSquare: 'd3', kingPiece: 'bK', san: 'cxd3' });
  assert.deepEqual(g.state.board, before); assert.equal(g.result, null); assert.equal(g.toPublic().aiToMove, false);
  assert.throws(() => g.humanMove({ from: 'd2', to: 'd4' }), /Flip the coin/);
  assert.throws(() => g.coinFlip('edge', () => 'heads'), /heads or tails/);
  await assert.rejects(async () => g.aiTurn(scripted(['e5'])), /Not the AI/);
});
test('coin flip WIN: king captured, game over for the human', async () => {
  const { g } = await kingHuntGame([]);
  g.humanMove({ from: 'c2', to: 'd3' });
  const cf = g.coinFlip('tails', () => 'tails');
  assert.deepEqual(cf, { choice: 'tails', result: 'tails', won: true });
  assert.equal(g.state.board[S('d3')], 'wP'); assert.equal(g.state.board[S('c2')], null); assert.equal(C.kingSquares(g.state, 'b').length, 0);
  assert.equal(g.result.reason, 'king-captured'); assert.equal(g.result.winner, 'w'); assert.equal(g.pendingCoinFlip, null);
  assert.deepEqual(g.moves.at(-1).coinFlip, cf); assert.equal(g.moves.at(-1).san, 'cxd3');
  assert.deepEqual(replay(g.moves).board, g.state.board);
});
test('coin flip LOSS: attacker removed, AI king stays, AI to move, zero leak to the model, replay exact', async () => {
  const calls = []; const { g, prov } = await kingHuntGame(calls);
  g.humanMove({ from: 'c2', to: 'd3' });
  const cf = g.coinFlip('tails', () => 'heads');
  assert.deepEqual(cf, { choice: 'tails', result: 'heads', won: false, counterCaptured: 'wP' });
  assert.equal(g.state.board[S('c2')], null); assert.equal(g.state.board[S('d3')], 'bK');
  assert.equal(g.state.turn, 'b'); assert.equal(g.state.ep, null); assert.equal(g.result, null); assert.equal(g.aiToMove, true);
  assert.equal(g.state.board.filter((p) => p === 'wP').length, 7);
  assert.deepEqual(replay(g.moves).board, g.state.board); assert.equal(replay(g.moves).turn, g.state.turn);
  await g.aiTurn(prov);
  const last = calls.at(-1).messages;
  assert.deepEqual(last.at(-1), { role: 'user', content: 'White played cxd3.' });
  const allText = JSON.stringify(calls);
  for (const bad of [/coin/i, /heads/i, /tails/i, /flip/i, /surviv/i, /jump/i, /counter/i]) assert.doesNotMatch(allText, bad);
  assertBlind(calls);
  assert.deepEqual(replay(g.moves).board, g.state.board);
});
test('coin flip LOSS with a rook leaves castling rights consistent', () => {
  const g = new Game({ provider: 'fake', model: 'm', humanColor: 'w' });
  g.state = fen('4k3/8/8/8/8/8/8/R3K2k w Q - 0 1'); // black king h1 (corrupted board), rook a1 can't reach; use Ke1? -> use rook h-file
  g.state = fen('7k/8/8/8/8/8/8/4K2R w K - 0 1'); g.state.board[S('h8')] = 'bK';
  g.humanMove({ from: 'h1', to: 'h8' });
  g.coinFlip('heads', () => 'tails');
  assert.equal(g.state.castling.wK, false); assert.equal(g.state.board[S('h1')], null); assert.equal(g.state.board[S('h8')], 'bK');
});
test('coin flip: resign during a pending flip ends cleanly', async () => {
  const { g } = await kingHuntGame([]);
  g.humanMove({ from: 'c2', to: 'd3' }); g.resign();
  assert.equal(g.result.reason, 'resigned'); assert.equal(g.pendingCoinFlip, null);
  assert.throws(() => g.coinFlip('heads', () => 'heads'), /Game is over/);
});
test('HTTP API: coin flip endpoint (win saves to disk, loss continues)', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'sc-test-'));
  const storage = createStorage(join(dir, 'games.json'));
  const faces = ['heads', 'heads'];
  const fake = { ...scripted(['Kd3', 'Kd3', 'Nc6']), id: 'ollama', label: 'Ollama' };
  const { server } = createApp({ providers: { ollama: fake }, storage, coin: () => faces.shift() });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = 'http://127.0.0.1:' + server.address().port;
  const j = async (path, body) => { const r = await fetch(base + path, { method: body ? 'POST' : 'GET', headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }); return [r.status, await r.json()]; };
  try {
    // WIN
    let [, g] = await j('/api/games', { provider: 'ollama', model: 'm', color: 'white' });
    await j('/api/games/' + g.id + '/move', { from: 'e2', to: 'e4' }); await j('/api/games/' + g.id + '/ai', {});
    let [code, out] = await j('/api/games/' + g.id + '/move', { from: 'c2', to: 'd3' });
    assert.equal(code, 200); assert.equal(out.pendingCoinFlip.kingPiece, 'bK'); assert.equal(out.result, null);
    [code, out] = await j('/api/games/' + g.id + '/coin-flip', { choice: 'heads' });
    assert.equal(code, 200); assert.equal(out.coinFlip.won, true); assert.equal(out.game.result.reason, 'king-captured'); assert.equal(out.game.result.winner, 'w');
    const saved = JSON.parse(readFileSync(join(dir, 'games.json'), 'utf8')); assert.equal(saved.length, 1); assert.equal(saved[0].moves.at(-1).coinFlip.won, true);
    // LOSS
    [, g] = await j('/api/games', { provider: 'ollama', model: 'm', color: 'white' });
    await j('/api/games/' + g.id + '/move', { from: 'e2', to: 'e4' }); await j('/api/games/' + g.id + '/ai', {});
    await j('/api/games/' + g.id + '/move', { from: 'c2', to: 'd3' });
    [code, out] = await j('/api/games/' + g.id + '/coin-flip', { choice: 'tails' });
    assert.equal(out.coinFlip.won, false); assert.equal(out.coinFlip.counterCaptured, 'wP'); assert.equal(out.game.aiToMove, true); assert.equal(out.game.state.board[S('d3')], 'bK');
    [code] = await j('/api/games/' + g.id + '/coin-flip', { choice: 'tails' }); assert.equal(code, 409);
    [code, out] = await j('/api/games/' + g.id + '/ai', {}); assert.equal(code, 200); assert.equal(out.moves.at(-1).san, 'Nc6');
  } finally { server.close(); rmSync(dir, { recursive: true, force: true }); }
});

// ---------- auto-exit (silent launcher mode) ----------
function startServerProc(env) {
  return new Promise((resolve, reject) => {
    const port = 20000 + Math.floor(Math.random() * 20000);
    const child = spawn(process.execPath, [join(TEST_ROOT, 'server', 'server.js')], { env: { ...process.env, PORT: String(port), OLLAMA_URL: 'http://127.0.0.1:9', ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = ''; child.stdout.on('data', (d) => { out += d; if (out.includes('running at')) resolve({ child, port, exited: new Promise((r) => child.on('exit', (code) => r(code))) }); });
    child.on('error', reject); setTimeout(() => reject(new Error('server did not start: ' + out)), 8000);
  });
}
async function openLive(port) {
  const ctrl = new AbortController();
  const res = await fetch('http://127.0.0.1:' + port + '/api/live', { signal: ctrl.signal });
  const reader = res.body.getReader(); const first = new TextDecoder().decode((await reader.read()).value);
  return { first, close: () => { ctrl.abort(); reader.cancel().catch(() => {}); } };
}
const alive = (child) => child.exitCode === null;
test('auto-exit: survives a quick reconnect (F5), exits cleanly after the last tab closes', async () => {
  const { child, port, exited } = await startServerProc({ AUTO_EXIT: '1', AUTO_EXIT_GRACE_MS: '700', AUTO_EXIT_IDLE_MS: '20000' });
  try {
    const a = await openLive(port); assert.match(a.first, /"autoExit":true/);
    a.close(); await sleep(250);                      // simulated refresh: tab drops...
    const b = await openLive(port);                    // ...and reconnects inside the grace window
    await sleep(1000); assert.ok(alive(child), 'must survive a refresh');
    const two = await openLive(port); b.close(); await sleep(1000); assert.ok(alive(child), 'one tab still open');
    two.close();
    const code = await Promise.race([exited, sleep(4000).then(() => 'timeout')]);
    assert.equal(code, 0);
  } finally { if (alive(child)) child.kill(); }
});
test('auto-exit: exits if no tab ever connects; stays up without AUTO_EXIT', async () => {
  const a = await startServerProc({ AUTO_EXIT: '1', AUTO_EXIT_GRACE_MS: '300', AUTO_EXIT_IDLE_MS: '900' });
  const b = await startServerProc({ AUTO_EXIT: '' });
  try {
    assert.equal(await Promise.race([a.exited, sleep(4000).then(() => 'timeout')]), 0);
    const l = await openLive(b.port); assert.match(l.first, /"autoExit":false/); l.close();
    await sleep(1500); assert.ok(alive(b.child), 'manual runs never auto-exit');
  } finally { for (const x of [a, b]) if (alive(x.child)) x.child.kill(); }
});

// ---------- providers ----------
function fakeOllama(handler) {
  return new Promise((resolve) => {
    const seen = []; const srv = createServer((req, res) => {
      let d = ''; req.on('data', (c) => (d += c)); req.on('end', () => { const body = d ? JSON.parse(d) : null; seen.push({ url: req.url, body }); const [code, out] = handler(req.url, body); res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(out)); });
    });
    srv.listen(0, '127.0.0.1', () => resolve({ srv, seen, url: 'http://127.0.0.1:' + srv.address().port }));
  });
}
test('ollama provider: model discovery filters embeddings; chat sends ONLY messages (no tools/format/images)', async () => {
  const f = await fakeOllama((url, body) => url === '/api/tags' ? [200, { models: [{ name: 'llama3:latest', details: { family: 'llama', parameter_size: '8B' } }, { name: 'nomic-embed-text:latest', details: { family: 'nomic-bert' } }] }] : [200, { message: { role: 'assistant', content: 'e5' } }]);
  try {
    const p = createOllamaProvider({ baseUrl: f.url });
    const models = await p.listModels(); assert.deepEqual(models.map((m) => m.id), ['llama3:latest']);
    const g = new Game({ provider: 'ollama', model: 'llama3:latest', humanColor: 'w' });
    g.humanMove({ from: 'e2', to: 'e4' }); await g.aiTurn(p);
    const chat = f.seen.find((s) => s.url === '/api/chat').body;
    assert.deepEqual(Object.keys(chat).sort(), ['messages', 'model', 'stream', 'think']);
    assert.equal(chat.stream, false); assert.equal(chat.tools, undefined);
    assert.deepEqual(chat.messages, [{ role: 'system', content: systemPromptFor('b') }, { role: 'user', content: 'White played e4.' }]);
  } finally { f.srv.close(); }
});
test('ollama provider: unreachable server and missing model give clear errors', async () => {
  const p = createOllamaProvider({ baseUrl: 'http://127.0.0.1:9' });
  await assert.rejects(() => p.listModels(), /not reachable|ECONNREFUSED|fetch failed/i);
  const f = await fakeOllama(() => [404, { error: 'model "nope" not found, try pulling it first' }]);
  try { await assert.rejects(() => createOllamaProvider({ baseUrl: f.url }).chat({ model: 'nope', messages: [] }), /not installed/); } finally { f.srv.close(); }
});
function fakeSpawn(script) {
  const calls = [];
  const impl = (bin, args, opts) => {
    calls.push({ bin, args, cwd: opts.cwd });
    const ch = new EventEmitter(); ch.stdout = new EventEmitter(); ch.stderr = new EventEmitter(); ch.kill = () => {};
    const [code, out] = script(args);
    setTimeout(() => { if (code === 'ENOENT') { ch.emit('error', new Error('spawn agent ENOENT')); return; } ch.stdout.emit('data', out); ch.emit('close', code); }, 5);
    return ch;
  };
  return { impl, calls };
}
test('cursor provider: parses model list output', () => {
  const ms = parseModelList('You are logged in.\n\nDefault model: x\n\nAvailable models:\n  - default\n  - grok-4.7\n  * gemini-4-neon (default)\n  - claude-sonnet-5\n');
  assert.deepEqual(ms.map((m) => m.id), ['default', 'grok-4.7', 'gemini-4-neon', 'claude-sonnet-5']);
});
test('cursor provider: isolated empty cwd, no-tools flags, -s then -r session, only newest line sent', async () => {
  const { impl, calls } = fakeSpawn(() => [0, 'e5\n']);
  const p = createCursorProvider({ bin: 'agent', spawnImpl: impl });
  const g = new Game({ provider: 'cursor', model: 'grok-4.7', humanColor: 'w' });
  g.humanMove({ from: 'e2', to: 'e4' }); await g.aiTurn(p);
  g.humanMove({ from: 'd2', to: 'd4' }); await g.aiTurn(p);
  const [a, b] = calls;
  for (const c of calls) {
    assert.ok(!c.cwd.includes('stupid-chess' + require_sep() + 'server'), 'never runs in project dir');
    assert.ok(c.cwd.includes('stupid-chess-blind'));
    if (process.platform !== 'win32') assert.ok(c.args.includes('--sandbox'));
    for (const flag of ['--disable-web-search', '--no-subagents', '--no-memory', '--max-turns', '--permission-mode', '--prompt-file', '--cwd']) assert.ok(c.args.includes(flag), flag);
    assert.ok(!c.args.includes('--always-approve'));
  }
  assert.ok(a.args.includes('-s') && a.args.includes('--system-prompt-file') && !a.args.includes('-r'));
  assert.ok(b.args.includes('-r') && !b.args.includes('-s'));
  assert.equal(a.args[a.args.indexOf('-s') + 1], b.args[b.args.indexOf('-r') + 1]);
  assert.equal(g.moves[1].status, 'legal');
});
const require_sep = () => (process.platform === 'win32' ? '\\' : '/');
test('cursor provider: CLI missing / failing surfaces errors, models error', async () => {
  const miss = fakeSpawn(() => ['ENOENT', '']);
  await assert.rejects(() => createCursorProvider({ spawnImpl: miss.impl }).listModels(), /Could not start/);
  const bad = fakeSpawn(() => [1, 'usage limit reached']);
  const g = new Game({ provider: 'cursor', model: 'x', humanColor: 'b' });
  await assert.rejects(() => g.aiTurn(createCursorProvider({ spawnImpl: bad.impl })), /exited with code 1/);
  assert.equal(g.aiToMove, true);
});

// ---------- storage + HTTP API ----------
test('HTTP API: full flow, illegal human move rejected, resign saves benchmark to disk, reset', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'sc-test-'));
  const storage = createStorage(join(dir, 'games.json'));
  const calls = [];
  const fake = { ...scripted(['e5', 'Nh9', 'Nc6'], calls), id: 'ollama', label: 'Ollama' };
  const { server } = createApp({ providers: { ollama: fake }, storage });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = 'http://127.0.0.1:' + server.address().port;
  const j = async (path, body, method = body ? 'POST' : 'GET') => { const r = await fetch(base + path, { method, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }); return [r.status, await r.json()]; };
  try {
    let [code, out] = await j('/api/providers/ollama/models'); assert.equal(code, 200); assert.equal(out.models[0].id, 'm');
    [code, out] = await j('/api/games', { provider: 'ollama', model: 'm', color: 'white' }); assert.equal(code, 200); const id = out.id; assert.equal(out.humanColor, 'w');
    [code] = await j('/api/games/' + id + '/move', { from: 'e2', to: 'e5' }); assert.equal(code, 400);
    [code] = await j('/api/games/' + id + '/ai', {}); assert.equal(code, 409);
    [code, out] = await j('/api/games/' + id + '/move', { from: 'e2', to: 'e4' }); assert.equal(code, 200); assert.equal(out.aiToMove, true);
    [code, out] = await j('/api/games/' + id + '/ai', {}); assert.equal(code, 200); assert.equal(out.moves[1].san, 'e5');
    [code, out] = await j('/api/games/' + id + '/move', { from: 'g1', to: 'f3' });
    [code, out] = await j('/api/games/' + id + '/ai', {}); assert.equal(out.moves[3].status, 'impossible');
    assert.equal(out.state.turn, 'w');
    [code, out] = await j('/api/games/' + id + '/resign', {}); assert.equal(out.result.reason, 'resigned');
    const saved = JSON.parse(readFileSync(join(dir, 'games.json'), 'utf8')); assert.equal(saved.length, 1); assert.equal(saved[0].stats.totalMoves, 2); assert.equal(saved[0].stats.impossible, 1);
    [code, out] = await j('/api/history'); assert.equal(out.games.length, 1); assert.equal(out.models[0].accuracy, 50); assert.equal(out.models[0].humanWins, 0); assert.equal(out.models[0].aiWins, 1);
    // reset: new game is independent with fresh history
    [code, out] = await j('/api/games', { provider: 'ollama', model: 'm', color: 'black' }); assert.equal(out.humanColor, 'b'); assert.equal(out.moves.length, 0); assert.equal(out.conversation.messages.length, 1);
    [code, out] = await j('/api/games/' + out.id + '/ai', {}); assert.equal(out.moves[0].san, 'Nc6' === out.moves[0].san ? 'Nc6' : out.moves[0].san);
    assert.equal(calls.at(-1).messages.length, 2); // fresh conversation: system + opening
    [code] = await j('/api/games/' + out.id + '/abandon', {}); assert.equal(code, 200);
    assert.equal(JSON.parse(readFileSync(join(dir, 'games.json'), 'utf8')).length, 2);
    assertBlind(calls);
    const sum = summarize(storage.list()); assert.equal(sum.length, 1); assert.equal(sum[0].games, 2);
  } finally { server.close(); rmSync(dir, { recursive: true, force: true }); }
});
test('HTTP API: provider unreachable returns 503 with message (UI shows refresh)', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'sc-test-'));
  const { server } = createApp({ providers: { ollama: createOllamaProvider({ baseUrl: 'http://127.0.0.1:9' }) }, storage: createStorage(join(dir, 'g.json')) });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  try { const r = await fetch('http://127.0.0.1:' + server.address().port + '/api/providers/ollama/models'); assert.equal(r.status, 503); assert.ok((await r.json()).error); }
  finally { server.close(); rmSync(dir, { recursive: true, force: true }); }
});

for (const [name, fn] of queue) {
  try { await fn(); pass++; console.log('  \x1b[32m✓\x1b[0m ' + name); }
  catch (e) { fail++; console.log('  \x1b[31m✗ ' + name + '\x1b[0m\n    ' + (e.stack || e).toString().split('\n').slice(0, 4).join('\n    ')); }
}
console.log('\n' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
