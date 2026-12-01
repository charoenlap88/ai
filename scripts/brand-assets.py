"""Generate LAPAI's font-independent SVG masters. Raster exports are checked in."""
from pathlib import Path
ROOT=Path(__file__).resolve().parents[1]
# Original geometric lettering: L / A / P / A / I, using outlines rather than fonts.
L='M0 0H13V49H45V62H0Z'
A='M0 62L21 0H37L58 62H44L40 49H18L14 62ZM22 37H36L29 14Z'
P='M0 62V0H27C43 0 51 8 51 22S43 44 27 44H13V62ZM13 12V32H25C34 32 38 29 38 22S34 12 25 12Z'
I='M0 0H14V62H0Z'
def glyph(d,x,fill):return f'<path d="{d}" transform="translate({x} 0)" fill="{fill}" fill-rule="evenodd"/>'
word=''.join([glyph(L,0,'#ecf6f3'),glyph(A,56,'#ecf6f3'),glyph(P,125,'#ecf6f3'),glyph(A,187,'#9ae5d0'),glyph(I,257,'#9ae5d0')])
word_svg=f'<svg xmlns="http://www.w3.org/2000/svg" width="271" height="62" viewBox="0 0 271 62" role="img" aria-label="LAPAI">{word}</svg>'
(ROOT/'lapai-wordmark.svg').write_text(word_svg+'\n')
top=glyph(L,0,'#eaf5f1')+glyph(A,56,'#eaf5f1')+glyph(P,125,'#eaf5f1')
bottom=glyph(A,0,'#9ae5d0')+glyph(I,78,'#9ae5d0')
mark=f'<g transform="translate(204 220) scale(3.5)">{top}</g><g transform="translate(254 487) scale(5.6)">{bottom}</g>'
svg=f'''<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024" role="img" aria-label="LAPAI">
<defs><linearGradient id="surface" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#253337"/><stop offset="1" stop-color="#111b22"/></linearGradient><radialGradient id="glow" cx=".87" cy="1" r="1"><stop stop-color="#518b7f" stop-opacity=".25"/><stop offset="1" stop-color="#518b7f" stop-opacity="0"/></radialGradient></defs>
<rect x="48" y="48" width="928" height="928" rx="212" fill="url(#surface)"/><rect x="48" y="48" width="928" height="928" rx="212" fill="url(#glow)"/><rect x="50" y="50" width="924" height="924" rx="210" fill="none" stroke="#80b5a6" stroke-opacity=".23" stroke-width="4"/>
{mark}</svg>'''
(ROOT/'lapai-icon.svg').write_text(svg+'\n')
# Full-bleed Android/PWA variant puts all lettering inside the central safe zone.
mask=svg.replace('x="48" y="48" width="928" height="928" rx="212"','x="0" y="0" width="1024" height="1024" rx="0"').replace(mark,f'<g transform="translate(82 82) scale(.84)">{mark}</g>')
(ROOT/'lapai-maskable.svg').write_text(mask+'\n')
mono=word.replace('#ecf6f3','#000').replace('#9ae5d0','#000')
tray=f'<svg xmlns="http://www.w3.org/2000/svg" width="64" height="32" viewBox="0 0 64 32"><g transform="translate(2 5) scale(.22 .35)">{mono}</g></svg>'
(ROOT/'companion/assets/tray.svg').write_text(tray+'\n')
print('Generated LAPAI vector masters')
