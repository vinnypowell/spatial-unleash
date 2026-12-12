// The window shown while surround files are being made. The pictures (JB_SCENES) are MiniDisc Manager's.
const jbRects = (n, x, w, gap, cls, h) => Array.from({ length: n }, (_, i) => '<rect class="' + cls + '" x="' + (x + i * (w + gap)) + '" y="' + (32 - h[i] / 2) + '" width="' + w + '" height="' + h[i] + '" rx="1.5" style="animation-delay:-' + (i * 0.17).toFixed(2) + 's"/>').join('');
const jbSpeakers = [[32, 6], [13, 13], [51, 13], [6, 34], [58, 34], [16, 54], [48, 54]];
const jbSvg = body => '<svg viewBox="0 0 64 64" aria-hidden="true">' + body + '</svg>';
const jbOrbit = '<svg class="orbit" viewBox="0 0 94 94" aria-hidden="true">' + Array.from({ length: 7 }, (_, i) => { const a = (-90 + i * 360 / 7) * Math.PI / 180; return '<circle class="spk ' + (i % 2 ? 'd' : 'c') + '" cx="' + (47 + 39 * Math.cos(a)).toFixed(1) + '" cy="' + (47 + 39 * Math.sin(a)).toFixed(1) + '" r="4.5" style="animation-delay:-' + ((6 - i) * 0.2).toFixed(1) + 's"/>'; }).join('') + '</svg>';
const JB_SCENES = {
  cd: '<div class="jb-disc jb-cd"></div>',                                    // reading a CD or other optical disc
  spdisc: '<div class="jb-disc jb-sp"></div>' + jbOrbit,                  // writing the spatial audio
  read: jbSvg('<g class="eq">' + jbRects(9, 5, 4, 2, 'a', [18, 30, 22, 40, 28, 44, 24, 34, 16]) + '</g>'),
  listen: jbSvg('<circle class="ripple" cx="32" cy="32" r="24"/><circle class="ripple" cx="32" cy="32" r="24" style="animation-delay:-.6s"/><circle class="ripple" cx="32" cy="32" r="24" style="animation-delay:-1.2s"/><ellipse class="a" cx="27" cy="40" rx="7" ry="5.5"/><rect class="a" x="31" y="18" width="3.5" height="23"/><path class="a" d="M34 18c8 2 10 7 8 13-1-5-4-6-8-7z"/>'),
  split: jbSvg(['--accent', '--accent-2', '--ok', '--warn', '--bad'].map((c, i) => '<g class="part" style="--dy:' + [-23, -11.5, 0, 11.5, 23][i] + 'px">' + '<path class="line" style="stroke:var(' + c + ')" d="M8 32q4-8 8 0t8 0t8 0t8 0t8 0t8 0"/></g>').join('')),
  // lead and backing vocals: the lead stays in front while the backing singers step out from behind, to the sides
  backing: jbSvg([-20, 20].map(dx => '<g class="bk" style="--dx:' + dx + 'px"><circle class="b" cx="32" cy="24" r="6"/><path class="b" d="M22 43c0-8 4-11.500 10-11.500s10 3.500 10 11.500z"/></g>').join('') +
    '<g class="lead"><circle class="a edge" cx="32" cy="29" r="9"/><path class="a edge" d="M17 57c0-12 6-17 15-17s15 5 15 17z"/><rect class="mic" x="28.500" y="39" width="7" height="11" rx="3.500"/><path class="mic" d="M31 49h2v8h-2z"/></g>'),
  place: jbSvg('<circle class="m" cx="32" cy="34" r="8"/><circle class="m" cx="23" cy="34" r="2.5"/><circle class="m" cx="41" cy="34" r="2.5"/>' + jbSpeakers.map(([x, y], i) => '<rect class="spk ' + (i % 2 ? 'b' : 'a') + '" x="' + (x - 4) + '" y="' + (y - 4) + '" width="8" height="8" rx="2" style="animation-delay:-' + (i * 0.2).toFixed(1) + 's"/>').join('')),
  encode: jbSvg([18, 32, 46].map((y, i) => '<rect class="fly ' + ['a', 'b', 'c'][i] + '" x="5" y="' + (y - 4) + '" width="8" height="8" rx="2" style="animation-delay:-' + (i * 0.5) + 's"/><rect class="fly ' + ['b', 'c', 'a'][i] + '" x="5" y="' + (y - 4) + '" width="8" height="8" rx="2" style="animation-delay:-' + (i * 0.5 + 0.75) + 's"/>').join('') + '<rect x="40" y="14" width="19" height="36" rx="4" class="line"/>' + [22, 30, 38].map(y => '<rect class="m" x="45" y="' + y + '" width="9" height="3" rx="1"/>').join('')),
  done: jbSvg('<circle class="c" cx="32" cy="32" r="26"/><path d="M19 33l9 9 17-19" fill="none" stroke="var(--panel)" stroke-width="6" stroke-linecap="round" stroke-linejoin="round"/>'),
  paused: jbSvg('<rect class="m" x="18" y="14" width="10" height="36" rx="3"/><rect class="m" x="36" y="14" width="10" height="36" rx="3"/>'),
  disc: '<div class="jb-disc"></div>',
  check: '<div class="jb-disc jb-sp"></div><svg class="glass" viewBox="0 0 64 64" aria-hidden="true"><circle cx="28" cy="28" r="14" fill="color-mix(in srgb, var(--ok) 28%, transparent)" stroke="var(--text)" stroke-width="4"/><path d="M39 39l13 13" stroke="var(--text)" stroke-width="6" stroke-linecap="round"/></svg>',
};
const JOB_SMART = [['Reading', 'Reading the track', 'read'], ['Listening to the mix', 'Listening to the mix', 'listen'], ['Separating voice, drums and bass', 'Splitting voice, drums, bass and the rest', 'split'],
  ['Finding the backing vocals', 'Separating lead and backing vocals', 'backing'], ['Placing the sound', 'Placing the sound around you', 'place'], ['Writing', 'Saving the surround file', 'encode']];
