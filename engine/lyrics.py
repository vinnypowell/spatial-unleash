"""Lyrics by title and artist, from LRCLIB, NetEase Cloud Music and lyrics.ovh (the search is MiniDisc Manager's). Only the title, artist and length are sent."""
import json
import re
import time
import urllib.error
import urllib.parse
import urllib.request

API = 'https://lrclib.net/api'
UA = 'SpatialUNLEASH (personal lyrics lookup)'
SOURCES = {'lr': 'lrclib', 'ne': 'netease', 'ov': 'lyrics.ovh'}
_TS = re.compile(r'\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]')


def _norm(s):
    s = re.sub(r'\([^)]*\)|\[[^\]]*\]', ' ', (s or '').lower())                     # "(Remastered)", "[Live]" ...
    s = re.sub(r'\b(?:feat|ft|featuring)\b.*$', ' ', s)                              # "Song feat. Someone"
    s = re.sub(r'[^a-z0-9]+', ' ', s).strip()
    return re.sub(r'^the ', '', s)


def _split_title(t):
    """(title, artist) to search with. Commercial and compilation discs often hold "ARTIST - TITLE" in the title and no artist: with the artist empty,
    the part before the first " - " (or " -") is taken as the artist, so the lookup is by the real song name."""
    title, artist = (t.get('title') or '').strip(), (t.get('artist') or '').strip()
    m = re.match(r'^(.+?)\s+-\s*(\S.*)$|^(.+?)\s*-\s+(\S.*)$', title)
    if m:
        a, s = (m.group(1), m.group(2)) if m.group(1) else (m.group(3), m.group(4))
        if len(_norm(a)) >= 2 and len(_norm(s)) >= 1 and (not artist or _artist_ok(a, artist)):    # a known artist is also taken off the front of the title
            return s.strip(), artist or a.strip()
    return title, artist


def _artist_ok(a, b):
    """The same artist, allowing for "The Beatles" / "Beatles" and "A & B" / "A"; an unknown artist on either side does not stop a match."""
    a, b = _norm(a), _norm(b)
    if not a or not b or a == b or a in b or b in a:
        return True
    return bool({w for w in a.split() if len(w) > 2} & {w for w in b.split() if len(w) > 2})


def timing_doubtful(text):
    """True when timed lyrics look unreliable: at least 10 lines and a quarter or more of the gaps between neighbouring lines are under 0.6 s (lines flashing past
    in bursts, as when an online service has timed the words of a different recording). Checked against 343 saved timed lyrics: only 2 of them are flagged."""
    ts = [x for x, _ in parse_lrc(text)]
    if len(ts) < 10:
        return False
    gaps = [b - a for a, b in zip(ts, ts[1:])]
    return sum(1 for g in gaps if g < 0.6) >= 0.25 * len(gaps)


def parse_lrc(text):
    """[(seconds, line)] from LRC text (several stamps on one line are fine), sorted; plain text without stamps gives []."""
    out = []
    for raw in (text or '').splitlines():
        stamps = _TS.findall(raw)
        if not stamps:
            continue
        line = _TS.sub('', raw).strip()
        if re.match(r'^\[[a-zA-Z]+:', raw.strip()):                                  # [ar:..] [ti:..] tags are not lyrics
            continue
        for m, s, frac in stamps:
            out.append((int(m) * 60 + int(s) + (int(frac) / (10 ** len(frac)) if frac else 0.0), line))
    out.sort(key=lambda x: x[0])
    return out


def _same(entry, title, artist, seconds):
    if _norm(entry.get('title')) != _norm(title) or abs(float(entry.get('seconds') or 0) - float(seconds or 0)) > 2.5:
        return False
    a, b = _norm(entry.get('artist')), _norm(artist)
    return not a or not b or a == b                                                  # an unknown artist on either side does not stop a match


