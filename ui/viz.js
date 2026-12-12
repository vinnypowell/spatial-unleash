// The displays of MiniDisc Manager's Visualiser. The part between the markers is its drawing code; the rest is this app's own plumbing.
const I18N = { t: s => s }, popOut = { on: false };
const VIZ_STYLES = [['nova', 'Supernova'], ['surround', 'Surround channels'], ['surround2', 'Surround channels, vertical bars'], ['surround3', 'Surround channels, horizontal bars'], ['off', 'Off']];
const VIZ_COLORS = [['rainbow', 'Rainbow'], ['accent', 'Blue'], ['oled', 'OLED blue'], ['fire', 'Fire'], ['ice', 'Ice'], ['classic', 'Green – red'], ['white', 'White']];
const vizSet = { style: 'surround', color: 'rainbow', gain: 1, peaks: true };
const viz = { ctx: null, aL: null, aR: null, aM: null, ok: true, raf: 0, accent: '#1ea7ff', clear: true, bars: [], peak: [], lv: [0, 0], pk: [0, 0], pkAt: [0, 0] };
const vizCv = document.getElementById('vizCanvas'), vizG = vizCv.getContext('2d');
// ---- from MiniDisc Manager --------------------------------------------------------------------------------------------------
function vizColor(frac, i, n) {
  const k = vizSet.color;
  if (k === 'rainbow') return 'hsl(' + Math.round(300 * i / Math.max(1, n - 1)) + ',85%,58%)';
  if (k === 'fire') return 'hsl(' + Math.round(55 - 55 * frac) + ',95%,' + Math.round(42 + 18 * frac) + '%)';
  if (k === 'ice') return 'hsl(' + Math.round(235 - 55 * frac) + ',85%,' + Math.round(50 + 15 * frac) + '%)';
  if (k === 'classic') return frac > 0.85 ? '#ff4b3e' : frac > 0.62 ? '#ffd23f' : '#3ddc84';
  if (k === 'white') return '#eceff4';
  if (k === 'oled') return '#3fa2ff';                                  // the blue of the MZ-RH1's OLED
  return viz.accent;
}
// The strength (0..1) of band i of n, spaced like pitch (40 Hz to 16 kHz), from the byte spectrum.
const VIZ_HEADROOM = 0.8, VU_REF = -14;                             // loud modern music averages about -13 dB: the displays were pegged, so the bars have 2 dB of headroom and 0 VU is -14 dB (was -18)
function vizBand(i, n) {
  const nyq = viz.ctx.sampleRate / 2, bins = viz.freq.length, f0 = 40 * Math.pow(400, i / n), f1 = 40 * Math.pow(400, (i + 1) / n);
  const a = Math.max(0, Math.floor(f0 / nyq * bins)), b = Math.min(bins - 1, Math.max(a, Math.ceil(f1 / nyq * bins) - 1));
  let s = 0; for (let k = a; k <= b; k++) s += viz.freq[k];
  return Math.min(1, (s / (b - a + 1)) / 255 * vizSet.gain * VIZ_HEADROOM * (1 + 0.6 * i / n));       // the top bands are weaker in music: lift them a little (less than before: loud music peaked too early)
}
function vizLevels() {                                              // each channel as a position 0..1 on a -40 dB .. +3 dB scale, with VU-like movement
  viz.aL.getFloatTimeDomainData(viz.fL); viz.aR.getFloatTimeDomainData(viz.fR);
  const now = performance.now();
  [viz.fL, viz.fR].forEach((a, c) => {
    let s = 0; for (let k = 0; k < a.length; k++) s += a[k] * a[k];
    const db = 20 * Math.log10(Math.sqrt(s / a.length) * vizSet.gain + 1e-9), target = Math.max(0, Math.min(1, (db + 40) / 43));
    viz.lv[c] += (target - viz.lv[c]) * (target > viz.lv[c] ? 0.17 : 0.08);                 // a VU-like attack (slower than before): short peaks no longer slam the meter to the top
    if (viz.lv[c] >= viz.pk[c]) { viz.pk[c] = viz.lv[c]; viz.pkAt[c] = now; } else if (now - viz.pkAt[c] > 1100) viz.pk[c] = Math.max(viz.lv[c], viz.pk[c] - 0.012);
  });
}
function vizMeterScale(g, x0, y0, x1, y1, vertical, w) {            // dB marks along a meter
  g.fillStyle = 'rgba(220,225,235,.65)'; g.font = Math.round(9 * w) + 'px system-ui, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
  [-40, -30, -20, -10, -6, -3, 0].forEach(db => {
    const f = (db + 40) / 43;
    if (vertical) { g.textAlign = 'center'; g.fillText(db, x0, y1 - f * (y1 - y0)); } else g.fillText(db, x0 + f * (x1 - x0), y0);
  });
}
// Vintage VU meters: two analogue-style panels (cream or amber backlit face, VU scale, red zone, lamp, swinging needle).
// 0 VU is taken as -14 dB (VU_REF; loud modern music averages about -13 dB, so the classic -18 pegged the needles); the scale runs -20 to +3 VU.
const VU_MARKS = [[-20, 0], [-10, 0.2], [-7, 0.3], [-5, 0.4], [-3, 0.52], [-2, 0.6], [-1, 0.68], [0, 0.77], [1, 0.86], [2, 0.93], [3, 1]];
function vuPos(vu) {                                                // a VU value to a position 0..1 along the arc (the real scale is not linear)
  if (vu <= -20) return 0; if (vu >= 3) return 1;
  for (let i = 1; i < VU_MARKS.length; i++) if (vu <= VU_MARKS[i][0]) { const [a, pa] = VU_MARKS[i - 1], [b, pb] = VU_MARKS[i]; return pa + (pb - pa) * (vu - a) / (b - a); }
  return 1;
}
function vizVintage(g, W, H, w, amber, round) {
  const gap = 10 * w, pw0 = (W - gap * 3) / 2, ph0 = H - gap * 2;
  g.fillStyle = '#15171c'; g.beginPath(); g.roundRect(0, 0, W, H, 8 * w); g.fill();                    // the dark bezel
  for (let c = 0; c < 2; c++) {
    const d = Math.min(pw0, ph0) * (round ? 0.9 : 1), pw = round ? d : pw0, ph = round ? d : ph0;                            // round: a circular dial centred in its half
    const x0 = gap + c * (pw0 + gap) + (round ? (pw0 - d) / 2 : 0), y0 = gap + (round ? (ph0 - d) / 2 : 0), cx = x0 + pw / 2, cy = y0 + ph * (round ? 0.72 : 1.08);
    const R = ph * (round ? 0.38 : 0.74), th = round ? 0.9 : Math.min(0.95, 0.42 * pw / R), ang = p => -th + 2 * th * p, pt = (p, r) => [cx + Math.sin(ang(p)) * r, cy - Math.cos(ang(p)) * r];
    const ink = amber ? '#2a1606' : '#2b2118', red = amber ? '#c01e12' : '#d8403c';
    if (round) { const rg = g.createLinearGradient(x0, y0, x0 + pw, y0 + ph); rg.addColorStop(0, '#d9dde3'); rg.addColorStop(0.5, '#6c717a'); rg.addColorStop(1, '#c4c8cf');
      g.fillStyle = rg; g.beginPath(); g.arc(cx, y0 + ph / 2, ph / 2, 0, 7); g.fill(); }              // the chrome ring
    const ins = round ? 5 * w : 0;
    g.save(); g.beginPath(); if (round) g.arc(cx, y0 + ph / 2, ph / 2 - ins, 0, 7); else g.roundRect(x0, y0, pw, ph, 5 * w); g.clip();
    const bg = g.createLinearGradient(0, y0, 0, y0 + ph);                                               // the face
    if (amber) { bg.addColorStop(0, '#f5a31c'); bg.addColorStop(1, '#ffc95a'); } else { bg.addColorStop(0, '#e8cf9c'); bg.addColorStop(1, '#f6e8c2'); }
    g.fillStyle = bg; g.fillRect(x0, y0, pw, ph);
    const gl = g.createRadialGradient(cx, y0 + ph, 0, cx, y0 + ph, pw * 0.5); gl.addColorStop(0, 'rgba(255,255,230,.55)'); gl.addColorStop(1, 'rgba(255,255,230,0)');
    g.fillStyle = gl; g.fillRect(x0, y0, pw, ph);                                                       // the lamp glow along the bottom
    g.lineCap = 'butt';
    g.strokeStyle = ink; g.lineWidth = 1.4 * w; g.beginPath(); g.arc(cx, cy, R, -Math.PI / 2 + ang(0), -Math.PI / 2 + ang(0.77)); g.stroke();   // black scale up to 0
    g.strokeStyle = red; g.lineWidth = 5 * w; g.beginPath(); g.arc(cx, cy, R, -Math.PI / 2 + ang(0.77), -Math.PI / 2 + ang(1)); g.stroke();   // red zone
    const fs = Math.max(8, ph * 0.1);
    g.textAlign = 'center'; g.textBaseline = 'middle'; g.font = 'bold ' + fs + 'px system-ui, sans-serif';
    VU_MARKS.forEach(([vu, p]) => {                                                                     // ticks and numbers
      const hot = vu > 0, [a1, b1] = pt(p, R - (hot ? 2 : 0)), [a2, b2] = pt(p, R + 7 * w), [tx, ty] = pt(p, R + 7 * w + fs * 0.75);
      g.strokeStyle = hot ? red : ink; g.lineWidth = 1.3 * w; g.beginPath(); g.moveTo(a1, b1); g.lineTo(a2, b2); g.stroke();
      g.fillStyle = hot ? red : ink; g.fillText(vu > 0 ? String(vu) : vu === -20 ? '20' : String(-vu === 0 ? 0 : -vu), tx, ty);
    });
    for (let v = -20; v < 0; v++) { const p = vuPos(v); if (VU_MARKS.some(m => m[0] === v)) continue; const [a1, b1] = pt(p, R), [a2, b2] = pt(p, R + 3.5 * w); g.strokeStyle = ink; g.lineWidth = w; g.beginPath(); g.moveTo(a1, b1); g.lineTo(a2, b2); g.stroke(); }
    g.fillStyle = ink; g.font = 'bold ' + fs * 1.3 + 'px system-ui, sans-serif'; if (round) { g.textAlign = 'center'; g.fillText('VU', cx, y0 + ph * 0.5); } else { g.textAlign = 'left'; g.fillText('VU', x0 + pw * 0.08, y0 + ph * 0.3); }
    g.font = 'bold ' + fs * 0.8 + 'px system-ui, sans-serif'; g.textAlign = 'center'; g.fillText(c ? 'R' : 'L', cx, y0 + ph * (round ? 0.9 : 0.78));
    const lit = viz.lv[c] * 43 - 40 - VU_REF > 0.5;                                                              // the peak lamp lights above +0.5 VU
    const lx = round ? cx + ph * 0.3 : x0 + pw - 16 * w, ly = round ? y0 + ph * 0.2 : y0 + 16 * w, lg = g.createRadialGradient(lx, ly, 0, lx, ly, 6 * w);
    lg.addColorStop(0, lit ? '#ffb0a0' : '#8a9590'); lg.addColorStop(1, lit ? '#e02a1a' : '#2c3330'); g.fillStyle = lg; g.beginPath(); g.arc(lx, ly, 6 * w, 0, 7); g.fill();
    const p = vuPos(viz.lv[c] * 43 - 40 - VU_REF), [nx, ny] = pt(p, R * 1.1);                                   // the needle (its base is hidden below the face)
    g.strokeStyle = 'rgba(0,0,0,.25)'; g.lineWidth = 2.4 * w; g.beginPath(); g.moveTo(cx + 2 * w, cy); g.lineTo(nx + 2 * w, ny + 1.5 * w); g.stroke();
    g.strokeStyle = '#161616'; g.lineWidth = 1.6 * w; g.beginPath(); g.moveTo(cx, cy); g.lineTo(nx, ny); g.stroke();
    if (round) { g.fillStyle = '#2a2a2a'; g.beginPath(); g.arc(cx, cy, 5 * w, 0, 7); g.fill(); }        // the needle hub
    g.restore();
    if (!round) { g.strokeStyle = 'rgba(255,255,255,.18)'; g.lineWidth = w; g.beginPath(); g.roundRect(x0, y0, pw, ph, 5 * w); g.stroke(); }
  }
}
// The Sony MZ-RH1 displays. Its manual describes an 11-segment level meter and two spectrum analyzers ("Standard" and "Circle") that show six frequencies
// per channel: 100 Hz, 250 Hz, 630 Hz, 1.6 kHz, 4 kHz and 10 kHz, left and right. The manual's pictures (page 41) show Standard as six solid bars per channel
// with a base line, and Circle as six filled dots per channel whose size follows the level; the level meter is drawn here as 11 segments. The Colour option applies.
const RH1_HZ = [100, 250, 630, 1600, 4000, 10000], RH1_LBL = ['100', '250', '630', '1.6k', '4k', '10k'];
viz.rb = [Array(6).fill(0), Array(6).fill(0)]; viz.rp = [Array(6).fill(0), Array(6).fill(0)];
function vizRh1Bands() {                                            // the six bands of each channel, 0..1, falling smoothly, with a peak that holds a moment
  viz.aL.getByteFrequencyData(viz.qL); viz.aR.getByteFrequencyData(viz.qR);
  const nyq = viz.ctx.sampleRate / 2;
  [viz.qL, viz.qR].forEach((q, c) => RH1_HZ.forEach((hz, i) => {
    const lo = i ? Math.sqrt(RH1_HZ[i - 1] * hz) : hz / 1.6, hi = i < 5 ? Math.sqrt(hz * RH1_HZ[i + 1]) : hz * 1.6, bins = q.length;
    const a = Math.max(0, Math.floor(lo / nyq * bins)), b = Math.min(bins - 1, Math.max(a, Math.ceil(hi / nyq * bins) - 1));
    let s = 0; for (let k = a; k <= b; k++) s += q[k];
    const v = Math.min(1, (s / (b - a + 1)) / 255 * vizSet.gain * VIZ_HEADROOM * (1 + 0.5 * i / 5));
    viz.rb[c][i] = Math.max(v, viz.rb[c][i] - 0.04); viz.rp[c][i] = Math.max(viz.rb[c][i], viz.rp[c][i] - 0.012);
  }));
}
function vizRh1(g, W, H, w, style) {
  const oled = vizSet.color === 'oled', hi = oled ? '#d4eaff' : '#fff';                                     // OLED: black panel, blue pixels with a soft glow, paler peak marks
  g.fillStyle = oled ? '#000' : '#0a0c10'; g.beginPath(); g.roundRect(0, 0, W, H, 8 * w); g.fill(); g.strokeStyle = oled ? 'rgba(63,162,255,.25)' : 'rgba(255,255,255,.1)'; g.lineWidth = w; g.stroke();
  if (oled) { g.shadowColor = 'rgba(63,162,255,.75)'; g.shadowBlur = 7 * w; }
  const lbl = (t, x, y, size, a) => { g.fillStyle = (oled ? 'rgba(120,190,255,' : 'rgba(220,225,235,') + (a || 0.8) + ')'; g.font = 'bold ' + Math.round(size * w) + 'px system-ui, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(t, x, y); };
  const mesh = (x, y, mw, mh) => {                                  // an OLED's pixel grid: a fine dark mesh over what is lit (the same on every MZ-RH1 display)
    g.save(); g.shadowBlur = 0; g.fillStyle = 'rgba(0,0,0,.4)'; const px = 2.4 * w;
    for (let gx = x; gx < x + mw; gx += px) g.fillRect(gx, y, 0.7 * w, mh);
    for (let gy = y; gy < y + mh; gy += px) g.fillRect(x, gy, mw, 0.7 * w);
    g.restore();
  };
  const seg = (x, y, sw, sh, on, color) => { g.globalAlpha = on ? 1 : 0.12; g.fillStyle = color; g.fillRect(x, y, sw, sh); g.globalAlpha = 1; };
  if (style === 'rh1meter') {                                       // two rows of 11 segments, left over right
    vizLevels();
    const n = 22, x0 = 34 * w, x1 = W - 16 * w, sw = (x1 - x0) / n, rowH = 11 * w, rgap = 7 * w, tot = rowH * 2 + rgap, y0 = (H - tot - 16 * w) / 2;      // thin rows of narrow segments, like the recorder's small L / R meter
    for (let c = 0; c < 2; c++) {
      const y = y0 + c * (rowH + rgap), lit = Math.round(viz.lv[c] * n), pk = Math.min(n - 1, Math.floor(viz.pk[c] * n));
      for (let s = 0; s < n; s++) seg(x0 + s * sw + 1.2 * w, y, sw - 2.4 * w, rowH, s < lit, vizColor((s + 0.5) / n, s, n));
      if (vizSet.peaks && viz.pk[c] > 0.05 && pk >= lit) seg(x0 + pk * sw + 1.2 * w, y, sw - 2.4 * w, rowH, true, hi);
      lbl(c ? 'R' : 'L', 16 * w, y + rowH / 2, 11);
    }
    mesh(x0, y0 - w, x1 - x0, tot + 2 * w);
    const ty = y0 + tot + 12 * w; lbl('-40', x0 + 10 * w, ty, 8, 0.55); lbl('-10', x0 + sw * 16.5, ty, 8, 0.55); lbl('0 dB', x1 - 12 * w, ty, 8, 0.55);
    return;
  }
  vizRh1Bands();
  const STEPS = 6;                                                  // the recorder's analyzers move in a few steps, not smoothly
  if (style === 'rh1std') {                                         // as in the manual: "L", six solid bars, a base line that runs a little past them, a gap, the same for the right, "R"
    const lblW = 30 * w, gapG = 30 * w, zone = (W - 2 * lblW - 2 * 10 * w - gapG) / 2, cw = zone / 8, top = 18 * w, bot = H - 22 * w, base = 3 * w;
    for (let c = 0; c < 2; c++) {
      const zx = lblW + 10 * w + c * (zone + gapG);
      g.fillStyle = oled ? 'rgba(63,162,255,.7)' : 'rgba(220,225,235,.55)'; g.fillRect(zx, bot, cw * 8, base);
      for (let i = 0; i < 6; i++) {
        const st = Math.round(viz.rb[c][i] * STEPS), pk = Math.round(viz.rp[c][i] * STEPS), x = zx + (i + 1) * cw;
        if (st > 0) { g.fillStyle = vizColor(st / STEPS, i, 6); g.fillRect(x + 0.6 * w, bot - st / STEPS * (bot - top), cw - 1.2 * w, st / STEPS * (bot - top)); }
        if (vizSet.peaks && pk > st) { g.fillStyle = hi; g.fillRect(x + 0.6 * w, bot - pk / STEPS * (bot - top) - 2 * w, cw - 1.2 * w, 2 * w); }
      }
    }
    mesh(lblW + 10 * w, top - 6 * w, W - 2 * lblW - 20 * w, bot - top + 6 * w + base);
    lbl('L', lblW / 2 + 4 * w, bot - 12 * w, 20); lbl('R', W - lblW / 2 - 4 * w, bot - 12 * w, 20);
    return;
  }
  // circle, as in the manual: six filled dots in a row for the left channel and six for the right, each dot as big as its frequency band is loud
  const gapG = 40 * w, zone = (W - 40 * w - gapG) / 2, cell = zone / 6, dMax = Math.min(cell * 0.96, H * 0.8), cy = H / 2;
  for (let c = 0; c < 2; c++) {
    for (let i = 0; i < 6; i++) {
      const st = Math.round(viz.rb[c][i] * (STEPS - 1)), pk = Math.round(viz.rp[c][i] * (STEPS - 1)), cx = 20 * w + c * (zone + gapG) + (i + 0.5) * cell;
      const rad = s => dMax / 2 * (0.2 + 0.8 * s / (STEPS - 1));                                // the smallest dot is always there, the biggest fills the cell
      g.fillStyle = vizColor(st / (STEPS - 1), i, 6); g.beginPath(); g.arc(cx, cy, rad(st), 0, 7); g.fill();
      if (vizSet.peaks && pk > st) { g.strokeStyle = hi; g.lineWidth = 1.5 * w; g.beginPath(); g.arc(cx, cy, rad(pk), 0, 7); g.stroke(); }
    }
  }
  mesh(10 * w, cy - dMax / 2 - 3 * w, W - 20 * w, dMax + 6 * w);
}
// ---- Surround channels ---------------------------------------------------------------------------------------------------------------------
// For a track that has a spatial (HMSA) version and plays on this PC: the room seen from above, a marker for each speaker of the file's layout (5.1, 7.1, 7.1.4 ...) that swells and
// glows with that channel's level, and a dot that shows where the sound as a whole is coming from. The levels (about 20 a second) are measured by the program from the spatial file
// (spatial_levels); the display follows the playing position, so it also works after a seek. Heights are drawn as diamonds on an inner ring.
const SURROUND_POS = {                                                // the room seen from above: [across -1..1, front (-1) to back (1), 1 = a height speaker (drawn inside)]
  FL: [-0.62, -1], FR: [0.62, -1], FC: [0, -1], FLC: [-0.31, -1], FRC: [0.31, -1], SL: [-1, 0.05], SR: [1, 0.05], BL: [-0.62, 1], BR: [0.62, 1], BC: [0, 1],
  TFL: [-0.62, 0, 1], TSL: [-0.4, 0, 1], TBL: [-0.18, 0, 1], TBR: [0.18, 0, 1], TSR: [0.4, 0, 1], TFR: [0.62, 0, 1], TFC: [0, 0, 1], TBC: [0, 0, 1], TC: [0, 0, 1] };
const SURROUND_NAMES = { FL: 'Front L', FR: 'Front R', FC: 'Centre', LFE: 'Bass', BL: 'Rear L', BR: 'Rear R', SL: 'Side L', SR: 'Side R', FLC: 'Front L-C', FRC: 'Front R-C', BC: 'Rear C',
  TFL: 'Top front L', TFR: 'Top front R', TBL: 'Top rear L', TBR: 'Top rear R', TSL: 'Top side L', TSR: 'Top side R', TFC: 'Top front C', TBC: 'Top rear C', TC: 'Top' };
const sl = { num: 0, state: '', names: [], hz: 20, frames: 0, data: null, lv: [], pk: [], pkAt: [], dot: [0, 0], trail: [], tries: 0 };
function surroundTime() { return playingRemote ? remoteNow() : (audio.currentTime || 0); }              // the position of the TV while casting (a plain function so a test can set it)
function surroundTrack() {                                         // the playing track if its channels can be shown: playing here, or on a Google TV in 5.1 mode (the TV plays the same spatial version)
  const t = nowNum && trackMap.get(nowNum);
  if (!t || !t.spatial || netmd) return null;
  if (playingRemote && !castTarget) return null;                   // a recorder's own remote: no position to follow (a room or TV is timed from its reported position)
  return t;
}
async function surroundLoad(num) {
  Object.assign(sl, { num, state: 'loading', names: [], data: null, frames: 0, lv: [], pk: [], pkAt: [], dot: [0, 0], trail: [], tries: 0 });
  for (;;) {
    let r;
    try { r = await api().spatial_levels(num); } catch (e) { r = { error: String(e) }; }
    if (sl.num !== num) return;                                       // another track has started meanwhile
    if (r && r.pending && sl.tries++ < (playingRemote ? 900 : 90)) { await new Promise(ok => setTimeout(ok, 1000)); if (sl.num !== num) return; continue; }
    if (!r || r.error || r.none || !r.data) { sl.state = 'none'; return; }
    const bin = atob(r.data), buf = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) buf[i] = bin.charCodeAt(i);
    const step = Math.max(1, Math.floor(buf.length / 30000)), samp = []; for (let i = 0; i < buf.length; i += step) if (buf[i] > 8) samp.push(buf[i]);
    samp.sort((a, b) => a - b);
    const refB = samp.length ? samp[Math.floor(samp.length * 0.98)] : 200;                 // loud, but not the one stray peak
    let refL = refB;                                                                       // the bass channel is judged against its own loud level: it is band-limited, so it sits far below the full-range channels
    const li = r.names.indexOf('LFE');
    if (li >= 0) { const nn = r.names.length, ls = []; for (let i = li; i < buf.length; i += nn * Math.max(1, Math.floor(buf.length / nn / 8000))) if (buf[i] > 8) ls.push(buf[i]); ls.sort((a, b) => a - b); if (ls.length > 20) refL = ls[Math.floor(ls.length * 0.98)]; }
    Object.assign(sl, { names: r.names, hz: r.hz, frames: r.frames, data: buf, state: 'ready', ref: refB / 255 * 60 - 60, refL: refL / 255 * 60 - 60, lv: r.names.map(() => 0), db: r.names.map(() => -60), pk: r.names.map(() => 0), pkAt: r.names.map(() => 0) });
    return;
  }
}
function drawSurround(g, W, H, dpr, bars) {
  const t = surroundTrack();
  const say = text => { g.fillStyle = 'rgba(200,208,222,.8)'; g.font = Math.round(13 * dpr) + 'px system-ui, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(I18N.t(text), W / 2, H / 2); };
  if (!t) { say('Play a surround track to see its channels'); return; }
  if (sl.num !== t.number) surroundLoad(t.number);
  if (sl.state === 'loading') { say('Reading the channels…'); return; }
  if (sl.state !== 'ready') { say('The channel levels could not be read for this track'); return; }
  const n = sl.names.length, cx = W / 2, cy = H / 2, k = Math.max(0.5, Math.min(W / dpr / 760, H / dpr / 278, 1.25)),
    Rx = W / 2 - 66 * k * dpr, Ry = H / 2 - 5 * k * dpr, Ys = Ry - 72 * k * dpr, R = Math.min(Rx, Ry), rb = 15 * k * dpr, now = performance.now();       // the speakers sit at the middle of the outline; its margins hold the labels
  const pos = surroundTime() * sl.hz, i0 = Math.max(0, Math.min(sl.frames - 1, Math.floor(pos))), i1 = Math.min(sl.frames - 1, i0 + 1), fr = pos - Math.floor(pos);
  g.save(); g.lineCap = 'round';
  // the room: the ring of speakers, the inner ring of heights, a mark for straight ahead
  g.strokeStyle = 'rgba(150,160,180,.22)'; g.lineWidth = 1 * dpr; const box = (hx, hy, rad) => { g.beginPath(); if (g.roundRect) g.roundRect(cx - hx, cy - hy, hx * 2, hy * 2, rad); else g.rect(cx - hx, cy - hy, hx * 2, hy * 2); g.stroke(); };
  g.fillStyle = 'rgba(150,160,180,.5)'; g.beginPath(); g.moveTo(cx, cy - Ry * 0.5 - 7 * k * dpr); g.lineTo(cx - 6 * k * dpr, cy - Ry * 0.5 + 3 * k * dpr); g.lineTo(cx + 6 * k * dpr, cy - Ry * 0.5 + 3 * k * dpr); g.closePath(); g.fill();
  g.fillStyle = 'rgba(200,208,222,.7)'; g.beginPath(); g.arc(cx, cy, 3.5 * dpr, 0, Math.PI * 2); g.fill();      // the listener
  let sx = 0, sy = 0, sp = 0;
  sl.names.forEach((name, c) => {
    const b = sl.data[i0 * n + c] * (1 - fr) + sl.data[i1 * n + c] * fr, db = b / 255 * 60 - 60;
    const SPAN = 30, lin = Math.max(0, Math.min(1.15, (db - ((name === 'LFE' ? sl.refL : sl.ref) - SPAN)) / SPAN));         // 30 dB below this track's own loud level is nothing, that level is full
    const target = Math.min(1, Math.pow(lin, 1.6) * vizSet.gain);                               // the curve pulls quiet channels down and loud ones apart
    sl.lv[c] += (target - sl.lv[c]) * (target > sl.lv[c] ? 0.6 : 0.2);
    sl.db[c] += (db - sl.db[c]) * 0.3;                                              // the figure shown beside the speaker: smoothed a little so it can be read
    sl.dbPk = sl.dbPk || []; sl.dbPkAt = sl.dbPkAt || []; sl.dbPkT = sl.dbPkT || []; sl.dbShow = sl.dbShow || [];
    const dtp = Math.min(0.2, (now - (sl.dbPkT[c] || now)) / 1000); sl.dbPkT[c] = now;
    if (sl.dbPk[c] === undefined || sl.db[c] >= sl.dbPk[c]) { sl.dbPk[c] = sl.db[c]; sl.dbPkAt[c] = now; } else if (now - sl.dbPkAt[c] > 2000) sl.dbPk[c] = Math.max(sl.db[c], sl.dbPk[c] - 8 * dtp);
    sl.dbShow[c] = vizSet.peaks ? sl.dbPk[c] : sl.db[c];                            // Peak marks on: the figure is the held peak (rises at once, stays 2 s, then falls about 8 dB a second), so it stops flickering
    const v = sl.lv[c];
    if (v >= sl.pk[c]) { sl.pk[c] = v; sl.pkAt[c] = now; } else if (now - sl.pkAt[c] > 900) sl.pk[c] = Math.max(v, sl.pk[c] - 0.012);
    if (bars === 'h') return;                                                     // the horizontal version is drawn below, one row per channel
    let x, y, low = name === 'LFE';
    if (low) { x = cx; y = cy + Ys; }                // the bass channel has no direction: it sits at the bottom, between the rear speakers
    else { const p = SURROUND_POS[name] || [0, -1]; x = cx + p[0] * Rx; y = cy + p[1] * Ys; const q = v * v; sx += p[0] * q; sy += p[1] * q; sp += q; }
    const height = !low && !!(SURROUND_POS[name] && SURROUND_POS[name][2]), r = rb * (height ? 1.7 : (sl.names.includes('FLC') ? 1.6 : 2.1)), col = vizColor(v, c, n);      // a fixed-size housing: the level moves inside it
    if (bars) {                                                                  // the second version: a narrow vertical column of segments that fill upward instead of a circle
      const M = 10, half = r * 0.6, hh = r * 2, base = y + r, sh = hh / M, gp = Math.max(1, sh * 0.2);
      for (let i = 0; i < M; i++) {
        const sy0 = base - (i + 1) * sh, fill = Math.max(0, Math.min(1, v * M - i));
        g.fillStyle = 'rgba(18,24,36,.88)'; g.fillRect(x - half, sy0, half * 2, sh - gp);             // the empty segment
        if (fill > 0.02) { g.globalAlpha = 0.55 + 0.45 * fill; g.fillStyle = col; g.shadowColor = col; g.shadowBlur = fill * 10 * dpr; g.fillRect(x - half, sy0, half * 2, sh - gp); g.shadowBlur = 0; g.globalAlpha = 1; }
        g.strokeStyle = 'rgba(150,160,180,.35)'; g.lineWidth = 1 * dpr; g.strokeRect(x - half, sy0, half * 2, sh - gp);
      }
      if (vizSet.peaks && sl.pk[c] > 0.03) { const pi = Math.min(M - 1, Math.floor(sl.pk[c] * M)); g.fillStyle = 'rgba(255,255,255,.95)'; g.fillRect(x - half, base - (pi + 1) * sh - 2 * dpr, half * 2, 2 * dpr); }
    } else {
    const top = low ? y - r * 0.8 : y - r, hgt = low ? r * 1.6 : r * 2, bot = top + hgt;
    const shape = () => {
      g.beginPath();
      if (low) g.rect(x - r, top, r * 2, hgt);
      else if (height) { g.moveTo(x, y - r * 1.12); g.lineTo(x + r * 1.12, y); g.lineTo(x, y + r * 1.12); g.lineTo(x - r * 1.12, y); g.closePath(); }
      else g.arc(x, y, r, 0, Math.PI * 2);
    };
    shape(); g.fillStyle = 'rgba(18,24,36,.88)'; g.fill();                       // the empty housing
    g.save(); shape(); g.clip();
    const lvH = v * (height ? r * 2.24 : hgt), yb = height ? y + r * 1.12 : bot;      // the bar rises from the bottom of the shape
    const gr = g.createLinearGradient(0, yb, 0, yb - (height ? r * 2.24 : hgt)); gr.addColorStop(0, col); gr.addColorStop(1, col);
    g.globalAlpha = 0.55; g.fillStyle = gr; g.fillRect(x - r * 1.2, yb - lvH, r * 2.4, lvH);
    g.globalAlpha = 1; g.fillStyle = col; g.fillRect(x - r * 1.2, yb - lvH, r * 2.4, Math.min(lvH, 4 * dpr));      // a brighter top edge
    g.fillStyle = 'rgba(18,24,36,.38)';                                          // the segments of a level meter
    for (let k = 1; k < 6; k++) g.fillRect(x - r * 1.2, yb - k * (height ? r * 2.24 : hgt) / 6 - 0.5 * dpr, r * 2.4, 1 * dpr);
    if (v > 0.03) { g.fillStyle = 'rgba(255,255,255,.9)'; g.fillRect(x - r * 1.2, yb - lvH - 1 * dpr, r * 2.4, 2 * dpr); }
    if (vizSet.peaks && sl.pk[c] > 0.03) { g.fillStyle = 'rgba(255,255,255,.95)'; g.fillRect(x - r * 1.2, yb - sl.pk[c] * (height ? r * 2.24 : hgt) - 1 * dpr, r * 2.4, 2 * dpr); }      // the peak mark
    g.restore();
    shape(); g.strokeStyle = col; g.globalAlpha = 0.5 + 0.5 * Math.min(1, v * 1.5); g.lineWidth = 2 * dpr; g.shadowColor = col; g.shadowBlur = v * 16 * dpr; g.stroke(); g.shadowBlur = 0; g.globalAlpha = 1;
    }
    g.textAlign = 'left'; g.textBaseline = 'middle'; g.lineJoin = 'round';
    const lab = height ? name : (SURROUND_NAMES[name] || name), up = height ? /^TF/.test(name) : (!low && (SURROUND_POS[name] || [0, 0])[1] < -0.2);
    const nm = I18N.t(lab), silent = sl.dbShow[c] < -57, dbt = silent ? '\u2212\u221e dB' : Math.round(sl.dbShow[c]).toString().replace('-', '\u2212') + ' dB';          // e.g. "-23 dB", or minus infinity for silence
    const f1 = Math.round(13 * k * dpr) + 'px system-ui, sans-serif', f2 = 'bold ' + Math.round(17 * k * dpr) + 'px system-ui, sans-serif', gap = 8 * k * dpr;
    g.font = f1; const w1 = g.measureText(nm).width; g.font = f2; const w2 = g.measureText(dbt).width;
    const pp = SURROUND_POS[name] || [0, 0], inward = false, rr = height ? r * 1.12 : r;
    const ly = inward ? y : y + (up ? -(rr + 13 * k * dpr) : (rr + 13 * k * dpr));
    const lx = inward ? (pp[0] < 0 ? x + rr + 9 * k * dpr : x - rr - 9 * k * dpr - (w1 + gap + w2)) : x - (w1 + gap + w2) / 2;
    g.strokeStyle = 'rgba(14,19,30,.92)'; g.lineWidth = 2.5 * k * dpr;                    // a dark outline behind the text keeps it legible
    g.font = f1; g.strokeText(nm, lx, ly); g.fillStyle = 'rgba(220,226,238,.92)'; g.fillText(nm, lx, ly);
    g.font = f2; g.strokeText(dbt, lx + w1 + gap, ly); g.fillStyle = silent ? 'rgba(220,226,238,.5)' : '#ffffff'; g.fillText(dbt, lx + w1 + gap, ly);
  });
  g.fillStyle = 'rgba(160,170,190,.6)'; g.font = Math.round(11.5 * k * dpr) + 'px system-ui, sans-serif'; g.textAlign = 'left'; g.textBaseline = 'top'; g.fillText(I18N.t('dB (0 dB = full scale)'), 8 * dpr, 6 * dpr); g.textBaseline = 'middle';
  if (bars === 'h') {                                                              // the third version: one horizontal bar per channel with a small gap (about 1 mm) between them
    const top = 24 * dpr, gap = 3.8 * dpr, rh = Math.min(34 * dpr, (H - top - 6 * dpr - (n - 1) * gap) / n), y0 = top + Math.max(0, (H - top - 6 * dpr - n * rh - (n - 1) * gap) / 2);
    const labW = 120 * dpr, dbW = 84 * dpr, bx = 10 * dpr + labW, bw = Math.max(20 * dpr, W - bx - dbW - 10 * dpr);
    sl.names.forEach((name, c) => {
      const v = sl.lv[c], y = y0 + c * (rh + gap), col = vizColor(v, c, n), silent = sl.dbShow[c] < -57;
      const nm = I18N.t(name === 'LFE' ? (SURROUND_NAMES[name] || name) : (SURROUND_POS[name] && SURROUND_POS[name][2] ? name : (SURROUND_NAMES[name] || name)));
      g.fillStyle = 'rgba(18,24,36,.88)'; g.fillRect(bx, y, bw, rh);                  // the empty track
      if (v > 0.005) {
        g.globalAlpha = 0.55; g.fillStyle = col; g.fillRect(bx, y, bw * v, rh); g.globalAlpha = 1;
        g.fillStyle = col; g.shadowColor = col; g.shadowBlur = v * 10 * dpr; g.fillRect(bx + bw * v - 3 * dpr, y, 3 * dpr, rh); g.shadowBlur = 0;      // a brighter leading edge
      }
      g.fillStyle = 'rgba(18,24,36,.38)'; for (let s = 1; s < 10; s++) g.fillRect(bx + bw * s / 10 - 0.5 * dpr, y, 1 * dpr, rh);      // the segments of a level meter
      if (vizSet.peaks && sl.pk[c] > 0.03) { g.fillStyle = 'rgba(255,255,255,.95)'; g.fillRect(bx + bw * sl.pk[c] - 1 * dpr, y, 2 * dpr, rh); }
      g.strokeStyle = 'rgba(150,160,180,.35)'; g.lineWidth = 1 * dpr; g.strokeRect(bx, y, bw, rh);
      g.textBaseline = 'middle'; g.lineJoin = 'round'; g.strokeStyle = 'rgba(14,19,30,.92)'; g.lineWidth = 2.5 * dpr;
      g.textAlign = 'right'; g.font = Math.round(Math.min(14 * dpr, rh * 0.6)) + 'px system-ui, sans-serif';
      g.strokeText(nm, bx - 8 * dpr, y + rh / 2); g.fillStyle = 'rgba(220,226,238,.92)'; g.fillText(nm, bx - 8 * dpr, y + rh / 2);
      const dbt = silent ? '−∞ dB' : Math.round(sl.dbShow[c]).toString().replace('-', '−') + ' dB';
      g.textAlign = 'left'; g.font = 'bold ' + Math.round(Math.min(17 * dpr, rh * 0.72)) + 'px system-ui, sans-serif';
      g.strokeText(dbt, bx + bw + 8 * dpr, y + rh / 2); g.fillStyle = silent ? 'rgba(220,226,238,.5)' : '#ffffff'; g.fillText(dbt, bx + bw + 8 * dpr, y + rh / 2);
    });
    g.restore(); return;
  }
  // where the sound as a whole is coming from: the pull of every speaker by its power, smoothed, with a short trail
  const tx = sp > 0.0004 ? sx / sp * 0.85 : 0, ty = sp > 0.0004 ? sy / sp * 0.85 : 0;
  const dtS = Math.min(0.1, (now - (sl.tPrev || now)) / 1000); sl.tPrev = now; const al = 1 - Math.exp(-dtS / 0.5);      // heavy smoothing (about half a second), the same at any frame rate
  sl.dot[0] += (tx - sl.dot[0]) * al; sl.dot[1] += (ty - sl.dot[1]) * al;
  sl.trail.push([sl.dot[0], sl.dot[1]]); if (sl.trail.length > 30) sl.trail.shift();
  sl.trail.forEach((p, k) => { g.fillStyle = 'rgba(255,255,255,' + (0.04 + 0.16 * k / sl.trail.length) + ')'; g.beginPath(); g.arc(cx + p[0] * Rx, cy + p[1] * Ys, 4.5 * dpr, 0, Math.PI * 2); g.fill(); });
  g.strokeStyle = 'rgba(255,255,255,.6)'; g.lineWidth = 2 * dpr; g.fillStyle = 'rgba(255,255,255,.13)'; g.beginPath(); g.arc(cx + sl.dot[0] * Rx, cy + sl.dot[1] * Ys, 12 * k * dpr, 0, Math.PI * 2); g.fill(); g.stroke();      // a larger, see-through ring so the speaker underneath still shows
  {                                                                                // a small caption that says what the floating dot is
    const dx = cx + sl.dot[0] * Rx, dy = cy + sl.dot[1] * Ys, cap = I18N.t('Sound centre');
    g.font = Math.round(11.5 * k * dpr) + 'px system-ui, sans-serif'; g.textBaseline = 'middle';
    const cw = g.measureText(cap).width, left = dx + 14 * dpr + cw > W - 4 * dpr, tx0 = left ? dx - 14 * dpr - cw : dx + 14 * dpr;     // flips to the left near the right edge
    g.textAlign = 'left'; g.lineJoin = 'round'; g.strokeStyle = 'rgba(14,19,30,.92)'; g.lineWidth = 2.5 * k * dpr; g.strokeText(cap, tx0, dy);
    g.fillStyle = 'rgba(255,255,255,.9)'; g.fillText(cap, tx0, dy);
  }
  g.restore();
}
function vizDraw() {
  viz.raf = 0;
  const dpr = popOut.on ? popOut.dpr : (window.devicePixelRatio || 1), W = popOut.on && popOut.pw ? popOut.pw : Math.round(vizCv.clientWidth * dpr), H = popOut.on && popOut.ph ? popOut.ph : Math.round(vizCv.clientHeight * dpr);          // in the pop-out: exactly the pixels of its canvas, so nothing is stretched (stretching makes text soft)
  if (!W || !H || !viz.ctx || vizSet.style === 'off') return;
  if (vizCv.width !== W || vizCv.height !== H) { vizCv.width = W; vizCv.height = H; viz.clear = true; }
  const g = vizG, style = vizSet.style;
  viz.accent = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() || '#7aa2ff';
  if (style !== 'fall' || viz.clear) { g.clearRect(0, 0, W, H); viz.clear = false; }
  g.lineCap = 'round'; g.lineJoin = 'round';
  viz.aM.getByteFrequencyData(viz.freq);
  if (style === 'bars' || style === 'mirror') {
    const N = Math.max(16, Math.min(64, Math.floor(W / (9 * dpr)))), bw = W / N, mid = style === 'mirror';
    for (let i = 0; i < N; i++) {
      const v = vizBand(i, N);
      viz.bars[i] = Math.max(v, (viz.bars[i] || 0) - 0.035); viz.peak[i] = Math.max(viz.bars[i], (viz.peak[i] || 0) - 0.01);
      const hh = viz.bars[i] * (mid ? H / 2 - 4 : H - 6), x = i * bw + bw * 0.12, w = bw * 0.76;
      g.fillStyle = vizColor(viz.bars[i], i, N);
      if (mid) { g.fillRect(x, H / 2 - hh, w, hh * 2 || 1); } else g.fillRect(x, H - hh, w, hh || 1);
      if (vizSet.peaks) { const ph = viz.peak[i] * (mid ? H / 2 - 4 : H - 6); g.fillStyle = 'rgba(255,255,255,.85)'; if (mid) { g.fillRect(x, H / 2 - ph - 2 * dpr, w, 2 * dpr); g.fillRect(x, H / 2 + ph, w, 2 * dpr); } else g.fillRect(x, H - ph - 3 * dpr, w, 2 * dpr); }
    }
  } else if (style === 'surround' || style === 'surround2' || style === 'surround3') {
    drawSurround(g, W, H, dpr, style === 'surround3' ? 'h' : style === 'surround2');
  } else if (style === 'scope') {
    viz.aL.getByteTimeDomainData(viz.wL); viz.aR.getByteTimeDomainData(viz.wR);
    [[viz.wL, 0.0, 'L'], [viz.wR, 0.55, 'R']].forEach(([a, shade], c) => {
      g.beginPath();
      for (let k = 0; k < a.length; k++) {
        const x = k / (a.length - 1) * W, y = H / 2 - ((a[k] - 128) / 128) * vizSet.gain * H * 0.46;
        k ? g.lineTo(x, Math.max(2, Math.min(H - 2, y))) : g.moveTo(x, y);
      }
      g.strokeStyle = c ? vizColor(0.35, 6, 10) : vizColor(0.8, 1, 10); g.globalAlpha = c ? 0.85 : 1; g.lineWidth = 2 * dpr; g.stroke(); g.globalAlpha = 1;
    });
  } else if (style === 'radial') {
    const N = 72, cx = W / 2, cy = H / 2, r0 = Math.min(W, H) * 0.2, rm = Math.min(W, H) * 0.46 - r0;
    g.lineWidth = Math.max(2, 2.4 * dpr);
    for (let i = 0; i < N; i++) {
      const v = vizBand(i < N / 2 ? i * 2 : (N - 1 - i) * 2, N), a = i / N * Math.PI * 2 - Math.PI / 2;     // mirrored left and right, so it looks balanced
      viz.bars[i] = Math.max(v, (viz.bars[i] || 0) - 0.035);
      const len = 2 + viz.bars[i] * rm;
      g.strokeStyle = vizColor(viz.bars[i], i, N); g.beginPath();
      g.moveTo(cx + Math.cos(a) * r0, cy + Math.sin(a) * r0); g.lineTo(cx + Math.cos(a) * (r0 + len), cy + Math.sin(a) * (r0 + len)); g.stroke();
    }
  } else if (style === 'fall') {
    const step = Math.max(2, Math.round(2 * dpr)), N = 48;
    g.globalCompositeOperation = 'copy'; g.drawImage(vizCv, -step, 0); g.globalCompositeOperation = 'source-over';
    g.fillStyle = 'rgba(0,0,0,.30)'; g.fillRect(W - step, 0, step, H);
    for (let i = 0; i < N; i++) {
      const v = vizBand(i, N); g.globalAlpha = Math.min(1, v * 1.5);
      g.fillStyle = vizColor(v, i, N); g.fillRect(W - step, H - (i + 1) * H / N, step, H / N + 1);
    }
    g.globalAlpha = 1;
  } else if (/^rh1/.test(style)) {
    vizRh1(g, W, H, dpr, style); g.shadowBlur = 0;
  } else {                                                           // the VU meters
    vizLevels(); const w = dpr;
    if (/^[vr](cream|amber)$/.test(style)) {
      vizVintage(g, W, H, w, /amber/.test(style), style[0] === 'r');
    } else if (style === 'needle') {
      for (let c = 0; c < 2; c++) {
        const hw = W / 2, cx = hw * c + hw / 2, cy = H * 0.94, r = Math.min(hw * 0.46, H * 0.84);
        const ang = f => Math.PI * (0.8 - 0.6 * f), pt = (f, rr) => [cx + Math.cos(ang(f)) * rr, cy - Math.sin(ang(f)) * rr];
        g.lineWidth = 6 * w; g.strokeStyle = 'rgba(255,255,255,.14)'; g.beginPath(); g.arc(cx, cy, r, -ang(0), -ang(1)); g.stroke();       // the dial arc
        g.strokeStyle = '#ff4b3e'; g.beginPath(); g.arc(cx, cy, r, -ang((0 + 40) / 43), -ang(1)); g.stroke();                          // the red zone: above -6 dB
        g.strokeStyle = 'rgba(255,255,255,.14)'; g.beginPath(); g.arc(cx, cy, r, -ang(0), -ang(34 / 43)); g.stroke();
        g.fillStyle = 'rgba(220,225,235,.7)'; g.font = Math.round(9 * w) + 'px system-ui, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
        [-40, -30, -20, -10, -6, -3, 0].forEach(db => { const f = (db + 40) / 43, [x, y] = pt(f, r + 11 * w); g.fillText(db, x, y); const [a1, b1] = pt(f, r - 6 * w), [a2, b2] = pt(f, r + 2 * w); g.lineWidth = w; g.strokeStyle = 'rgba(220,225,235,.5)'; g.beginPath(); g.moveTo(a1, b1); g.lineTo(a2, b2); g.stroke(); });
        g.font = 'bold ' + Math.round(13 * w) + 'px system-ui, sans-serif'; g.fillText(c ? 'R' : 'L', cx, cy - r * 0.32);
        const f = viz.lv[c], [nx, ny] = pt(f, r - 3 * w);
        g.strokeStyle = vizSet.color === 'classic' ? '#ffd23f' : vizColor(0.9, 3, 6); g.lineWidth = 2.4 * w; g.beginPath(); g.moveTo(cx, cy); g.lineTo(nx, ny); g.stroke();
        g.fillStyle = 'rgba(255,255,255,.85)'; g.beginPath(); g.arc(cx, cy, 5 * w, 0, 7); g.fill();
        if (vizSet.peaks) { const [px, py] = pt(viz.pk[c], r + 2 * w); g.fillStyle = '#fff'; g.beginPath(); g.arc(px, py, 2.6 * w, 0, 7); g.fill(); }
      }
    } else if (style === 'led') {
      const seg = 26, colW = Math.min(W * 0.2, 90 * w), cxs = [W / 2 - colW * 0.9 - 14 * w, W / 2 + colW * 0.9 + 14 * w], top = 12 * w, bot = H - 12 * w, sh = (bot - top) / seg;
      vizMeterScale(g, W / 2, top, W / 2, bot, true, w);
      for (let c = 0; c < 2; c++) {
        for (let s = 0; s < seg; s++) {
          const f = (s + 0.5) / seg, on = viz.lv[c] * seg > s;
          g.globalAlpha = on ? 1 : 0.13; g.fillStyle = vizColor(f, s, seg);
          g.fillRect(cxs[c] - colW / 2, bot - (s + 1) * sh + 1.5 * w, colW, sh - 3 * w);
        }
        g.globalAlpha = 1;
        if (vizSet.peaks) { const s = Math.min(seg - 1, Math.floor(viz.pk[c] * seg)); g.fillStyle = '#fff'; g.fillRect(cxs[c] - colW / 2, bot - (s + 1) * sh + 1.5 * w, colW, 2.5 * w); }
        g.fillStyle = 'rgba(220,225,235,.8)'; g.font = 'bold ' + Math.round(12 * w) + 'px system-ui, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(c ? 'R' : 'L', cxs[c], H - 4 * w);
      }
    } else {                                                         // hbars
      const x0 = 26 * w, x1 = W - 14 * w, bh = (H - 52 * w) / 2;
      for (let c = 0; c < 2; c++) {
        const y = 10 * w + c * (bh + 10 * w);
        g.fillStyle = 'rgba(255,255,255,.08)'; g.fillRect(x0, y, x1 - x0, bh);
        const n = 48; for (let s = 0; s < n; s++) { const f = (s + 0.5) / n; if (viz.lv[c] * n <= s) break; g.fillStyle = vizColor(f, s, n); g.fillRect(x0 + s * (x1 - x0) / n, y, (x1 - x0) / n + 0.5, bh); }
        if (vizSet.peaks) { g.fillStyle = '#fff'; g.fillRect(x0 + viz.pk[c] * (x1 - x0) - 1.5 * w, y, 3 * w, bh); }
        g.fillStyle = 'rgba(220,225,235,.85)'; g.font = 'bold ' + Math.round(12 * w) + 'px system-ui, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(c ? 'R' : 'L', 12 * w, y + bh / 2);
      }
      vizMeterScale(g, x0, H - 14 * w, x1, H - 14 * w, false, w);
    }
  }
  // Keep going while the music plays; after a pause the display settles for a moment, then rests.
  const still = viz.lv[0] + viz.lv[1] > 0.01 || viz.bars.some(b => b > 0.01) || viz.rb.some(r => r.some(b => b > 0.01));
  if (popOut.on) popFrame();
  if (vizPlaying() || still) viz.raf = popOut.on && document.hidden ? setTimeout(vizDraw, 33) : requestAnimationFrame(vizDraw);          // a hidden or minimised main window gets no screen refresh, but the pop-out still needs pictures
}
// ---- end of the copied code ----------------------------------------------------------------------------------------------------
// The monitor: a stereo copy of the playing track. On "This PC" it is what you hear; while a TV or Sonos room plays it runs silently and only feeds the displays.
const mon = new Audio(); mon.crossOrigin = 'anonymous'; mon.preload = 'auto';
const monitor = { serial: 0, data: null, out: null };
let showViz = true;                                                     // Settings
function surroundTime() { return mon.currentTime || 0; }
function surroundTrack() { return monitor.data ? { number: monitor.serial } : null; }
function soundOf(d) {                                                    // the channel levels of a track, ready to draw from
  const bin = atob(d.data), buf = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) buf[i] = bin.charCodeAt(i);
  const loud = (list, other) => { list.sort((a, b) => a - b); return list.length > 20 ? list[Math.floor(list.length * 0.98)] : other; };
  const n = d.names.length, li = d.names.indexOf('LFE'), all = [], low = [];
  for (let i = 0; i < buf.length; i += Math.max(1, Math.floor(buf.length / 30000))) if (buf[i] > 8) all.push(buf[i]);
  if (li >= 0) for (let i = li; i < buf.length; i += n) if (buf[i] > 8) low.push(buf[i]);
  const ref = loud(all, 200);
  return { names: d.names, hz: d.hz, frames: d.frames, data: buf, ref: ref / 255 * 60 - 60, refL: loud(low, ref) / 255 * 60 - 60 };
}
function surroundLoad(num) {
  const d = monitor.data;
  Object.assign(sl, soundOf(d), { num, state: 'ready', lv: d.names.map(() => 0), db: d.names.map(() => -60), pk: d.names.map(() => 0), pkAt: d.names.map(() => 0), dbPk: [], dbPkAt: [], dbPkT: [], dbShow: [], dot: [0, 0], trail: [] });
}
const vizPlaying = () => !!monitor.data && !mon.paused;
function vizInit() {
  if (viz.ctx || !viz.ok) return;
  try {
    const ctx = new AudioContext(), src = ctx.createMediaElementSource(mon), up = ctx.createGain(), sp = ctx.createChannelSplitter(2), out = ctx.createGain();
    up.channelCount = 2; up.channelCountMode = 'explicit'; up.channelInterpretation = 'speakers';
    const aL = ctx.createAnalyser(), aR = ctx.createAnalyser(), aM = ctx.createAnalyser();
    aL.fftSize = aR.fftSize = 1024; aM.fftSize = 2048; aM.smoothingTimeConstant = 0.7; aM.minDecibels = -85; aM.maxDecibels = -12;
    aL.smoothingTimeConstant = aR.smoothingTimeConstant = 0.6; aL.minDecibels = aR.minDecibels = -85; aL.maxDecibels = aR.maxDecibels = -12;
    src.connect(up); up.connect(sp); up.connect(aM); sp.connect(aL, 0); sp.connect(aR, 1);
    out.gain.value = 0; src.connect(out); out.connect(ctx.destination);
    monitor.out = out;
    Object.assign(viz, { ctx, aL, aR, aM, fL: new Float32Array(1024), fR: new Float32Array(1024), freq: new Uint8Array(aM.frequencyBinCount), wL: new Uint8Array(1024), wR: new Uint8Array(1024), qL: new Uint8Array(aL.frequencyBinCount), qR: new Uint8Array(aR.frequencyBinCount) });
  } catch (e) { viz.ok = false; console.log('visualiser unavailable: ' + e); }
}
function vizSync() {
  const live = showViz && !!monitor.data, off = vizSet.style === 'off';
  document.getElementById('viz').hidden = !live;
  document.body.classList.toggle('playing', live);
  vizCv.classList.toggle('tall', /^(r(cream|amber)|surround[23]?)$/.test(vizSet.style)); vizCv.classList.toggle('nova', vizSet.style === 'nova');
  vizCv.style.display = off ? 'none' : '';
  if (!live || off || !viz.ok) return;
  if (viz.ctx && viz.ctx.state === 'suspended') viz.ctx.resume().catch(() => {});
  if (!viz.raf && (vizPlaying() || viz.clear)) viz.raf = requestAnimationFrame(vizDraw);
}
setInterval(vizSync, 250);
