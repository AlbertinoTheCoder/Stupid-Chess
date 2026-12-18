// King-capture coin-flip showdown: leap & morph, 3D coin, flip, shatter (win) / counter-capture (loss).
import { play } from './sound.js';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const anim = (el, frames, opts) => el.animate(frames, { fill: 'forwards', ...opts }).finished.catch(() => {});

const CROWN = '<svg viewBox="0 0 100 100"><path d="M14 70 L20 30 L37 50 L50 22 L63 50 L80 30 L86 70 Z" /><rect x="14" y="74" width="72" height="9" rx="2"/><circle cx="20" cy="27" r="5"/><circle cx="50" cy="18" r="5.5"/><circle cx="80" cy="27" r="5"/></svg>';
const SHIELD = '<svg viewBox="0 0 100 100"><path d="M50 10 L84 22 C84 52 72 76 50 90 C28 76 16 52 16 22 Z"/><path class="cut" d="M50 22 L50 78 M30 42 L70 42" /></svg>';

function coinHtml(T) {
  let rim = '';
  const layers = 14;
  for (let i = 0; i < layers; i++) rim += '<div class="cf-rim" style="transform: translateZ(' + (-T / 2 + (T * i) / (layers - 1)).toFixed(2) + 'px)"></div>';
  return '<div class="cf-coin">' + rim +
    '<div class="cf-face cf-heads" style="transform: translateZ(' + (T / 2 + 0.5) + 'px)"><div class="cf-emblem">' + CROWN + '</div><span class="cf-word">HEADS</span><div class="cf-sheen"></div></div>' +
    '<div class="cf-face cf-tails" style="transform: rotateX(180deg) translateZ(' + (T / 2 + 0.5) + 'px)"><div class="cf-emblem">' + SHIELD + '</div><span class="cf-word">TAILS</span><div class="cf-sheen"></div></div>' +
    '</div>';
}

