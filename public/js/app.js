import { effortPicker } from './effort.js';
import { reviewGame } from './review.js';
// Stupid Chess — app controller.
import { api } from './api.js';
import { BoardView } from './board.js';
import * as C from './chess-core.js';
import { play, isMuted, setMuted } from './sound.js';
import { coinShowdown } from './coinflip.js';

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmtMs = (ms) => (ms == null ? '—' : ms < 1000 ? ms + ' ms' : ms < 60000 ? (ms / 1000).toFixed(1) + ' s' : Math.floor(ms / 60000) + 'm ' + Math.round((ms % 60000) / 1000) + 's');
const STATUS = { legal: { label: 'legal', cls: 'ok' }, illegal: { label: 'forced', cls: 'bad' }, ambiguous: { label: 'ambiguous', cls: 'warn' }, impossible: { label: 'void', cls: 'void' } };

const app = { viewPly: null, game: null, local: null, premoves: [], premoveTimer: null, thinking: false, aiError: null, thinkStart: 0, timer: null, setup: { provider: localStorage.getItem('sc-provider') || 'ollama', model: null, color: localStorage.getItem('sc-color') || 'white', think: localStorage.getItem('sc-think') === '1' }, models: {} };

// ------------------------------------------------------------------ toasts
function toast(msg, kind = '') {
  const t = document.createElement('div'); t.className = 'toast ' + kind; t.innerHTML = msg; $('#toasts').appendChild(t);
  requestAnimationFrame(() => t.classList.add('in'));
  setTimeout(() => { t.classList.remove('in'); setTimeout(() => t.remove(), 300); }, 3800);
}

// ------------------------------------------------------------------ screens
function show(name) {
  $$('.screen').forEach((s) => s.classList.toggle('active', s.id === 'screen-' + name));
  $$('.nav-btn').forEach((b) => b.classList.toggle('active', b.dataset.nav === name || (name === 'game' && b.dataset.nav === 'menu')));
  if (name === 'history') loadHistory();
}

// ------------------------------------------------------------------ menu
const menuBoard = new BoardView($('#menu-board'), { mode: () => 'none', color: () => 'w', targets: () => [], onMove() {}, onPremove() {}, onCancelPremove() {} });
menuBoard.setPosition(C.initialState().board, [], { animate: false });
menuBoard.setInteractive(false);

const title=$('.setup h1'), intro=$('.setup .lede');
const originalTitle=title.innerHTML, originalIntro=intro.textContent;
const effort = effortPicker($('#model-list'), 'solo', value => app.setup.effort=value);
function renderSetup() {
  app.setup.effort = effort(app.setup.provider==='codex' && app.models.codex?.models.find(m=>m.id===app.setup.model));
  const engine=app.setup.provider==='stockfish';
  title.innerHTML=engine?'Play vs <em>Stockfish</em>':originalTitle;
  intro.textContent=engine?'Choose an Elo target or Bad Stockfish, which plays its lowest-rated legal move.':originalIntro;
  $('.blindfold-band').textContent=engine?'Stockfish sees the board':"the model can't see this";
  $('#model-label').textContent=engine?'Engine strength':'Model';
  const s = app.setup;
  $$('.prov').forEach((b) => b.classList.toggle('active', b.dataset.provider === s.provider));
  $$('.color-opt').forEach((b) => b.classList.toggle('active', b.dataset.color === s.color));
  $('#think-row').style.display = s.provider === 'ollama' ? '' : 'none';
  $('#think-toggle').checked = s.think;
  $('#cursor-note').style.display = s.provider === 'cursor' ? '' : 'none';
  $('#start-btn').disabled = !s.model;
  $('#start-btn .sub').textContent = s.model ? 'vs ' + s.model : 'pick a model';
}

async function loadModels(force = false) {
  const prov = app.setup.provider; const list = $('#model-list');
  if (!force && app.models[prov]) return renderModels();
  list.innerHTML = '<div class="model-empty"><span class="spinner"></span> Discovering models…</div>';
  $('#model-status').textContent = '';
  try { const r = await api.models(prov); app.models[prov] = { models: r.models }; }
  catch (e) { app.models[prov] = { models: [], error: e.message }; }
  if (app.setup.provider === prov) renderModels();
}
function renderModels() {
  const prov = app.setup.provider; const data = app.models[prov] || { models: [] }; const list = $('#model-list');
  const saved = localStorage.getItem('sc-model-' + prov);
  if (data.error || !data.models.length) {
    list.innerHTML = '<div class="model-empty error"><b>' + (data.error ? 'Provider unavailable' : 'No models found') + '</b><span>' + esc(data.error || (prov === 'ollama' ? 'Pull one with: ollama pull llama3' : 'Run "agent login" in a terminal')) + '</span><button class="btn-small" id="retry-models">Try again</button></div>';
    $('#retry-models').onclick = () => loadModels(true);
    app.setup.model = null; $('#model-status').textContent = ''; renderSetup(); return;
  }
  if (!data.models.some((m) => m.id === app.setup.model)) app.setup.model = data.models.some((m) => m.id === saved) ? saved : prov==='stockfish'?'1320 Elo':data.models[0].id;
  list.innerHTML = data.models.map((m) => '<button class="model-row' + (m.id === app.setup.model ? ' active' : '') + '" data-model="' + esc(m.id) + '"><span class="model-name">' + esc(m.label) + '</span>' + (m.detail ? '<span class="model-detail">' + esc(m.detail) + '</span>' : '') + '</button>').join('');
  $('#model-status').textContent = data.models.length + ' found';
  $$('.model-row', list).forEach((b) => b.onclick = () => { app.setup.model = b.dataset.model; localStorage.setItem('sc-model-' + prov, b.dataset.model); renderModels(); });
  const act = $('.model-row.active', list); act?.scrollIntoView({ block: 'nearest' });
  renderSetup();
}
$$('.prov').forEach((b) => b.onclick = () => { app.setup.provider = b.dataset.provider; localStorage.setItem('sc-provider', b.dataset.provider); app.setup.model = null; renderSetup(); loadModels(); });
$$('.color-opt').forEach((b) => b.onclick = () => { app.setup.color = b.dataset.color; localStorage.setItem('sc-color', b.dataset.color); renderSetup(); });
$('#think-toggle').onchange = (e) => { app.setup.think = e.target.checked; localStorage.setItem('sc-think', e.target.checked ? '1' : '0'); };
$('#refresh-models').onclick = () => loadModels(true);
$('#start-btn').onclick = () => startGame();

