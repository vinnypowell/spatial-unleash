// "Supernova": the listener in the middle of a tilted stage, at the heart of a star. A beam of light and sparks bursts out to every speaker, as far as that speaker is loud;
// each speaker stands as a pillar of light and the bass sends rings across the floor. Levels come from the surround file itself (20 a second).
const NOVA_ANGLE = { FL: -34, FC: 0, FR: 34, SL: -92, SR: 92, BL: -146, BR: 146 };      // degrees from straight ahead
const NOVA_COLOR = { FL: '#ff3b6b', FC: '#ffd93b', FR: '#3bff8a', SL: '#ff4de1', SR: '#3be8ff', BL: '#9b5cff', BR: '#3b86ff', LFE: '#ff8a1e' };
const NOVA_NAME = { FL: 'FRONT L', FC: 'CENTRE', FR: 'FRONT R', SL: 'SIDE L', SR: 'SIDE R', BL: 'REAR L', BR: 'REAR R' };
function novaState() {                                                  // everything that moves from one frame to the next
  return { lv: {}, was: {}, sparks: [], waves: [], stars: Array.from({ length: 90 }, () => [Math.random(), Math.random(), Math.random()]), t: 0, last: 0, bass: 0 };
}
const nova = novaState();

function novaLevels(snd, time, paused) {
  const n = snd.names.length, pos = time * snd.hz, i0 = Math.max(0, Math.min(snd.frames - 1, Math.floor(pos))), i1 = Math.min(snd.frames - 1, i0 + 1), fr = pos - Math.floor(pos), out = {};
  snd.names.forEach((name, c) => {
    const db = (snd.data[i0 * n + c] * (1 - fr) + snd.data[i1 * n + c] * fr) / 255 * 60 - 60, ref = name === 'LFE' ? snd.refL : snd.ref;
    out[name] = paused ? 0 : Math.min(1.15, Math.pow(Math.max(0, (db - (ref - 30)) / 30), 1.7) * vizSet.gain);
  });
  return out;
}