const JOB_QUICK = [['Placing the sound', 'Placing the sound around you', 'place'], ['Writing', 'Saving the surround file', 'encode']];
const jobWin = { running: false, began: 0, ids: [], steps: [], at: -1, track: 0 };
const jobEl = id => document.getElementById(id);
const jobNode = (tag, cls, text) => { const n = document.createElement(tag); n.className = cls; if (text !== undefined) n.textContent = text; return n; };
const jobClock = s => Math.floor(s / 60) + ':' + String(Math.floor(s % 60)).padStart(2, '0');
function jobPicture(name) { const art = jobEl('jobArt'); if (art.dataset.scene !== name) { art.dataset.scene = name; art.innerHTML = JB_SCENES[name]; } }      // fixed text of this program

function jobSteps(smart) {
  jobWin.steps = smart ? JOB_SMART : JOB_QUICK;
  jobEl('jobSteps').replaceChildren(...jobWin.steps.map(([, title], i) => {
    const li = jobNode('li', 'jb-step'), bar = jobNode('div', 'bar');
    li.dataset.s = 'wait';
    bar.append(document.createElement('div'));
    li.append(jobNode('span', 'jb-dot', String(i + 1)), jobNode('b', '', title), jobNode('span', 'jb-time'), bar);
    return li;
  }));
  jobWin.at = -1;
}

function jobStart(state) {
  Object.assign(jobWin, { running: true, began: Date.now(), track: 0, ids: state.tracks.filter(t => t.ok && t.state !== 'done').map(t => t.id) });
  jobSteps(jobEl('method').value === 'smart');
  jobEl('jobTitle').textContent = 'Creating ' + jobEl('mode').value + ' surround';
  jobEl('jobStop').hidden = jobEl('jobHide').hidden = false;
  jobEl('jobOpen').hidden = jobEl('jobClose').hidden = true;
  jobEl('job').hidden = false;
}