// ---------------------------------------------------------------- canvas FX (shards, dust, rings, sparks)
class FX {
  constructor(overlay) {
    this.c = document.createElement('canvas'); this.c.className = 'cf-canvas'; overlay.appendChild(this.c);
    const r = overlay.getBoundingClientRect(); this.w = r.width; this.h = r.height; this.dpr = Math.min(2, devicePixelRatio || 1);
    this.c.width = Math.round(this.w * this.dpr); this.c.height = Math.round(this.h * this.dpr);
    this.ctx = this.c.getContext('2d'); this.ctx.scale(this.dpr, this.dpr);
    this.items = []; this.running = false; this.stats = { shards: 0, peakShards: 0 };
  }
  add(item) { this.items.push(item); if (!this.running) this.loop(); }
  loop() {
    this.running = true; let last = performance.now();
    const step = (now) => {
      const dt = Math.min(0.033, (now - last) / 1000); last = now;
      const ctx = this.ctx; ctx.clearRect(0, 0, this.w, this.h);
      // shadows first, then bodies
      for (const it of this.items) it.shadow?.(ctx);
      for (const it of this.items) { it.update(dt); it.draw(ctx); }
      this.items = this.items.filter((it) => !it.dead);
      this.stats.shards = this.items.filter((i) => i.kind === 'shard').length; this.stats.peakShards = Math.max(this.stats.peakShards, this.stats.shards);
      if (this.items.length && !this.stopped) requestAnimationFrame(step); else this.running = false;
    };
    requestAnimationFrame(step);
  }
  ring(x, y, { color = '255,214,120', max = 160, life = 0.6, width = 6 } = {}) {
    let t = 0; this.add({ update(dt) { t += dt; if (t > life) this.dead = true; }, draw(ctx) { const k = t / life; ctx.beginPath(); ctx.arc(x, y, 8 + max * (1 - Math.pow(1 - k, 3)), 0, Math.PI * 2); ctx.strokeStyle = 'rgba(' + color + ',' + (1 - k) * 0.9 + ')'; ctx.lineWidth = width * (1 - k) + 1; ctx.stroke(); } });
  }
  dust(x, y, n, { spread = 260, colors = ['120,110,98', '150,138,120', '92,84,74', '176,160,132'], life = [0.7, 1.4], size = [3, 9], up = 0 } = {}) {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2, sp = spread * (0.25 + Math.random() * 0.75);
      const p = { x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - up * Math.random(), r: size[0] + Math.random() * (size[1] - size[0]), t: 0, life: life[0] + Math.random() * (life[1] - life[0]), col: colors[i % colors.length] };
      this.add({ update(dt) { p.t += dt; p.x += p.vx * dt; p.y += p.vy * dt; p.vx *= Math.pow(0.08, dt); p.vy *= Math.pow(0.08, dt); p.vy += 30 * dt; p.r += 6 * dt; if (p.t > p.life) this.dead = true; }, draw(ctx) { const k = p.t / p.life; ctx.fillStyle = 'rgba(' + p.col + ',' + (1 - k) * 0.55 + ')'; ctx.beginPath(); ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2); ctx.fill(); } });
    }
  }
  sparks(x, y, n, color = '255,190,90') {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2, sp = 240 + Math.random() * 520; const p = { x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, t: 0, life: 0.25 + Math.random() * 0.35 };
      this.add({ update(dt) { p.t += dt; p.px = p.x; p.py = p.y; p.x += p.vx * dt; p.y += p.vy * dt; p.vx *= Math.pow(0.02, dt); p.vy *= Math.pow(0.02, dt); if (p.t > p.life) this.dead = true; }, draw(ctx) { const k = p.t / p.life; ctx.strokeStyle = 'rgba(' + color + ',' + (1 - k) + ')'; ctx.lineWidth = 2.2 * (1 - k) + 0.4; ctx.beginPath(); ctx.moveTo(p.px ?? p.x, p.py ?? p.y); ctx.lineTo(p.x, p.y); ctx.stroke(); } });
    }
  }
  // Slice the real king PNG into jagged triangles that tumble in pseudo-3D with gravity + bounce.
  shatter(img, cx, cy, D) {
    const G = 6; const cell = D / G; const pts = [];
    for (let j = 0; j <= G; j++) { pts.push([]); for (let i = 0; i <= G; i++) { const edge = i === 0 || j === 0 || i === G || j === G; pts[j].push([i * cell + (edge ? 0 : (Math.random() - 0.5) * cell * 0.8), j * cell + (edge ? 0 : (Math.random() - 0.5) * cell * 0.8)]); } }
    const off = document.createElement('canvas'); off.width = off.height = Math.ceil(D); const octx = off.getContext('2d'); octx.drawImage(img, 0, 0, D, D);
    const alphaAt = (x, y) => { try { return octx.getImageData(Math.max(0, Math.min(D - 1, x)) | 0, Math.max(0, Math.min(D - 1, y)) | 0, 1, 1).data[3]; } catch { return 255; } };
    const tris = [];
    for (let j = 0; j < G; j++) for (let i = 0; i < G; i++) {
      const a = pts[j][i], b = pts[j][i + 1], c = pts[j + 1][i + 1], d = pts[j + 1][i];
      if (Math.random() < 0.5) tris.push([a, b, c], [a, c, d]); else tris.push([a, b, d], [b, c, d]);
    }
    let made = 0;
    for (const t of tris) {
      const gx = (t[0][0] + t[1][0] + t[2][0]) / 3, gy = (t[0][1] + t[1][1] + t[2][1]) / 3;
      const samples = [[gx, gy], ...t.map(([x, y]) => [(x + gx) / 2, (y + gy) / 2])];
      if (samples.every(([x, y]) => alphaAt(x, y) < 40)) continue; // pure transparent: no shard
      made++;
      const local = t.map(([x, y]) => [x - gx, y - gy]);
      const dx = gx - D / 2, dy = gy - D / 2; const dist = Math.hypot(dx, dy) || 1;
      const sp = 160 + Math.random() * 420 + (1 - dist / D) * 160;
      const s = { kind: 'shard', x: cx + dx, y: cy + dy, z: 6, vx: (dx / dist) * sp + (Math.random() - 0.5) * 120, vy: (dy / dist) * sp + (Math.random() - 0.5) * 120, vz: 380 + Math.random() * 520,
        rx: 0, ry: 0, rz: 0, wx: (Math.random() - 0.5) * 22, wy: (Math.random() - 0.5) * 22, wz: (Math.random() - 0.5) * 14, bounces: 0, t: 0, life: 1.7 + Math.random() * 0.6, gx, gy, local };
      this.add({ kind: 'shard',
        update(dt) { s.t += dt; s.vz -= 2100 * dt; s.x += s.vx * dt; s.y += s.vy * dt; s.z += s.vz * dt; s.rx += s.wx * dt; s.ry += s.wy * dt; s.rz += s.wz * dt;
          if (s.z < 0) { s.z = 0; s.vz = -s.vz * 0.32; s.vx *= 0.55; s.vy *= 0.55; s.wx *= 0.5; s.wy *= 0.5; s.wz *= 0.6; s.bounces++; if (s.bounces > 2) s.vz = 0; }
          if (s.t > s.life) this.dead = true; },
        shadow(ctx) { const a = Math.max(0, 0.35 - s.z / 900) * fade(s); ctx.fillStyle = 'rgba(0,0,0,' + a + ')'; ctx.beginPath(); ctx.ellipse(s.x + s.z * 0.12, s.y + s.z * 0.18, 9 + s.z * 0.01, 5, 0, 0, Math.PI * 2); ctx.fill(); },
        draw(ctx) {
          const sc = 1 + s.z / 650, cx2 = Math.cos(s.rx), cy2 = Math.cos(s.ry);
          ctx.save(); ctx.globalAlpha = fade(s); ctx.translate(s.x, s.y - s.z * 0.35); ctx.rotate(s.rz); ctx.scale(sc * (Math.abs(cy2) < 0.08 ? 0.08 * Math.sign(cy2 || 1) : cy2), sc * (Math.abs(cx2) < 0.08 ? 0.08 * Math.sign(cx2 || 1) : cx2));
          ctx.beginPath(); ctx.moveTo(s.local[0][0], s.local[0][1]); ctx.lineTo(s.local[1][0], s.local[1][1]); ctx.lineTo(s.local[2][0], s.local[2][1]); ctx.closePath();
          ctx.save(); ctx.clip(); ctx.drawImage(off, -s.gx, -s.gy);
          const shade = (1 - Math.abs(cx2 * cy2)) * 0.6; if (shade > 0.02) { ctx.fillStyle = 'rgba(20,16,12,' + shade + ')'; ctx.fill(); }
          ctx.restore(); ctx.strokeStyle = 'rgba(255,255,255,' + (0.18 + 0.25 * Math.abs(cx2 * cy2)) + ')'; ctx.lineWidth = 0.8 / sc; ctx.stroke();
          ctx.restore(); } });
    }
    const fade = (s) => Math.max(0, Math.min(1, (s.life - s.t) / 0.45));
    // stone debris chips
    for (let i = 0; i < 40; i++) {
      const a = Math.random() * Math.PI * 2, sp = 120 + Math.random() * 520; const p = { x: cx, y: cy, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, z: 0, vz: 200 + Math.random() * 600, r: 1.5 + Math.random() * 3, t: 0, life: 1 + Math.random() * 0.8, rot: Math.random() * 6 };
      this.add({ update(dt) { p.t += dt; p.vz -= 1900 * dt; p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt; p.rot += 8 * dt; if (p.z < 0) { p.z = 0; p.vz *= -0.3; p.vx *= 0.5; p.vy *= 0.5; } if (p.t > p.life) this.dead = true; },
        draw(ctx) { const k = Math.max(0, (p.life - p.t) / 0.4); ctx.save(); ctx.globalAlpha = Math.min(1, k); ctx.translate(p.x, p.y - p.z * 0.35); ctx.rotate(p.rot); ctx.fillStyle = i % 3 ? '#3a352f' : '#6b6255'; ctx.fillRect(-p.r, -p.r, p.r * 2, p.r * 1.4); ctx.restore(); } });
    }
    this.dust(cx, cy, 70, { spread: 320, life: [0.8, 1.6], size: [4, 12] });
    return made;
  }
}