def _get(url, timeout=20, headers=None, data=None):
    req = urllib.request.Request(url, headers=dict({'User-Agent': UA}, **(headers or {})), data=urllib.parse.urlencode(data).encode() if data else None)
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return json.loads(r.read().decode('utf-8', 'replace'))


# NetEase Cloud Music: a very large catalogue with timed lyrics, no key needed. These two calls are the ones its own web player makes.
NE_HEADERS = {'User-Agent': 'Mozilla/5.0', 'Referer': 'https://music.163.com', 'Cookie': 'appver=2.0.2'}
_CREDIT = re.compile(r'^\s*(?:作词|作曲|编曲|制作人|制作|词|曲|混音|录音|母带|监制|企划|出品|发行|吉他|贝斯|鼓|和声|OP|SP|lyrics by|composed by|written by|produced by|arranged by)\s*[:：]', re.I)


def _ne_clean(lrc):
    """NetEase's lyrics start with credit lines ("作词 : ..."); they are not lyrics."""
    keep = [ln for ln in (lrc or '').replace('\r\n', '\n').split('\n') if not _CREDIT.match(_TS.sub('', ln))]
    return '\n'.join(keep).strip()


def _ne_search(query):
    out = _get('https://music.163.com/api/cloudsearch/pc', headers=NE_HEADERS, data={'s': query, 'type': 1, 'limit': 8, 'offset': 0})
    return [{'id': s['id'], 'title': s.get('name') or '', 'artist': ' & '.join(a.get('name') or '' for a in s.get('ar') or []), 'album': (s.get('al') or {}).get('name') or '',
             'duration': float(s.get('dt') or 0) / 1000} for s in ((out.get('result') or {}).get('songs') or []) if isinstance(s, dict) and s.get('id')]


def _ne_lyric(song_id):
    out = _get('https://music.163.com/api/song/lyric?id=%s&lv=1&kv=1&tv=-1' % song_id, headers=NE_HEADERS)
    text = _ne_clean(((out.get('lrc') or {}).get('lyric')) or '')
    return '' if '纯音乐' in text and len(text) < 120 else text                       # "pure music, please enjoy": an instrumental


