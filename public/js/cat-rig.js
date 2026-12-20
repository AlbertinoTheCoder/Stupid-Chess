// Review coach portrait: one persistent SVG rig. Springs blend between expression poses
// while blinks, breathing, ear flicks, tail, gaze and lip-sync run on top.
const P = { fur:'#f5a653', dark:'#d9792b', white:'#fff4e4', line:'#4a2a1c', ear:'#fbbdb0', nose:'#ee8587',
  iris:'#a9d455', irisDark:'#5e9a32', pupil:'#1c1b26', mouth:'#5a2236', tongue:'#f4909b',
  collar:'#2c9d9a', gold:'#ffd45c', blush:'#ff8a70', tear:'#9fdcff' };

const REST = { tilt:0, hx:0, hy:0, sq:0, earL:0, earR:0, browYL:0, browYR:0, browA:0,
  top:.04, bot:0, slant:0, arc:.35, wide:1, pw:5, ph:8, gx:0, gy:0,
  smile:.25, skew:0, open:0, mw:7.5, blush:.25, whisk:0, tailAmp:.5, tailSpd:1.6, lift:0, pawL:0, pawR:0,
  star:0, sweat:0, anger:0, bang:0, tears:0, think:0, glint:0 };
// Each face lists only what differs from REST. slant/browA > 0 is angry, < 0 is worried.
const FACES = {
  focused:{ tilt:-6, browYL:-3, browYR:1, browA:.15, top:.2, pw:4.2, gx:-2.6, gy:-1.2, smile:.05, mw:6, blush:.15, pawR:1, think:1, tailSpd:1, tailAmp:.35 },
  happy:{ tilt:3, browYL:-2.5, browYR:-2.5, browA:-.15, top:.1, bot:.55, arc:.6, pw:6.4, smile:1, open:.4, mw:9, blush:.9, earL:-5, earR:-5, tailSpd:3.2, tailAmp:.9 },
  star:{ hy:-1.5, browYL:-4.5, browYR:-4.5, browA:-.2, top:0, bot:.15, wide:1.14, pw:7, ph:8.6, smile:1, open:.7, mw:9.5, blush:1, earL:-7, earR:-7, pawL:.55, pawR:.55, star:1, tailSpd:4, tailAmp:1 },
  smug:{ tilt:7, browYL:-4, browYR:1.5, browA:.25, top:.5, bot:.2, slant:.25, arc:.05, pw:4.4, gx:2.6, gy:.6, smile:.75, skew:.45, mw:8, blush:.5, earR:6, tailSpd:.9, tailAmp:1, glint:1 },
  shock:{ hy:-2.5, browYL:-6, browYR:-6, browA:-.35, top:0, wide:1.24, pw:2.2, ph:4.6, smile:-.3, open:.85, mw:4.2, blush:0, earL:16, earR:16, whisk:-10, pawL:.4, pawR:.4, bang:1, lift:1, tailSpd:9, tailAmp:.12 },
  laugh:{ tilt:-4, browYL:-3, browYR:-3, browA:-.3, top:1, bot:1, arc:.95, smile:1, open:1, mw:9.5, blush:.85, earL:8, earR:8, tears:1, tailSpd:5, tailAmp:.8 },
  stern:{ browYL:3, browYR:3, browA:1, top:.34, bot:.12, slant:.85, arc:0, pw:3.6, smile:-.85, mw:6.5, blush:0, earL:20, earR:20, whisk:8, anger:1, tailSpd:6, tailAmp:.3 },
  worried:{ tilt:-4, browYL:-3, browYR:-3, browA:-1, top:.06, bot:.1, slant:-.45, wide:1.06, pw:5.4, gy:1.2, smile:-.6, open:.18, mw:5, blush:.1, earL:24, earR:24, whisk:12, sweat:1, pawL:.25, pawR:.25, tailSpd:1.2, tailAmp:.2 },
};
const KEYS = Object.keys(REST);
const QUICK = new Set(['top','bot','slant','arc','pw','ph','gx','gy','wide']);
const POP = new Set(['star','sweat','anger','bang','tears','think','glint']);