// src: { st, snd, time, now (ms), paused, clear, lines (timed lyrics), lt (lyric time), title }
function novaDraw(g, W, H, dpr, src) {
  const st = src.st, snd = src.snd, now = src.now, dt = Math.min(0.05, (now - (st.last || now)) / 1000) || 0.016;
  st.last = now; st.t += dt;
  if (src.noStage) {                                                       // the TV with the visualiser switched off: the words alone, in the middle
    g.globalCompositeOperation = 'source-over'; g.fillStyle = '#05060d'; g.fillRect(0, 0, W, H);
    if (src.title) novaTitle(g, W, Math.round(H * 0.085), src.title);
    novaWords(g, W, H, dpr, src.lines || [], src.lt, true);
    return;
  }
  const t = st.t, target = novaLevels(snd, src.time, src.paused), names = snd.names.filter(n => n in NOVA_ANGLE), seven = snd.names.includes('SL');
  const angle = n => ((seven ? NOVA_ANGLE[n] : n === 'BL' ? -118 : n === 'BR' ? 118 : NOVA_ANGLE[n]) + 7 * Math.sin(t * 0.23)) * Math.PI / 180;      // a slow sway of the camera
  const colour = (n, v) => vizSet.color === 'rainbow' ? NOVA_COLOR[n] : vizColor(v, names.indexOf(n), names.length);
  for (const n of [...names, 'LFE']) { const a = st.lv[n] || 0, b = target[n] || 0; st.was[n] = a; st.lv[n] = a + (b - a) * (b > a ? 0.55 : 0.12); }
  // the stage is as large as it can be; with words to show it draws up a little to leave a strip along the bottom for them
  const lines = src.lines || [], words = lines.length > 0;
  const strip = src.title ? Math.round(H * 0.085) : 0;                   // the TV: the track's name has a strip of its own at the top
  const cx = W / 2, cy = H * (words ? (strip ? 0.46 : 0.425) : (strip ? 0.575 : 0.55)), R = Math.min(W * 0.42, H * (words ? (strip ? 0.56 : 0.6) : (strip ? 0.7 : 0.76))), tilt = 0.5;
  const at = (a, r, up = 0) => [cx + Math.sin(a) * r, cy - Math.cos(a) * r * tilt - up];
  const overall = names.reduce((s, n) => s + st.lv[n], 0) / Math.max(1, names.length), bass = st.lv.LFE || 0;

  // the night sky, left a little see-through so that everything that moves leaves a trail
  g.globalCompositeOperation = 'source-over';
  g.fillStyle = src.clear ? '#05060d' : 'rgba(5,6,13,0.5)'; g.fillRect(0, 0, W, H);
  g.globalCompositeOperation = 'lighter';
  for (const [x, y, s] of st.stars) { g.globalAlpha = 0.12 + 0.3 * Math.abs(Math.sin(t * (0.4 + s) + s * 9)) + 0.3 * overall * s; g.fillStyle = '#9fc4ff'; g.fillRect(x * W, y * H, (0.6 + s) * dpr, (0.6 + s) * dpr); }
  g.globalAlpha = 1;

  // the floor, and the rings the bass throws out
  if (bass > 0.45 && bass - st.was.LFE > 0.07 && now - st.bass > 180) { st.bass = now; st.waves.push({ a: null, r: 0.08 * R, life: 1, c: NOVA_COLOR.LFE }); }
  for (let i = 1; i <= 4; i++) { g.strokeStyle = 'rgba(90,120,220,' + (0.07 + 0.1 * bass) + ')'; g.lineWidth = dpr; g.beginPath(); g.ellipse(cx, cy, R * i / 4, R * i / 4 * tilt, 0, 0, 7); g.stroke(); }
  for (let i = 0; i < 24; i++) { const a = i / 24 * Math.PI * 2 + t * 0.05, [x, y] = at(a, R); g.strokeStyle = 'rgba(90,120,220,.07)'; g.beginPath(); g.moveTo(cx, cy); g.lineTo(x, y); g.stroke(); }

  // star beams: a ray of light from the centre to every speaker, reaching further, wider and brighter the louder that speaker is
  const ray = (tx, ty, half, col, alpha) => {                          // a long thin spike, widest near the centre, fading out at its tip
    const dx = tx - cx, dy = ty - cy, len = Math.hypot(dx, dy) || 1, px = -dy / len * half, py = dx / len * half;
    const fade = g.createLinearGradient(cx, cy, tx, ty);
    fade.addColorStop(0, 'rgba(0,0,0,0)'); fade.addColorStop(0.2, col); fade.addColorStop(0.82, col); fade.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = fade; g.globalAlpha = Math.min(1, alpha);
    g.beginPath(); g.moveTo(cx, cy); g.lineTo(cx + dx * 0.14 + px, cy + dy * 0.14 + py); g.lineTo(tx, ty); g.lineTo(cx + dx * 0.14 - px, cy + dy * 0.14 - py); g.closePath(); g.fill();
  };
  const twinkle = (x, y, r, col, alpha) => {                           // a four-pointed glint
    g.globalAlpha = Math.min(1, alpha); g.fillStyle = col; g.beginPath();
    for (let i = 0; i < 8; i++) { const a = i * Math.PI / 4 + t * 0.6, q = i % 2 ? r * 0.14 : r; g.lineTo(x + Math.cos(a) * q, y + Math.sin(a) * q); }
    g.closePath(); g.fill();
  };
  for (const n of names) {
    const v = Math.min(1, st.lv[n]), a = angle(n), col = colour(n, v);
    if (v < 0.02) continue;
    const flick = 1 + 0.05 * Math.sin(t * 23 + a * 5) + 0.03 * Math.sin(t * 41 + a * 9);
    const [tx, ty] = at(a, R * Math.min(1.08, (0.16 + 0.9 * v) * flick));
    ray(tx, ty, (9 + 38 * v) * dpr, col, 0.08 + 0.17 * v);             // the soft glow
    ray(tx, ty, (4 + 14 * v) * dpr, col, 0.28 + 0.45 * v);             // the beam
    ray(cx + (tx - cx) * 0.92, cy + (ty - cy) * 0.92, (0.8 + 2.2 * v) * dpr, '#ffffff', 0.4 * v);      // its white-hot core
    for (const side of [-0.13, 0.13]) { const [sx, sy] = at(a + side + 0.04 * Math.sin(t * 2.3 + side * 40), R * (0.1 + 0.55 * v * v)); ray(sx, sy, 3 * dpr, col, 0.5 * v); }      // splinters beside it
    twinkle(tx, ty, (6 + 30 * v * v) * dpr, '#ffffff', v);
  }
  g.globalAlpha = 1;

  // pillars of light, far ones first
  for (const n of [...names].sort((a, b) => Math.cos(angle(b)) - Math.cos(angle(a)))) {
    const v = st.lv[n], a = angle(n), col = colour(n, v), [x, y] = at(a, R), h = (0.04 + v * 0.34) * H, w = (5 + 13 * v) * dpr;
    const beam = g.createLinearGradient(0, y, 0, y - h);
    beam.addColorStop(0, col); beam.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = beam; g.globalAlpha = 0.35 + 0.6 * Math.min(1, v); g.fillRect(x - w / 2, y - h, w, h); g.fillRect(x - w / 6, y - h * 1.25, w / 3, h * 1.25);
    const r = (9 + 34 * v) * dpr, glow = g.createRadialGradient(x, y, 0, x, y, r);
    glow.addColorStop(0, '#ffffff'); glow.addColorStop(0.22, col); glow.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = glow; g.globalAlpha = 0.45 + 0.55 * Math.min(1, v); g.beginPath(); g.arc(x, y, r, 0, 7); g.fill();
    if (v > 0.55 && v - st.was[n] > 0.11) st.waves.push({ a, r: 6 * dpr, life: 1, c: col });
    for (let k = v * v * 7; k > 0; k--) if (Math.random() < Math.min(1, k)) st.sparks.push({ a: a + (Math.random() - 0.5) * 0.16, p: 0, sp: 0.35 + Math.random() * 0.6 + v * 0.5, lift: (Math.random() * 0.22 + 0.04) * H * v, swirl: (Math.random() - 0.5) * 0.9, c: col, s: (0.8 + Math.random() * 2.2) * dpr });
    g.globalAlpha = 0.55 + 0.45 * Math.min(1, v); g.fillStyle = '#fff'; g.font = 'bold ' + Math.round(Math.max(10, H / dpr * 0.032) * dpr) + 'px system-ui, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText(NOVA_NAME[n], x, y + (Math.cos(a) > 0.5 ? 15 : 22) * dpr);
    g.globalAlpha = 1;
  }

  // shockwaves
  st.waves = st.waves.filter(w => (w.life -= dt * 1.7) > 0).slice(-40);
  for (const w of st.waves) {
    w.r += dt * R * (w.a === null ? 1.3 : 0.55);
    const [x, y] = w.a === null ? [cx, cy] : at(angle(names.find(n => colour(n, 1) === w.c) || names[0]), R);
    g.strokeStyle = w.c; g.globalAlpha = w.life * 0.8; g.lineWidth = (1 + 4 * w.life) * dpr; g.beginPath(); g.ellipse(x, y, w.r, w.r * tilt, 0, 0, 7); g.stroke();
  }
  g.globalAlpha = 1;

  // sparks flying out to the speakers
  st.sparks = st.sparks.filter(p => (p.p += dt * p.sp) < 1).slice(-900);
  for (const p of st.sparks) {
    const where = q => at(p.a + p.swirl * (1 - q) * (1 - q), R * q, Math.sin(q * Math.PI) * p.lift);
    const [x, y] = where(p.p), [ox, oy] = where(Math.max(0, p.p - 0.045));
    g.strokeStyle = p.c; g.globalAlpha = Math.sin(Math.min(1, p.p * 1.6) * Math.PI / 2) * (1 - p.p * 0.5); g.lineWidth = p.s; g.lineCap = 'round'; g.beginPath(); g.moveTo(ox, oy); g.lineTo(x, y); g.stroke();
  }
  g.globalAlpha = 1;

  // the listener: a star at the centre that breathes with the whole mix
  const core = (7 + 17 * overall + 11 * bass) * dpr, star = g.createRadialGradient(cx, cy, 0, cx, cy, core);
  star.addColorStop(0, 'rgba(255,255,255,.6)'); star.addColorStop(0.3, 'rgba(130,180,255,.3)'); star.addColorStop(1, 'rgba(60,60,255,0)');
  g.fillStyle = star; g.beginPath(); g.arc(cx, cy, core, 0, 7); g.fill();
  twinkle(cx, cy, core * 1.3, 'rgba(200,220,255,1)', 0.12 + 0.2 * overall);
  g.globalAlpha = 1;
  g.globalCompositeOperation = 'source-over';
  if (strip) novaTitle(g, W, strip, src.title);
  else {
    g.fillStyle = 'rgba(220,230,255,.75)'; g.textAlign = 'left'; g.textBaseline = 'top'; g.font = 'bold ' + Math.round(13 * dpr) + 'px system-ui, sans-serif';
    g.fillText((seven ? '7.1' : '5.1') + '  SUPERNOVA', 12 * dpr, 10 * dpr);
  }

  if (words) novaWords(g, W, H, dpr, lines, src.lt);
}