def candidates(t, everything=False):
    """Records that could be this track, best first: [{id, source, title, artist, album, duration, gap, synced, score, text, syncedText}]."""
    title, artist = _split_title(t)
    secs = int(t['seconds'])
    if title == '(untitled)' or len(_norm(title)) < 1:
        return []
    found = {}

    def add(source, rid, r_title, r_artist, r_album, duration, plain, syn):
        if not (plain or syn):
            return
        gap = abs(float(duration) - secs) if duration else 0.0                                  # a source that gives no length is not penalised
        score = 100 - min(gap, 30) * 2 + (25 if _norm(r_title) == _norm(title) else 0) + (25 if artist and _norm(r_artist) == _norm(artist) else 0) + (10 if syn else 0)
        stamps = parse_lrc(syn) if syn else []
        found[source + ':' + str(rid)] = {'id': source + ':' + str(rid), 'source': source, 'title': r_title or '', 'artist': r_artist or '', 'album': r_album or '',
                                          'duration': round(float(duration or 0)), 'gap': round(gap), 'synced': bool(syn), 'score': score, 'text': plain, 'syncedText': syn,
                                          'unknownLength': not duration, 'span': stamps[-1][0] if stamps else 0.0}
    busy, answered = [], []                                                     # a service answers 503 now and then: try again once, then move on

    def ask(call, *args):
        for attempt in (0, 1):
            try:
                out = call(*args)
                answered.append(call)
                return out
            except urllib.error.HTTPError as exc:
                if exc.code == 404:
                    answered.append(call)
                    return None
                if exc.code < 500:
                    break                                                       # refused (rate limit, bad request): do not hammer it
                if attempt:
                    busy.append(exc)
                else:
                    time.sleep(1.5)
            except (urllib.error.URLError, OSError, ValueError, TimeoutError) as exc:
                if attempt:
                    busy.append(exc)
                else:
                    time.sleep(1.5)
        return None

    def sure():
        return any(c['synced'] and confident(c, t) for c in found.values())

    # 1. LRCLIB
    def lr_add(r):
        if isinstance(r, dict) and r.get('id') is not None and not r.get('instrumental'):
            add('lr', r['id'], r.get('trackName'), r.get('artistName'), r.get('albumName'), r.get('duration'), (r.get('plainLyrics') or '').strip(), (r.get('syncedLyrics') or '').strip())
    if artist:
        lr_add(ask(lambda q: _get(API + '/get?' + urllib.parse.urlencode(q)), {'track_name': title, 'artist_name': artist, 'duration': secs}))   # no album_name: with it the service answers 503 every time
    for q in ({'track_name': title, 'artist_name': artist} if artist else {'track_name': title}, {'q': (artist + ' ' + title).strip()}):
        for r in (ask(lambda q: _get(API + '/search?' + urllib.parse.urlencode(q)), q) or [])[:15]:
            lr_add(r)
        if len(found) >= 3:
            break
    # 2. NetEase: the search gives the songs, then the lyrics of the most likely few are fetched
    if everything or not sure():
        songs = {}
        clean = re.sub(r'\([^)]*\)|\[[^\]]*\]', ' ', title).strip()
        for q in ((artist + ' ' + clean).strip(), clean):
            for s in ask(_ne_search, q) or []:
                songs.setdefault(s['id'], s)
            if any(_norm(s['title']) == _norm(title) and abs(s['duration'] - secs) <= 10 for s in songs.values()):
                break

        def near(s):
            return (_norm(s['title']) == _norm(title), _artist_ok(s['artist'], artist), -abs(s['duration'] - secs))
        for s in sorted(songs.values(), key=near, reverse=True)[:4]:
            if not (_norm(s['title']) and (_norm(s['title']) in _norm(title) or _norm(title) in _norm(s['title']))):
                continue                                                        # a song with some other name: not worth a request
            text = ask(_ne_lyric, s['id'])
            if text:
                syn = bool(parse_lrc(text))
                add('ne', s['id'], s['title'], s['artist'], s['album'], s['duration'], '' if syn else text, text if syn else '')
    # 3. lyrics.ovh: plain text by artist and title
    if artist and (everything or not any(confident(c, t) for c in found.values())):
        out = ask(lambda: _get('https://api.lyrics.ovh/v1/%s/%s' % (urllib.parse.quote(artist, safe=''), urllib.parse.quote(re.sub(r'\([^)]*\)|\[[^\]]*\]', ' ', title).strip(), safe='')), 12))
        text = re.sub(r'^Paroles de la chanson [^\n]*\n+', '', ((out or {}).get('lyrics') or '').replace('\r\n', '\n')).strip() if isinstance(out, dict) else ''
        if len(text) > 40:
            add('ov', 'x', title, artist, '', 0, text, '')
    if not found and busy and not answered:                                     # only "busy" when no source answered at all
        raise urllib.error.URLError('the lyrics services are busy')
    return sorted(found.values(), key=lambda c: -c['score'])[:10]

def confident(c, t):
    """Good enough to use without asking: the same title and artist (when known) and a length within 10 seconds. A title that is only part of the other
    (a name cut short on the disc) also counts when the artist is known and the length is within 5 seconds. A source without a length needs a known artist."""
    title, artist = _split_title(t)
    a, b = _norm(c['title']), _norm(title)
    if c.get('unknownLength') and not artist:
        return False
    span, secs = c.get('span') or 0.0, float(t.get('seconds') or 0)
    if c.get('synced') and span and secs > 30 and (span > secs + 8 or span < 0.55 * secs):
        return False                                                            # the timed lines end far too early or run past the track: an incomplete or other version
    same = a == b or (len(min(a, b, key=len)) >= 5 and (a in b or b in a) and bool(artist) and c['gap'] <= 5)
    return same and c['gap'] <= 10 and _artist_ok(c['artist'], artist)