// ------------------------------------------------------------------ game
const board = new BoardView($('#board'), {
  mode: () => {
    const g = app.game; if (!g || g.result || app.viewPly !== null || app.coinActive) return 'none';
    if (app.local.turn === g.humanColor && !app.thinking && !app.aiError && !app.sending && !app.premoves.length) return 'move';
    return 'premove';
  },
  color: () => app.game?.humanColor,
  targets: (from) => {
    const g = app.game; if (!g) return [];
    if (board.ctl.mode() === 'premove') return C.premoveTargets(projectPremoves(), from);
    return [...new Set(C.legalMoves(app.local).filter((m) => m.from === from).map((m) => m.to))];
  },
  onMove: (from, to) => humanMove(from, to),
  onPremove: (from, to) => {
    const projected = projectPremoves();
    if (projected?.board[from]?.[0] !== app.game?.humanColor || !C.premoveTargets(projected, from).includes(to)) return;
    app.premoves.push({ from, to }); syncPremoves(); play('premove');
  },
  onCancelPremove: () => clearPremoves(),
});

async function startGame(again) {
  clearPremoves();
  const s = again || app.setup;
  $('#start-btn').classList.add('loading');
  try {
    const g = await api.newGame({ provider: s.provider, model: s.model, effort:s.effort, color: s.color, think: s.provider==='ollama' && s.think });
    app.lastSetup = { ...s };
    clearPremoves(); app.aiError = null; app.thinking = false; app.sending = false; app.viewPly = null;
    app.game = g; app.local = toLocal(g.state);
    board.setOrientation(g.humanColor); board.setPremoves([], null); board.clearAnnotations(); board.deselect();
    board.setPosition(g.state.board, [], { animate: false });
    $('#result-modal').classList.remove('open');
    show('game'); renderGame(); play('start');
    if (g.aiToMove) requestAi();
  } catch (e) { toast('Could not start: ' + esc(e.message), 'err'); }
  finally { $('#start-btn').classList.remove('loading'); }
}

const toLocal = (st) => ({ board: st.board.slice(), turn: st.turn, castling: { ...st.castling }, ep: st.ep, halfmove: st.halfmove, fullmove: st.fullmove });

function moveSound(entry, nextState) {
  if (!entry) return;
  const opp = nextState.turn; const check = C.kingSquares(nextState, opp).length && C.inCheck(nextState, opp);
  if (entry.status === 'illegal') play('illegal');
  else if (check) play('check');
  else if (entry.promotion) play('promote');
  else if (entry.flags === 'k' || entry.flags === 'q') play('castle');
  else if (entry.captured) play('capture');
  else play('move');
}

async function humanMove(from, to, autoQueen = false) {
  const g = app.game; const st = app.local;
  if (!g || g.result || app.viewPly !== null || app.sending || app.thinking || app.coinActive || st.turn !== g.humanColor) return;
  const cands = C.legalMoves(st).filter((m) => m.from === from && m.to === to); if (!cands.length) return;
  let promotion = null;
  if (cands[0].promotion) { board.previewMove(from, to); promotion = autoQueen ? 'Q' : await board.promotionPicker(to, g.humanColor); if (app.game !== g || app.local !== st) return; if (!promotion) { board.setPosition(st.board, [], { animate: true }); return; } }
  const m = cands.find((x) => !x.promotion || x.promotion === promotion);
  if (st.board[to] === g.aiColor + 'K') return kingShowdown(m, promotion);
  // instant local feedback
  const next = C.makeMove(st, m); app.local = next;
  const hints = [[from, to]]; if (m.flags === 'k' || m.flags === 'q') hints.push(m.flags === 'k' ? [from + 3, from + 1] : [from - 4, from - 1]);
  board.setPosition(next.board, hints); board.setHighlights({ last: [from, to], check: checkSquare(next) });
  moveSound({ ...m, status: 'legal' }, next);
  app.sending = true; renderGame(true);
  try {
    const r = await api.move(g.id, { from: C.sqName(from), to: C.sqName(to), promotion });
    if (app.game?.id !== g.id || app.game.result) return;
    app.game = r; app.local = toLocal(r.state); app.sending = false;
    renderGame();
    if (r.result) return gameOver();
    if (r.aiToMove) requestAi();
  } catch (e) {
    if (app.game?.id !== g.id || app.game.result) return;
    clearPremoves(); app.sending = false; toast('Move rejected: ' + esc(e.message), 'err');
    app.local = toLocal(g.state); board.setPosition(g.state.board); renderGame();
  }
}

