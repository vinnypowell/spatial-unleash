"""Spatial UNLEASH: makes 5.1 / 7.1 surround files from ordinary stereo tracks.

The originals are only ever read. Each result is a new file: FLAC (lossless, 5.1 or 7.1) or Dolby Digital Plus in an MP4 (5.1).
Run with Spatial-UNLEASH.bat (or: python unleash_app.py)."""
import json
import os
import re
import shutil
import subprocess
import sys
import threading
import time

FROZEN = bool(getattr(sys, 'frozen', False))                          # True in the installed program (PyInstaller)
HERE = getattr(sys, '_MEIPASS', os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(HERE, 'engine'))

import listen                                                         # noqa: E402
import lyrics                                                         # noqa: E402
import natural_voice                                                  # noqa: E402
import player                                                         # noqa: E402
import spatial                                                        # noqa: E402

VERSION = '1.0.0'
DATA = os.path.join(os.environ.get('LOCALAPPDATA') or HERE, 'SpatialUNLEASH')
SETTINGS = os.path.join(DATA, 'settings.json')
WORK = os.path.join(DATA, 'work')
CAST = os.path.join(DATA, 'cast')                                     # temporary copies for the TV / Sonos
AUDIO_TYPES = ('.wav', '.flac', '.mp3', '.m4a', '.aac', '.ogg', '.opus', '.wma', '.aif', '.aiff', '.wv', '.ape', '.alac')
FORMATS = {'flac': '.flac', 'eac3': '.mp4'}


def probe(path):
    """{'channels', 'seconds'} of the first audio stream, or {'error'}."""
    try:
        r = subprocess.run([spatial.FFMPEG, '-hide_banner', '-i', path], capture_output=True, timeout=60, creationflags=spatial.NOWIN)
    except (OSError, subprocess.SubprocessError) as exc:
        return {'error': str(exc)}
    text = r.stderr.decode('utf-8', 'replace')
    m = re.search(r'Stream #\d+:\d+[^:]*: Audio: [^,]+, \d+ Hz, ([^,\r\n]+)', text)
    if not m:
        return {'error': 'No audio was found in this file.'}
    lay = m.group(1).strip()
    if lay in ('mono', 'stereo'):
        channels = 1 if lay == 'mono' else 2
    else:
        n = re.match(r'(\d+) channels', lay)
        x = re.match(r'(\d+)\.(\d)', lay)
        channels = int(n.group(1)) if n else (int(x.group(1)) + int(x.group(2)) if x else 6)
    d = re.search(r'Duration: (\d+):(\d+):(\d+(?:\.\d+)?)', text)
    secs = int(d.group(1)) * 3600 + int(d.group(2)) * 60 + float(d.group(3)) if d else 0.0
    return {'channels': channels, 'seconds': round(secs, 1)}


def free_name(path):
    """`path`, or `path` with (2), (3)... so that nothing is ever written over."""
    stem, ext = os.path.splitext(path)
    n, out = 1, path
    while os.path.exists(out):
        n += 1
        out = '%s (%d)%s' % (stem, n, ext)
    return out


def encode(wav, src, out, fmt):
    """The multichannel `wav` as the finished file `out`, carrying the tags (and, for FLAC, the cover picture) of `src`."""
    args = [spatial.FFMPEG, '-hide_banner', '-loglevel', 'error', '-y', '-i', wav, '-i', src, '-map', '0:a:0', '-map_metadata', '1']
    if fmt == 'flac':
        args += ['-map', '1:v?', '-c:v', 'copy', '-disposition:v', 'attached_pic', '-c:a', 'flac', '-f', 'flac']
    else:
        args += ['-c:a', 'eac3', '-b:a', '640k', '-ar', '48000', '-movflags', '+faststart', '-f', 'mp4']
    part = out + '.part'
    r = subprocess.run(args + [part], capture_output=True, creationflags=spatial.NOWIN)
    if r.returncode and fmt == 'flac':                                # a picture FLAC cannot hold: go on without it
        i = args.index('1:v?') - 1
        del args[i:i + 6]
        r = subprocess.run(args + [part], capture_output=True, creationflags=spatial.NOWIN)
    if r.returncode:
        if os.path.exists(part):
            os.remove(part)
        raise spatial.SpatialError('The file could not be saved: %s' % r.stderr.decode('utf-8', 'replace').strip()[-200:])
    os.replace(part, out)


