# The LeadPure launch film

The 54-second launch film on the landing page and in the README, with a voiceover. Every frame is drawn by one HTML page (`launch.src.html`) as a pure function of time, then rendered to MP4 at 60 fps with motion blur. The product is rebuilt as vector shapes, not screenshots, and every address in it is an example.

**Evergreen by design:** no version numbers, links, dates or prices are shown or spoken, so it stays correct as the app changes. Keep it that way when editing.

| Time | Scene | Voiceover |
| --- | --- | --- |
| 0-3.5 s | Hook: Send is clicked, the email bounces | "You hit send. It bounced." |
| 3.5-8.8 s | Reputation gauge drops into spam | "Every bounce chips away at your sender reputation, until your emails land in spam." |
| 8.8-14.6 s | Launch reveal: light burst, logo, wordmark | "Introducing LeadPure. The free email checker that tells you which inboxes are real." |
| 14.6-27.6 s | How a check works: the real server, a made-up address, a server that says yes to everything | "It asks each recipient's own mail server..." / "Then it tests a made-up address..." |
| 27.6-32.3 s | Two checks before anything is removed | "And before any address is removed, a second check has to agree." |
| 32.3-40 s | Evidence cards, each on its spoken verdict | "Every answer comes with proof. Safe. Risky. Invalid. Or unknown. Nothing is guessed." |
| 40-47.2 s | A sheet fills in live, privacy, download | "Drop in your sheet, and watch it clean itself, live. Your list stays private, and your contacts never hear a thing." |
| 47.2-54 s | End card | "LeadPure. Free. No signup. Send with confidence." |

| File | What it is |
| --- | --- |
| `launch.src.html` | The film: scenes, camera moves, music and sound effects (`buildAudio`). Beat sheet at the top of the script. |
| `lines.json` | The voiceover, one clip per line so visuals can land on spoken words ("Lead Pure" is spelled that way so it is pronounced right). |
| `vo.py` | Makes the voiceover with [Kokoro](https://github.com/thewh1teagle/kokoro-onnx) locally (voice `af_heart`, speed 0.98). |
| `build.py` | Inlines the fonts and the voiceover into `launch.html`. |
| `render.mjs` | Renders `launch.html` to MP4 with motion blur and its soundtrack. |

Web outputs live in `public/film/`: `leadpure-film.mp4`, `leadpure-film-poster.jpg`, `leadpure-film.vtt` (captions), `leadpure-film-preview.gif`.

## Rebuild it

```bash
mkdir work && cp launch.src.html build.py lines.json vo.py render.mjs work/ && cd work && mkdir fonts
npm i @fontsource-variable/space-grotesk @fontsource-variable/plus-jakarta-sans @fontsource-variable/jetbrains-mono playwright
cp node_modules/@fontsource-variable/space-grotesk/files/space-grotesk-latin-wght-normal.woff2 fonts/grotesk.woff2
cp node_modules/@fontsource-variable/plus-jakarta-sans/files/plus-jakarta-sans-latin-wght-normal.woff2 fonts/jakarta.woff2
cp node_modules/@fontsource-variable/jetbrains-mono/files/jetbrains-mono-latin-wght-normal.woff2 fonts/mono.woff2

pip install kokoro-onnx soundfile
curl -L -o kokoro-v1.0.onnx https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0/kokoro-v1.0.onnx
curl -L -o voices.bin https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0/voices-v1.0.bin
python3 vo.py af_heart 0.98 vo

python3 build.py                                   # -> launch.html (open it to scrub and play)
CHROME_PATH=/usr/bin/google-chrome node render.mjs launch.html check.png --stills 2,6,10.2,18,24,30,36,44,51
CHROME_PATH=/usr/bin/google-chrome node render.mjs launch.html leadpure-film.mp4 60 4 4
```

If a voice line changes length, update `VO_TIMES` in `launch.src.html` (and the scene times that follow it) and the captions in `public/film/leadpure-film.vtt`.