// ------------------------------------------------------------------ king capture: coin-flip showdown
const PIECE_NAME = { P: 'pawn', N: 'knight', B: 'bishop', R: 'rook', Q: 'queen', K: 'king' };
async function kingShowdown(m, promotion) {
  const g = app.game; const st = app.local;
  app.coinActive = true; app.sending = true; clearPremoves(); board.deselect();
  board.previewMove(m.from, m.to); play('capture'); board.setHighlights({ last: [m.from, m.to], check: null });
  renderGame(true);
  let r;
  try { r = await api.move(g.id, { from: C.sqName(m.from), to: C.sqName(m.to), promotion }); }
  catch (e) {
    app.coinActive = false; app.sending = false; toast('Move rejected: ' + esc(e.message), 'err');
    board.setPosition(st.board, [], { animate: true }); renderGame(); return;
  }
  if (app.game?.id !== g.id || app.game.result) return;
  app.game = r; app.sending = false;
  if (!r.pendingCoinFlip) { app.coinActive = false; app.local = toLocal(r.state); board.setPosition(r.state.board); renderGame(); if (r.result) return gameOver(); if (r.aiToMove) requestAi(); return; }
  const pf = r.pendingCoinFlip;
  const ctl = coinShowdown({ frame: $('.board-frame'), board, kingSq: m.to, kingPiece: pf.kingPiece, attackerFrom: m.from, attackerPiece: pf.attackerPiece, choose: (choice) => api.coinFlip(g.id, choice) });
  app.coinCtl = ctl;
  const out = await ctl.promise;
  if (app.coinCtl === ctl) app.coinCtl = null;
  if (!out || app.game?.id !== g.id) return; // aborted (resign / menu / restart)
  app.coinActive = false;
  if (out.error) { toast('Coin flip failed: ' + esc(out.error.message), 'err'); board.setPosition(st.board, [], { animate: true }); renderGame(); return; }
  app.game = out.game; app.local = toLocal(out.game.state); app.viewPly = null;
  board.setPosition(out.game.state.board, [], { animate: false });
  renderGame();
  const cf = out.coinFlip;
  if (cf.won) { toast('<b>' + cap1(cf.result) + '!</b> You called it. The king is dead.', 'good'); return gameOver(); }
  toast('<b>' + cap1(cf.result) + '.</b> You called ' + cf.choice + '. The king survived and took your ' + PIECE_NAME[cf.counterCaptured?.[1]] + '.', 'bad');
  if (out.game.aiToMove) requestAi();
}
const cap1 = (s) => s.charAt(0).toUpperCase() + s.slice(1);
window.__coin = () => app.coinCtl; // test hook

function checkSquare(st) {
  const ks = C.kingSquares(st, st.turn); return ks.length && C.inCheck(st, st.turn) ? ks.find((k) => C.isAttacked(st, k, C.other(st.turn))) ?? null : null;
}

async function requestAi() {
  const g = app.game; if (!g || g.result) return;
  app.thinking = true; app.aiError = null; app.thinkStart = performance.now();
  renderGame(true); startTimer();
  let r;
  try {
    r = await api.ai(g.id, g.moves.length, label => {
      if (app.game?.id !== g.id || app.game.result) return;
      const role = $('#convo .pending .cv-role');
      if (role) role.textContent = label;
    });
  }
  catch (e) {
    if (app.game?.id !== g.id || app.game.result) return;
    app.thinking = false; app.aiError = e.message; stopTimer(); renderGame(); play('void');
    return;
  }
  if (app.game?.id !== g.id || app.game.result) return; // user left
  app.thinking = false; stopTimer();
  const entry = r.moves[r.moves.length - 1];
  app.game = r; app.local = toLocal(r.state);
  app.viewPly = null; // the opponent moved: snap straight back to live
  const hints = [];
  if (entry.from) { hints.push([C.sqIndex(entry.from), C.sqIndex(entry.to)]); if (entry.rookFrom) hints.push([C.sqIndex(entry.rookFrom), C.sqIndex(entry.rookTo)]); else if (entry.flags === 'k' || entry.flags === 'q') { const f = C.sqIndex(entry.from); hints.push(entry.flags === 'k' ? [f + 3, f + 1] : [f - 4, f - 1]); } }
  board.setPosition(r.state.board, hints);
  if (entry.spawn) { toast('<b>Summoned!</b> '+esc(entry.reason),'warn'); }
  else if (entry.status === 'illegal') { board.flash(C.sqIndex(entry.to), 'glitch'); toast('<b>Hallucination:</b> ' + esc(entry.san) + ' — ' + esc(entry.reason || 'forced'), 'bad'); }
  else if (entry.status === 'impossible') { board.shake(); toast('<b>Void move:</b> “' + esc(trim(entry.raw, 60)) + '” — turn lost', 'void'); play('void'); }
  else if (entry.status === 'ambiguous') { toast('<b>Ambiguous:</b> ' + esc(entry.san) + ' — ' + esc(entry.reason || 'several pieces fit; played the first'), 'warn'); }
  if (!entry.spawn && entry.from) moveSound(entry, r.state);
  renderGame();
  if (entry.spawn) { board.summon(C.sqIndex(entry.to)); play('summon'); }
  if (r.result) return gameOver();
  tryPremove();
}
const trim = (s, n) => { s = String(s ?? '').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n) + '…' : s || '(empty)'; };