def log(text):
    try:
        os.makedirs(DATA, exist_ok=True)
        with open(os.path.join(DATA, 'app.log'), 'a', encoding='utf-8') as f:
            f.write('%s  %s\n' % (time.strftime('%Y-%m-%d %H:%M:%S'), text))
    except OSError:
        pass


def smart_status():
    try:
        import smart_engine
    except Exception as exc:
        return {'ready': False, 'why': 'The separation tools could not be loaded (%s).' % exc}
    ok, why = smart_engine.available()
    return {'ready': ok, 'why': why}


class Api(natural_voice.NaturalVoiceMixin):
    def __init__(self):                                               # every attribute is private: pywebview walks the public ones
        self._window = None
        self._tracks = []                                             # {'id', 'path', 'rel', 'name', 'seconds', 'ok', 'state', 'note', 'out'}
        self._next = 1
        self._lock = threading.Lock()
        self._cancel = threading.Event()
        self._job = None
        self._folder = ''                                             # a folder chosen for this session only; '' = the default from Settings
        self._player = player.Player(CAST, log)
        self._progress = {'running': False, 'index': 0, 'count': 0, 'fraction': 0.0, 'step': '', 'name': '', 'summary': ''}
        self._library = set()                                         # the surround files the Player tab has listed
        self._listening = {'running': False, 'ref': None, 'percent': 0, 'note': ''}
        self._stop_listening = threading.Event()
        self._restore_session()

    # ---- settings ----------------------------------------------------------------------------------------------------------------------
    def _load(self):
        s = {'folder': os.path.join(os.path.expanduser('~'), 'Music', 'Spatial UNLEASH'), 'mode': '5.1', 'method': 'smart', 'format': 'flac', 'prefs': {}}
        try:
            with open(SETTINGS, encoding='utf-8') as f:
                s.update(json.load(f))
        except (OSError, ValueError):
            pass
        return s

    def _save(self, **changes):
        s = self._load()
        s.update(changes)
        os.makedirs(DATA, exist_ok=True)
        with open(SETTINGS, 'w', encoding='utf-8') as f:
            json.dump(s, f, indent=1)

    def start(self):
        self._folder = ''
        return {'version': VERSION, 'settings': self._load(), 'smart': smart_status(), 'state': self.state()}

    def set_option(self, key, value):
        if (key, value) in (('mode', '5.1'), ('mode', '7.1'), ('method', 'smart'), ('method', 'standard'), ('format', 'flac'), ('format', 'eac3')):
            self._save(**{key: value})
            if not self._progress['running']:                         # a different choice: tracks already saved can be made again
                with self._lock:
                    for t in self._tracks:
                        if t['state'] == 'done':
                            t['state'] = 'ready'
        return self.state()

    def choose_folder(self, default=False):
        """default: the folder kept in Settings; otherwise a folder for this session only."""
        import webview
        got = self._window.create_file_dialog(webview.FileDialog.FOLDER, directory=os.path.expanduser('~'))
        if got and default:
            self._save(folder=got[0])
            self._folder = ''
        elif got:
            self._folder = got[0]
        return self._folder or self._load()['folder']

    def open_folder(self):
        folder = self._folder or self._load()['folder']
        os.makedirs(folder, exist_ok=True)
        os.startfile(folder)

    def set_pref(self, key, value):
        if key in ('vizStyle', 'vizColor', 'vizGain', 'vizPeaks', 'voiceLevel', 'voiceName', 'pcVolume', 'showViz', 'autoFind', 'tab', 'tvSoundbar', 'lyricsOn', 'tvPicture', 'tvLyrics'):
            self._save(prefs=dict(self._load()['prefs'], **{key: value}))

    # ---- kept between runs -------------------------------------------------------------------------------------------------------------
    def _restore_session(self):
        try:
            with open(os.path.join(DATA, 'session.json'), encoding='utf-8') as f:
                kept = json.load(f)
        except (OSError, ValueError):
            return
        for t in kept:
            if not os.path.isfile(t.get('path', '')):
                continue
            if t['state'] in ('working', 'failed'):
                t['state'], t['note'] = 'ready', ''
            if t['state'] == 'done' and not os.path.isfile(t['out']):
                t['state'], t['note'], t['out'] = 'ready', '', ''
            t['id'], self._next = self._next, self._next + 1
            self._tracks.append(t)

    def _keep_session(self):
        with self._lock:
            try:
                os.makedirs(DATA, exist_ok=True)
                with open(os.path.join(DATA, 'session.json'), 'w', encoding='utf-8') as f:
                    json.dump(self._tracks, f)
            except OSError as exc:
                log('session not saved: %s' % exc)

    # ---- lyrics --------------------------------------------------------------------------------------------------------------------------
    def _lyric_entry(self, ref):
        """(key, all entries, file) for something that can be played."""
        got = self._surround_of(ref)
        if not got:
            return None, {}, ''
        try:
            with open(os.path.join(DATA, 'lyrics.json'), encoding='utf-8') as f:
                kept = json.load(f)
        except (OSError, ValueError):
            kept = {}
        return os.path.normcase(got[0]), kept, got[0]

    def _lyric_keep(self, kept):
        os.makedirs(DATA, exist_ok=True)
        with open(os.path.join(DATA, 'lyrics.json'), 'w', encoding='utf-8') as f:
            json.dump(kept, f)

    @staticmethod
    def _song_of(path):
        """{'title', 'artist', 'seconds'} from the file's tags, or from its name."""
        r = subprocess.run([spatial.FFMPEG, '-hide_banner', '-i', path], capture_output=True, timeout=60, creationflags=spatial.NOWIN)
        text = r.stderr.decode('utf-8', 'replace')
        tag = lambda n: (re.search(r'^\s*%s\s*:\s*(.+?)\s*$' % n, text, re.M | re.I) or [None, ''])[1]
        name = re.sub(r'\s*\((?:5\.1|7\.1)\)(?:\s*\(\d+\))?$', '', os.path.splitext(os.path.basename(path))[0])
        name = re.sub(r'^\d{1,3}[\s._-]+', '', name)                      # a track number in front
        return {'title': tag('title') or name, 'artist': tag('artist'), 'seconds': probe(path).get('seconds', 0)}

    def lyrics(self, ref, another=False):
        """The words for a track: {lines: [[seconds, text]], text, source, offset, count, note}. Searched once, then kept on this PC."""
        key, kept, path = self._lyric_entry(ref)
        if not key:
            return {'note': ''}
        e = kept.get(key)
        if e is None or (another and not e.get('found')):
            song = self._song_of(path)
            try:
                found = lyrics.candidates(song, everything=another)
            except (OSError, ValueError) as exc:
                log('lyrics: %s' % exc)
                return {'note': 'The lyrics services could not be reached.'}
            sure = [c for c in found if lyrics.confident(c, song)]
            good = sure or [c for c in found if c['score'] >= 100]
            good.sort(key=lambda c: (not c['synced'], -c['score']))
            e = kept[key] = {'found': good[:5], 'pick': 0 if good else -1, 'offset': 0.0}
            self._lyric_keep(kept)
        elif another and e['found']:
            e['pick'], e['offset'] = (e['pick'] + 1) % len(e['found']), 0.0
            self._lyric_keep(kept)
        if not e['found']:
            return {'note': 'No lyrics were found for this track. Try Search or Listen.'}
        if e['pick'] < 0:
            return {'note': 'Lyrics removed.', 'removed': True}
        c = e['found'][e['pick']]
        return {'lines': lyrics.parse_lrc(c['syncedText']) if c['synced'] else [], 'text': c['text'], 'source': lyrics.SOURCES.get(c['source'], 'listening to the track (expect mistakes)'),
                'offset': e['offset'], 'count': len(e['found'])}

    def lyrics_song(self, ref):
        """The title and artist to start a search from."""
        key, _, path = self._lyric_entry(ref)
        return self._song_of(path) if key else {'title': '', 'artist': ''}

    def lyrics_search(self, ref, title, artist):
        """Looks again under the title and artist typed in; what is found replaces what was there."""
        key, kept, path = self._lyric_entry(ref)
        if not key or not str(title).strip():
            return {'note': 'Type a title first.'}
        song = dict(self._song_of(path), title=str(title).strip(), artist=str(artist).strip())
        try:
            found = lyrics.candidates(song, everything=True)
        except (OSError, ValueError) as exc:
            log('lyrics: %s' % exc)
            return {'note': 'The lyrics services could not be reached.'}
        if not found:
            return {'note': 'Nothing was found under that name.'}
        found.sort(key=lambda c: (not c['synced'], not lyrics.confident(c, song), -c['score']))      # timed ones first
        kept[key] = {'found': found[:8], 'pick': 0, 'offset': 0.0}
        self._lyric_keep(kept)
        return self.lyrics(ref)

    def listen_start(self, ref):
        key, _, path = self._lyric_entry(ref)
        if not key or self._listening['running']:
            return self._listening
        self._stop_listening.clear()
        self._listening = {'running': True, 'ref': ref, 'percent': 0, 'note': ''}

        def run():
            note = ''
            try:
                text = listen.listen(path, lambda p: self._listening.update(percent=p), self._stop_listening)
                if self._stop_listening.is_set():
                    note = 'Stopped listening.'
                elif not text:
                    note = 'No words could be made out in this track.'
                else:
                    _, kept, _ = self._lyric_entry(ref)
                    e = kept.get(key) or {'found': [], 'pick': -1, 'offset': 0.0}
                    heard = {'source': 'whisper', 'synced': True, 'syncedText': text, 'text': ''}
                    e['found'] = [c for c in e['found'] if c['source'] != 'whisper'] + [heard]
                    e['pick'], e['offset'] = len(e['found']) - 1, 0.0
                    kept[key] = e
                    self._lyric_keep(kept)
            except Exception as exc:
                log('listen: %s' % exc)
                note = str(exc)
            self._listening.update(running=False, note=note)
        threading.Thread(target=run, daemon=True).start()
        return self._listening

    def listen_status(self):
        return self._listening

    def listen_cancel(self):
        self._stop_listening.set()

    def lyrics_offset(self, ref, by):
        key, kept, _ = self._lyric_entry(ref)
        e = kept.get(key)
        if not e:
            return 0
        e['offset'] = round(e['offset'] + float(by), 1)
        self._lyric_keep(kept)
        return e['offset']

    def lyrics_remove(self, ref):
        key, kept, _ = self._lyric_entry(ref)
        if key in kept:
            kept[key]['pick'] = -1
            self._lyric_keep(kept)
        return {'note': 'Lyrics removed.', 'removed': True}

    def full_screen(self):
        self._window.toggle_fullscreen()

    # ---- the Player tab ------------------------------------------------------------------------------------------------------------------
    def library(self):
        """Every surround file made before (the save folders), plus files opened by hand. Each is looked at once; the answer is remembered."""
        s = self._load()
        roots = []
        for folder in [s['folder'], self._folder] + s.get('folders', []):
            if folder and os.path.isdir(folder) and os.path.normcase(folder) not in [os.path.normcase(r) for r in roots]:
                roots.append(folder)
        found = {}                                                    # normcased path -> (path, group shown)
        for root in roots:
            for at, dirs, files in os.walk(root):
                for name in files:
                    if name.lower().endswith(('.flac', '.mp4', '.m4a', '.wav', '.mka')):
                        full = os.path.join(at, name)
                        rel = os.path.relpath(at, root)
                        found.setdefault(os.path.normcase(full), (full, '' if rel == '.' else rel))
        for full in s.get('files', []):
            if os.path.isfile(full):
                found.setdefault(os.path.normcase(full), (full, os.path.basename(os.path.dirname(full))))
        cache_path = os.path.join(DATA, 'library.json')
        try:
            with open(cache_path, encoding='utf-8') as f:
                cache = json.load(f)
        except (OSError, ValueError):
            cache = {}
        out = []
        for key, (full, group) in found.items():
            try:
                stamp = os.path.getmtime(full)
            except OSError:
                continue
            known = cache.get(key)
            if not known or known[0] != stamp:
                info = probe(full)
                known = cache[key] = [stamp, info.get('channels', 0), info.get('seconds', 0)]
            if known[1] in (6, 8):
                out.append({'path': full, 'name': os.path.splitext(os.path.basename(full))[0], 'group': group, 'channels': known[1], 'seconds': known[2],
                            'format': os.path.splitext(full)[1][1:].upper(), 'made': stamp})
        os.makedirs(DATA, exist_ok=True)
        with open(cache_path, 'w', encoding='utf-8') as f:
            json.dump(cache, f)
        self._library = {os.path.normcase(t['path']) for t in out}
        return sorted(out, key=lambda t: (t['group'].lower(), t['name'].lower()))

    def open_surround_files(self):
        import webview
        types = ('Surround files (*.flac;*.mp4;*.m4a;*.wav;*.mka)', 'All files (*.*)')
        got = self._window.create_file_dialog(webview.FileDialog.OPEN, allow_multiple=True, file_types=types)
        if got:
            have = self._load().get('files', [])
            self._save(files=have + [p for p in got if p not in have])
        return self.library()

    # ---- the list ----------------------------------------------------------------------------------------------------------------------
    def add_files(self):
        import webview
        types = ('Audio files (%s)' % ';'.join('*' + e for e in AUDIO_TYPES), 'All files (*.*)')
        got = self._window.create_file_dialog(webview.FileDialog.OPEN, allow_multiple=True, file_types=types)
        return self._add(got or [])

    def add_folder(self):
        import webview
        got = self._window.create_file_dialog(webview.FileDialog.FOLDER)
        return self._add(got or [])

    def _add(self, paths):
        found = []                                                    # (path, folder inside the output folder)
        for p in paths:
            if os.path.isdir(p):
                base = os.path.dirname(os.path.normpath(p))
                for root, dirs, files in os.walk(p):
                    dirs.sort(key=str.lower)
                    for name in sorted(files, key=str.lower):
                        if name.lower().endswith(AUDIO_TYPES):
                            found.append((os.path.join(root, name), os.path.relpath(root, base)))
            elif os.path.isfile(p):
                found.append((p, ''))
        with self._lock:
            have = {os.path.normcase(t['path']) for t in self._tracks}
        for path, rel in found:
            if os.path.normcase(path) in have:
                continue
            have.add(os.path.normcase(path))
            info = probe(path)
            t = {'path': path, 'rel': rel, 'name': os.path.basename(path), 'seconds': info.get('seconds', 0), 'ok': False, 'state': 'skipped', 'note': '', 'out': '', 'channels': info.get('channels', 0), 'made': 0}
            if 'error' in info:
                t['note'] = info['error']
            elif info['channels'] > 2:
                t['note'] = 'Already surround (%d channels), left alone.' % info['channels']
            elif info['channels'] < 2:
                t['note'] = 'Mono, not stereo.'
            else:
                t['ok'], t['state'] = True, 'ready'
            with self._lock:
                t['id'], self._next = self._next, self._next + 1
                self._tracks.append(t)
        self._keep_session()
        return self.state()

    def remove(self, track_id):
        if not self._progress['running']:
            with self._lock:
                self._tracks = [t for t in self._tracks if t['id'] != track_id]
            self._keep_session()
        return self.state()

    def clear(self):
        if not self._progress['running']:
            with self._lock:
                self._tracks = []
            self._keep_session()
        return self.state()

    def state(self):
        with self._lock:
            return {'tracks': [dict(t) for t in self._tracks], 'progress': dict(self._progress)}

    # ---- playing on a TV or Sonos ------------------------------------------------------------------------------------------------------
    def player_state(self):
        return self._player.state()

    def search_devices(self):
        self._player.search()

    def _surround_of(self, ref):
        """(file, channels, title) of something that can be played, or None."""
        if isinstance(ref, str):
            if os.path.normcase(ref) not in self._library or not os.path.isfile(ref):
                return None
            return ref, probe(ref).get('channels', 6), os.path.splitext(os.path.basename(ref))[0]
        with self._lock:
            t = next((t for t in self._tracks if t['id'] == ref), None)
        if t and t['out'] and os.path.isfile(t['out']):
            return t['out'], t['made'], os.path.splitext(t['name'])[0]
        if t and t['channels'] in (6, 8):
            return t['path'], t['channels'], os.path.splitext(t['name'])[0]
        return None

    def _queue_of(self, refs):
        """[(ref, path, channels, title)] for what can be played of a list (or of one thing)."""
        out = []
        for ref in refs if isinstance(refs, list) else [refs]:
            got = self._surround_of(ref)
            if got:
                out.append((ref, got[0], got[1], got[2]))
        return out

    def monitor(self, refs):
        queue = self._queue_of(refs)
        if not queue:
            return {'error': 'There is no surround file for that track.'}
        try:
            got = self._player.monitor([(q[1], q[2]) for q in queue])
        except Exception as exc:
            log('monitor: %s' % exc)
            return {'error': str(exc)}
        got['tracks'] = [{'ref': q[0], 'title': q[3], 'start': span[0], 'seconds': span[1]} for q, span in zip(queue, got.pop('spans'))]
        got['title'] = queue[0][3]
        return got

    def play(self, refs, key):
        queue = self._queue_of(refs)
        if queue:
            self._player.play(queue[0][1], queue[0][2], queue[0][3], key, rest=[q[1:] for q in queue[1:]])
        self._save(device=key)

    def play_tv(self, refs, key):
        """The TV: returns {'id', 'post'} for the window to send the picture of the whole list to."""
        queue = self._queue_of(refs)
        if not queue:
            return {'error': 'There is no surround file for that track.'}
        self._save(device=key)
        return self._player.play_video([(q[1], q[2]) for q in queue], queue[0][3], key)

    def control(self, action):
        if action in ('play', 'pause', 'stop'):
            self._player.control(action)

    def volume(self, key):
        return self._player.volume(key, self._load()['prefs'].get('tvSoundbar', ''))

    def set_volume(self, key, value):
        self._player.set_volume(key, value, self._load()['prefs'].get('tvSoundbar', ''))

    # ---- making the surround files ---------------------------------------------------------------------------------------------------
    def create(self):
        if self._progress['running']:
            return self.state()
        s = self._load()
        s['folder'] = self._folder or s['folder']
        if s['format'] == 'eac3':
            s['mode'] = '5.1'                                         # the Dolby encoder stops at 5.1
        if s['method'] == 'smart' and not smart_status()['ready']:
            s['method'] = 'standard'
        with self._lock:
            todo = [t for t in self._tracks if t['ok'] and t['state'] != 'done']
        if todo:
            if s['folder'] not in s.get('folders', []):
                self._save(folders=s.get('folders', []) + [s['folder']])
            self._cancel.clear()
            self._progress.update(running=True, index=0, count=len(todo), fraction=0.0, step='Starting', name='', summary='')
            self._job = threading.Thread(target=self._work, args=(todo, s), daemon=True)
            self._job.start()
        return self.state()

    def cancel(self):
        self._cancel.set()

    def _work(self, todo, s):
        done = failed = 0
        began = time.time()
        steps = {'reading': 'Reading', 'analysing': 'Listening to the mix', 'separating': 'Separating voice, drums and bass',
                 'backing': 'Finding the backing vocals', 'placing': 'Placing the sound', 'writing': 'Writing'}

        def say(step, fraction):
            self._progress.update(step=steps.get(step, step), fraction=float(fraction))

        for i, t in enumerate(todo):
            if self._cancel.is_set():
                break
            self._progress.update(index=i + 1, name=t['name'], fraction=0.0, step='Reading')
            t.update(state='working', note='')
            work = os.path.join(WORK, str(t['id']))
            try:
                folder = os.path.join(s['folder'], t['rel'])
                os.makedirs(folder, exist_ok=True)
                os.makedirs(work, exist_ok=True)
                wav = os.path.join(work, 'surround.wav')
                if s['method'] == 'smart':
                    import smart_engine
                    smart_engine.make(t['path'], wav, s['mode'], say, self._cancel)
                else:
                    say('placing', 0.2)
                    spatial.upmix(t['path'], wav, s['mode'], 'auto')
                if self._cancel.is_set():
                    break
                say('writing', 0.98)
                stem = os.path.splitext(t['name'])[0]
                out = free_name(os.path.join(folder, '%s (%s)%s' % (stem, s['mode'], FORMATS[s['format']])))
                encode(wav, t['path'], out, s['format'])
                t.update(state='done', out=out, made=6 if s['mode'] == '5.1' else 8, note='Saved as %s' % os.path.basename(out))
                done += 1
            except MemoryError:
                t.update(state='failed', note='Not enough memory for this track (a very long file?).')
                failed += 1
            except Exception as exc:
                if not self._cancel.is_set():
                    t.update(state='failed', note=str(exc) or exc.__class__.__name__)
                    failed += 1
            finally:
                if t['state'] == 'working':
                    t['state'] = 'ready'
                shutil.rmtree(work, ignore_errors=True)
                self._keep_session()
        took = int(time.time() - began)
        parts = ['%d saved' % done] + (['%d failed' % failed] if failed else []) + (['stopped'] if self._cancel.is_set() else [])
        self._progress.update(running=False, summary='%s, in %d min %02d s.' % (', '.join(parts), took // 60, took % 60))


TITLE = 'Spatial UNLEASH' if FROZEN else 'Spatial UNLEASH TEST'
ICON = os.path.join(HERE, 'branding', 'spatial-unleash.ico')


def set_icon(title):
    """The window and taskbar icon (run through pythonw, Windows would otherwise show Python's)."""
    import ctypes
    u = ctypes.windll.user32
    u.FindWindowW.restype = ctypes.c_void_p
    u.LoadImageW.restype = ctypes.c_void_p
    u.SendMessageW.argtypes = [ctypes.c_void_p, ctypes.c_uint, ctypes.c_void_p, ctypes.c_void_p]
    hwnd = u.FindWindowW(None, title)
    if not hwnd:
        return
    for which, size in ((0, 32), (1, 64)):                              # small (title bar), big (taskbar)
        handle = u.LoadImageW(None, ICON, 1, size, size, 0x10)
        if handle:
            u.SendMessageW(hwnd, 0x80, which, handle)


def main():
    import ctypes
    import webview
    from webview.dom import DOMEventHandler
    shutil.rmtree(WORK, ignore_errors=True)
    shutil.rmtree(CAST, ignore_errors=True)
    api = Api()
    window = webview.create_window(TITLE, os.path.join(HERE, 'ui', 'index.html'), js_api=api, width=980, height=900, min_size=(760, 500),
                                   background_color='#0d0f14')
    api._window = window

    def dropped(e):
        paths = [f.get('pywebviewFullPath') for f in (e.get('dataTransfer') or {}).get('files', [])]
        api._add([p for p in paths if p])
        window.evaluate_js('refresh()')

    window.events.shown += lambda: set_icon(TITLE)
    if not FROZEN:                                                    # the installed .exe is grouped with its own taskbar pin without this
        ctypes.windll.shell32.SetCurrentProcessExplicitAppUserModelID('SpatialUNLEASH.App')

    def bind():
        window.dom.document.events.dragover += DOMEventHandler(lambda e: None, True, True)
        window.dom.document.events.drop += DOMEventHandler(dropped, True, True)

    if api._load()['prefs'].get('autoFind', True):
        api.search_devices()
    webview.start(bind)
    api.cancel()
    api._player.close()


def selftest(src, folder):
    """Hidden check of an installed program: Smart 7.1 from `src`, saved as FLAC in `folder`, then a TV copy (Atmos). Writes selftest.json there."""
    out = {}
    try:
        import smart_engine
        os.makedirs(folder, exist_ok=True)
        wav = os.path.join(folder, 'selftest.wav')
        out['smart'] = smart_engine.make(src, wav, '7.1')
        encode(wav, src, os.path.join(folder, 'selftest (7.1).flac'), 'flac')
        os.remove(wav)
        p = player.Player(os.path.join(folder, 'cast'))
        out['cast'] = p._prepare(os.path.join(folder, 'selftest (7.1).flac'), 8, True)[2]
        out['ui'] = os.path.isfile(os.path.join(HERE, 'ui', 'index.html'))
        out['voices'] = len(natural_voice.NaturalVoiceMixin().nv_status()['voices'])
        out['speaks'] = bool(natural_voice.NaturalVoiceMixin().nv_speak('Spatial Unleash is ready.', 'en_GB-jenny_dioco-medium').get('audio'))
        out['listen'] = bool(listen.installed()[0])
        out['ok'] = True
    except Exception as exc:
        out['error'] = repr(exc)
    with open(os.path.join(folder, 'selftest.json'), 'w', encoding='utf-8') as f:
        json.dump(out, f)


if __name__ == '__main__':
    if len(sys.argv) == 4 and sys.argv[1] == '--selftest':
        selftest(sys.argv[2], sys.argv[3])
    else:
        main()
