# The LeadPure launch film

A 32-second launch film for the landing page, the README and social posts. Every frame is drawn by one HTML page (`promo.src.html`) as a pure function of time, and its music and sound effects are synthesised in the same page (`buildAudio`), then rendered to MP4 with real motion blur.

**Evergreen by design.** It never shows a version number, date, link, price or user count, so it stays correct as the product changes. Every address in it is an example (`*.example`). Keep it that way when editing.

**Made for muted feeds.** There is no voiceover: every message is on-screen text that lands on the beat, so it works with the sound off.

| Time | Scene |
| --- | --- |
| 0-3.7 s | Hook: you hit Send, BOUNCED stamps pile up, "Still emailing addresses that don't exist?" |
| 3.7-7.5 s | The cost: Bounces. Spam folder (reputation meter drops). Lost deals. |
| 7.5-9.4 s | Drop: meet LEADPURE, the free email checker. |
| 9.4-13.1 s | How it works: a scan line sorts a messy list into four verdicts. Nothing is sent. |
| 13.1-18.8 s | Product: drop in a sheet, watch it fill in live, download the clean list. |
| 18.8-22.5 s | Four honest answers: Safe, Risky, Invalid, Unknown. |
| 22.5-26.3 s | Promises: nothing sent to your contacts, your list stays private, free and no signup. |
| 26.3-32 s | End card: logo, "Send with confidence.", FREE EMAIL CHECKER · NO SIGNUP. |

The full beat sheet (beat by beat, with the sound for each moment) is at the top of the script in `promo.src.html`.

## Rebuild it

```bash
mkdir work && cp promo.src.html build.py render.mjs work/ && cd work
npm i @fontsource-variable/plus-jakarta-sans @fontsource-variable/space-grotesk @fontsource-variable/jetbrains-mono @fontsource/instrument-serif playwright
cp node_modules/@fontsource-variable/plus-jakarta-sans/files/plus-jakarta-sans-latin-wght-normal.woff2 jakarta.woff2
cp node_modules/@fontsource-variable/space-grotesk/files/space-grotesk-latin-wght-normal.woff2 grotesk.woff2
cp node_modules/@fontsource-variable/jetbrains-mono/files/jetbrains-mono-latin-wght-normal.woff2 mono.woff2
cp node_modules/@fontsource/instrument-serif/files/instrument-serif-latin-400-italic.woff2 serif-italic.woff2

python3 build.py                                   # -> promo.html (open it to scrub and play)
CHROME_PATH=/usr/bin/google-chrome node render.mjs promo.html check.png --stills 1,5,8.5,11,15,20,24,30
CHROME_PATH=/usr/bin/google-chrome node render.mjs promo.html leadpure-launch.mp4 60 4 4   # 60 fps, 4 motion-blur samples, 4 workers

# web copy, poster and README preview
ffmpeg -i leadpure-launch.mp4 -c:v libx264 -preset slow -crf 20 -tune animation -pix_fmt yuv420p -movflags +faststart -c:a aac -b:a 160k web.mp4
ffmpeg -ss 30.5 -i leadpure-launch.mp4 -frames:v 1 -q:v 3 poster.jpg
```

Web outputs live in `public/film/`: `leadpure-launch.mp4`, `leadpure-launch-poster.jpg`, `leadpure-launch-preview.gif`. If you replace the film, give the files new names (the site caches `/film/*` for 30 days).