// Future positions contain only our speculative moves; opponent moves remain unknown.
function projectPremoves() {
  if (!app.local || !app.game) return null;
  let st = toLocal(app.local);
  for (const pm of app.premoves) {
    const piece = st.board[pm.from];
    if (!piece || piece[0] !== app.game.humanColor) break;
    st.turn = app.game.humanColor;
    const legal = C.legalMoves(st).find(m => m.from === pm.from && m.to === pm.to && (!m.promotion || m.promotion === 'Q'));
    const promotion = piece[1] === 'P' && (pm.to < 8 || pm.to >= 56) ? 'Q' : null;
    const flags = legal?.flags || (piece[1] === 'K' && Math.abs(pm.to - pm.from) === 2 ? (pm.to > pm.from ? 'k' : 'q') : 'n');
    st = C.makeMove(st, { ...pm, flags, promotion });
    st.ep = null;
  }
  return st;
}
function syncPremoves() {
  board.setPremoves(app.premoves, app.premoves.length ? projectPremoves()?.board : null);
}
function clearPremoves() {
  clearTimeout(app.premoveTimer); app.premoveTimer = null;
  app.premoves = []; board.setPremoves([], null);
}
function tryPremove() {
  clearTimeout(app.premoveTimer); app.premoveTimer = null;
  const g = app.game;
  if (!app.premoves.length || !g || g.result || app.local.turn !== g.humanColor || app.viewPly !== null) return;
  const pm = app.premoves[0], st = app.local;
  if (!C.legalMoves(st).some(m => m.from === pm.from && m.to === pm.to)) return clearPremoves();
  app.premoveTimer = setTimeout(() => {
    app.premoveTimer = null;
    if (app.game !== g || app.local !== st || app.premoves[0] !== pm || app.viewPly !== null || g.result || app.sending || app.thinking) return;
    if (!C.legalMoves(app.local).some(m => m.from === pm.from && m.to === pm.to)) return clearPremoves();
    app.premoves.shift();
    board.setPremoves([], null);
    humanMove(pm.from, pm.to, true);
  }, 60);
}

function startTimer() { stopTimer(); app.timer = setInterval(() => { const el = $('#think-time'); if (el) el.textContent = ((performance.now() - app.thinkStart) / 1000).toFixed(1) + 's'; }, 100); }
function stopTimer() { clearInterval(app.timer); app.timer = null; }


// ------------------------------------------------------------------ move scrubbing (Chess.com style)
// app.viewPly: null = live board; -1 = starting position; k = position right after moves[k].
const snapCache = new WeakMap();
export function snapshots(g) {
  let c = snapCache.get(g);
  if (c && c.n === g.moves.length) return c.list;
  const list = [{ state: C.initialState(), last: null, hints: [] }];
  let s = list[0].state;
  for (const m of g.moves) {
    const hints = [];
    if (m.from) {
      const from = C.sqIndex(m.from), to = C.sqIndex(m.to);
      hints.push([from, to]);
      if (m.rookFrom) hints.push([C.sqIndex(m.rookFrom), C.sqIndex(m.rookTo)]);
      else if (m.flags === 'k' || m.flags === 'q') hints.push(m.flags === 'k' ? [from + 3, from + 1] : [from - 4, from - 1]);
      // Replay exactly like the server did: en passant / castling flags, promotions, forced & ambiguous moves.
      if (m.coinFlip && !m.coinFlip.won) s = C.applyCoinLoss(s, from); // lost the toss: the king took the attacker back
      else s = C.makeMove(s, { from, to, promotion: m.promotion || null, flags: m.flags || 'n', captured: m.captured || null });
    } else if (m.spawn) {
      s = m.coinFlip && !m.coinFlip.won ? C.applyCoinLoss(s,-1) : C.makeMove(s,{...m,to:C.sqIndex(m.to)});
    } else s = C.passTurn(s); // void / impossible: board unchanged, turn consumed
    list.push({ state: s, last: m.from ? [C.sqIndex(m.from), C.sqIndex(m.to)] : null, hints });
  }
  snapCache.set(g, { n: g.moves.length, list });
  return list;
}
function moveLabel(g, ply) {
  const m = g.moves[ply]; if (!m) return '';
  const num = m.color === 'w' ? Math.floor((ply + (g.moves[0].color === 'b' ? 1 : 0)) / 2) + 1 : Math.floor((ply + (g.moves[0].color === 'b' ? 1 : 0)) / 2) + 1;
  return num + (m.color === 'w' ? '. ' : '… ') + (m.san || '∅');
}
const lastIdx = () => (app.game ? app.game.moves.length - 1 : -1);
const curPly = () => (app.viewPly === null ? lastIdx() : app.viewPly);
function goToPly(p) {
  const g = app.game; if (!g || app.coinActive) return;
  const last = lastIdx();
  p = Math.max(-1, Math.min(last, p));
  const next = p >= last ? null : p;
  if (next === app.viewPly) { renderNav(); return; }
  clearPremoves();
  app.viewPly = next;
  board.deselect();
  renderGame();
}
function stepBack() { const c = curPly(); if (c >= 0) goToPly(c - 1); }
function stepForward() { if (app.viewPly !== null) goToPly(app.viewPly + 1); }
function renderNav() {
  const g = app.game; const last = lastIdx(); const c = curPly();
  const atStart = !g || c < 0 || last < 0; const atLive = app.viewPly === null;
  $('#move-nav [data-nav-ply=start]').disabled = atStart;
  $('#move-nav [data-nav-ply=prev]').disabled = atStart;
  $('#move-nav [data-nav-ply=next]').disabled = atLive;
  $('#move-nav [data-nav-ply=live]').disabled = atLive;
}
$$('#move-nav .navp').forEach((b) => b.onclick = () => {
  const a = b.dataset.navPly;
  if (a === 'start') goToPly(-1); else if (a === 'prev') stepBack(); else if (a === 'next') stepForward(); else goToPly(lastIdx());
  b.blur();
});
$('#history-badge').onclick = () => goToPly(lastIdx());

