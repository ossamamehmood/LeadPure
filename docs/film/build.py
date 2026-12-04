# Inline fonts and the voiceover clips into launch.html.
import base64, json
s = open('launch.src.html').read()
fonts = ''
for fam, f, w in [('Grotesk','fonts/grotesk.woff2','300 700'),('Jakarta','fonts/jakarta.woff2','200 800'),('Mono','fonts/mono.woff2','100 800')]:
    b = base64.b64encode(open(f,'rb').read()).decode()
    fonts += f"@font-face{{font-family:{fam};src:url(data:font/woff2;base64,{b}) format('woff2');font-weight:{w};font-display:block}}\n"
s = s.replace('/*__FONTS__*/', fonts)
meta = json.load(open('vo/meta.json'))
s = s.replace('/*__VODUR__*/[]', json.dumps([m['dur'] for m in meta]))
s = s.replace('/*__VOB64__*/[]', json.dumps([base64.b64encode(open(f"vo/{m['i']:02d}.wav",'rb').read()).decode() for m in meta]))
open('launch.html','w').write(s)
print(len(s)//1024, 'KB')
