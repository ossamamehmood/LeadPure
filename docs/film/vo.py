import sys, json, soundfile as sf
from kokoro_onnx import Kokoro
k = Kokoro("kokoro-v1.0.onnx", "voices.bin")
voice = sys.argv[1]; speed = float(sys.argv[2]); outdir = sys.argv[3]
lines = json.load(open("lines.json"))
import os; os.makedirs(outdir, exist_ok=True)
meta = []
for i, text in enumerate(lines):
    samples, sr = k.create(text, voice=voice, speed=speed, lang="en-us")
    p = f"{outdir}/{i:02d}.wav"; sf.write(p, samples, sr)
    meta.append({"i": i, "text": text, "dur": round(len(samples)/sr, 3)})
json.dump(meta, open(f"{outdir}/meta.json","w"), indent=1)
print(sum(m["dur"] for m in meta), [m["dur"] for m in meta])
