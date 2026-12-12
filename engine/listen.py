"""Timed lyrics made by listening, for songs no lyrics service knows: whisper.cpp on this PC (the recogniser MiniDisc Manager uses); no audio is sent anywhere.
It listens to the centre channel of the surround file first, which is mostly the lead voice, and to the whole mix only if that gives nothing."""
import os
import re
import subprocess
import sys
import tempfile

import lyrics
import spatial

MODEL = 'ggml-small-q5_1.bin'
_NOISE = re.compile(r'^[\s\[\(\*♪♫#_-]*(?:music|musik|musique|applause|silence|laughter|singing|instrumental|blank_audio|inaudible|no speech)?[\s\]\)\*♪♫#_.-]*$', re.I)


def folder():
    inside = os.path.join(getattr(sys, '_MEIPASS', spatial.HERE), 'whisper')
    if os.path.isdir(inside):
        return inside
    return os.path.join(os.environ.get('LOCALAPPDATA') or os.path.expanduser('~'), 'SpatialUNLEASH', 'whisper')


def installed():
    exe = next((os.path.join(r, 'whisper-cli.exe') for r, _d, f in os.walk(os.path.join(folder(), 'bin')) if 'whisper-cli.exe' in f), '')
    model = os.path.join(folder(), MODEL)
    return (exe, model) if exe and os.path.isfile(model) else (None, None)


def _tidy(lrc):
    """Whisper on music invents "[Music]" lines and sometimes loops on one phrase: drop the first and cut the second short. '' when nothing usable is left."""
    out, last, run = [], None, 0
    for stamp, text in lyrics.parse_lrc(lrc):
        text = text.strip()
        if _NOISE.match(text):
            continue
        run = run + 1 if text.lower() == last else 1
        last = text.lower()
        if run <= 2:
            out.append((stamp, text))
    if len(out) < 3 or len({x[1].lower() for x in out}) < max(2, len(out) // 6):
        return ''
    return '\n'.join('[%02d:%05.2f]%s' % (int(s // 60), s % 60, x) for s, x in out)


def listen(path, progress, cancel):
    """Timed lyrics (LRC text) for the surround file `path`; '' when no words could be made out. progress(0..100); cancel is a threading.Event."""
    exe, model = installed()
    if not exe:
        raise RuntimeError('The speech recogniser is not on this computer.')
    with tempfile.TemporaryDirectory(prefix='su-listen-') as tmp:
        for attempt, mix in enumerate((['-af', 'pan=mono|c0=FC'], [])):
            wav, base = os.path.join(tmp, '%d.wav' % attempt), os.path.join(tmp, 'heard%d' % attempt)
            r = subprocess.run([spatial.FFMPEG, '-v', 'error', '-y', '-i', path, '-vn', '-map', '0:a:0'] + mix + ['-ac', '1', '-ar', '16000', '-c:a', 'pcm_s16le', wav],
                               capture_output=True, creationflags=spatial.NOWIN)
            if r.returncode:
                raise RuntimeError('The file could not be read.')
            threads = max(2, min(8, (os.cpu_count() or 4) - 1))
            proc = subprocess.Popen([exe, '-m', model, '-f', wav, '-of', base, '-olrc', '-pp', '-l', 'auto', '-t', str(threads), '-mc', '0', '-sns', '-ml', '60', '-sow'],
                                    cwd=os.path.dirname(exe), stdout=subprocess.DEVNULL, stderr=subprocess.PIPE, text=True, encoding='utf-8', errors='replace', creationflags=spatial.NOWIN)
            try:
                for line in proc.stderr:
                    if cancel.is_set():
                        return ''
                    m = re.search(r'progress\s*=\s*(\d+)%', line)
                    if m:
                        progress(int(m.group(1)))
                proc.wait()
            finally:
                if proc.poll() is None:
                    proc.kill()
                    proc.wait()
            if proc.returncode or not os.path.isfile(base + '.lrc'):
                raise RuntimeError('The speech recogniser stopped.')
            with open(base + '.lrc', encoding='utf-8', errors='replace') as f:
                text = _tidy(f.read())
            if text:
                return text
    return ''
