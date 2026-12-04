# The LeadPure film

The 47-second film on the landing page ("How it works"). Every frame is drawn by one HTML page (`film.src.html`) as a pure function of time, then rendered to MP4. The product is rebuilt as vector shapes, not screenshots, and every address in it is an example.

It is **timeless by design**: no version numbers, links, dates or prices are shown or spoken, and it shows how a check works rather than pixel-level UI, so it stays correct as the app changes. Keep it that way when editing.

| File | What it is |
|---|---|
| `film.src.html` | The film: scenes, camera moves, and the synthesised music and sound effects (`buildAudio`). Beat sheet at the top of the script. |
| `lines.json` | The voiceover script ("Lead Pure" is spelled that way so it is pronounced right). |
| `vo.py` | Makes the voiceover with [Kokoro](https://github.com/thewh1teagle/kokoro-onnx) locally (voice `af_heart`, speed 0.94). |
| `build.py` | Inlines the fonts and the voiceover into `film.html`. |
| `render.mjs` | Renders `film.html` to MP4 with motion blur and its soundtrack (normalised to -16 LUFS). |
| `leadpure-film-master.mp4` | The full-quality master. |

Web outputs live in `public/film/`: `leadpure-film.mp4` (compressed, faststart), `leadpure-film-poster.jpg`, `leadpure-film.vtt` (captions).

## Rebuild it

```bash
# in a working folder next to these files
mkdir -p fonts tts
npm i @fontsource-variable/space-grotesk @fontsource-variable/plus-jakarta-sans @fontsource-variable/jetbrains-mono
cp node_modules/@fontsource-variable/space-grotesk/files/space-grotesk-latin-wght-normal.woff2 fonts/grotesk.woff2
cp node_modules/@fontsource-variable/plus-jakarta-sans/files/plus-jakarta-sans-latin-wght-normal.woff2 fonts/jakarta.woff2
cp node_modules/@fontsource-variable/jetbrains-mono/files/jetbrains-mono-latin-wght-normal.woff2 fonts/mono.woff2

pip install kokoro-onnx soundfile
curl -L -o tts/kokoro-v1.0.onnx https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0/kokoro-v1.0.onnx
curl -L -o tts/voices.bin https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0/voices-v1.0.bin
cp lines.json vo.py tts/ && (cd tts && python3 vo.py af_heart 0.94 vo)

python3 build.py                                    # -> film.html (open it to scrub and play)
npm i playwright
CHROME_PATH=/usr/bin/google-chrome node render.mjs film.html sheet.png --stills 1.2,6.9,15.8,22.9,33.4,40.9
CHROME_PATH=/usr/bin/google-chrome node render.mjs film.html leadpure-film.mp4 60 4 4

ffmpeg -i leadpure-film.mp4 -c:v libx264 -preset slow -crf 20 -tune animation -profile:v high -pix_fmt yuv420p -movflags +faststart -c:a aac -b:a 160k -ar 48000 web.mp4
ffmpeg -ss 44.6 -i leadpure-film.mp4 -frames:v 1 -q:v 3 poster.jpg
```

Render at 60 fps with 4 motion-blur samples per frame. The first cut used 30 fps with 2 samples and a `stillimage` web encode at about 1 Mbit/s: moving shapes showed double images and moving text broke into blocks.

If a voice line changes length, update `VO_TIMES` in `film.src.html` so scenes still start with their line, and the captions in `public/film/leadpure-film.vtt`.