// Fast gestures layered over the springs. t = seconds since the face was set.
const fade = (t, d) => (t < d ? (1 - t / d) ** 2 : 0);
const EMOTE = {
  shock: t => ({ hy:-7*fade(t,.55), hx:Math.sin(t*58)*2*fade(t,.9), sq:-.07*fade(t,.3) }),
  happy: t => ({ hy:Math.sin(t*15)*2.8*fade(t,1.1), tilt:Math.sin(t*7.5)*2*fade(t,1.1) }),
  star: t => ({ hy:-Math.abs(Math.sin(t*8))*7*fade(t,1.6), tilt:Math.sin(t*8)*4*fade(t,1.6), pawL:Math.sin(t*16)*.28*fade(t,1.8), pawR:-Math.sin(t*16)*.28*fade(t,1.8) }),
  laugh: t => { const wave=.5+.5*Math.sin(t*1.9)**2; return { hy:Math.sin(t*20)*1.8*wave, tilt:Math.sin(t*4)*3.2, body:Math.sin(t*20)*.03*wave }; },
  stern: t => ({ hx:Math.sin(t*13)*3.4*fade(t,1.2), tilt:-Math.sin(t*13)*2.6*fade(t,1.2) }),
  worried: t => ({ hx:Math.sin(t*41)*.5, tilt:Math.sin(t*1.3)*1.2 }),
  smug: t => ({ tilt:Math.sin(t*1.1)*1.4, hy:Math.sin(t*1.1+1)*.6 }),
  focused: t => ({ tilt:Math.sin(t*.9)*1.5 }),
};
const FOLLOW = { laugh:0, focused:.35, smug:.5, worried:.4 }; // how much the eyes track the pointer

const clamp = (n, a = 0, b = 1) => (n < a ? a : n > b ? b : n);
const lerp = (a, b, k) => a + (b - a) * k;
const r = n => Math.round(n * 100) / 100;
function star(radius, points, inner) {
  let d = '';
  for (let i = 0; i < points * 2; i++) {
    const a = Math.PI * i / points - Math.PI / 2, q = i % 2 ? radius * inner : radius;
    d += (i ? 'L' : 'M') + r(Math.cos(a) * q) + ' ' + r(Math.sin(a) * q);
  }
  return d + 'Z';
}

const pointer = { x:0, y:0, at:-1e9 };
addEventListener('pointermove', e => { pointer.x=e.clientX; pointer.y=e.clientY; pointer.at=e.timeStamp; }, { passive:true });
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
let uid = 0;

