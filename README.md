# <img src="branding/logo.png" width="64" alt=""> Spatial UNLEASH

**Turns the stereo music on your PC into 5.1 and 7.1 surround sound, then plays it.** Your originals are never changed.

**[Download the Windows installer](https://github.com/vinnypowell/spatial-unleash/releases/latest)** (Windows 10 or 11, 64-bit)

## What it does

- **Creates surround** from ordinary stereo tracks or whole folders. *Smart* separates voice, piano, drums, bass and the rest and places each one around you; *Standard* is a quick upmix.
- **Saves** FLAC (5.1 or 7.1, lossless) or Dolby Digital Plus in an .mp4 (5.1).
- **Plays** on this PC (stereo), on a Google TV (5.1, and 7.1 as Dolby Atmos) or on Sonos (surround on Arc and Beam, stereo on other speakers), carrying on down the list without gaps.
- **Supernova**, a display that shows what every speaker is doing, full screen on the PC and on the TV.
- **Lyrics** that follow the music, found online, searched by title and artist, or written by listening to the track on your PC.
- **Spoken prompts** with offline British voices.

Surround made from stereo is an estimate, not a real surround mix. A better source (FLAC, WAV) gives a better result.

## Installing

1. Download the Setup file from [Releases](https://github.com/vinnypowell/spatial-unleash/releases/latest) and run it. It is not signed, so Windows may show "Windows protected your PC": choose **More info**, then **Run anyway**.
2. It installs for your user only; no administrator rights are needed.
3. The first time you play to a TV or speaker, Windows asks about the firewall. **Allow** it on private networks, or the device cannot fetch the music.

It needs the Microsoft Edge WebView2 runtime, which Windows 11 and current Windows 10 already have. Smart surround is heavy work: allow about a minute a track, and at least 8 GB of memory.

## Privacy

Separation, voices and listening all run on your PC. The only things sent out are a track's **title, artist and length** to lyric services when lyrics are looked up (switch off in Settings), and the music itself to the TV or speaker **on your own network** that you choose.

## Running from the source

Python 3.12 with `pip install -r requirements.txt`, then `Spatial-UNLEASH.bat`. The large parts are not in the repository: copy the `runtime`, `models`, `tts` and `whisper` folders from an installed copy (inside its `_internal` folder) next to `unleash_app.py`.

## Credits and licence

The program's own code is under the MIT licence (`LICENSE.txt`). Everything it includes is listed in `THIRD-PARTY-NOTICES.txt`, including Deezer's Spleeter, the Ultimate Vocal Remover developers' karaoke model, FFmpeg, ONNX Runtime, Piper and Whisper.

Dolby, Dolby Atmos and Dolby Digital Plus are trademarks of Dolby Laboratories. This program is not made or certified by Dolby, and is not connected with Sonos or Google.