// ------------------------------------------------------------------ rendering
function renderGame(light = false) {
  const g = app.game; if (!g) return;
  const reviewing = app.viewPly !== null;
  const list = snapshots(g);
  const idx = reviewing ? Math.max(0, Math.min(list.length - 1, app.viewPly + 1)) : list.length - 1;
  const snap = list[idx];
  const st = reviewing ? snap.state : app.local;
  const shown = app.shown;
  const sameGame = shown && shown.id === g.id;
  if (!sameGame) { if (reviewing) board.setPosition(st.board, [], { animate: false }); }
  else if (shown.idx !== idx) board.setPosition(reviewing ? snap.state.board : app.local.board, [], { animate: Math.abs(shown.idx - idx) === 1 });
  app.shown = { id: g.id, idx };
  const lastPly = g.moves[g.moves.length - 1];
  if (!light || reviewing || (sameGame && shown.idx !== idx)) board.setHighlights({ last: reviewing ? snap.last : lastPly && lastPly.from ? [C.sqIndex(lastPly.from), C.sqIndex(lastPly.to)] : null, check: checkSquare(st) });
  syncPremoves();
  board.setInteractive(!g.result && !reviewing && !app.coinActive);
  board.root.classList.toggle('review', reviewing);
  const badge = $('#history-badge');
  badge.classList.toggle('on', reviewing);
  if (reviewing) $('#hb-text').textContent = app.viewPly < 0 ? 'Starting position' : 'Viewing ' + moveLabel(g, app.viewPly);

  // players
  const ai = $('#player-top'), me = $('#player-bottom');
  const mat = C.material(st);
  const cap = (color) => { // pieces of the OTHER color missing from the board, i.e. captured by "color"
    const opp = C.other(color); const start = { P: 8, N: 2, B: 2, R: 2, Q: 1 }; let h = '';
    for (const t of ['P', 'N', 'B', 'R', 'Q']) { const missing = Math.max(0, start[t] - (mat.count[opp][t] || 0)); if (missing) h += '<span class="cap-group">' + Array.from({ length: missing }, () => '<img src="assets/' + opp + t + '.png" alt="">').join('') + '</span>'; }
    const adv = color === 'w' ? mat.diff : -mat.diff; return h + (adv > 0 ? '<span class="adv">+' + adv + '</span>' : '');
  };
  ai.querySelector('.p-name').textContent = g.model;
  ai.querySelector('.p-tag').textContent = g.provider==='stockfish'?'Stockfish 18 · local engine':g.providerLabel + (g.think ? ' · thinking on' : '') + ' · blindfolded';
  ai.querySelector('.p-caps').innerHTML = cap(g.aiColor);
  ai.querySelector('.avatar').className = 'avatar ai ' + g.aiColor;
  me.querySelector('.p-caps').innerHTML = cap(g.humanColor);
  me.querySelector('.avatar').className = 'avatar you ' + g.humanColor;
  const think = $('#thinking');
  think.classList.toggle('on', app.thinking);
  ai.classList.toggle('to-move', !g.result && !reviewing && st.turn === g.aiColor);
  me.classList.toggle('to-move', !g.result && !reviewing && st.turn === g.humanColor);
  const errBox = $('#ai-error');
  if (app.aiError) { errBox.classList.add('on'); errBox.querySelector('.msg').textContent = app.aiError; } else errBox.classList.remove('on');

  renderMoves(); renderStats(); renderConversation();
}

function renderMoves() {
  const g = app.game; const rows = []; const list = $('#moves');
  const firstColor = g.moves[0]?.color || 'w';
  const cell = (m) => {
    if (!m) return '<div class="mv empty"></div>';
    const s = m.by === 'ai' ? STATUS[m.status] : m.coinFlip ? (m.coinFlip.won ? { cls: 'coin-won', label: '🪙 ' + m.coinFlip.result } : { cls: 'coin-lost', label: '🪙 ' + m.coinFlip.result }) : null;
    const text = m.san || (m.status === 'impossible' ? '∅' : '?');
    return '<div class="mv ' + (m.by) + ' st-' + m.status + '" data-ply="' + m.ply + '" title="' + esc(m.coinFlip ? 'You took the king and called ' + m.coinFlip.choice + ': it landed ' + m.coinFlip.result + (m.coinFlip.won ? ' — king captured' : ' — the king survived and took your piece back') : m.by === 'ai' ? 'Raw: ' + trim(m.raw, 200) + (m.reason ? '\n' + m.reason : '') + (m.latencyMs ? '\n' + fmtMs(m.latencyMs) : '') : 'You') + '">' +
      '<span class="san">' + esc(text) + '</span>' + (s && (m.status !== 'legal' || m.coinFlip) ? '<span class="pill ' + s.cls + '">' + s.label + '</span>' : '') + '</div>';
  };
  let i = 0; let n = 1;
  if (firstColor === 'b') { rows.push([null, g.moves[0]]); i = 1; }
  for (; i < g.moves.length; i += 2) rows.push([g.moves[i], g.moves[i + 1]]);
  list.innerHTML = rows.length ? rows.map((r, k) => '<div class="mv-row' + (k % 2 ? ' alt' : '') + '"><span class="mv-num">' + (k + n) + '.</span>' + cell(r[0]) + cell(r[1]) + '</div>').join('') : '<div class="moves-empty">' + (app.thinking ? 'The model is thinking about its first move…' : 'Make your first move.') + '</div>';
  const current = app.viewPly === null ? g.moves.length - 1 : app.viewPly;
  $$('.mv[data-ply]', list).forEach((el) => {
    const ply = +el.dataset.ply;
    el.classList.toggle('viewing', ply === current);
    el.onclick = () => goToPly(ply);
  });
  const cur = $('.mv.viewing', list);
  if (app.viewPly !== null && app.viewPly >= 0 && cur) cur.scrollIntoView({ block: 'nearest' });
  else list.scrollTop = app.viewPly === -1 ? 0 : list.scrollHeight;
  renderNav();
}

function renderStats() {
  fillStats(app.game, app.game.stats, $);
}