// The track's name across the top, on solid ground so that nothing of the display runs through it; a long name is shortened.
function novaTitle(g, W, strip, title) {
  g.globalCompositeOperation = 'source-over'; g.globalAlpha = 1; g.shadowBlur = 0;
  g.fillStyle = '#05060d'; g.fillRect(0, 0, W, strip);
  const fade = g.createLinearGradient(0, strip, 0, strip * 1.45);
  fade.addColorStop(0, '#05060d'); fade.addColorStop(1, 'rgba(5,6,13,0)');
  g.fillStyle = fade; g.fillRect(0, strip, W, strip * 0.45);
  g.fillStyle = '#dfe6ff'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.font = '600 ' + Math.round(strip * 0.42) + 'px system-ui, sans-serif';
  let text = title;
  while (text.length > 4 && g.measureText(text).width > W * 0.9) text = text.slice(0, -2).trimEnd() + '…';
  g.fillText(text, W / 2, strip * 0.55);
}

// The words: four lines on show (the one before, the one being sung, the two to come), rolling smoothly upwards as each new line starts.
function novaWords(g, W, H, dpr, lines, t, alone) {
  let i = -1;
  while (i + 1 < lines.length && lines[i + 1][0] <= t) i++;
  const q = i < 0 ? 1 : Math.min(1, (t - lines[i][0]) / 0.5), pos = i < 0 ? -1 + Math.max(0, 1 - (lines[0][0] - t) / 0.5) : i - 1 + q * q * (3 - 2 * q);      // eased, half a second
  const size = Math.max(H * (alone ? 0.065 : 0.042), 12 * dpr), step = size * 1.38, top = H * 0.765, mid = alone ? H * 0.46 : top + step * 1.35;
  g.globalCompositeOperation = 'source-over';
  if (!alone) {
    const scrim = g.createLinearGradient(0, top - step * 0.2, 0, top + step * 0.35);      // the stage fades away behind the words
    scrim.addColorStop(0, 'rgba(5,6,13,0)'); scrim.addColorStop(1, '#05060d');
    g.fillStyle = scrim; g.fillRect(0, top - step * 0.2, W, step * 0.55); g.fillStyle = '#05060d'; g.fillRect(0, top + step * 0.35 - 1, W, H);
  }
  g.textAlign = 'center'; g.textBaseline = 'middle';
  for (let k = Math.max(0, Math.floor(pos) - 1); k <= Math.min(lines.length - 1, Math.ceil(pos) + 3); k++) {
    const away = k - pos, y = mid + away * step;                                  // 0: the line being sung
    const near = Math.max(0, 1 - Math.abs(away));                                 // how much of "being sung" it has
    let alpha = away < -1 ? Math.max(0, 0.45 * (away + 1.6) / 0.6) : away > 2 ? Math.max(0, 0.3 * (2.7 - away) / 0.7) : 0.45 - 0.08 * Math.max(0, away);
    alpha += (1 - alpha) * near;
    if (alpha <= 0.01) continue;
    const text = lines[k][1] || '♪', font = px => 'bold ' + px + 'px system-ui, sans-serif';
    let px = size * (1 + 0.22 * near);
    g.font = font(px);
    const wide = g.measureText(text).width;
    if (wide > W * 0.92) g.font = font(px * W * 0.92 / wide);
    g.globalAlpha = Math.min(1, alpha); g.fillStyle = near > 0.5 ? '#ffffff' : '#aabef0'; g.shadowColor = '#6aa8ff'; g.shadowBlur = near * 20 * dpr;
    g.fillText(text, W / 2, y);
  }
  g.globalAlpha = 1; g.shadowBlur = 0;
}