function jobTracks(state) {
  const rows = state.tracks.filter(t => jobWin.ids.includes(t.id));
  const table = jobEl('jobTracks');
  const head = jobNode('div', 'jb-row jb-cols'); head.append(jobNode('span', '', 'Track'), jobNode('span', '', 'Surround'));
  const p = state.progress;
  table.replaceChildren(head, ...rows.map((t, i) => {
    const row = jobNode('div', 'jb-row'), cell = jobNode('span', 'jb-cell k-store'), fill = jobNode('i', '');
    const f = t.state === 'done' ? 1 : t.state === 'working' ? p.fraction : 0;
    fill.style.width = 100 * f + '%'; cell.classList.toggle('full', f >= 1); cell.style.setProperty('--d', '-' + (i * 0.43 % 2.8).toFixed(2) + 's'); cell.append(fill);
    row.style.gridTemplateColumns = 'minmax(0,1fr) 160px';
    row.append(jobNode('span', '', (i + 1) + '. ' + t.name), t.state === 'failed' ? jobNode('span', 'jb-cell none', 'not made') : cell);
    return row;
  }));
  head.style.gridTemplateColumns = 'minmax(0,1fr) 160px';
}

function jobUpdate(state) {
  const p = state.progress;
  if (p.running && !jobWin.running) jobStart(state);
  if (!jobWin.running) return;
  const spent = (Date.now() - jobWin.began) / 1000, done = p.running ? Math.max(0, (p.index - 1 + p.fraction) / p.count) : 1;
  const left = done > 0.05 ? spent / done * (1 - done) : 0;
  jobEl('jobRing').style.setProperty('--p', (100 * done).toFixed(1) + '%');
  jobEl('jobPct').textContent = Math.floor(100 * done) + '%';
  jobTracks(state);
  if (p.running) {
    jobEl('jobLeft').textContent = !left ? 'Working out the time…' : left < 60 ? 'Less than a minute left' : 'About ' + Math.round(left / 60) + ' min left';
    jobEl('jobWhen').textContent = `Track ${p.index} of ${p.count}  ·  ${jobClock(spent)} so far`;
    jobEl('jobName').textContent = p.name;
    if (p.index !== jobWin.track) { jobWin.track = p.index; jobSteps(jobWin.steps === JOB_SMART); }
    const at = jobWin.steps.findIndex(s => s[0] === p.step);
    if (at >= 0) jobWin.at = Math.max(jobWin.at, at);
    jobPicture(jobWin.at >= 0 ? jobWin.steps[jobWin.at][2] : 'read');
    [...jobEl('jobSteps').children].forEach((li, i) => {
      li.dataset.s = i < jobWin.at ? 'done' : i === jobWin.at ? 'on' : 'wait';
      li.querySelector('.jb-dot').textContent = i < jobWin.at ? '✓' : String(i + 1);
      li.querySelector('.bar div').style.width = 100 * p.fraction + '%';
    });
  } else {
    jobWin.running = false;
    const stopped = /stopped/.test(p.summary), failed = /failed/.test(p.summary);
    jobEl('jobTitle').textContent = stopped ? 'Stopped' : failed ? 'Done, but please check' : 'All done';
    jobEl('jobLeft').textContent = p.summary;
    jobEl('jobWhen').textContent = '';
    jobEl('jobName').textContent = '';
    jobEl('jobSteps').replaceChildren();
    jobPicture(stopped || failed ? 'paused' : 'done');
    jobEl('jobStop').hidden = jobEl('jobHide').hidden = true;
    jobEl('jobOpen').hidden = jobEl('jobClose').hidden = false;
    jobEl('job').hidden = false;                                       // shown again at the end, even if it was hidden
  }
}

(() => {                                                               // the window can be dragged by its title
  const win = jobEl('job'), grip = jobEl('jobGrip');
  grip.onpointerdown = e => {
    const r = win.getBoundingClientRect(), dx = e.clientX - r.left, dy = e.clientY - r.top;
    grip.setPointerCapture(e.pointerId);
    grip.onpointermove = m => { win.style.transform = 'none'; win.style.left = Math.max(0, Math.min(innerWidth - 80, m.clientX - dx)) + 'px'; win.style.top = Math.max(0, Math.min(innerHeight - 40, m.clientY - dy)) + 'px'; };
    grip.onpointerup = () => { grip.onpointermove = null; };
  };
})();
