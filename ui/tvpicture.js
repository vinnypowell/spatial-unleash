// The picture for the TV: Supernova and the lyrics drawn here frame by frame, encoded as video and handed to the player, which puts the surround sound with it.
// It is not filmed from the screen: each frame is drawn for its exact moment in the track, so picture and sound cannot drift apart.
const TV_W = 1920, TV_H = 1080, TV_FPS = 30;
let tvJob = null;                                                     // the render that is under way; replacing or clearing it stops it

async function tvRender(job, sound, stage, wordsFor) {
  tvJob = job;
  const cv = document.createElement('canvas');
  cv.width = TV_W; cv.height = TV_H;
  const g = cv.getContext('2d'), st = novaState(), snd = soundOf(sound), tracks = sound.tracks;
  let at = -1, lines = [], offset = 0, title = '';
  let chunks = [], failed = '';
  const enc = new VideoEncoder({ output: c => { const b = new Uint8Array(c.byteLength); c.copyTo(b); chunks.push(b); }, error: e => { failed = String(e); } });
  const send = async () => {
    if (!chunks.length) return true;
    const body = new Blob(chunks); chunks = [];
    const r = await fetch(job.post, { method: 'POST', body });
    return r.ok;
  };
  try {
    enc.configure({ codec: 'avc1.640028', width: TV_W, height: TV_H, bitrate: 8e6, framerate: TV_FPS, avc: { format: 'annexb' } });
    const last = tracks[tracks.length - 1], total = Math.ceil((last.start + last.seconds) * TV_FPS);
    for (let i = 0; i < total; i++) {
      if (tvJob !== job) return;
      if (failed) throw new Error(failed);
      const time = i / TV_FPS;
      if (at + 1 < tracks.length && time >= tracks[at + 1].start) {     // the next track of the list: its name and its words
        const got = await wordsFor(tracks[++at]);
        lines = got.lines; offset = got.offset; title = got.title;
      }
      novaDraw(g, TV_W, TV_H, 2, { st, snd, time, now: i * 1000 / TV_FPS, paused: false, clear: i === 0, noStage: !stage, title, lines, lt: time - tracks[at].start - offset + 0.15 });
      const frame = new VideoFrame(cv, { timestamp: Math.round(i * 1e6 / TV_FPS) });
      enc.encode(frame, { keyFrame: i % (TV_FPS * 2) === 0 });             // every two-second piece starts with a whole picture
      frame.close();
      while (enc.encodeQueueSize > 4) await new Promise(ok => enc.addEventListener('dequeue', ok, { once: true }));
      if (i % (TV_FPS * 2) === TV_FPS * 2 - 1) {                      // hand over exactly one piece at a time
        await enc.flush();
        if (!(await send())) return;                                  // the player has gone on to something else
      }
    }
    await enc.flush();
    if (await send()) await fetch(job.post + '/end', { method: 'POST' });
  } catch (e) {
    console.log('TV picture failed: ' + e);
    try { await fetch(job.post + '/fail', { method: 'POST' }); } catch (x) { /* the player will give up waiting by itself */ }
  } finally { try { enc.close(); } catch (e) { /* closed already */ } }
}