export function fillStats(g, s, find) {
  find('#st-model').textContent = g.model; find('#st-provider').textContent = g.providerLabel;
  find('#st-total').textContent = s.totalMoves; find('#st-legal').textContent = s.legal; find('#st-illegal').textContent = s.illegal; find('#st-impossible').textContent = s.impossible; find('#st-ambiguous').textContent = s.ambiguous;
  find('#st-acc').textContent = s.accuracy == null ? '—' : s.accuracy + '%';
  find('#st-acc-bar').style.width = (s.accuracy ?? 0) + '%';
  find('#st-acc-bar').className = 'acc-fill ' + (s.accuracy == null ? '' : s.accuracy >= 90 ? 'good' : s.accuracy >= 60 ? 'mid' : 'bad');
  find('#st-avg').textContent = fmtMs(s.avgResponseMs); find('#st-tot-time').textContent = fmtMs(s.totalResponseMs);
  find('#st-result').textContent = g.resultText; find('#st-result').className = 'res ' + (g.result ? (g.result.winner == null ? 'draw' : g.result.winner === g.humanColor ? 'win' : 'loss') : 'live');
}

function convoHtml(conv, moves) {
  const aiMoves = (moves || []).filter((m) => m.by === 'ai');
  let h = '<div class="cv-msg sys"><div class="cv-role">system</div><div class="cv-body">' + esc(conv.system) + '</div></div>';
  let k = 0;
  for (const l of conv.log || []) {
    h += '<div class="cv-msg user"><div class="cv-role">sent → model</div><div class="cv-body">' + esc(l.prompt) + '</div></div>';
    if (l.error) { h += '<div class="cv-msg err"><div class="cv-role">provider error · ' + fmtMs(l.latencyMs) + '</div><div class="cv-body">' + esc(l.error) + '</div></div>'; continue; }
    const mv = aiMoves[k++]; const s = STATUS[l.status] || {};
    h += '<div class="cv-msg ai" data-ply="' + (mv ? mv.ply : '') + '"><div class="cv-role">model raw reply · ' + fmtMs(l.latencyMs) + ' <span class="pill ' + (s.cls || '') + '">' + (s.label || l.status) + '</span></div>' +
      (l.thinking ? '<details class="cv-think"><summary>reasoning (' + l.thinking.length + ' chars)</summary><pre>' + esc(l.thinking) + '</pre></details>' : '') +
      '<pre class="cv-body">' + esc(l.raw || '(empty)') + '</pre>' +
      '<div class="cv-meta">interpreted as <b>' + esc(l.interpreted || '—') + '</b>' + (l.reason ? ' · ' + esc(l.reason) : '') + ' <span class="hidden-note">(never shown to the model)</span></div></div>';
  }
  return h;
}
function renderConversation() {
  const g = app.game; const c = g.conversation;
  let h = convoHtml(c, g.moves);
  if (app.thinking && c.pendingPrompt !== undefined) h += '<div class="cv-msg user pending"><div class="cv-role">Requesting move</div><div class="cv-body">' + esc(c.pendingPrompt || (g.moves.length ? '' : 'Make your opening move.')) + '</div></div>';
  $('#convo').innerHTML = h;
  $('#convo-count').textContent = (c.messages.length) + ' messages in model context';
}
function openConversation(ply) {
  const d = $('#convo-details'); d.open = true;
  const el = $('#convo .cv-msg.ai[data-ply="' + ply + '"]');
  if (el) { el.scrollIntoView({ block: 'center', behavior: 'smooth' }); el.classList.add('flash'); setTimeout(() => el.classList.remove('flash'), 1200); }
}

function gameOver() {
  const g = app.game; clearPremoves(); board.setInteractive(false);
  const r = g.result; const win = r.winner == null ? 'draw' : r.winner === g.humanColor ? 'win' : 'loss';
  setTimeout(() => {
    if (app.game !== g) return;
    play('end');
    const m = $('#result-modal'); m.className = 'modal open ' + win;
    $('#rm-title').textContent = win === 'draw' ? 'Draw' : win === 'win' ? 'You Won!' : g.model + ' Won';
    $('#rm-sub').textContent = 'by ' + r.label.toLowerCase();
    const s = g.stats;
    $('#rm-stats').innerHTML = '<div><b>' + (s.accuracy ?? '—') + (s.accuracy == null ? '' : '%') + '</b><span>legal accuracy</span></div><div><b>' + s.illegal + '</b><span>forced</span></div><div><b>' + s.impossible + '</b><span>void</span></div><div><b>' + fmtMs(s.avgResponseMs) + '</b><span>avg reply</span></div>';
  }, 450);
  renderGame();
}