function crackSvg() {
  let d = '';
  const n = 9;
  for (let i = 0; i < n; i++) {
    let a = (i / n) * Math.PI * 2 + Math.random() * 0.5, r = 0, x = 130, y = 130; d += 'M130 130';
    const len = 70 + Math.random() * 60;
    while (r < len) { r += 10 + Math.random() * 16; a += (Math.random() - 0.5) * 0.7; x = 130 + Math.cos(a) * r; y = 130 + Math.sin(a) * r; d += 'L' + x.toFixed(1) + ' ' + y.toFixed(1); }
    if (Math.random() < 0.6) { const b = a + (Math.random() < 0.5 ? 0.8 : -0.8); d += 'M' + x.toFixed(1) + ' ' + y.toFixed(1) + 'l' + (Math.cos(b) * 22).toFixed(1) + ' ' + (Math.sin(b) * 22).toFixed(1); }
  }
  let ring = 'M'; for (let i = 0; i <= 12; i++) { const a = (i / 12) * Math.PI * 2, r = 26 + Math.random() * 9; ring += (130 + Math.cos(a) * r).toFixed(1) + ' ' + (130 + Math.sin(a) * r).toFixed(1) + (i < 12 ? 'L' : ''); }
  return '<svg viewBox="0 0 260 260"><path d="' + d + '"/><path d="' + ring + '"/></svg>';
}