// ---- joined on to the display loop ---------------------------------------------------------------------------------------------
const baseDraw = vizDraw;
vizDraw = function () {
  if (vizSet.style !== 'nova') return baseDraw();
  viz.raf = 0;
  const dpr = window.devicePixelRatio || 1, W = Math.round(vizCv.clientWidth * dpr), H = Math.round(vizCv.clientHeight * dpr);
  if (!W || !H || !viz.ctx || !monitor.data) return;
  if (vizCv.width !== W || vizCv.height !== H) { vizCv.width = W; vizCv.height = H; viz.clear = true; }
  if (sl.num !== monitor.serial) surroundLoad(monitor.serial);
  novaDraw(vizG, W, H, dpr, { st: nova, snd: sl, time: surroundTime(), now: performance.now(), paused: mon.paused, clear: viz.clear,
    lines: lyr.on && lyr.data ? lyr.data.lines : null, lt: mon.currentTime - lyr.base - ((lyr.data && lyr.data.offset) || 0) + 0.15 });
  viz.clear = false;
  if (!mon.paused || nova.sparks.length || nova.waves.length) viz.raf = requestAnimationFrame(vizDraw);
};

async function novaBig(on) {                                            // full screen and back
  const box = document.getElementById('viz');
  if (box.classList.contains('big') === on) return;
  box.classList.toggle('big', on); document.body.classList.toggle('big', on); viz.clear = true;
  await window.pywebview.api.full_screen();
  vizSync();
}