function markup(id) {
  // The right eye is mirrored so +x always points at the nose; side undoes that for gaze and highlights.
  const eye = side => `<g class="eye" data-side="${side}" transform="translate(${60-side*21} 52)${side<0?' scale(-1 1)':''}">
    <g class="brow"><path d="M-8 0Q0 -2.6 8 0" fill="none" stroke="${P.line}" stroke-width="2.8" stroke-linecap="round"/></g>
    <g class="ball"><clipPath id="${id}e${side}"><ellipse rx="11.5" ry="12.5"/></clipPath><clipPath id="${id}g${side}"><path class="gap"/></clipPath>
      <g clip-path="url(#${id}e${side})"><g clip-path="url(#${id}g${side})"><ellipse rx="11.5" ry="12.5" fill="${P.white}"/>
          <g class="iris"><circle r="9.6" fill="${P.irisDark}"/><circle cy="1.2" r="7.8" fill="${P.iris}"/>
            <ellipse class="pupil" fill="${P.pupil}"/><path class="starp" d="${star(6.4,5,.45)}" fill="#fff6c4"/>
            <circle cx="${-3.6*side}" cy="-4.2" r="2.9" fill="#fff"/><circle cx="${3.2*side}" cy="3.8" r="1.4" fill="#fff" opacity=".85"/></g>
          <ellipse rx="11.5" ry="12.5" fill="none" stroke="${P.line}" stroke-width="3.4"/></g>
        <path class="lash" fill="none" stroke="${P.line}" stroke-linecap="round"/>
        <path class="under" fill="none" stroke="${P.line}" stroke-width="1.7"/></g></g></g>`;
  const ear = name => `<g class="${name}"><path d="M19 42L21 8Q22.5 2 28 5.5L52 24Z" fill="${P.fur}"/><path d="M25 33L25.5 14L40 25.5Z" fill="${P.ear}"/></g>`;
  const mirror = inner => `<g transform="translate(120 0) scale(-1 1)">${inner}</g>`;
  const tuft = `<path d="M21 60L8 63L18 68L9 75L25 79Z" fill="${P.fur}"/>`;
  const whiskers = `<g class="whisk"><path d="M30 70L7 64M30 73.5L5 74M31 77L8 84" stroke="#fff" stroke-width="1.3" stroke-linecap="round" opacity=".9"/></g>`;
  const paw = (name, x) => `<g class="${name}"><path d="M${x-10} 176V127Q${x-10} 118 ${x} 118Q${x+10} 118 ${x+10} 127V176Z" fill="${P.fur}"/>
    <path d="M${x-10} 131V127Q${x-10} 118 ${x} 118Q${x+10} 118 ${x+10} 127V131Q${x} 135 ${x-10} 131Z" fill="${P.white}" stroke="${P.dark}" stroke-width="1.3"/>
    <path d="M${x-10} 141h20M${x-10} 150h20" stroke="${P.dark}" stroke-width="3.4"/>
    <path d="M${x-3} 119.5v5M${x+3} 119.5v5" stroke="#d8c9b4" stroke-width="1.3" stroke-linecap="round"/></g>`;
  const stripes = d => `<path d="${d}" fill="none" stroke="${P.dark}" stroke-width="3" stroke-linecap="round"/>`;
  const cheek = stripes('M18.5 47.5q5 .6 8.5 3.4M17.4 55.5q4.6 .2 7.6 2.6'), flank = stripes('M33.5 103q4.5 .6 7 3.6M30.6 113q3.6 .4 5.6 3');
  const sparkle = (cls, size) => `<path class="${cls}" d="${star(size,4,.3)}" fill="${P.gold}"/>`;
  return `<svg viewBox="-6 -12 132 144" aria-hidden="true">
  <path class="tail" fill="none" stroke="${P.fur}" stroke-linecap="round"/>
  <path class="tailband" fill="none" stroke="${P.dark}" pathLength="100" stroke-dasharray="5 11" stroke-dashoffset="-9"/>
  <path class="tailtip" fill="none" stroke="${P.white}" stroke-linecap="round" pathLength="100" stroke-dasharray="15 100" stroke-dashoffset="-85"/>
  <g class="body"><path d="M27 134C25 104 38 87 60 87C82 87 95 104 93 134Z" fill="${P.fur}"/>
    ${flank}${mirror(flank)}
    <path d="M45 134C43 108 51 93 60 93C69 93 77 108 75 134Z" fill="${P.white}"/>
    <ellipse cx="60" cy="92" rx="24" ry="5" fill="${P.dark}" opacity=".55"/>
    <path d="M40 92Q60 105 80 92" fill="none" stroke="${P.collar}" stroke-width="5.5" stroke-linecap="round"/>
    <circle cx="60" cy="103.5" r="5" fill="${P.gold}" stroke="#c98a1b" stroke-width="1.2"/>
    <path d="M58.5 102a1.5 1.5 0 1 0 3 0a1.5 1.5 0 1 0 -3 0M57.6 106.4Q60 102.6 62.4 106.4Z" fill="#a86c12"/></g>
  <g class="head">${ear('earL')}${mirror(ear('earR'))}${tuft}${mirror(tuft)}
    <path class="skull" fill="${P.fur}"/><path class="mask" fill="${P.white}"/>
    <path d="M60 20v9M51 21.5l2 7M69 21.5l-2 7" stroke="${P.dark}" stroke-width="3.2" stroke-linecap="round"/>${cheek}${mirror(cheek)}
    <ellipse class="blush" cx="26" cy="69" rx="7" ry="4" fill="${P.blush}"/><ellipse class="blush" cx="94" cy="69" rx="7" ry="4" fill="${P.blush}"/>
    ${eye(1)}${eye(-1)}
    <path d="M55.6 63.2Q60 61.6 64.4 63.2Q63.8 67 60 69Q56.2 67 55.6 63.2Z" fill="${P.nose}"/>
    <path d="M60 69V72.5" stroke="${P.line}" stroke-width="2" stroke-linecap="round"/>
    <clipPath id="${id}m"><path class="cavc"/></clipPath><path class="cav" fill="${P.mouth}"/>
    <g clip-path="url(#${id}m)"><ellipse class="tongue" fill="${P.tongue}"/><path class="fangs" fill="${P.white}"/></g>
    <path class="lip" fill="none" stroke="${P.line}" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"/>
    ${whiskers}${mirror(whiskers)}
    <path class="fx-sweat" d="M0 -5Q4.2 1 0 4.2Q-4.2 1 0 -5Z" fill="${P.tear}" stroke="#fff" stroke-width=".7"/>
    <path class="fx-anger" d="M-6 -2Q-2 -2 -2 -6M2 -6Q2 -2 6 -2M6 2Q2 2 2 6M-2 6Q-2 2 -6 2" fill="none" stroke="#ff5a4f" stroke-width="2.5" stroke-linecap="round"/>
    <path class="fx-bang" d="M-8 6L-11 -3M0 4V-6M8 6L11 -3" fill="none" stroke="${P.gold}" stroke-width="3.2" stroke-linecap="round"/>
    <circle class="fx-tear" r="2.3" fill="${P.tear}" stroke="#fff" stroke-width=".6"/><circle class="fx-tear" r="2.3" fill="${P.tear}" stroke="#fff" stroke-width=".6"/></g>
  ${paw('pawL',44)}${paw('pawR',76)}
  ${sparkle('fx-glint',6.5)}${sparkle('fx-spark',6)}${sparkle('fx-spark',7)}${sparkle('fx-spark',4.5)}
  <circle class="fx-dot" r="2.2" fill="#fff"/><circle class="fx-dot" r="3.2" fill="#fff"/><circle class="fx-dot" r="4" fill="#fff"/></svg>`;
}
const SPARKS = [[7,26],[113,30],[5,4]], DOTS = [[106,20],[112,10],[119,-1]];

