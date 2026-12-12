// Lyrics for what is playing: found online from the title and artist, then followed in time with the music.
const lyr = { on: true, ref: null, data: null, at: -2, line: '', three: null, base: 0 };      // three: [before, now, next] for the full screen
const lyrEl = id => document.getElementById(id);

function lyrShow() {
  const d = lyr.data;
  lyrEl('lyrics').hidden = !lyr.on || !d;
  if (!d) return;
  const timed = d.lines && d.lines.length;
  lyrEl('lyrTimed').hidden = !timed || (showViz && vizSet.style === 'nova');
  lyrEl('lyrPlain').hidden = timed || !d.text;
  lyrEl('lyrPlain').textContent = timed ? '' : d.text || '';
  lyrEl('lyrNote').textContent = d.note || (d.source ? 'From ' + d.source + (timed ? '' : ' (no timing)') : '');
  lyrEl('lyrEarlier').hidden = lyrEl('lyrLater').hidden = !timed;
  lyrEl('lyrRemove').hidden = !(timed || d.text);
  lyrEl('lyrOther').hidden = !(d.count > 1) && !d.removed;
  lyr.at = -2; lyrTick();
}

function lyrTick() {
  const d = lyr.data;
  if (!d || !d.lines || !d.lines.length || !monitor.data) { lyr.line = ''; lyr.three = null; return; }
  const t = mon.currentTime - lyr.base - (d.offset || 0) + 0.15;
  let i = -1;
  while (i + 1 < d.lines.length && d.lines[i + 1][0] <= t) i++;
  if (i === lyr.at) return;
  lyr.at = i;
  const line = k => (d.lines[k] ? d.lines[k][1] || '♪' : '');
  lyrEl('lyrPrev').textContent = line(i - 1); lyrEl('lyrNow').textContent = i < 0 ? '♪' : line(i); lyrEl('lyrNext').textContent = line(i + 1);
  lyr.line = i < 0 ? '' : d.lines[i][1];
  lyr.three = [line(i - 1), i < 0 ? '♪' : line(i), line(i + 1)];
}

async function lyrLoad(ref, another) {
  lyr.ref = ref; lyr.line = ''; lyr.three = null;
  lyrEl('lyrFind').hidden = true;
  if (!lyr.on) { lyr.data = null; lyrShow(); return; }
  lyr.data = { note: 'Looking for the lyrics…' }; lyrShow();
  const d = await window.pywebview.api.lyrics(ref, !!another);
  if (lyr.ref !== ref) return;                                       // another track has started meanwhile
  lyr.data = d; lyrShow();
}

function lyrClear() { lyr.ref = null; lyr.data = null; lyr.line = ''; lyr.three = null; lyrShow(); }

function lyrInit(on) {
  lyr.on = on;
  const api = window.pywebview.api;
  lyrEl('lyrEarlier').onclick = async () => { lyr.data.offset = await api.lyrics_offset(lyr.ref, -0.5); lyr.at = -2; };
  lyrEl('lyrLater').onclick = async () => { lyr.data.offset = await api.lyrics_offset(lyr.ref, 0.5); lyr.at = -2; };
  lyrEl('lyrOther').onclick = () => lyrLoad(lyr.ref, true);
  lyrEl('lyrRemove').onclick = async () => { lyr.data = await api.lyrics_remove(lyr.ref); lyr.line = ''; lyr.three = null; lyrShow(); };
  setInterval(lyrTick, 150);
  lyrEl('lyrSearch').onclick = async () => {
    const song = await api.lyrics_song(lyr.ref);
    lyrEl('lyrTitle').value = song.title; lyrEl('lyrArtist').value = song.artist; lyrEl('lyrFind').hidden = false; lyrEl('lyrTitle').focus();
  };
  const find = async () => {
    const ref = lyr.ref;
    lyrEl('lyrNote').textContent = 'Searching…';
    const d = await api.lyrics_search(ref, lyrEl('lyrTitle').value, lyrEl('lyrArtist').value);
    if (lyr.ref !== ref) return;
    if (d.lines || d.text) { lyr.data = d; lyrEl('lyrFind').hidden = true; lyrShow(); } else lyrEl('lyrNote').textContent = d.note;      // nothing found: what was there stays
  };
  lyrEl('lyrGo').onclick = find;
  lyrEl('lyrTitle').onkeydown = lyrEl('lyrArtist').onkeydown = e => { if (e.key === 'Enter') find(); };
  lyrEl('lyrShut').onclick = () => { lyrEl('lyrFind').hidden = true; };
  let heard = false;                                                   // was listening at the last look
  lyrEl('lyrListen').onclick = async () => { if (heard) await api.listen_cancel(); else { await api.listen_start(lyr.ref); look(); } };
  const look = async () => {
    const l = await api.listen_status(), was = heard;
    heard = l.running;
    lyrEl('lyrListen').textContent = l.running ? 'Stop listening' : 'Listen';
    if (l.running) { if (l.ref === lyr.ref) lyrEl('lyrNote').textContent = `Listening to the track… ${l.percent}%`; }
    else if (was && l.ref === lyr.ref) {
      if (l.note) lyrEl('lyrNote').textContent = l.note;
      else { await lyrLoad(lyr.ref); say('The lyrics are ready.'); }
    }
  };
  setInterval(() => { if (heard) look(); }, 700);
}
