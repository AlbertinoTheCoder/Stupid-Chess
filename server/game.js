// One game session. The server is the single source of truth for the board.
// The model only ever sees: the minimal system prompt, "Make your opening move.", and "<Color> played <SAN>." lines.
import { randomUUID, randomInt } from 'node:crypto';
import { initialState, legalMoves, makeMove, moveToSan, gameStatus, positionKey, toFen, sqIndex, sqName, inCheck, kingSquares, applyCoinLoss } from '../public/js/chess-core.js';

export const COIN_FACES = ['heads', 'tails'];
export const defaultCoin = () => COIN_FACES[randomInt(2)]; // true 50/50
import { interpretAiMove, stripThinking } from './ai-move.js';

export const COLOR_NAME = { w: 'White', b: 'Black' };
export const systemPromptFor = (aiColor) => 'You are playing chess as ' + COLOR_NAME[aiColor] + '. Respond only with your next chess move in standard chess notation.';
export const OPENING_PROMPT = 'Make your opening move.';
const REASON_LABEL = { checkmate: 'Checkmate', stalemate: 'Stalemate', 'king-captured': 'King captured', 'insufficient-material': 'Insufficient material', 'fifty-move': '50-move rule', threefold: 'Threefold repetition', resigned: 'Resigned', abandoned: 'Abandoned' };

export class Game {
  constructor({ provider, providerLabel, model, humanColor, effort, think = false }) {
    this.id = randomUUID();
    this.provider = provider; this.providerLabel = providerLabel || provider; this.model = model; this.effort = effort; this.think = !!think;
    this.humanColor = humanColor; this.aiColor = humanColor === 'w' ? 'b' : 'w';
    this.state = initialState();
    this.positions = [positionKey(this.state)];
    this.moves = [];          // every ply: human + AI (including consumed AI turns)
    this.systemPrompt = systemPromptFor(this.aiColor);
    this.messages = [{ role: 'system', content: this.systemPrompt }]; // exact model-visible history
    this.log = [];            // viewer: per AI turn {prompt, raw, thinking, latencyMs, status, ...}
    this.pendingPrompt = this.aiColor === 'w' ? OPENING_PROMPT : null;
    this.cliSession = { gameId: this.id, sessionId: null, started: false };
    this.result = null;       // { reason, winner, label }
    this.busy = false;
    this.createdAt = new Date().toISOString();
    this.saved = false;
    this.pendingCoinFlip = null; // set when the human tries to take the AI king
  }

  get aiToMove() { return !this.result && this.state.turn === this.aiColor; }

  finish(reason, winner) {
    if (this.result) return;
    this.result = { reason, winner, label: REASON_LABEL[reason] || reason, at: new Date().toISOString() };
    this.pendingCoinFlip = null;
  }

  checkEnd() {
    const st = gameStatus(this.state, this.positions);
    if (st.over) this.finish(st.reason, st.winner);
    return st;
  }

  humanMove({ from, to, promotion }) {
    if (this.result) throw httpError(409, 'Game is over');
    if (this.busy || this.state.turn !== this.humanColor) throw httpError(409, 'Not your turn');
    if (this.pendingCoinFlip) throw httpError(409, 'Flip the coin first');
    const f = sqIndex(from), t = sqIndex(to);
    const promo = promotion ? String(promotion).toUpperCase() : null;
    const m = legalMoves(this.state).find((x) => x.from === f && x.to === t && (x.promotion || null) === (x.promotion ? promo || 'Q' : null));
    if (!m) throw httpError(400, 'Illegal move');
    const san = moveToSan(this.state, m);
    if (m.captured === this.aiColor + 'K' && this.state.board[t] === this.aiColor + 'K') {
      // Taking the king isn't free: pause for a 50/50 coin flip. Board untouched until it lands.
      this.pendingCoinFlip = { from, to, promotion: m.promotion || null, flags: m.flags, attackerPiece: m.piece, kingSquare: to, kingPiece: m.captured, san };
      return m;
    }
    this.state = makeMove(this.state, m);
    this.positions.push(positionKey(this.state));
    this.moves.push({ ply: this.moves.length, color: this.humanColor, by: 'human', san, from, to, promotion: m.promotion || null, flags: m.flags, captured: m.captured, status: 'legal' });
    this.pendingPrompt = COLOR_NAME[this.humanColor] + ' played ' + san + '.';
    this.checkEnd();
    return m;
  }

