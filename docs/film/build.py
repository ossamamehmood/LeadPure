# Inline the fonts into promo.html (the render must never fall back to a system font).
import base64
s = open('promo.src.html').read()
for key, f in [('JAKARTA', 'jakarta.woff2'), ('GROTESK', 'grotesk.woff2'), ('MONO', 'mono.woff2'), ('SERIF', 'serif-italic.woff2')]:
    s = s.replace(f'__FONT_{key}__', 'data:font/woff2;base64,' + base64.b64encode(open(f, 'rb').read()).decode())
open('promo.html', 'w').write(s)
print('promo.html', len(s))