// ---------------------------------------------------------------- main sequence
// opts: { frame, board, kingSq, kingPiece, attackerFrom, attackerPiece, choose(choice) -> Promise<{coinFlip, game}> }
// returns { promise, abort }  — promise resolves to { coinFlip, game } (null if aborted)
export function coinShowdown(opts) {
  const { frame, board, kingSq, kingPiece, attackerFrom, choose } = opts;
  let aborted = false; let resolveOut;
  const promise = new Promise((r) => (resolveOut = r));
  const ov = document.createElement('div'); ov.className = 'cf-overlay';
  const W = frame.clientWidth, H = frame.clientHeight, sq = W / 8;
  const D = Math.round(sq * 2.3), T = Math.round(D * 0.085);
  const [kc, kr] = board.colRow(kingSq); const kx = kc * sq, ky = kr * sq;
  const homeT = 'translate(' + (kx - (D - sq) / 2) + 'px,' + (ky - (D - sq) / 2) + 'px) scale(' + (sq / D).toFixed(4) + ')';
  const cX = W / 2 - D / 2, cY = H * 0.4 - D / 2;
  const centerT = (s = 1, extra = '') => 'translate(' + cX + 'px,' + cY + 'px) scale(' + s + ')' + extra;
  ov.innerHTML = '<div class="cf-vignette"></div>' +
    '<div class="cf-flyer" style="width:' + D + 'px;height:' + D + 'px;transform:' + homeT + '">' +
      '<div class="cf-shadow"></div><div class="cf-glow"></div>' +
      '<div class="cf-float"><div class="cf-spin">' + coinHtml(T) + '</div></div>' +
      '<img class="cf-king" src="assets/' + kingPiece + '.png" alt="">' +
    '</div>' +
    '<div class="cf-ui" style="top:' + (H * 0.4 + D / 2 + 22) + 'px">' +
      '<div class="cf-title">Call it</div><div class="cf-sub">Win the toss and the king is yours.</div>' +
      '<div class="cf-choices"><button class="cf-btn" data-c="heads"><span class="cf-mini heads">' + CROWN + '</span>Heads</button><button class="cf-btn" data-c="tails"><span class="cf-mini tails">' + SHIELD + '</span>Tails</button></div>' +
    '</div>' +
    '<div class="cf-banner"><b></b><span></span></div>' +
    '<div class="cf-crack" style="left:' + W / 2 + 'px;top:' + (H * 0.4 + 8) + 'px">' + crackSvg() + '</div>';
  frame.appendChild(ov);
  const $ = (s) => ov.querySelector(s);
  const flyer = $('.cf-flyer'), king = $('.cf-king'), coin = $('.cf-coin'), spin = $('.cf-spin'), float = $('.cf-float'), glow = $('.cf-glow'), shadow = $('.cf-shadow'), ui = $('.cf-ui'), banner = $('.cf-banner');
  const kingEl = board.pieces.get(kingSq); const attackerEl = board.pieces.get(attackerFrom);
  if (kingEl) kingEl.style.visibility = 'hidden';
  const img = new Image(); img.src = 'assets/' + kingPiece + '.png';
  const fx = new FX(ov);
  const cleanup = () => { fx.stopped = true; if (kingEl) kingEl.style.visibility = ''; ov.classList.add('cf-out'); setTimeout(() => ov.remove(), 260); };
  const finish = (v) => { if (aborted) return; cleanup(); resolveOut(v); };
  const shake = (cls = 'cf-shake') => { frame.classList.remove(cls); void frame.offsetWidth; frame.classList.add(cls); setTimeout(() => frame.classList.remove(cls), 600); };

  (async () => {
    // 1. Leap & morph: king launches off its square in an arc to centre, spinning up into a coin.
    play('whoosh');
    requestAnimationFrame(() => ov.classList.add('on'));
    const mid = 'translate(' + ((kx + W / 2) / 2 - D / 2) + 'px,' + (Math.min(ky, H * 0.4) - sq * 2.2 - D / 2 + sq / 2) + 'px) scale(' + (sq / D * 1.7).toFixed(3) + ') rotate(-200deg)';
    anim(king, [{ transform: 'rotateY(0deg) scale(1)', opacity: 1 }, { transform: 'rotateY(540deg) scale(.9)', opacity: 1, offset: 0.7 }, { transform: 'rotateY(720deg) scale(.6)', opacity: 0 }], { duration: 760, easing: 'ease-in' });
    // transform-only (opacity would flatten the 3D coin and break backface culling)
    anim(coin, [{ transform: 'rotateY(-90deg) scale(0)' }, { transform: 'rotateY(-90deg) scale(0)', offset: 0.5 }, { transform: 'rotateY(0deg) scale(1)' }], { duration: 820, easing: 'cubic-bezier(.2,.9,.3,1.2)' });
    await anim(flyer, [{ transform: homeT }, { transform: mid, offset: 0.5 }, { transform: centerT(1, ' rotate(-360deg)') }], { duration: 820, easing: 'cubic-bezier(.45,.05,.3,1)' });
    flyer.style.transform = centerT(1); flyer.getAnimations().forEach((a) => a.cancel());
    if (aborted) return;
    play('coinTing');
    ov.classList.add('cf-hover'); ui.classList.add('on');
    // 2. Choice
    let choice;
    if (opts.autoChoice) { $('.cf-title').textContent = 'Bot calls ' + opts.autoChoice; $('.cf-sub').textContent = opts.automatic?'Automatic random call.':'The model chose the coin face.'; ov.querySelectorAll('.cf-btn').forEach(b=>{b.disabled=true;b.classList.toggle('picked',b.dataset.c===opts.autoChoice);}); await wait(850); choice=opts.autoChoice; }
    else choice = await new Promise((res) => ov.querySelectorAll('.cf-btn').forEach((b) => b.onclick = () => res(b.dataset.c)));
    if (aborted) return;
    ov.querySelectorAll('.cf-btn').forEach((b) => { b.disabled = true; b.classList.toggle('picked', b.dataset.c === choice); });
    play('coinFlick');
    ov.classList.remove('cf-hover');
    coin.getAnimations().forEach((a) => a.cancel()); coin.style.transform = 'none';
    const fast = coin.animate([{ transform: 'rotateX(0deg)' }, { transform: 'rotateX(360deg)' }], { duration: 180, iterations: Infinity });
    let out; try { out = await choose(choice); } catch (e) { fast.cancel(); if (!aborted) { cleanup(); resolveOut({ error: e }); } return; }
    if (aborted) return;
    const result = out.coinFlip.result, won = out.coinFlip.won;
    // 3. Flip: high toss, multi-axis tumble, lands on the server's result.
    ui.classList.remove('on'); ui.classList.add('gone');
    fast.cancel();
    const turns = 7 * 360 + (result === 'tails' ? 180 : 0);
    play('coinSpin');
    anim(shadow, [{ transform: 'translate(-50%,0) scale(1)', opacity: 0.55 }, { transform: 'translate(-50%,0) scale(.45)', opacity: 0.2, offset: 0.45 }, { transform: 'translate(-50%,0) scale(1)', opacity: 0.55 }], { duration: 1500, easing: 'ease-in-out' });
    anim(float, [{ transform: 'translateY(0) translateZ(0)' }, { transform: 'translateY(' + (-H * 0.22) + 'px) translateZ(140px)', offset: 0.45, easing: 'cubic-bezier(.3,0,.7,1)' }, { transform: 'translateY(0) translateZ(0)' }], { duration: 1500, easing: 'cubic-bezier(.2,.75,.35,1)' });
    await anim(coin, [{ transform: 'rotateX(0deg) rotateZ(0deg) rotateY(0deg)' }, { transform: 'rotateX(' + turns * 0.62 + 'deg) rotateZ(160deg) rotateY(26deg)', offset: 0.5 }, { transform: 'rotateX(' + (turns - 18) + 'deg) rotateZ(355deg) rotateY(-6deg)', offset: 0.88 }, { transform: 'rotateX(' + turns + 'deg) rotateZ(360deg) rotateY(0deg)' }], { duration: 1500, easing: 'cubic-bezier(.15,.6,.25,1)' });
    if (aborted) return;
    play('coinLand'); shake('cf-nudge');
    anim(float, [{ transform: 'translateY(0)' }, { transform: 'translateY(-10px)' }, { transform: 'translateY(0)' }], { duration: 260, easing: 'ease-out' });
    ov.classList.add(won ? 'cf-won' : 'cf-lost');
    banner.querySelector('b').textContent = result.toUpperCase() + '!';
    banner.querySelector('span').textContent = won ? 'The king is yours.' : (opts.autoChoice ? 'Bot called ' : 'You called ') + choice + '. The king survives.';
    banner.classList.add('on');
    play(won ? 'reveal' : 'doom');
    await wait(900);
    if (aborted) return;
    // coin -> king
    const coinOut = anim(spin, [{ transform: 'scale(1)', opacity: 1 }, { transform: 'scale(.2) rotateY(180deg)', opacity: 0 }], { duration: 300, easing: 'ease-in' });
    king.getAnimations().forEach((a) => a.cancel());
    king.classList.add('back');
    await anim(king, [{ transform: 'scale(.3) rotateY(-180deg)', opacity: 0 }, { transform: 'scale(1.08) rotateY(0deg)', opacity: 1 }], { duration: 380, easing: 'cubic-bezier(.2,1.4,.4,1)' });
    await coinOut; banner.classList.remove('on');
    if (aborted) return;

    if (won) {
      // 4. WIN: king rears up toward the camera, then dives into the board and crumbles.
      play('whoosh');
      await anim(flyer, [{ transform: centerT(1) }, { transform: centerT(1.45, ' translateY(-24px) rotate(-8deg)') }], { duration: 380, easing: 'cubic-bezier(.2,.8,.3,1)' });
      shadow.style.opacity = '0';
      await anim(flyer, [{ transform: centerT(1.45, ' translateY(-24px) rotate(-8deg)') }, { transform: centerT(0.82, ' translateY(16px) rotate(6deg) rotateX(48deg)') }], { duration: 170, easing: 'cubic-bezier(.6,0,1,.6)' });
      if (aborted) return;
      play('slam'); shake();
      const ix = W / 2, iy = H * 0.4 + 8;
      fx.ring(ix, iy, { max: W * 0.45, life: 0.7, width: 9 }); fx.ring(ix, iy, { max: W * 0.28, life: 0.5, color: '255,255,255', width: 4 });
      fx.sparks(ix, iy, 26);
      $('.cf-crack').classList.add('on');
      king.style.visibility = 'hidden'; glow.style.opacity = '0';
      if (!img.complete) await new Promise((r) => { img.onload = r; img.onerror = r; });
      const kingSize = D * 0.82;
      ov.dataset.shards = fx.shatter(img, ix, iy, kingSize);
      setTimeout(() => play('shatter'), 30);
      setTimeout(() => play('victory'), 650);
      await wait(1900);
      finish(out);
    } else {
      // 5. LOSS: king vaults back to its square and crushes the attacker.
      play('leap');
      const apex = 'translate(' + ((kx + W / 2) / 2 - D / 2) + 'px,' + (Math.min(ky, H * 0.4) - sq * 2.4 - D / 2 + sq / 2) + 'px) scale(' + (sq / D * 1.9).toFixed(3) + ') rotate(12deg)';
      shadow.style.opacity = '0';
      await anim(flyer, [{ transform: centerT(1) }, { transform: apex, offset: 0.55, easing: 'cubic-bezier(.3,0,.8,.5)' }, { transform: homeT }], { duration: 620, easing: 'cubic-bezier(.3,.1,.7,1)' });
      if (aborted) return;
      play('counter'); shake();
      const ix = kx + sq / 2, iy = ky + sq / 2;
      fx.ring(ix, iy, { max: sq * 2.2, life: 0.55, color: '255,90,70', width: 7 }); fx.sparks(ix, iy, 22, '255,120,90'); fx.dust(ix, iy, 34, { spread: 200, life: [0.5, 1.1], size: [3, 8] });
      if (attackerEl) {
        attackerEl.style.zIndex = '25';
        const dir = ix < W / 2 ? -1 : 1;
        anim(attackerEl, [{ transform: attackerEl.style.transform, opacity: 1 }, { transform: attackerEl.style.transform + ' translate(' + dir * 160 + '%,-120%) rotate(' + dir * 200 + 'deg) scale(1.1)', opacity: 0.9, offset: 0.45 }, { transform: attackerEl.style.transform + ' translate(' + dir * 320 + '%, 60%) rotate(' + dir * 520 + 'deg) scale(.5)', opacity: 0 }], { duration: 700, easing: 'cubic-bezier(.2,.6,.4,1)' });
      }
      anim(flyer, [{ transform: homeT + ' scaleY(.86) scaleX(1.12)' }, { transform: homeT }], { duration: 220, easing: 'cubic-bezier(.2,1.6,.4,1)' });
      await wait(760);
      finish(out);
    }
  })();

  return {
    promise,
    abort() { if (aborted) return; aborted = true; cleanup(); resolveOut(null); },
    get stats() { return { ...fx.stats, shardsCreated: +ov.dataset.shards || 0 }; },
  };
}
