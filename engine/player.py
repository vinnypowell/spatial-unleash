"""Plays a finished surround file on a Google TV (Cast) or a Sonos room.

The device fetches the sound from a small web server on this PC. What it is sent is a temporary copy, removed when playback stops:
  Google TV and Sonos Arc / Beam : Dolby Digital Plus 5.1; a 7.1 file is sent as Dolby Atmos (atmos.py)
  other Sonos speakers           : stereo"""
import base64
import concurrent.futures
import hashlib
import http.server
import json
import os
import re
import secrets
import shutil
import subprocess
import threading
import time
import urllib.request
import wave

import chromecast
import numpy as np
import sonos
import spatial

NAMES_71 = 'FL FR FC LFE BL BR SL SR'.split()


def _ffmpeg(args, out):
    r = subprocess.run([spatial.FFMPEG, '-hide_banner', '-loglevel', 'error', '-y'] + args + [out], capture_output=True, creationflags=spatial.NOWIN)
    if r.returncode:
        raise spatial.SpatialError('The file could not be prepared: %s' % r.stderr.decode('utf-8', 'replace').strip()[-200:])


def _handler(player):
    class Handler(http.server.BaseHTTPRequestHandler):
        protocol_version = 'HTTP/1.1'

        def log_message(self, *args):
            pass

        def _head(self, code, extra):
            self.send_response(code)
            self.send_header('Access-Control-Allow-Origin', '*')            # the TV's player is a web page from another address
            self.send_header('Access-Control-Allow-Headers', '*')
            for k, v in extra:
                self.send_header(k, v)
            self.end_headers()

        def do_OPTIONS(self):
            self._head(200, [('Content-Length', '0')])

        def do_HEAD(self):
            self._serve(False)

        def do_GET(self):
            self._serve(True)

        def do_POST(self):                                          # the window hands over the TV picture: only from this PC
            parts = self.path.split('?')[0].strip('/').split('/')
            data = self.rfile.read(int(self.headers.get('Content-Length') or 0))
            v = player._video
            if self.client_address[0] != '127.0.0.1' or len(parts) < 3 or parts[0] != player._token or parts[1] != 'frames' or not v or v['id'] != parts[2]:
                return self._head(410, [('Content-Length', '0')])
            try:
                if len(parts) == 4 and parts[3] == 'fail':
                    v['failed'] = True
                elif len(parts) == 4 and parts[3] == 'end':
                    player._playlist(v, ended=True)
                else:
                    player._segment(v, data)
            except (OSError, ValueError, subprocess.SubprocessError, spatial.SpatialError) as exc:
                player._log('TV picture: %s' % exc)
                v['failed'] = True
                return self._head(410, [('Content-Length', '0')])
            self._head(200, [('Content-Length', '0')])

        def _serve(self, body):
            parts = self.path.split('?')[0].strip('/').split('/')
            entry = (player._files.get(parts[1]) or player._mon.get(parts[1])) if len(parts) == 2 and parts[0] == player._token else None
            v = player._video
            if not entry and v and len(parts) == 3 and parts[0] == player._token and parts[1] == v['id'] and re.match(r'^(index\.m3u8|seg\d+\.ts)$', parts[2]):
                try:                                                # read whole and closed at once: ffmpeg replaces the playlist all the time
                    with open(os.path.join(v['folder'], parts[2]), 'rb') as f:
                        blob = f.read()
                except OSError:
                    return self._head(404, [('Content-Length', '0')])
                self._head(200, [('Content-Type', 'application/x-mpegurl' if parts[2].endswith('m3u8') else 'video/mp2t'), ('Cache-Control', 'no-cache'), ('Content-Length', str(len(blob)))])
                if body:
                    try:
                        self.wfile.write(blob)
                    except (OSError, ValueError):
                        pass
                return
            if not entry:
                return self._head(404, [('Content-Length', '0')])
            path, mime = entry
            try:
                total = os.path.getsize(path)
                start, end, code, extra = 0, total - 1, 200, []
                m = re.match(r'bytes=(\d*)-(\d*)$', self.headers.get('Range', ''))
                if m and (m.group(1) or m.group(2)):
                    if m.group(1):
                        start = int(m.group(1))
                        end = min(int(m.group(2)), total - 1) if m.group(2) else total - 1
                    else:
                        start = max(total - int(m.group(2)), 0)
                    if start > end:
                        return self._head(416, [('Content-Range', 'bytes */%d' % total), ('Content-Length', '0')])
                    code, extra = 206, [('Content-Range', 'bytes %d-%d/%d' % (start, end, total))]
                self._head(code, extra + [('Content-Type', mime), ('Accept-Ranges', 'bytes'), ('Content-Length', str(end - start + 1))])
                if body:
                    with open(path, 'rb') as f:
                        f.seek(start)
                        left = end - start + 1
                        while left > 0:
                            data = f.read(min(65536, left))
                            if not data:
                                break
                            self.wfile.write(data)
                            left -= len(data)
            except (OSError, ValueError):
                pass                                                        # the player went away
    return Handler