export function createCat(mount) {
  const id = 'cat' + (++uid);
  mount.innerHTML = markup(id);
  const svg = mount.firstElementChild;
  const q = s => svg.querySelector(s), all = s => [...svg.querySelectorAll(s)];
  const set = (node, name, value) => node.setAttribute(name, value);
  const part = Object.fromEntries(['head','body','skull','mask','tail','tailband','tailtip','earL','earR','lip','cav','cavc','tongue','fangs','pawL','pawR',
    'fx-sweat','fx-anger','fx-bang','fx-glint'].map(k => [k, q('.' + k)]));
  const eyes = all('.eye').map(g => ({ side:+g.dataset.side,
    ...Object.fromEntries(['brow','ball','gap','iris','pupil','starp','lash','under'].map(k => [k, g.querySelector('.' + k)])) }));
  const whisk = all('.whisk'), blush = all('.blush'), tears = all('.fx-tear'), sparks = all('.fx-spark'), dots = all('.fx-dot');

  const x = { ...REST }, v = Object.fromEntries(KEYS.map(k => [k, 0]));
  let target = { ...REST }, face = 'focused';
  let t = 0, since = 0, last = 0, frames = 0, running = false, phase = 0;
  let blinkAt = 1, blink = 9, lookAt = 0, flickAt = 2, musing = false;
  let jawIn = 0, jaw = 0, talk = 0, speakUntil = 0, chatterUntil = 0, box = null;
  const look = { x:0, y:0 }, follow = { x:0, y:0 };

  function step(dt) {
    if (t > blinkAt) { blink = 0; blinkAt = t + (Math.random() < .2 ? .3 : 2.2 + Math.random() * 3.6); }
    blink += dt;
    if (t > flickAt) { v[Math.random() < .5 ? 'earL' : 'earR'] += (Math.random() < .5 ? -240 : 240); flickAt = t + 2.5 + Math.random() * 5; }
    if (t > lookAt) {
      if (face === 'worried') { look.x = (Math.random() < .5 ? -2.4 : 2.4); look.y = 0; lookAt = t + .45 + Math.random() * .6; }
      else if (face === 'focused') { musing = !musing; look.x = musing ? 5 : 0; look.y = musing ? -1.6 : 0; lookAt = t + (musing ? 1.1 : 2.4) + Math.random(); }
      else { look.x = (Math.random() - .5) * 1.6; look.y = Math.random() - .5; lookAt = t + .9 + Math.random() * 2.2; }
    }
    // Eyes drift toward a recently moved pointer.
    if (frames % 20 === 0) box = svg.getBoundingClientRect();
    const weight = performance.now() - pointer.at < 3000 ? FOLLOW[face] ?? 1 : 0;
    const dx = pointer.x - (box.left + box.width / 2), dy = pointer.y - (box.top + box.height * .42), dist = Math.hypot(dx, dy) || 1;
    const pull = Math.min(1, dist / 90) * 2.4 * weight / dist;
    follow.x = dx * pull; follow.y = dy * pull;

    for (const k of KEYS) {
      const goal = k === 'gx' ? target.gx + look.x + follow.x : k === 'gy' ? target.gy + look.y + follow.y : target[k];
      const stiff = QUICK.has(k) ? 300 : POP.has(k) ? 220 : 150, damp = QUICK.has(k) ? 26 : 15;
      v[k] += (stiff * (goal - x[k]) - damp * v[k]) * dt;
      x[k] += v[k] * dt;
    }
    const chatting = t < chatterUntil, speaking = chatting || t < speakUntil;
    const level = chatting ? (.5 + .5 * Math.sin(t * 23)) * (.4 + .6 * Math.abs(Math.sin(t * 5.3 + 1))) : speaking ? jawIn : 0;
    jaw += (level - jaw) * Math.min(1, dt * 30);
    talk += ((speaking ? 1 : 0) - talk) * Math.min(1, dt * 8);
    phase += dt * x.tailSpd;
  }

  function draw() {
    const e = EMOTE[face](since), breath = Math.sin(t * 2.1);
    const hx = x.hx + (e.hx || 0), hy = x.hy + (e.hy || 0) - breath * .9 - jaw * 1.1;
    const tilt = x.tilt + (e.tilt || 0) + Math.sin(t * 6.3) * jaw * 1.4, sq = x.sq + (e.sq || 0);
    set(part.head, 'transform', `translate(${r(60+hx)} ${r(88+hy)}) rotate(${r(tilt)}) scale(${r(1+sq)} ${r(1-sq)}) translate(-60 -88)`);
    set(part.body, 'transform', `translate(60 134) scale(${r(1-breath*.004)} ${r(1+breath*.014+(e.body||0))}) translate(-60 -134)`);
    set(part.earL, 'transform', `rotate(${r(-x.earL)} 34 34)`);
    set(part.earR, 'transform', `rotate(${r(-x.earR)} 34 34)`);

    // Eyelids: the eyeball is clipped to the gap between an upper and a lower curve.
    // Both curves become the same line when the eye is shut.
    const shut = blink < .07 ? blink / .07 : blink < .12 ? 1 : Math.max(0, 1 - (blink - .12) / .12);
    const top = clamp(lerp(x.top, 1, shut)), bot = clamp(lerp(x.bot, 1, shut));
    const arc = lerp(x.arc, -.35, shut * (1 - clamp(x.top))), slant = x.slant * 5;
    const yU = lerp(-16, 3, top), yL = lerp(16, 3, bot);
    const upper = `M-15 ${r(yU-slant)}Q0 ${r(yU-arc*10)} 15 ${r(yU+slant)}`;
    const lower = `15 ${r(yL+slant*bot)}Q0 ${r(yL-lerp(4,arc*10,bot))} -15 ${r(yL-slant*bot)}`;
    const gx = clamp(x.gx, -5, 5), gy = clamp(x.gy, -4, 4);
    for (const eye of eyes) {
      const browY = eye.side > 0 ? x.browYL : x.browYR;
      set(eye.brow, 'transform', `translate(0 ${r(-18.5+browY-(x.wide-1)*12)}) rotate(${r(x.browA*22)})`);
      set(eye.ball, 'transform', `scale(${r(x.wide)})`);
      set(eye.iris, 'transform', `translate(${r(gx*eye.side)} ${r(gy)})`);
      set(eye.pupil, 'rx', r(Math.max(1, x.pw))); set(eye.pupil, 'ry', r(Math.max(2, x.ph)));
      set(eye.starp, 'transform', `scale(${r(clamp(x.star,0,1.3))})`);
      set(eye.gap, 'd', `${upper}L${lower}Z`);
      set(eye.lash, 'd', upper); set(eye.lash, 'stroke-width', r(2.6 + .8 * top * bot));
      set(eye.under, 'd', 'M' + lower);
    }

    // Mouth: a cat "w" lip whose corners follow the smile, plus a cavity that opens below it.
    const open = clamp(x.open * (1 - .7 * talk) + jaw * .85, 0, 1.1), mw = x.mw * (1 - .1 * jaw), y0 = 72.5;
    const sL = x.smile + x.skew, sR = x.smile - x.skew;
    const Ly = y0 + 1 - sL * 4, Ry = y0 + 1 - sR * 4;
    const lip = `M${r(60-mw)} ${r(Ly)}Q${r(60-mw*.5)} ${r(y0+2+3.5*clamp(sL*.8+.6))} 60 ${y0}Q${r(60+mw*.5)} ${r(y0+2+3.5*clamp(sR*.8+.6))} ${r(60+mw)} ${r(Ry)}`;
    const floor = Math.max(Ly, Ry, y0 + 3) + open * 10;
    const cavity = `${lip}Q${r(60+mw*.95)} ${r(floor)} 60 ${r(floor)}Q${r(60-mw*.95)} ${r(floor)} ${r(60-mw)} ${r(Ly)}Z`;
    set(part.lip, 'd', lip); set(part.cav, 'd', cavity); set(part.cavc, 'd', cavity);
    set(part.cav, 'opacity', r(clamp(open * 8)));
    set(part.tongue, 'cx', 60); set(part.tongue, 'cy', r(floor - 1.2)); set(part.tongue, 'rx', r(mw * .62)); set(part.tongue, 'ry', r(open * 4.6));
    const fang = y0 + 2.5 + 3.6 * clamp((open - .2) * 2.5);
    set(part.fangs, 'd', `M55.4 ${y0+1}L57 ${r(fang)}L58.6 ${y0+1}ZM61.4 ${y0+1}L63 ${r(fang)}L64.6 ${y0+1}Z`);
    const chin = open * 2.2;
    set(part.skull, 'd', `M60 17C88 17 105 34 104 56C103 ${r(77+chin)} 85 ${r(91+chin)} 60 ${r(91+chin)}C35 ${r(91+chin)} 17 ${r(77+chin)} 16 56C15 34 32 17 60 17Z`);
    set(part.mask, 'd', `M60 38C62 46 63 55 68 60C76 64 85 68 85 76C85 ${r(86+chin)} 73 ${r(91+chin)} 60 ${r(91+chin)}C47 ${r(91+chin)} 35 ${r(86+chin)} 35 76C35 68 44 64 52 60C57 55 58 46 60 38Z`);

    for (const w of whisk) set(w, 'transform', `rotate(${r(-x.whisk-Math.sin(t*19)*jaw*3)} 30 73)`);
    for (const b of blush) set(b, 'opacity', r(clamp(x.blush) * .75));

    const s1 = Math.sin(phase) * x.tailAmp, s2 = Math.sin(phase - .9) * x.tailAmp, lift = x.lift;
    const tail = `M88 128C${r(108+4*s1)} ${r(128-6*lift)} ${r(116+7*s1)} ${r(112-10*lift)} ${r(108+12*s2-6*lift)} ${r(92-12*lift)}`;
    for (const node of [part.tail, part.tailband, part.tailtip]) { set(node, 'd', tail); set(node, 'stroke-width', r(10 + 3.5 * lift)); }

    const pl = x.pawL + (e.pawL || 0), pr = x.pawR + (e.pawR || 0);
    set(part.pawL, 'transform', `translate(${r(7*pl)} ${r(-31*pl)}) rotate(${r(14*pl)} 44 130)`);
    set(part.pawR, 'transform', `translate(${r(-7*pr)} ${r(-31*pr)}) rotate(${r(-14*pr)} 76 130)`);

    const pop = k => r(Math.max(0, x[k]));
    const drip = since * 9 % 14;
    set(part['fx-sweat'], 'transform', `translate(97 ${r(34+drip)}) scale(${pop('sweat')})`);
    set(part['fx-sweat'], 'opacity', r(1 - (drip / 14) ** 3));
    set(part['fx-anger'], 'transform', `translate(86 25) scale(${r(Math.max(0,x.anger)*(1+.12*Math.sin(t*9)))})`);
    set(part['fx-bang'], 'transform', `translate(60 6) scale(${pop('bang')})`);
    set(part['fx-glint'], 'transform', `translate(115 47) rotate(${r(t*30)}) scale(${r(Math.max(0,x.glint)*(.5+.5*Math.abs(Math.sin(t*1.8))))})`);
    tears.forEach((node, i) => set(node, 'transform', `translate(${i ? 96 : 24} ${r(58-Math.abs(Math.sin(t*20+i))*3)}) scale(${pop('tears')})`));
    sparks.forEach((node, i) => set(node, 'transform', `translate(${SPARKS[i]}) rotate(${r(t*50+i*40)}) scale(${r(Math.max(0,x.star)*(.55+.45*Math.sin(t*5+i*2.1)))})`));
    dots.forEach((node, i) => set(node, 'transform', `translate(${DOTS[i]}) scale(${r(Math.max(0,x.think)*(.8+.2*Math.sin(t*3.2-i*.9)))})`));
  }

  function tick(now) {
    if (!running) return;
    const dt = Math.min(.05, Math.max(.001, (now - last) / 1000)); last = now;
    // Stop while the review is closed or showing the overview; the next cue wakes the rig.
    if (++frames % 45 === 0 && !mount.getClientRects().length) { running = false; return; }
    t += dt; since += dt;
    step(dt); draw();
    requestAnimationFrame(tick);
  }
  function wake() {
    if (calm || running) return;
    running = true; last = performance.now(); box = svg.getBoundingClientRect();
    requestAnimationFrame(tick);
  }

  draw();
  return {
    setFace(name) {
      const changed = name !== face;
      face = FACES[name] ? name : 'focused';
      target = { ...REST, ...FACES[face] };
      since = 0; lookAt = 0; look.x = look.y = 0; musing = false;
      blinkAt = t + (face === 'shock' ? 1.8 : .6 + Math.random());
      if (calm) { Object.assign(x, target); since = 9; draw(); return; }
      if (changed) v.hy -= 45;
      wake();
    },
    react() { since = 0; wake(); },                       // replay the face's gesture
    jaw(level) { jawIn = level; speakUntil = t + .25; wake(); }, // call every frame while audio plays
    hush() { jawIn = 0; speakUntil = chatterUntil = 0; },
    chatter(ms) { chatterUntil = t + ms / 1000; wake(); }, // mimed speech when no audio is available
  };
}