// ------------------------------------------------------------------ controls
function ask(title, sub, yes = 'Confirm') {
  return new Promise((resolve) => {
    const m = $('#confirm-modal'); $('#cf-title').textContent = title; $('#cf-sub').textContent = sub; $('#cf-yes').textContent = yes; m.classList.add('open');
    const done = (v) => { m.classList.remove('open'); $('#cf-yes').onclick = $('#cf-no').onclick = m.onclick = null; resolve(v); };
    $('#cf-yes').onclick = () => done(true); $('#cf-no').onclick = () => done(false); m.onclick = (e) => { if (e.target === m) done(false); };
  });
}
$('#btn-resign').onclick = async () => {
  const g = app.game; if (!g || g.result) return;
  if (!(await ask('Resign?', 'The model wins and the game is saved to your benchmarks.', 'Resign'))) return;
  clearPremoves();
  try { app.game = await api.resign(g.id); app.thinking = false; stopTimer(); if (app.coinActive) { abortCoin(); app.local = toLocal(app.game.state); board.setPosition(app.game.state.board, [], { animate: false }); } gameOver(); } catch (e) { toast(esc(e.message), 'err'); }
};
function abortCoin() { if (app.coinCtl) { app.coinCtl.abort(); app.coinCtl = null; } app.coinActive = false; }
async function leave() { clearPremoves(); abortCoin(); const g = app.game; app.game = null; stopTimer(); app.thinking = false; if (g && !g.result) { try { await api.abandon(g.id); } catch {} } }
$('#btn-restart').onclick = async () => { const s = app.lastSetup; await leave(); startGame(s); };
$('#btn-menu').onclick = async () => { await leave(); show('menu'); };
$('#rm-again').onclick = () => { $('#result-modal').classList.remove('open'); startGame(app.lastSetup); };
$('#rm-menu').onclick = () => { clearPremoves(); $('#result-modal').classList.remove('open'); app.game = null; show('menu'); };
$('#rm-review').onclick=()=>reviewGame(app.game.id);
$('#rm-close').onclick = () => $('#result-modal').classList.remove('open');
$('#rm-bench').onclick = () => { $('#result-modal').classList.remove('open'); show('history'); };
$('#ai-retry').onclick = () => requestAi();
$('#flip').onclick = () => { board.setOrientation(board.orientation === 'w' ? 'b' : 'w'); };
$$('.nav-btn').forEach((b) => b.onclick = async () => { const to = b.dataset.nav; if (to === 'menu' && app.game && !app.game.result) { show('game'); return; } if (to === 'menu') show('menu'); else show(to); });
function renderMute() { $('#mute').classList.toggle('muted', isMuted()); $('#mute').title = isMuted() ? 'Unmute sounds' : 'Mute sounds'; }
$('#mute').onclick = () => { setMuted(!isMuted()); renderMute(); if (!isMuted()) play('move'); };
document.addEventListener('keydown', (e) => {
  if (!$('#screen-game').classList.contains('active') || !app.game || e.ctrlKey || e.metaKey || e.altKey) return;
  const t = e.target; if (t && (t.matches?.('input, textarea, select') || t.isContentEditable)) return;
  if ($$('.modal.open').length || app.coinActive) return;
  const keys = { ArrowLeft: stepBack, ArrowRight: stepForward, ArrowUp: () => goToPly(-1), Home: () => goToPly(-1), ArrowDown: () => goToPly(lastIdx()), End: () => goToPly(lastIdx()) };
  if (keys[e.key]) { e.preventDefault(); keys[e.key](); return; }
  if (e.key === 'Escape') { board.deselect(); clearPremoves(); } });

// ------------------------------------------------------------------ history / benchmarks
function benchmarkName(player) {
  const name = esc(player.model);
  if (player.provider === 'ollama') {
    return name + ' <span class="effort-badge">Thinking ' + (player.think ? 'On' : 'Off') + '</span>';
  }
  if (player.provider !== 'codex') return name;
  const level = player.effort || 'default';
  const label = level === 'xhigh' ? 'Extra high' : level[0].toUpperCase() + level.slice(1);
  return name + ' <span class="effort-badge">' + esc(label) + '</span>';
}
const modeButtons = $$('.bench-filter button');
let historyMode = localStorage.getItem('sc-benchmark-mode') || 'both';
let historyRequest = 0;
for (const button of modeButtons) button.onclick = () => {
  if (historyMode === button.dataset.mode) return;
  historyMode = button.dataset.mode;
  localStorage.setItem('sc-benchmark-mode', historyMode);
  loadHistory();
};
async function loadHistory() {
  const request = ++historyRequest;
  for (const button of modeButtons) button.setAttribute('aria-pressed', button.dataset.mode === historyMode);
  const box = $('#bench'); box.innerHTML = '<div class="model-empty"><span class="spinner"></span> Loading…</div>';
  let data; try { data = await api.history(historyMode); if (request !== historyRequest) return; } catch (e) { if (request !== historyRequest) return; box.innerHTML = '<div class="model-empty error">' + esc(e.message) + '</div>'; return; }
  if (!data.games.length) { box.innerHTML = '<div class="bench-empty"><img src="assets/bK.png" alt=""><h3>No benchmarks yet</h3><p>Finish (or resign) a game and it lands here with its full transcript.</p></div>'; return; }
  const accCell = (a) => '<div class="acc-cell"><div class="acc-track"><div class="acc-fill ' + (a == null ? '' : a >= 90 ? 'good' : a >= 60 ? 'mid' : 'bad') + '" style="width:' + (a ?? 0) + '%"></div></div><span>' + (a == null ? '—' : a + '%') + '</span></div>';
  let h = '<h2 class="sec-title">Model leaderboard <span>ranked by legal-move accuracy</span></h2><div class="table-wrap"><table class="tbl"><thead><tr><th>#</th><th>Model</th><th>Games</th><th>Model W / L / D</th><th>AI moves</th><th>Accuracy</th><th>Forced</th><th>Void</th><th>Ambig.</th><th>Avg reply</th></tr></thead><tbody>';
  data.models.forEach((m, i) => { h += '<tr><td class="rank">' + (i + 1) + '</td><td><div class="mname">' + benchmarkName(m) + '</div><div class="mprov">' + esc(m.providerLabel || m.provider) + '</div></td><td>' + m.games + '</td><td>' + m.aiWins + ' / ' + m.humanWins + ' / ' + m.draws + '</td><td>' + m.moves + '</td><td>' + accCell(m.accuracy) + '</td><td class="bad-t">' + m.illegal + '</td><td class="void-t">' + m.impossible + '</td><td class="warn-t">' + m.ambiguous + '</td><td>' + fmtMs(m.avgResponseMs) + '</td></tr>'; });
  h += '</tbody></table></div><h2 class="sec-title">Saved games <span>' + data.games.length + '</span></h2><div class="games">';
  for (const g of data.games) {
    const s = g.stats; const d = new Date(g.finishedAt || g.createdAt);
    if (g.mode === 'duel') {
      h += '<details class="game-card"><summary><img class="gc-color" src="assets/wK.png" alt=""><span class="gc-model"><span>'+benchmarkName(g.players.w)+' vs '+benchmarkName(g.players.b)+'</span><small>Bot Vs Bot</small></span><span class="gc-res">'+esc(g.resultText)+'</span><span class="gc-acc">'+(s.accuracy??'—')+'%<small>'+s.totalMoves+' moves</small></span><span class="gc-date">'+d.toLocaleDateString()+'</span></summary><div class="gc-body"><div class="gc-moves">'+g.moves.map(m=>'<span class="gm ai st-'+m.status+'" title="'+esc(m.raw)+'">'+(m.color==='w'?'W ':'B ')+esc(m.san||'∅')+'</span>').join(' ')+'</div>'+['w','b'].map(c=>'<div class="gc-stats">'+benchmarkName(g.players[c])+' · '+(g.botStats[c].accuracy??'—')+'% legal · '+g.botStats[c].totalMoves+' moves</div><details class="gc-convo"><summary>'+benchmarkName(g.players[c])+' ('+c.toUpperCase()+') conversation</summary><div class="convo">'+convoHtml(g.conversations[c],g.moves.filter(m=>m.color===c))+'</div></details>').join('')+'<button class="btn-small" data-review="'+esc(g.id)+'">Free game review</button> <button class="btn-small danger" data-del="'+esc(g.id)+'">Delete</button></div></details>';
      continue;
    }
    h += '<details class="game-card"><summary><img class="gc-color" src="assets/' + g.humanColor + 'K.png" alt="" title="You played ' + (g.humanColor === 'w' ? 'White' : 'Black') + '"><span class="gc-model"><span>' + benchmarkName(g) + '</span><small>' + esc(g.providerLabel || g.provider) + ' · you played ' + (g.humanColor === 'w' ? 'White' : 'Black') + '</small></span><span class="gc-res">' + esc(g.resultText) + '</span><span class="gc-acc">' + (s.accuracy ?? '—') + (s.accuracy == null ? '' : '%') + '<small>' + s.totalMoves + ' AI moves</small></span><span class="gc-date">' + d.toLocaleDateString() + ' ' + d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) + '</span></summary>' +
      '<div class="gc-body"><div class="gc-moves">' + g.moves.map((m) => '<span class="gm ' + m.by + ' st-' + m.status + '" title="' + esc(m.raw || '') + '">' + (m.ply % 2 === 0 ? '<i>' + (Math.floor(m.ply / 2) + 1) + '.</i>' : '') + esc(m.san || '∅') + '</span>').join(' ') + '</div>' +
      '<div class="gc-stats">Legal ' + s.legal + ' · Forced ' + s.illegal + ' · Void ' + s.impossible + ' · Ambiguous ' + s.ambiguous + ' · Avg ' + fmtMs(s.avgResponseMs) + ' · Total ' + fmtMs(s.totalResponseMs) + '</div>' +
      '<details class="gc-convo"><summary>Full conversation</summary><div class="convo">' + convoHtml(g.conversation, g.moves) + '</div></details>' +
      '<button class="btn-small" data-review="'+esc(g.id)+'">Free game review</button> <button class="btn-small danger" data-del="' + esc(g.id) + '">Delete</button></div></details>';
  }
  box.innerHTML = h + '</div>';
  $$('[data-review]',box).forEach(b=>b.onclick=()=>reviewGame(b.dataset.review));
  $$('[data-del]', box).forEach((b) => b.onclick = async () => { if (!(await ask('Delete game?', 'This removes it from data/games.json.', 'Delete'))) return; await api.deleteGame(b.dataset.del); loadHistory(); });
}