class Player:
    def __init__(self, work, log=None):
        self._work = work
        self._log = log or (lambda text: None)
        self._devices = {}                                                  # key -> {'key', 'name', 'kind': 'tv' | 'sonos', 'ip', 'surround'}
        self._files = {}                                                    # name -> (path, mime)
        self._mon = {}                                                      # the stereo copy the window itself plays or watches
        self._token = secrets.token_hex(12)
        self._server = None
        self._lock = threading.RLock()
        self._now = None                                                    # {'dev', 'title', 'previous', 'started'}
        self._busy = ''
        self._error = ''
        self._searching = False
        self._video = None                                                  # the TV stream being made: {'id', 'folder', 'proc', 'audio', 'failed', 'cancelled'}

    # ---- devices ----------------------------------------------------------------------------------------------------------------------
    @staticmethod
    def _soundbar(ip):
        try:
            with urllib.request.urlopen('http://%s:1400/xml/device_description.xml' % ip, timeout=3) as r:
                m = re.search(r'<modelName>([^<]*)</modelName>', r.read().decode('utf-8', 'replace'))
            return bool(m and re.search(r'\b(Arc|Beam)\b', m.group(1)))
        except OSError:
            return False

    def search(self):
        if self._searching:
            return
        self._searching = True

        def run():
            found = {}
            try:
                for ip, name in chromecast.discover().items():
                    found['tv:' + ip] = {'key': 'tv:' + ip, 'name': name, 'kind': 'tv', 'ip': ip, 'surround': True}
            except Exception as exc:
                self._log('TV search: %s' % exc)
            try:
                for room in sonos.rooms():
                    ip = room['ip']
                    found['sonos:' + ip] = {'key': 'sonos:' + ip, 'name': room['name'], 'kind': 'sonos', 'ip': ip, 'surround': self._soundbar(ip)}
            except Exception as exc:
                self._log('Sonos search: %s' % exc)
            self._devices = found
            self._searching = False
        threading.Thread(target=run, daemon=True).start()

    # ---- the temporary copy -----------------------------------------------------------------------------------------------------------
    def _prepare(self, path, channels, surround):
        os.makedirs(self._work, exist_ok=True)
        stem = hashlib.sha1(('%s|%s|%s' % (path, os.path.getmtime(path), surround)).encode('utf-8')).hexdigest()[:16]
        if not surround:
            name, mime = stem + '.flac', 'audio/flac'
            _ffmpeg(['-i', path, '-vn', '-map_metadata', '-1', '-ac', '2', '-ar', '44100', '-sample_fmt', 's16'], os.path.join(self._work, name))
            return name, mime, 'stereo'
        name, mime = stem + '.mp4', 'audio/mp4'
        out = os.path.join(self._work, name)
        if channels == 8:
            try:
                import atmos
                atmos.build([{'path': path, 'names': NAMES_71}], out, spatial.FFMPEG, spatial.NOWIN, self._log)
                return name, mime, 'Dolby Atmos (from 7.1)'
            except Exception as exc:
                self._log('Dolby Atmos not used: %s' % exc)
        layout = ['-ac', '6'] if channels > 6 else []
        _ffmpeg(['-i', path, '-vn', '-map', '0:a:0', '-map_metadata', '-1'] + layout + ['-c:a', 'eac3', '-b:a', '640k', '-ar', '48000', '-movflags', '+faststart', '-f', 'mp4'], out)
        return name, mime, 'Dolby Digital Plus 5.1'

    def _serve_start(self):
        if self._server is None:
            self._server = http.server.ThreadingHTTPServer(('0.0.0.0', 0), _handler(self))
            self._server.daemon_threads = True
            threading.Thread(target=self._server.serve_forever, daemon=True).start()

    def _url(self, ip, name, lan=None):
        lan = lan or sonos.local_ip_towards(ip)
        self._serve_start()
        return 'http://%s:%d/%s/%s' % (lan, self._server.server_address[1], self._token, name)

    # ---- what the window plays / draws ----------------------------------------------------------------------------------------------
    def monitor(self, items):
        """`items` [(path, channels)] joined end to end: a stereo copy for the window's player, how loud every channel is 20 times a second, and where each track starts."""
        folder = os.path.join(self._work, 'mon')
        shutil.rmtree(folder, ignore_errors=True)
        os.makedirs(folder, exist_ok=True)
        eight = any(c == 8 for _p, c in items)
        names = NAMES_71 if eight else NAMES_71[:6]
        n, hz, rate = len(names), 20, 12000

        def decode(path, channels, r, fmt):
            got = subprocess.run([spatial.FFMPEG, '-hide_banner', '-loglevel', 'error', '-i', path, '-vn', '-map', '0:a:0', '-f', fmt, '-ar', str(r), '-ac', str(channels), 'pipe:1'],
                                 capture_output=True, creationflags=spatial.NOWIN)
            if got.returncode:
                raise spatial.SpatialError('A file could not be read: %s' % os.path.basename(path))
            return got.stdout
        wav = os.path.join(folder, 'all.wav')
        starts, levels, total = [], [], 0
        def read(item):                                                    # one track: its stereo sound and its channels
            path, channels = item
            have = 8 if channels == 8 else 6
            return decode(path, 2, 44100, 's16le'), have, decode(path, have, rate, 'f32le')
        with wave.open(wav, 'wb') as w, concurrent.futures.ThreadPoolExecutor(4) as pool:
            w.setnchannels(2)
            w.setsampwidth(2)
            w.setframerate(44100)
            for sound, have, multi in pool.map(read, items):
                starts.append(total / 44100.0)
                w.writeframes(sound)
                before, total = total, total + len(sound) // 4
                want = round(total * rate / 44100) - round(before * rate / 44100)          # exactly this track's share, so nothing drifts over a long list
                x = np.frombuffer(multi, dtype='<f4').reshape(-1, have)
                full = np.zeros((want, n), np.float32)
                full[:min(want, len(x)), :have] = x[:want]
                levels.append(full)
        x = np.concatenate(levels)
        win = rate // hz
        frames = len(x) // win
        db = 20 * np.log10(np.sqrt((x[:frames * win].reshape(frames, win, n).astype(np.float64) ** 2).mean(axis=1)) + 1e-9)
        data = np.clip((db + 60) / 60 * 255, 0, 255).astype(np.uint8).tobytes()
        name = secrets.token_hex(8) + '.wav'
        os.replace(wav, os.path.join(folder, name))
        self._mon = {name: (os.path.join(folder, name), 'audio/wav')}
        ends = starts[1:] + [total / 44100.0]
        return {'url': self._url(None, name, lan='127.0.0.1'), 'names': names, 'hz': hz, 'frames': frames, 'data': base64.b64encode(data).decode('ascii'),
                'spans': [[a, b - a] for a, b in zip(starts, ends)]}

    # ---- playing with a picture on the TV ------------------------------------------------------------------------------------------------
    @staticmethod
    def _sound_frames(data):
        """The Dolby Digital Plus frames of a raw stream (each is 1536 samples, 32 ms)."""
        frames, i = [], 0
        while i + 4 <= len(data) and data[i] == 0x0B and data[i + 1] == 0x77:
            size = ((((data[i + 2] & 7) << 8) | data[i + 3]) + 1) * 2
            frames.append(data[i:i + size])
            i += size
        return frames

    def _playlist(self, v, ended=False):
        v['ended'] = v.get('ended', False) or ended
        text = ['#EXTM3U', '#EXT-X-VERSION:3', '#EXT-X-TARGETDURATION:2', '#EXT-X-MEDIA-SEQUENCE:0', '#EXT-X-PLAYLIST-TYPE:EVENT']
        for n, seconds in enumerate(v['pieces']):
            text += ['#EXTINF:%.3f,' % seconds, 'seg%05d.ts' % n]
        if v['ended']:
            text.append('#EXT-X-ENDLIST')
        path = os.path.join(v['folder'], 'index.m3u8')
        with open(path + '.part', 'w', encoding='utf-8') as f:
            f.write('\n'.join(text) + '\n')
        for attempt in range(50):                                          # Windows: not while the TV's request has the old one open
            try:
                return os.replace(path + '.part', path)
            except PermissionError:
                time.sleep(0.02)

    def _segment(self, v, picture):
        """One piece: up to 60 pictures (30 a second, starting with a key frame) and the sound of the same moment."""
        n = len(v['pieces'])
        start = n * 2.0
        first, end = int(start / 0.032), int((start + 2.0) / 0.032)
        while len(v['sound']) < end and not v['sound_done'] and not v['cancelled']:
            time.sleep(0.05)
        sound = b''.join(v['sound'][first:end])
        if not sound or not picture:
            return
        vid, aud, out = (os.path.join(v['folder'], x) for x in ('in.h264', 'in.ec3', 'seg%05d.ts' % n))
        with open(vid, 'wb') as f:
            f.write(picture)
        with open(aud, 'wb') as f:
            f.write(sound)
        r = subprocess.run([spatial.FFMPEG, '-hide_banner', '-loglevel', 'error', '-y', '-f', 'h264', '-framerate', '30', '-i', vid,
                            '-itsoffset', '%.6f' % (first * 0.032 - start), '-f', 'eac3', '-i', aud, '-map', '0:v:0', '-map', '1:a:0', '-c', 'copy', '-bsf:v', 'setts=ts=N/30/TB',
                            '-avoid_negative_ts', 'disabled', '-output_ts_offset', '%.3f' % (start + 1.0), '-muxdelay', '0', '-muxpreload', '0', '-f', 'mpegts', out],
                           capture_output=True, timeout=60, creationflags=spatial.NOWIN)
        if r.returncode:
            raise spatial.SpatialError(r.stderr.decode('utf-8', 'replace').strip()[-200:])
        v['pieces'].append(2.0)
        self._playlist(v)

    def _drop_video(self):
        v, self._video = self._video, None
        if not v:
            return
        v['cancelled'] = True
        shutil.rmtree(v['folder'], ignore_errors=True)

    def _make_sound(self, v, items):
        """The Dolby sound of the whole list, joined sample for sample, added to v['sound'] frame by frame (Atmos when there is 7.1 in it)."""
        try:
            if any(c == 8 for _p, c in items):
                import atmos
                st = atmos.Stream(spatial.FFMPEG, spatial.NOWIN, self._log)
                try:
                    for path, channels in items:
                        names = NAMES_71 if channels == 8 else NAMES_71[:6]
                        for rows in atmos.decode_rows(spatial.FFMPEG, path, len(names), spatial.NOWIN):
                            if v['cancelled']:
                                return
                            st.add(rows, names)
                            v['sound'].extend(st.frames())
                    v['sound'].extend(st.finish())
                finally:
                    st.kill()
            else:
                enc = subprocess.Popen([spatial.FFMPEG, '-hide_banner', '-loglevel', 'error', '-f', 's16le', '-ar', '48000', '-ac', '6', '-channel_layout', '5.1', '-i', 'pipe:0',
                                        '-c:a', 'eac3', '-b:a', '640k', '-f', 'eac3', '-flush_packets', '1', 'pipe:1'],
                                       stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, creationflags=spatial.NOWIN)

                def feed():
                    try:
                        for path, _channels in items:
                            dec = subprocess.Popen([spatial.FFMPEG, '-hide_banner', '-loglevel', 'error', '-i', path, '-vn', '-map', '0:a:0', '-f', 's16le', '-ar', '48000', '-ac', '6', 'pipe:1'],
                                                   stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, creationflags=spatial.NOWIN)
                            while not v['cancelled']:
                                block = dec.stdout.read(1 << 18)
                                if not block:
                                    break
                                enc.stdin.write(block)
                            dec.kill()
                            dec.wait()
                        enc.stdin.close()
                    except (OSError, ValueError):
                        pass
                threading.Thread(target=feed, daemon=True).start()
                left = b''
                while not v['cancelled']:
                    block = enc.stdout.read1(1 << 16)
                    if not block:
                        break
                    left += block
                    frames = self._sound_frames(left)
                    if frames and sum(map(len, frames)) > len(left):        # the last one is not all here yet
                        frames.pop()
                    v['sound'].extend(frames)
                    left = left[sum(map(len, frames)):]
                enc.kill()
                enc.wait()
        except Exception as exc:
            self._log('TV sound: %s' % exc)
            v['failed'] = True
        finally:
            v['sound_done'] = True

    def play_video(self, items, title, key):
        """Gets the surround sound ready and returns where the window should send the picture: {'id', 'post'}. The TV is started once enough has arrived."""
        dev = self._devices.get(key)
        if not dev or dev['kind'] != 'tv' or self._busy:
            return {'error': 'The TV is busy. Try again.' if self._busy else 'That TV is not there any more.'}
        self._busy, self._error = 'Preparing %s…' % title, ''
        try:
            with self._lock:
                if self._now:
                    self._stop()
                self._drop_video()
                vid = secrets.token_hex(6)
                folder = os.path.join(self._work, 'tv-' + vid)
                os.makedirs(folder, exist_ok=True)
                self._video = v = {'id': vid, 'folder': folder, 'sound': [], 'sound_done': False, 'pieces': [], 'audio': '', 'failed': False, 'cancelled': False}
                sound = 'Dolby Atmos (from 7.1)' if any(c == 8 for _p, c in items) else 'Dolby Digital Plus 5.1'
                threading.Thread(target=self._make_sound, args=(v, items), daemon=True).start()
                self._files = {}
                url = self._url(dev['ip'], vid + '/index.m3u8')
                post = self._url(None, 'frames/' + vid, lan='127.0.0.1')
        except Exception as exc:
            self._busy, self._error = '', str(exc) or exc.__class__.__name__
            self._log('play: %s' % self._error)
            return {'error': self._error}
        self._busy = 'Making the picture for %s…' % dev['name']
        threading.Thread(target=self._start_video, args=(v, dev, title, sound, url), daemon=True).start()
        return {'id': vid, 'post': post}

    def _start_video(self, v, dev, title, sound, url):
        try:
            began = time.time()
            while not v['cancelled'] and not v['failed']:                  # about eight seconds in hand before the TV starts
                if len(v['pieces']) >= 4 or v.get('ended'):
                    break
                if time.time() - began > 90:
                    v['failed'] = True
                time.sleep(0.25)
            with self._lock:
                if v['cancelled']:
                    return
                self._busy = 'Starting on %s…' % dev['name']
                shown = False
                if not v['failed']:
                    try:
                        chromecast.Device(dev['ip']).play_url(url, title, 'application/x-mpegurl', video=True, confirm=True)
                        shown = True
                    except Exception as exc:
                        self._log('TV picture: %s' % exc)
                if v['cancelled']:
                    return
                if not shown:
                    self._drop_video()
                    raise spatial.SpatialError('The TV did not start the picture. Try again.')
                self._now = {'dev': dev, 'title': title, 'sound': sound, 'previous': None, 'started': time.time()}
        except Exception as exc:
            self._error = str(exc) or exc.__class__.__name__
            self._log('play: %s' % self._error)
        finally:
            if self._video is v or not self._video:
                self._busy = ''

    # ---- playing ------------------------------------------------------------------------------------------------------------------------
    def play(self, path, channels, title, key, rest=()):
        dev = self._devices.get(key)
        if not dev or self._busy:
            return
        self._busy, self._error = 'Preparing %s…' % title, ''

        def run():
            try:
                with self._lock:
                    self._drop_video()
                    previous = self._now['previous'] if self._now and self._now['dev']['key'] == key else None
                    if self._now and self._now['dev']['key'] != key:
                        self._stop()
                    name, mime, sound = self._prepare(path, channels, dev['surround'])
                    self._files = {name: (os.path.join(self._work, name), mime)}
                    url = self._url(dev['ip'], name)
                    self._busy = 'Starting on %s…' % dev['name']
                    if dev['kind'] == 'tv':
                        chromecast.Device(dev['ip']).play_url(url, title, mime, confirm=True)
                    else:
                        if previous is None:                               # a soundbar on its TV input is put back there afterwards
                            info = sonos._soap(dev['ip'], sonos.AVT, 'GetMediaInfo', '<InstanceID>0</InstanceID>')
                            previous = sonos._tag(info, 'CurrentURI')
                        sonos.Speaker(dev['ip']).play_url(url, title, mime)
                    self._now = {'dev': dev, 'title': title, 'sound': sound, 'previous': previous, 'started': time.time()}
                    self._tidy(name)
                    if dev['kind'] == 'sonos' and rest:
                        self._now.update(queue=[(path, channels, title)] + list(rest), index=0, urls={url: 0})
                        threading.Thread(target=self._line_up, args=(self._now,), daemon=True).start()
            except Exception as exc:
                self._error = str(exc) or exc.__class__.__name__
                self._log('play: %s' % self._error)
            finally:
                self._busy = ''
        threading.Thread(target=run, daemon=True).start()

    def _line_up(self, now):
        """Gets the track after the current one ready and tells the Sonos room, which then goes on to it with no break."""
        i = now['index'] + 1
        if i >= len(now['queue']):
            return
        try:
            path, channels, title = now['queue'][i]
            name, mime, _sound = self._prepare(path, channels, now['dev']['surround'])
            if self._now is not now:
                return
            self._files[name] = (os.path.join(self._work, name), mime)
            url = self._url(now['dev']['ip'], name)
            now['urls'][url] = i
            sonos.Speaker(now['dev']['ip']).set_next(url, title, mime)
        except Exception as exc:
            self._log('next track: %s' % exc)

    def _tidy(self, keep=''):
        try:
            for f in os.listdir(self._work):
                if f not in (keep, 'mon') and not (self._video and f in (self._video['audio'], 'tv-' + self._video['id'])):
                    p = os.path.join(self._work, f)
                    shutil.rmtree(p, ignore_errors=True) if os.path.isdir(p) else os.remove(p)
        except OSError:
            pass

    def _device(self):
        d = self._now['dev']
        return chromecast.Device(d['ip']) if d['kind'] == 'tv' else sonos.Speaker(d['ip'])

    def _restore(self):
        previous = self._now.get('previous') or ''
        if self._now['dev']['kind'] == 'sonos' and previous.startswith('x-sonos-htastream:'):
            ip = self._now['dev']['ip']
            sonos._soap(ip, sonos.AVT, 'SetAVTransportURI', '<InstanceID>0</InstanceID><CurrentURI>%s</CurrentURI><CurrentURIMetaData></CurrentURIMetaData>' % previous)
            sonos.Speaker(ip).play()

    def _stop(self):
        if not self._now:
            return
        try:
            d = self._device()
            d.control('stop') if self._now['dev']['kind'] == 'tv' else d.stop()
            self._restore()
        except Exception as exc:
            self._log('stop: %s' % exc)
        self._now, self._files = None, {}
        self._drop_video()
        self._tidy()

    def control(self, action):
        if action == 'stop' and self._video and not self._now:             # stopped while the picture was still being made
            self._drop_video()
            self._busy = ''
        with self._lock:
            if not self._now:
                return
            if action == 'stop':
                return self._stop()
            d = self._device()
            try:
                d.control(action) if self._now['dev']['kind'] == 'tv' else getattr(d, action)()
            except Exception as exc:
                self._error = str(exc)

    def _bar(self, dev, soundbar):
        """The Sonos room chosen in Settings as the soundbar behind the TV, for a TV; otherwise None. A TV passes each volume step on to its soundbar slowly."""
        if dev['kind'] != 'tv' or not soundbar:
            return None
        return next((d for d in self._devices.values() if d['kind'] == 'sonos' and d['name'] == soundbar), None)

    def set_volume(self, key, value, soundbar=''):
        dev = self._devices.get(key)
        if not dev:
            return
        bar = self._bar(dev, soundbar)
        if bar:
            try:
                return sonos.Speaker(bar['ip']).set_volume(value)
            except Exception as exc:
                self._log('the soundbar did not answer (%s); using the TV volume' % exc)
        try:
            (chromecast.Device if dev['kind'] == 'tv' else sonos.Speaker)(dev['ip']).set_volume(value)
        except Exception as exc:
            self._error = str(exc)

    def volume(self, key, soundbar=''):
        dev = self._devices.get(key)
        if not dev:
            return None
        for d in [x for x in (self._bar(dev, soundbar), dev) if x]:
            try:
                return (chromecast.Device if d['kind'] == 'tv' else sonos.Speaker)(d['ip']).volume()
            except Exception:
                pass
        return None

    def state(self):
        out = {'devices': sorted(self._devices.values(), key=lambda d: d['name'].lower()), 'searching': self._searching, 'busy': self._busy,
               'error': self._error, 'playing': None}
        if self._now and not self._busy and self._lock.acquire(blocking=False):
            try:
                st = self._device().status()
                self._now['misses'] = 0
                if 'queue' in self._now:                                    # which of the list is the room on now?
                    i = self._now['urls'].get(self._device().current_uri())
                    if i is not None and i != self._now['index']:
                        self._now.update(index=i, title=self._now['queue'][i][2], started=time.time())
                        threading.Thread(target=self._line_up, args=(self._now,), daemon=True).start()
                if st['state'] == 'ready' and time.time() - self._now['started'] > 6:      # it ended (or was stopped on the device)
                    self._restore()
                    self._now, self._files = None, {}
                    self._drop_video()
                    self._tidy()
                else:
                    out['playing'] = {'title': self._now['title'], 'device': self._now['dev']['name'], 'key': self._now['dev']['key'],
                                      'sound': self._now['sound'], 'paused': st['state'] == 'paused', 'seconds': st['seconds'], 'index': self._now.get('index')}
            except Exception as exc:
                self._now['misses'] = self._now.get('misses', 0) + 1
                self._log('status: %s' % exc)
                if self._now['misses'] >= 8:
                    self._error = str(exc)
                    self._now, self._files = None, {}
                else:
                    out['playing'] = {'title': self._now['title'], 'device': self._now['dev']['name'], 'key': self._now['dev']['key'],
                                      'sound': self._now['sound'], 'paused': False, 'seconds': int(time.time() - self._now['started'])}
            finally:
                self._lock.release()
        return out

    def close(self):
        with self._lock:
            self._stop()
        if self._server:
            self._server.shutdown()
