// Board view + interaction (drag, click, premove, right-click marks & arrows, promotion picker).
import { sqName, fileOf, rankOf } from './chess-core.js';

const ARROW_COLOR = 'rgba(255, 170, 0, 0.8)';

export class BoardView {
  constructor(root, ctl) {
    this.root = root; this.ctl = ctl; // ctl: { mode(): 'move'|'premove'|'none', color(), targets(from), onMove(from,to), onPremove(from,to), onCancelPremove() }
    this.orientation = 'w'; this.pieces = new Map(); this.board = new Array(64).fill(null);
    this.selected = null; this.marks = new Set(); this.arrows = new Set(); this.premove = null;
    this.last = null; this.checkSq = null; this.drag = null; this.rc = null; this.interactive = true;
    root.classList.add('board');
    root.innerHTML = '<div class="layer sq-layer"></div><div class="layer coords"></div><div class="layer hints"></div><div class="layer pieces"></div><svg class="layer arrows" viewBox="0 0 8 8"></svg><div class="layer fx"></div>';
    [this.sqLayer, this.coordLayer, this.hintLayer, this.pieceLayer] = root.querySelectorAll('div.layer');
    this.svg = root.querySelector('svg.arrows'); this.fx = root.querySelector('.fx');
    this.renderCoords();
    root.addEventListener('pointerdown', (e) => this.down(e));
    window.addEventListener('pointermove', (e) => this.move(e));
    window.addEventListener('pointerup', (e) => this.up(e));
    root.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  // ---- geometry ----
  colRow(sq) { const f = fileOf(sq), r = rankOf(sq); return this.orientation === 'w' ? [f, 7 - r] : [7 - f, r]; }
  sqAt(clientX, clientY) {
    const b = this.root.getBoundingClientRect(); const size = b.width / 8;
    const c = Math.floor((clientX - b.left) / size), r = Math.floor((clientY - b.top) / size);
    if (c < 0 || c > 7 || r < 0 || r > 7) return -1;
    return this.orientation === 'w' ? (7 - r) * 8 + c : r * 8 + (7 - c);
  }
  place(el, sq) { const [c, r] = this.colRow(sq); el.style.transform = 'translate(' + c * 100 + '%,' + r * 100 + '%)'; }

  setOrientation(color) { this.orientation = color; this.renderCoords(); for (const [sq, el] of this.pieces) { el.classList.add('instant'); this.place(el, sq); el.offsetWidth; el.classList.remove('instant'); } this.renderMarks(); }

  renderCoords() {
    let h = '';
    for (let i = 0; i < 8; i++) {
      const rankLabel = this.orientation === 'w' ? 8 - i : i + 1;
      const fileLabel = 'abcdefgh'[this.orientation === 'w' ? i : 7 - i];
      // left column squares: row i, col 0 -> light when (i)%2===0
      h += '<span class="coord rank ' + (i % 2 === 0 ? 'on-light' : 'on-dark') + '" style="top:' + i * 12.5 + '%">' + rankLabel + '</span>';
      h += '<span class="coord file ' + ((7 + i) % 2 === 0 ? 'on-light' : 'on-dark') + '" style="left:' + i * 12.5 + '%">' + fileLabel + '</span>';
    }
    this.coordLayer.innerHTML = h;
  }

  // ---- pieces ----
  // moves: [[from,to], ...] hints so the right element slides (castling rook, forced moves).
  setPosition(board, moves = [], { animate = true } = {}) {
    const old = new Map(this.pieces); const next = new Map(); this.board = board.slice();
    const reuse = (el, sq, piece) => { if (el.dataset.p !== piece) { el.dataset.p = piece; el.style.backgroundImage = 'url(assets/' + piece + '.png)'; } next.set(sq, el); if (!animate) el.classList.add('instant'); this.place(el, sq); };
    for (const [f, t] of moves) { const el = old.get(f); if (el && board[t] && !next.has(t)) { old.delete(f); reuse(el, t, board[t]); } }
    for (let sq = 0; sq < 64; sq++) { const p = board[sq]; if (!p || next.has(sq)) continue; const el = old.get(sq); if (el && el.dataset.p === p) { old.delete(sq); next.set(sq, el); this.place(el, sq); } }
    for (let sq = 0; sq < 64; sq++) {
      const p = board[sq]; if (!p || next.has(sq)) continue;
      // Unhinted relocation: slide the nearest leftover element showing the same piece.
      let best = null, bd = 99;
      for (const [osq, el] of old) { if (el.dataset.p !== p || board[osq] === p) continue; const d = Math.abs(fileOf(osq) - fileOf(sq)) + Math.abs(rankOf(osq) - rankOf(sq)); if (d < bd) { bd = d; best = osq; } }
      if (best != null && animate) { const el = old.get(best); old.delete(best); reuse(el, sq, p); continue; }
      const el = document.createElement('div'); el.className = 'piece instant'; el.dataset.p = p; el.style.backgroundImage = 'url(assets/' + p + '.png)';
      this.place(el, sq); this.pieceLayer.appendChild(el); next.set(sq, el);
      if (animate) { el.classList.add('pop'); setTimeout(() => el.classList.remove('pop'), 250); }
    }
    for (const [, el] of old) { if (animate) { el.classList.add('captured'); setTimeout(() => el.remove(), 160); } else el.remove(); }
    this.pieces = next;
    requestAnimationFrame(() => { for (const el of next.values()) el.classList.remove('instant'); });
  }

  setHighlights({ last = null, check = null } = {}) { this.last = last; this.checkSq = check; this.renderMarks(); }
  setPremove(pm) { this.premove = pm; this.renderMarks(); }
  setInteractive(v) { this.interactive = v; if (!v) this.deselect(); }

  renderMarks() {
    const sq = (s, cls) => { const [c, r] = this.colRow(s); return '<div class="sq ' + cls + '" style="left:' + c * 12.5 + '%;top:' + r * 12.5 + '%"></div>'; };
    let h = '';
    if (this.last) for (const s of this.last) if (s != null && s >= 0) h += sq(s, 'last');
    if (this.selected != null) h += sq(this.selected, 'selected');
    if (this.premove) { h += sq(this.premove.from, 'premove'); h += sq(this.premove.to, 'premove'); }
    if (this.checkSq != null) h += sq(this.checkSq, 'check');
    for (const m of this.marks) h += sq(m, 'marked');
    if (this.hover != null) h += sq(this.hover, 'hover');
    this.sqLayer.innerHTML = h;
    this.renderArrows();
  }

  showTargets(from) {
    let h = '';
    if (from != null) {
      for (const t of this.ctl.targets(from)) {
        const [c, r] = this.colRow(t);
        h += '<div class="hint ' + (this.board[t] ? 'ring' : 'dot') + '" style="left:' + c * 12.5 + '%;top:' + r * 12.5 + '%"></div>';
      }
    }
    this.hintLayer.innerHTML = h;
  }

  select(sq) { this.selected = sq; this.showTargets(sq); this.renderMarks(); }
  deselect() { this.selected = null; this.hover = null; this.showTargets(null); this.renderMarks(); }

  // ---- arrows ----
  renderArrows(preview) {
    const list = [...this.arrows].map((k) => k.split('-').map(Number));
    if (preview && preview[0] !== preview[1]) list.push(preview);
    this.svg.innerHTML = list.map(([f, t]) => this.arrowSvg(f, t, !!(preview && f === preview[0] && t === preview[1]))).join('');
  }
  arrowSvg(f, t, isPreview) {
    const [c1, r1] = this.colRow(f), [c2, r2] = this.colRow(t);
    const x1 = c1 + 0.5, y1 = r1 + 0.5, x2 = c2 + 0.5, y2 = r2 + 0.5;
    const dx = c2 - c1, dy = r2 - r1; const W = 0.22, HW = 0.5, HL = 0.45;
    const knight = (Math.abs(dx) === 1 && Math.abs(dy) === 2) || (Math.abs(dx) === 2 && Math.abs(dy) === 1);
    let pts;
    const head = (ex, ey, ux, uy) => { // tip at end, direction u
      const bx = ex - ux * HL, by = ey - uy * HL; const px = -uy, py = ux;
      return [[bx + px * W / 2, by + py * W / 2], [bx + px * HW / 2, by + py * HW / 2], [ex, ey], [bx - px * HW / 2, by - py * HW / 2], [bx - px * W / 2, by - py * W / 2]];
    };
    if (knight) {
      // L-shape: long leg first, then short leg.
      const longX = Math.abs(dx) === 2; const cx = longX ? x2 : x1, cy = longX ? y1 : y2;
      const u1 = [Math.sign(cx - x1), Math.sign(cy - y1)], u2 = [Math.sign(x2 - cx), Math.sign(y2 - cy)];
      const sx = x1 + u1[0] * 0.3, sy = y1 + u1[1] * 0.3; const ex = x2 - u2[0] * 0.1, ey = y2 - u2[1] * 0.1;
      const p1 = [-u1[1], u1[0]], p2 = [-u2[1], u2[0]]; const h = head(ex, ey, u2[0], u2[1]);
      // Build polygon: start side A, corner, head, corner, start side B
      const A = (x, y, p, s) => [x + p[0] * s * W / 2, y + p[1] * s * W / 2];
      const inner = [cx + (p1[0] + p2[0]) * W / 2, cy + (p1[1] + p2[1]) * W / 2];
      const outer = [cx - (p1[0] + p2[0]) * W / 2, cy - (p1[1] + p2[1]) * W / 2];
      pts = [A(sx, sy, p1, 1), inner, h[0], h[1], h[2], h[3], h[4], outer, A(sx, sy, p1, -1)];
    } else {
      const len = Math.hypot(x2 - x1, y2 - y1); const ux = (x2 - x1) / len, uy = (y2 - y1) / len;
      const sx = x1 + ux * 0.3, sy = y1 + uy * 0.3; const ex = x2 - ux * 0.1, ey = y2 - uy * 0.1; const px = -uy, py = ux;
      const h = head(ex, ey, ux, uy);
      pts = [[sx + px * W / 2, sy + py * W / 2], h[0], h[1], h[2], h[3], h[4], [sx - px * W / 2, sy - py * W / 2]];
    }
    return '<polygon points="' + pts.map((p) => p[0].toFixed(3) + ',' + p[1].toFixed(3)).join(' ') + '" fill="' + ARROW_COLOR + '"' + (isPreview ? ' opacity="0.85"' : '') + '/>';
  }
  clearAnnotations() { if (this.marks.size || this.arrows.size) { this.marks.clear(); this.arrows.clear(); this.renderMarks(); } }

  // ---- pointer handling ----
  down(e) {
    if (e.button === 2) {
      const sq = this.sqAt(e.clientX, e.clientY); if (sq < 0) return;
      this.rc = { from: sq };
      if (this.premove) this.ctl.onCancelPremove();
      if (this.selected != null) this.deselect();
      return;
    }
    if (e.button !== 0) return;
    this.clearAnnotations();
    const sq = this.sqAt(e.clientX, e.clientY); if (sq < 0) return;
    if (!this.interactive) return;
    const mode = this.ctl.mode(); const myColor = this.ctl.color();
    const p = this.board[sq];
    if (this.selected != null && this.selected !== sq && this.ctl.targets(this.selected).includes(sq) && !(p && p[0] === myColor && mode === 'move')) {
      const from = this.selected; this.deselect(); this.commit(from, sq, true); return;
    }
    if (mode !== 'none' && p && p[0] === myColor) {
      const wasSelected = this.selected === sq;
      this.select(sq);
      const el = this.pieces.get(sq);
      const b = this.root.getBoundingClientRect();
      this.drag = { from: sq, el, startX: e.clientX, startY: e.clientY, active: false, wasSelected, size: b.width / 8, rect: b };
      e.preventDefault();
      return;
    }
    if (this.premove) this.ctl.onCancelPremove();
    this.deselect();
  }
  move(e) {
    if (this.rc) { const sq = this.sqAt(e.clientX, e.clientY); this.renderArrows(sq >= 0 && sq !== this.rc.from ? [this.rc.from, sq] : null); return; }
    const d = this.drag; if (!d) return;
    if (!d.active && Math.hypot(e.clientX - d.startX, e.clientY - d.startY) < 4) return;
    if (!d.active) { d.active = true; d.el?.classList.add('dragging'); this.root.classList.add('is-dragging'); }
    const b = this.root.getBoundingClientRect();
    const x = (e.clientX - b.left) / (b.width / 8) - 0.5, y = (e.clientY - b.top) / (b.width / 8) - 0.5;
    if (d.el) d.el.style.transform = 'translate(' + x * 100 + '%,' + y * 100 + '%)';
    const h = this.sqAt(e.clientX, e.clientY); const nh = h >= 0 ? h : null;
    if (nh !== this.hover) { this.hover = nh; this.renderMarks(); }
  }
  up(e) {
    if (e.button === 2 && this.rc) {
      const sq = this.sqAt(e.clientX, e.clientY); const from = this.rc.from; this.rc = null;
      if (sq < 0) { this.renderArrows(); return; }
      if (sq === from) { this.marks.has(sq) ? this.marks.delete(sq) : this.marks.add(sq); }
      else { const k = from + '-' + sq; this.arrows.has(k) ? this.arrows.delete(k) : this.arrows.add(k); }
      this.renderMarks(); return;
    }
    const d = this.drag; if (!d || e.button !== 0) return;
    this.drag = null; this.root.classList.remove('is-dragging'); this.hover = null;
    const sq = this.sqAt(e.clientX, e.clientY);
    if (!d.active) { if (d.wasSelected && sq === d.from) this.deselect(); return; }
    d.el?.classList.remove('dragging');
    if (sq >= 0 && sq !== d.from && this.ctl.targets(d.from).includes(sq)) {
      d.el?.classList.add('instant'); this.deselect(); this.commit(d.from, sq, false);
      requestAnimationFrame(() => d.el?.classList.remove('instant'));
    } else {
      if (d.el) this.place(d.el, d.from); this.renderMarks();
    }
  }
  commit(from, to, animate) {
    if (this.ctl.mode() === 'premove') { this.ctl.onPremove(from, to); if (d_el(this, from)) this.place(this.pieces.get(from), from); return; }
    this.ctl.onMove(from, to, animate);
  }

  // Moves a piece element visually (used for instant local feedback before the server answers).
  previewMove(from, to) { const el = this.pieces.get(from); if (!el) return; this.place(el, to); }

  promotionPicker(sq, color) {
    return new Promise((resolve) => {
      const [c, r] = this.colRow(sq); const down = r === 0;
      const wrap = document.createElement('div'); wrap.className = 'promo-wrap';
      const box = document.createElement('div'); box.className = 'promo ' + (down ? 'down' : 'up');
      box.style.left = c * 12.5 + '%'; box.style[down ? 'top' : 'bottom'] = '0';
      const pieces = ['Q', 'N', 'R', 'B'];
      box.innerHTML = pieces.map((p) => '<button class="promo-piece" data-p="' + p + '" style="background-image:url(assets/' + color + p + '.png)"></button>').join('') + '<button class="promo-x" data-p="">✕</button>';
      wrap.appendChild(box); this.root.appendChild(wrap);
      const done = (v) => { wrap.remove(); resolve(v); };
      wrap.addEventListener('pointerdown', (e) => { e.stopPropagation(); const b = e.target.closest('button'); done(b ? b.dataset.p || null : null); });
    });
  }

  flash(sq, kind) {
    const [c, r] = this.colRow(sq); const el = document.createElement('div'); el.className = 'fx-' + kind; el.style.left = c * 12.5 + '%'; el.style.top = r * 12.5 + '%';
    this.fx.appendChild(el); setTimeout(() => el.remove(), 900);
  }
  shake() { this.root.classList.remove('shake'); void this.root.offsetWidth; this.root.classList.add('shake'); }
}
const d_el = (v, sq) => v.pieces.has(sq);