// ------------------------------------------------------------------ live link (lets the silent launcher's server exit when the last tab closes)
(function liveLink() {
  let es, downTimer;
  const banner = () => $('#server-down');
  const open = () => {
    es = new EventSource('/api/live');
    es.addEventListener('hello', () => { clearTimeout(downTimer); banner()?.classList.remove('on'); });
    // Only claim the server is gone if it really stopped answering (an older server without /api/live still answers).
    es.onerror = () => { clearTimeout(downTimer); downTimer = setTimeout(() => { if (es.readyState === 1) return; fetch('/api/ping', { cache: 'no-store' }).then(() => banner()?.classList.remove('on'), () => banner()?.classList.add('on')); }, 2500); };
  };
  open();
  addEventListener('pagehide', () => { try { navigator.sendBeacon('/api/bye'); } catch {} es?.close(); });
})();

// Dependency downloads don't block gameplay; use byte counts, not guessed percentages.
(async function dependencyStatus(){
  const notice=$('#dependency-status');
  let previous='',previousOllama;
  const refresh=async()=>{
    try {
      const result=await fetch('/api/setup',{cache:'no-store'}).then(r=>r.ok?r.json():{});
      const signature=JSON.stringify(result);
      if(signature===previous)return;
      previous=signature;
      notice.replaceChildren();
      for(const item of Object.values(result)){
        if(item.state==='ready')continue;
        const line=document.createElement('p');
        line.textContent=item.label;
        if(Number.isFinite(item.bytes))line.textContent+=' ('+(item.bytes/1048576).toFixed(1)+' MB)';
        notice.append(line);
        if(Number.isFinite(item.total)&&item.total>0){
          const bar=document.createElement('progress');
          bar.max=item.total;
          bar.value=item.bytes;
          bar.setAttribute('aria-label',item.label);
          notice.append(bar);
        }
      }
      notice.hidden=!notice.childNodes.length;
      if(previousOllama==='running' && result.ollama?.state==='ready' && app.setup.provider==='ollama') loadModels(true);
      previousOllama=result.ollama?.state;
    } catch {}
  };
  await refresh();
  setInterval(refresh,1400);
})();

// ------------------------------------------------------------------ boot
renderMute(); renderSetup(); loadModels();
window.__sc = { app, board, C }; // handy for debugging in devtools