  // Asks the model for a move. Provider failure leaves the turn with the AI (no model output = nothing to judge).
  async aiTurn(provider) {
    if (this.result) throw httpError(409, 'Game is over');
    if (!this.aiToMove) throw httpError(409, 'Not the AI\'s turn');
    if (this.busy) throw httpError(409, 'AI is already thinking');
    this.busy = true;
    const prompt = this.pendingPrompt || OPENING_PROMPT;
    const outbound = [...this.messages, { role: 'user', content: prompt }];
    const t0 = Date.now();
    let reply;
    try {
      reply = await provider.chat({ ...(this.provider==='stockfish'?{state:this.state}:{}), model: this.model, effort: this.effort, messages: outbound, systemPrompt: this.systemPrompt, prompt, session: this.cliSession, think: this.think });
    } catch (e) {
      this.busy = false;
      this.log.push({ prompt, error: e.message, at: new Date().toISOString(), latencyMs: Date.now() - t0 });
      throw httpError(502, e.message);
    }
    const latencyMs = Date.now() - t0;
    this.busy = false;
    const raw = String(reply.content ?? '');
    this.messages = [...outbound, { role: 'assistant', content: raw }];
    this.pendingPrompt = null;
    const before = this.state;
    const r = interpretAiMove(before, raw);
    this.state = r.state;
    this.positions.push(positionKey(this.state));
    const mv = r.move;
    const entry = {
      ply: this.moves.length, color: this.aiColor, by: 'ai', status: r.status,
      san: r.status === 'legal' || r.status === 'illegal' ? r.san : (r.parsed?.token || null),
      spawn: mv?.spawn, from: mv?.from != null ? sqName(mv.from) : null, to: mv ? sqName(mv.to) : null,
      promotion: mv?.promotion || null, flags: mv?.flags || null, captured: mv?.captured || null,
      rookFrom: mv?.rookFrom != null ? sqName(mv.rookFrom) : null, rookTo: mv?.rookTo != null ? sqName(mv.rookTo) : null,
      raw, latencyMs, reason: r.reason || r.note || null,
    };
    this.moves.push(entry);
    this.log.push({ prompt, raw, thinking: reply.thinking || '', latencyMs, status: r.status, interpreted: entry.san, reason: entry.reason, at: new Date().toISOString() });
    this.checkEnd();
    return entry;
  }

  // choice: 'heads' | 'tails'. flip(): returns the coin face (injectable only for automated tests).
  coinFlip(choice, flip = defaultCoin) {
    if (this.result) throw httpError(409, 'Game is over');
    const p = this.pendingCoinFlip; if (!p) throw httpError(409, 'No coin flip pending');
    if (!COIN_FACES.includes(choice)) throw httpError(400, 'Choose heads or tails');
    const result = flip(); if (!COIN_FACES.includes(result)) throw httpError(500, 'Bad coin');
    const won = choice === result;
    const f = sqIndex(p.from), t = sqIndex(p.to);
    const coinFlip = won ? { choice, result, won: true } : { choice, result, won: false, counterCaptured: p.attackerPiece };
    this.pendingCoinFlip = null;
    if (won) {
      this.state = makeMove(this.state, { from: f, to: t, piece: p.attackerPiece, captured: p.kingPiece, promotion: p.promotion, flags: p.flags });
    } else {
      this.state = applyCoinLoss(this.state, f);
    }
    this.positions.push(positionKey(this.state));
    this.moves.push({ ply: this.moves.length, color: this.humanColor, by: 'human', san: p.san, from: p.from, to: p.to, promotion: p.promotion, flags: p.flags, captured: won ? p.kingPiece : null, status: 'legal', coinFlip });
    // Blindfold: the model only ever hears the move itself — never the coin, never that its king survived.
    this.pendingPrompt = COLOR_NAME[this.humanColor] + ' played ' + p.san + '.';
    if (won) this.finish('king-captured', this.humanColor);
    else this.checkEnd();
    return coinFlip;
  }

  resign() { if (!this.result) this.finish('resigned', this.aiColor); }
  abandon() { if (!this.result) this.finish('abandoned', null); }

  stats() {
    const ai = this.moves.filter((m) => m.by === 'ai');
    const c = (s) => ai.filter((m) => m.status === s).length;
    const lat = this.log.filter((l) => !l.error).map((l) => l.latencyMs);
    const total = lat.reduce((a, b) => a + b, 0);
    return {
      totalMoves: ai.length, legal: c('legal'), illegal: c('illegal'), impossible: c('impossible'), ambiguous: c('ambiguous'),
      accuracy: ai.length ? Math.round((c('legal') / ai.length) * 1000) / 10 : null,
      avgResponseMs: lat.length ? Math.round(total / lat.length) : null, totalResponseMs: total,
      providerErrors: this.log.filter((l) => l.error).length,
    };
  }

  resultText() {
    if (!this.result) return 'In progress';
    const w = this.result.winner;
    const who = w == null ? 'Draw' : w === this.humanColor ? 'You won' : 'AI won';
    return this.result.reason === 'abandoned' ? 'Abandoned' : who + ' · ' + this.result.label;
  }

  toPublic() {
    const s = this.state;
    return {
      id: this.id, provider: this.provider, providerLabel: this.providerLabel, model: this.model, effort: this.effort, think: this.think,
      humanColor: this.humanColor, aiColor: this.aiColor,
      state: { board: s.board, turn: s.turn, castling: s.castling, ep: s.ep, halfmove: s.halfmove, fullmove: s.fullmove },
      inCheck: kingSquares(s, s.turn).length ? inCheck(s, s.turn) : false,
      moves: this.moves, result: this.result, resultText: this.resultText(), stats: this.stats(),
      conversation: { system: this.systemPrompt, messages: this.messages, log: this.log, pendingPrompt: this.pendingPrompt },
      busy: this.busy, aiToMove: this.aiToMove && !this.pendingCoinFlip, positions: this.positions, pendingCoinFlip: this.pendingCoinFlip,
    };
  }

  toRecord() {
    return {
      id: this.id, provider: this.provider, providerLabel: this.providerLabel, model: this.model, effort: this.effort, think: this.think,
      humanColor: this.humanColor, aiColor: this.aiColor, createdAt: this.createdAt, finishedAt: this.result?.at || new Date().toISOString(),
      result: this.result, resultText: this.resultText(), stats: this.stats(),
      moves: this.moves, conversation: { system: this.systemPrompt, messages: this.messages, log: this.log },
      finalFen: toFen(this.state), // stored locally for your review only; never sent to a model
    };
  }
}

export function httpError(status, message) { const e = new Error(message); e.status = status; return e; }
export { stripThinking };
