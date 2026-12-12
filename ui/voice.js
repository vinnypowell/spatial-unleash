// Spoken prompts, as in MiniDisc Manager: offline natural voices (the Windows voice if they are missing). While music plays only problems are said.
const voice = { level: 'all', name: 'en_GB-jenny_dioco-medium', queue: [], busy: null, hiss: null, air: null, rest: 0 };
let voiceApi = null;
const musicPlaying = () => (!!monitor.data && !mon.paused);
function voiceWake() {                                      // a very faint hiss wakes outputs that sleep and would lose the first word
  clearTimeout(voice.rest);
  if (voice.hiss) return 0;
  try {
    voice.air = voice.air || new AudioContext();
    if (voice.air.state === 'suspended') voice.air.resume();
    const buf = voice.air.createBuffer(1, voice.air.sampleRate, voice.air.sampleRate), data = buf.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = (Math.random() * 2 - 1) * 0.0008;
    voice.hiss = voice.air.createBufferSource(); voice.hiss.buffer = buf; voice.hiss.loop = true;
    voice.hiss.connect(voice.air.destination); voice.hiss.start();
  } catch (e) { voice.hiss = null; return 0; }
  return 700;
}
function voicePump() {
  if (voice.busy) return;
  if (!voice.queue.length) { clearTimeout(voice.rest); voice.rest = setTimeout(() => { if (voice.hiss && !voice.busy) { voice.hiss.stop(); voice.hiss = null; } }, 2000); return; }
  const item = voice.busy = voice.queue.shift();
  const next = () => { if (voice.busy !== item) return; clearTimeout(item.guard); voice.busy = null; setTimeout(voicePump, 250); };
  const system = () => { const u = new SpeechSynthesisUtterance(item.text); u.lang = 'en-GB'; u.onend = u.onerror = next; speechSynthesis.speak(u); };
  const speak = async () => {
    item.guard = setTimeout(next, 25000);
    let r = null;
    try { r = await voiceApi.nv_speak(item.text, voice.name); } catch (e) { r = null; }
    if (voice.busy !== item) return;
    if (!r || !r.audio) { system(); return; }
    const a = item.audio = new Audio(r.audio); a.onended = a.onerror = next; a.play().catch(system);
  };
  const lead = voiceWake();
  if (lead) setTimeout(speak, lead); else speak();
}
// say(text, { problem, kind, force }): a 'step' message replaces one still waiting, so the voice never falls behind the screen
function say(text, o = {}) {
  if (!voiceApi || !text) return;
  if (!o.force && (voice.level === 'off' || (!o.problem && (voice.level !== 'all' || musicPlaying())))) return;
  if (o.kind) voice.queue = voice.queue.filter(q => q.kind !== o.kind);
  voice.queue.push({ text, kind: o.kind });
  voicePump();
}
function voiceStop() { voice.queue.length = 0; if (voice.busy) { clearTimeout(voice.busy.guard); if (voice.busy.audio) voice.busy.audio.pause(); voice.busy = null; } speechSynthesis.cancel(); }
// ---- what is said while the surround files are made ----------------------------------------------------------------------------
const VOICE_STEPS = { 'Reading': 'Reading the track.', 'Listening to the mix': 'Listening to the mix.', 'Separating voice, drums and bass': 'Splitting it into voice, drums, bass and the rest.',
  'Finding the backing vocals': 'Finding the backing vocals.', 'Placing the sound': 'Placing the sound around you.', 'Writing': 'Saving the surround file.' };
const job = { running: false, index: 0, step: '', told: new Set(), began: 0, spoke: 0 };
function voiceProgress(state) {
  const p = state.progress, title = n => n.replace(/\.[^.]+$/, '');
  if (p.running && !job.running) {
    Object.assign(job, { running: true, index: 0, step: '', told: new Set(state.tracks.filter(t => t.state === 'done').map(t => t.id)), began: Date.now(), spoke: Date.now() });
    say(p.count === 1 ? 'Creating the surround version.' : `Creating surround versions of ${p.count} tracks.`);
  }
  for (const t of state.tracks) {
    if (!job.running || job.told.has(t.id) || (t.state !== 'done' && t.state !== 'failed')) continue;
    job.told.add(t.id);
    if (t.state === 'failed') say(`${title(t.name)} could not be made.`, { problem: true });
    else if (p.count > 1) say(`${title(t.name)} is done.`);
  }
  if (p.running) {
    if (p.index !== job.index) { job.index = p.index; job.step = ''; if (p.count > 1 && p.name) say(`Track ${p.index} of ${p.count}: ${title(p.name)}.`); }
    if (p.step !== job.step && VOICE_STEPS[p.step]) { job.step = p.step; say(VOICE_STEPS[p.step], { kind: 'step' }); }
    const done = (p.index - 1 + p.fraction) / p.count, gone = (Date.now() - job.began) / 1000;
    if (Date.now() - job.spoke > 120000 && done > 0.03) { job.spoke = Date.now(); const m = Math.max(1, Math.round(gone / done * (1 - done) / 60)); say(m === 1 ? 'About one minute left.' : `About ${m} minutes left.`); }
  } else if (job.running) {
    job.running = false;
    say('Finished. ' + p.summary.replace(/, in .*/, '.').replace(/(\d+) saved/, (m, n) => n === '1' ? 'One surround file saved' : n + ' surround files saved'));
  }
}
