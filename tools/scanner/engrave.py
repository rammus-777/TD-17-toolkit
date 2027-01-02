"""
engrave.py - makes practice pages for the scanner
=================================================
The scanner's model learns to read by example: a picture of a staff, and the
right answer. Labeling thousands of photos by hand isn't realistic, and books
are copyrighted. So this script invents drum music, draws it like a printed
page, and keeps the answer, since it knows exactly what it drew.

WHY MANY FONTS
A model that only ever saw one style of notehead learns that style, not "a
notehead". Music fonts that follow the SMuFL standard put the same symbol at
the same code number (the round notehead is always U+E0A4), so swapping fonts
is one line. We use 12 of them: 5 handwritten "jazz" styles and 7 standard
engraving styles, and the model has to cope with all of them.

WHY MAKE THEM UGLY
The drawing is then blurred, speckled, bent and faded, because that's what a
phone photo of a book looks like after straightening (see damage()).

Everything is measured in "spaces": the distance between two staff lines.
Positions on the staff count half-spaces up from the bottom line:
  -1 below the staff (hi-hat foot)   1 kick   5 snare   7 high tom   9 hi-hat
"""
import glob, math, os, random
import cv2
import numpy as np
from PIL import Image, ImageDraw, ImageFont, ImageFilter
cv2.setNumThreads(1)

FONTS = os.environ.get('SCANNER_FONTS', 'fonts')     # folder with the .otf files (see README.md here)
JAZZ = ['petaluma', 'finalejazz', 'finalebroadway', 'finaleash', 'musejazz']
CLASSIC = ['bravura', 'finalemaestro', 'leland', 'leipzig', 'sebastian', 'gonville', 'gootville']
JAZZ_TEXT = ['petalumascript', 'finalejazztext', 'finalebroadwaytext', 'musejazztext']
PLAIN_TEXT = ['academico', 'edwin', 'robotoslab', 'nepomuk']

S = 20                       # pixels per space while drawing (the model sees 12)
OUT = 12                     # pixels per space in a strip (SPACE in staves.js)
UP, DOWN = 9, 7              # spaces above / below the middle line (same as staves.js)
H = (UP + DOWN) * S
MID = UP * S
LO, HI = -3, 12              # lowest and highest staff position the model can name
HEADS = ['none', 'black', 'x', 'circlex', 'diamond', 'triangle', 'slash', 'open', 'star']
DURS = ['none', '1', '2', '4', '8', '16', '32']
BARS = ['single', 'double', 'final', 'repeatStart', 'repeatEnd']
STICK = ['none', 'R', 'L', 'F', 'B']
TUP = ['none', '3', '5', '6', '7']
NUMS = ['none', '2', '3', '4', '5', '6', '7', '9', '12']
DENS = ['none', '2', '4', '8', '16']

# SMuFL code numbers, https://w3c.github.io/smufl/latest/
CP = dict(black=0xE0A4, open=0xE0A3, whole=0xE0A2, x=0xE0A9, circlex=0xE0B3, diamond=0xE0DB, triangle=0xE0BE,
          slashed=0xE0CF, xopen=0xE0A8, acc=0xE4A0, accb=0xE4A1, marc=0xE4AC, marcb=0xE4AD, f8u=0xE240, f8d=0xE241,
          f16u=0xE242, f16d=0xE243, f32u=0xE244, f32d=0xE245, r1=0xE4E3, r2=0xE4E4, r4=0xE4E5, r8=0xE4E6, r16=0xE4E7, r32=0xE4E8,
          sim1=0xE500, sim2=0xE501, perc1=0xE069, perc2=0xE06A, bass=0xE062, C=0xE08A, cut=0xE08B, parL=0xE0F5, parR=0xE0F6)
DYN = [chr(0xE520), chr(0xE522), chr(0xE52B), chr(0xE52D), chr(0xE52F), chr(0xE539)]
_fonts, _has = {}, {}


def font(name, size):
    k = (name, size)
    if k not in _fonts: _fonts[k] = ImageFont.truetype(f'{FONTS}/{name}.otf', size)
    return _fonts[k]


def has(name, cp):
    if name not in _has:
        from fontTools.ttLib import TTFont
        _has[name] = set(TTFont(f'{FONTS}/{name}.otf', lazy=True).getBestCmap())
    return cp in _has[name]


PLAIN = [f for f in glob.glob('/usr/share/fonts/truetype/**/*.ttf', recursive=True) if any(k in f for k in ('LiberationSans', 'LiberationSerif', 'DejaVuSerif', 'DejaVuSans.', 'Carlito', 'FreeSans'))]


def textfont(path, size):
    k = (path, size)
    if k not in _fonts: _fonts[k] = ImageFont.truetype(path if path.startswith('/') else f'{FONTS}/{path}.otf', size)
    return _fonts[k]


class Style:
    """One book's look: picked once per strip, so everything on it matches."""
    def __init__(s, r):
        s.jazz = r.random() < 0.55
        s.music = r.choice(JAZZ if s.jazz else CLASSIC)
        s.text = r.choice(JAZZ_TEXT) if s.jazz and r.random() < .85 else r.choice(PLAIN_TEXT + PLAIN)
        s.line = r.uniform(.07, .17); s.stem = r.uniform(.08, .17); s.bar = r.uniform(.1, .22)
        s.beam = r.uniform(.4, .62); s.gap = r.uniform(.12, .35)
        s.gray = r.choice([0, 0, 0, r.randint(30, 170)])             # how faint the staff lines are
        s.spread = r.uniform(.95, 1.9) if r.random() < .5 else r.uniform(.56, 1.0)   # roomy, or crammed in as full charts are
        s.edge = r.uniform(.5, 1.0) if r.random() < .5 else 1.0                       # how close bar lines sit to the notes
        s.clef = r.uniform(.45, 1) if r.random() < .4 else 1                          # some books print a tiny clef
        s.beamtop = r.choice([None, r.uniform(8.0, 12)])             # beams all at one height, or following the notes
        s.slant = 0 if r.random() < .5 else r.uniform(0, .25)
        s.stemlen = r.uniform(2.8, 3.9)
        s.accY = r.uniform(.5, 1.3); s.accB = r.uniform(-.15, .5)          # how far accents sit from the note, above and below
        s.bold = r.choice([0, 0, .06, .1, .14]); s.marc = r.choice([.05, .1, .35])   # a thick pen blurs an accent into a blob
        s.headscale = r.uniform(.9, 1.12)
        s.voices = r.choices(['up', 'two', 'down'], [.6, .3, .1])[0]
        s.snareonly = r.random() < .22
        s.stick = r.random() < .3; s.ghost = r.random() < .35; s.acc = r.choice([0, .1, .3, .5, .7]); s.split = r.random() < .6
        s.oc = r.random() < .55; s.flam = r.choice([0, .05, .2, .3]); s.trem = r.choice([0, 0, .08, .25])
        s.hh = r.choice([9, 9, 9, 8, 7]); s.crash = r.choice([9, 10, 10, 11, 12]); s.ride = r.choice([8, 8, 9, 10])
        s.crashhead = r.choice(['x', 'circlex', 'circlex']); s.ridehead = r.choice(['x', 'x', 'star', 'diamond'])
        s.sn = r.choice([5] * 8 + [4, 6]); s.kick = r.choice([1] * 8 + [0, 2]); s.foot = r.choice([-1, -1, -1, 0, -2])
        s.brkt = r.random() < .5; s.tupY = r.uniform(.6, 1.2) if r.random() < .5 else r.uniform(-.3, .5); s.parstyle = r.random() < .5
        s.stickY = r.uniform(3.6, 5.6); s.beam2 = r.random() < .3
        # Snare books in the style of "Syncopation": snare above, bass drum on the beats hanging
        # below the staff, and the sticking printed inside the staff to save room.
        s.instaff = False
        if r.random() < .14:
            s.snareonly, s.voices, s.feet = True, 'two', True; s.sn = 5; s.kick = r.choice([-2, -2, -1, 1, 1]); s.stick = r.random() < .8; s.instaff = r.random() < .7
            s.acc = r.choice([.1, .3, .5, .6]); s.trem = 0; s.spread = r.uniform(.56, 1.2)
        else: s.feet = False


# ---- inventing the music -------------------------------------------------
# One quarter-note beat cut up in the ways drum books do. ('8', dots, tuplet)
def _b(t): return [(x.rstrip('.').split('t')[0].split('q')[0], x.count('.'), 3 if 't' in x else 5 if 'q' in x else 0) for x in t.split()]
CUTS = [_b(x) for x in ['4', '8 8', '16 16 16 16', '8 16 16', '16 16 8', '16 8 16', '8. 16', '16 8.', '8t 8t 8t', '4t 8t', '8t 4t',
                        '16t 16t 16t 8', '8 16t 16t 16t', '16t 16t 16t 16t 16t 16t', '32 32 32 32 32 32 32 32', '16 16 16 32 32',
                        '16 32 32 8', '8 32 32 32 32', '16q 16q 16q 16q 16q', '8 16 32 32', '32 32 16 8', '16t 16t 16t 16 16', '16 16 16t 16t 16t', '8. 32 32',
                        '8. 32t 32t 32t', '8 32t 32t 32t 16', '8 16 32t 32t 32t', '32t 32t 32t 16 8', '16 32t 32t 32t 8']]     # quick triplets squeezed in before a stroke
CUTW = [10, 14, 16, 14, 14, 6, 7, 3, 9, 3, 1.5, 2, 2, 2, 1, 2, 1, 1, .6, 1, .8, .8, .8, .7, 1, .5, .5, .5, .5]
COMPOUND = [_b(x) for x in ['8 8 8', '4 8', '8 4', '4.', '8 16 16 8', '16 16 8 8', '16 16 16 16 16 16', '8 8 16 16', '8. 16 8', '4 16 16']]
VAL = {'1': 4, '2': 2, '4': 1, '8': .5, '16': .25, '32': .125}


def value(d, dots, tup): return VAL[d] * (1.5 if dots else 1) * ({0: 1, 3: 2 / 3, 5: 4 / 5, 6: 2 / 3, 7: 4 / 7}[tup])


def voice_bar(r, beats, compound, density, long_ok, feet=False):
    """A bar for one voice: [(beat, dur, dots, tuplet, tupgroup, rest, beamgroup)]"""
    out, t, grp = [], 0., 0
    if feet: n = int(beats + .01); return [[float(i), '4', 0, 0, 0, r.random() < .05, 0] for i in range(n)] if beats == n else voice_bar(r, beats, compound, density, True)
    unit = 1.5 if compound else 1
    while t < beats - 1e-6:
        left = beats - t; grp += 1
        u = r.random()
        if long_ok and u < .12 and left >= 2 * unit - 1e-6:
            d = ('2', 1 if compound else 0) if left < 3 or r.random() < .8 else ('2', 1)
            out.append([t, d[0], d[1], 0, 0, r.random() < .4, 0]); t += value(d[0], d[1], 0); continue
        if not compound and long_ok and u < .22 and left >= 2 - 1e-6:        # syncopations across the beat
            for d, k in r.choice([[('8', 0), ('4', 0), ('8', 0)], [('4', 1), ('8', 0)], [('8', 0), ('4', 1)]]):
                out.append([t, d, k, 0, 0, r.random() < .15, 0]); t += value(d, k, 0)
            continue
        cut = r.choice(COMPOUND) if compound else r.choices(CUTS, CUTW)[0]
        if sum(value(*c) for c in cut) > left + 1e-6: cut = _b('8 8') if left >= 1 else _b('8')
        tg = 0
        for i, (d, k, tp) in enumerate(cut):
            if tp and (i == 0 or not cut[i - 1][2]): tg += 1
            out.append([t, d, k, tp, grp * 10 + tg if tp else 0, r.random() < density and len(cut) > 1 or (len(cut) == 1 and r.random() < .3), grp]); t += value(d, k, tp)
    return out


def chord(r, st, which):
    """Which drums are hit together: [(position, head)]"""
    if st.snareonly: return [(st.kick if which == 'down' and st.feet else st.sn, 'black')]
    hat = (st.hh, 'x'); sn = (st.sn, 'black'); kick = (st.kick, 'black'); foot = (st.foot, 'x')
    tom = (r.choice([7, 6, 3, 3, 4, 2]), 'black'); crash = (st.crash, st.crashhead); ride = (st.ride, st.ridehead)
    odd = (r.randint(LO, HI), r.choice(HEADS[1:7] + ['star']))
    # Snare and a tom hit together, as rock and metal fills do. The first version never drew this, so the
    # reader had learned that "a head right under the snare" can't be: it dropped every floor tom in such a chord.
    both = [sn, tom]
    if which == 'down': c = r.choices([[kick], [foot], [kick, foot], [odd]], [10, 4, 1, .5])[0]
    elif which == 'top': c = r.choices([[hat], [hat, sn], [sn], [ride], [ride, sn], [crash], [tom], [crash, sn], [tom, tom], [odd], [(st.sn, 'x')], [(r.choice([9, 10]), 'triangle')], both], [14, 8, 8, 4, 2, 2, 5, 1, .6, 2, .6, .6, 3.5])[0]
    else: c = r.choices([[hat], [hat, sn], [sn], [hat, kick], [kick], [ride], [ride, kick], [crash, kick], [tom], [hat, sn, kick], [crash, sn], [sn, foot], [foot], [tom, kick], [odd, odd], [odd, kick], both, both + [kick]],
                        [14, 10, 12, 12, 8, 3, 2, 4, 5, 1.5, 1, 1, 1, 1, 1, 1, 4, 1])[0]
    return sorted({p: h for p, h in c}.items())


# ---- drawing ---------------------------------------------------------------
class Page:
    def __init__(p, w, st):
        p.im = Image.new('L', (w, H), 255); p.d = ImageDraw.Draw(p.im); p.st = st; p.mf = font(st.music, 4 * S)

    def y(p, pos): return MID + 2 * S - pos * S / 2          # position 0 is the bottom line, 2 spaces under the middle
    def glyph(p, name, x, y, scale=1, center=False, bold=0):
        st = p.st; cp = CP[name] if name in CP else ord(name)
        f = st.music if has(st.music, cp) else ('petaluma' if st.jazz else 'bravura')
        ft = font(f, int(4 * S * scale)); ch = chr(cp); w = ft.getlength(ch)
        p.d.text((x - w / 2 if center else x, y), ch, fill=0, font=ft, anchor='ls', stroke_width=round(bold * S), stroke_fill=0); return w

    def line(p, x0, y0, x1, y1, w): p.d.line([(x0, y0), (x1, y1)], fill=0, width=max(1, round(w * S)))
    def poly(p, pts): p.d.polygon(pts, fill=0)
    def text(p, s, x, y, size, anchor='mm', bold=0): p.d.text((x, y), s, fill=0, font=textfont(p.st.text, max(8, int(size * S))), anchor=anchor, stroke_width=round(bold * S), stroke_fill=0)

    def head(p, kind, x, pos, scale=1):
        """Draws a notehead centered on x; returns half its width."""
        y = p.y(pos); sc = scale * p.st.headscale
        if kind == 'star':                                   # an x with a bar through it, as some books write the ride
            a = .5 * S * sc; 
            for dx, dy in ((a, a * .9), (a, -a * .9), (a * .9, 0)): p.line(x - dx, y - dy, x + dx, y + dy, .15)
            return a
        if kind == 'slash':
            w = p.glyph('black', x, y, sc, True); a = .62 * S; p.line(x - a, y + a * .8, x + a, y - a * .8, .13); return w / 2
        return p.glyph({'open': 'open'}.get(kind, kind), x, y, sc, True) / 2


def draw_strip(r, maxw=1400):
    """One staff of invented music. Returns (gray picture at S px/space, answer)."""
    st = Style(r); W = int(maxw * S / OUT); pg = Page(W, st); d = pg.d
    ans = dict(notes=[], rests=[], bars=[], graces=[], similes=[], sigs=[])
    x0 = S * r.uniform(1.2, 2.2); x = x0
    if r.random() < .85:
        k = r.choices(['perc1', 'perc2', 'bass'], [.7, .15, .15])[0]
        x += S * r.uniform(.3, .8); pg.glyph(k, x, pg.y(6) if k == 'bass' else pg.y(4), st.clef if k != 'bass' else 1); x += S * (3.2 if k == 'bass' else 1.9 * max(.6, st.clef))
    meter = r.choices([(4, 4), (3, 4), (2, 4), (6, 8), (12, 8), (5, 4), (7, 8), (9, 8), (5, 8), (2, 2)], [60, 8, 6, 9, 4, 3, 3, 1, 1, 2])[0]
    if r.random() < .5:
        x += S * .3
        sym = None
        if meter == (4, 4) and r.random() < .15: sym = 'C'
        if meter == (2, 2) and r.random() < .7: sym = 'cut'
        if sym: w = pg.glyph(sym, x, pg.y(4))
        else:
            n = ''.join(chr(0xE080 + int(c)) for c in str(meter[0])); dn = chr(0xE080 + meter[1]); f = font(st.music, 4 * S)
            w = max(f.getlength(n), f.getlength(dn))
            d.text((x + w / 2, pg.y(6)), n, fill=0, font=f, anchor='ms'); d.text((x + w / 2, pg.y(2)), dn, fill=0, font=f, anchor='ms')
        ans['sigs'].append(dict(x=x + w / 2, num=str(meter[0]), den=str(meter[1]))); x += w + S * .5
    compound = meter[1] == 8 and meter[0] % 3 == 0
    beats = meter[0] * 4 / meter[1]; barno = r.randint(1, 200); nums = r.choice([0, 1, 2]); first = True
    if r.random() < .08: x = barline(pg, ans, 'repeatStart', x)
    end_x = W - S * r.uniform(1, 12)
    while True:
        need = beats * S * 4.2 * st.spread
        if not first and x + need * .8 > end_x: break
        if nums == 1 or nums == 2 and first: pg.text(str(barno), x - S * .2, pg.y(0) + S * r.uniform(1.3, 2.3) if nums == 1 and st.jazz else pg.y(8) - S * 1.6, r.uniform(1, 1.7))
        if r.random() < (.35 if first else .05): section(pg, r, x)
        if r.random() < .08: pg.text(r.choice(['CHORUS 1', 'Verse 2', 'INTRO', 'Solo', 'Bridge', 'OUTRO', 'Chorus 3']), x + S * r.uniform(-1, 6), pg.y(0) + S * r.uniform(2.6, 4.2), r.uniform(1.1, 1.7))   # the next line's heading
        barno += 1; first = False
        u = r.random()
        if u < .1:                                           # "play the last bar again"
            w = S * r.uniform(6, 16); c = x + w / 2; pg.glyph('sim1', c, pg.y(4), 1, True); ans['similes'].append(dict(x=c, n=1)); x += w
        else: x = bar(pg, r, st, ans, x, beats, compound)
        last = x + need * .8 > end_x
        kind = r.choices(BARS, [80, 6, 2, 2, 3])[0] if not last else r.choices(BARS, [60, 15, 10, 0, 15])[0]
        x = barline(pg, ans, kind, x)
        if last or r.random() < .03: break
    # Staff lines go UNDER the music: draw them on a second picture and keep the darker of the two.
    bg = Image.new('L', pg.im.size, 255); bd = ImageDraw.Draw(bg); xe = x
    for k in range(0, 9, 2): bd.line([(x0, pg.y(k)), (xe, pg.y(k))], fill=st.gray, width=max(1, round(st.line * S)))
    if r.random() < .6: bd.line([(x0, pg.y(0)), (x0, pg.y(8))], fill=st.gray, width=max(1, round(st.line * S)))
    im = Image.fromarray(np.minimum(np.asarray(pg.im), np.asarray(bg)))
    im = im.crop((0, 0, min(W, int(xe + S * 2)), H)); return im, ans, st


def section(pg, r, x):
    words = ['Verse 1', 'Chorus', 'Intro', 'Solo - Guitar', 'Fill', 'Bridge', 'A tempo', '...Sax solo to end...', 'D.S. al Coda', 'Fine', '1.', '2.', 'Play 4x', 'Ex. 12', 'Swing', 'cresc.']
    both = r.random() < .3                                     # a boxed letter AND a name, crowding the first note
    if both: pg.text(r.choice(words).upper() if r.random() < .5 else r.choice(words), x + S * r.uniform(1, 4), pg.y(8) - S * r.uniform(5, 7.2), r.uniform(1.1, 1.8))
    if both or r.random() < .5:
        c = r.choice('ABCDEFGHIJKLMNOP'); x += S * r.uniform(-1.5, .6); y = pg.y(8) - S * r.uniform(1.7, 6); a = S * r.uniform(.9, 1.3)
        pg.text(c, x, y, 1.8); pg.d.rounded_rectangle([x - a, y - a, x + a, y + a], radius=r.choice([0, 6]), outline=0, width=max(1, int(r.uniform(.12, .36) * S)))
    else: pg.text(r.choice(words), x + S * 2, pg.y(8) - S * r.uniform(3, 7), r.uniform(1.2, 2))


def barline(pg, ans, kind, x):
    d, st = pg.d, pg.st; y0, y1 = pg.y(8), pg.y(0); t = st.bar * S; thick = .5 * S
    def v(x, w): d.rectangle([x - w / 2, y0, x + w / 2, y1], fill=0)
    def dots(x):
        for p in (3, 5): a = .2 * S; d.ellipse([x - a, pg.y(p) - a, x + a, pg.y(p) + a], fill=0)
    c = x
    if kind == 'single': v(x, t)
    elif kind == 'double': v(x, t); v(x + .5 * S, t); c = x + .25 * S
    elif kind == 'final': v(x, t); v(x + .65 * S, thick); c = x + .4 * S
    elif kind == 'repeatEnd': dots(x - .1 * S); v(x + .4 * S, t); v(x + 1.05 * S, thick); c = x + .6 * S
    else: v(x, thick); v(x + .65 * S, t); dots(x + 1.15 * S); c = x + .5 * S
    ans['bars'].append(dict(x=c, kind=kind)); return x + S * {'single': 0, 'double': .5, 'final': .9, 'repeatEnd': 1.3, 'repeatStart': 1.3}[kind]


def bar(pg, r, st, ans, x, beats, compound):
    dens = r.choice([0, .05, .15, .3])
    voices = {'up': ['single'], 'down': ['single'], 'two': ['top', 'down']}[st.voices]
    evs = {v: voice_bar(r, beats, compound, dens if v != 'down' else max(dens, .25), v != 'top' or r.random() < .5, st.feet and v == 'down' and r.random() < .9) for v in voices}
    if r.random() < .04 and len(voices) == 1:
        c = x + S * r.uniform(3, 8); pg.glyph('r1', c, pg.y(6), 1, True); ans['rests'].append(dict(x=c, dur='1', dots=0, voice='U')); return 2 * c - x
    # Columns: every moment something happens, with room in proportion to how long until the next.
    times = sorted({round(e[0], 4) for v in voices for e in evs[v]}); colx = {}
    graces = {t: r.choices([0, 1, 2, 3], [1 - st.flam, st.flam * .8, st.flam * .17, st.flam * .03])[0] for t in times}
    cx = x + S * r.uniform(1.1, 2.2) * (.6 + .4 * st.edge) + (S * .5 if st.edge < 1 else 0)
    for i, t in enumerate(times):
        cx += graces[t] * S * .9 + (S * .35 if graces[t] else 0)
        colx[t] = cx; gap = (times[i + 1] if i + 1 < len(times) else beats) - t
        cx += S * st.spread * (1.25 + 2.6 * gap ** .75) * r.uniform(.92, 1.08) * (1.15 if compound else 1)
    if st.edge < 1: cx = min(cx, max(colx.values()) + S * r.uniform(.95, 2.0))      # the bar line right after the last note
    cols = {t: dict(x=colx[t], heads=[], up=('none', 0), down=('none', 0), accA=0, accB=0, marA=0, marB=0, open=0, closed=0, stick='none', trem=0, tup='none', paren=[], tie=0) for t in times}
    for v in voices: draw_voice(pg, r, st, ans, v, evs[v], colx, cols, graces if v != 'down' else {})
    for t in times:
        c = cols[t]
        if c['heads']: ans['notes'].append(c)
    if r.random() < .12: pg.glyph(r.choice(DYN), x + S * r.uniform(0, 4), pg.y(0) + S * r.uniform(2.5, 4.5))
    if r.random() < .06:                                     # crescendo wedge
        y = pg.y(0) + S * r.uniform(2.5, 4.5); a = S * .6; xa, xb = x + S, max(x + 3 * S, cx - S)
        if r.random() < .5: xa, xb = xb, xa
        pg.line(xa, y, xb, y - a, .1); pg.line(xa, y, xb, y + a, .1)
    return cx


def draw_voice(pg, r, st, ans, v, evs, colx, cols, graces):
    d = pg.d; up = v == 'top' or v == 'single' and st.voices != 'down'; sgn = -1 if up else 1
    key = 'up' if up else 'down'; items = []
    for e in evs:
        t = round(e[0], 4); x = colx[t]; c = cols[t]; dur, dots, tup, tg, rest, bg = e[1:]
        rx = x
        if rest:
            vy = 4 if v == 'single' else 8 if up else 0
            pg.glyph('r' + dur, x, pg.y(6 + (vy - 4 if v != 'single' else 0)) if dur == '1' else pg.y(vy), 1, True)
            if dots: a = .2 * S; d.ellipse([x + .9 * S - a, pg.y(vy + 1) - a, x + .9 * S + a, pg.y(vy + 1) + a], fill=0)
            ans['rests'].append(dict(x=x, dur=dur, dots=dots, voice='U' if up else 'D', tup=str(tup) if tup else 'none'))
            items.append(dict(rest=True, x=x, dur=dur, dots=dots, tg=tg, tup=tup, bg=bg, t=t)); continue
        ch = chord(r, st, v); hs = []; hw = 0
        for pos, kind in ch:
            k = 'open' if dur in ('2', '1') and kind == 'black' else kind
            if dur == '1' and kind == 'black': pg.glyph('whole', x, pg.y(pos), st.headscale, True); w = .8 * S
            else: w = pg.head(k, x, pos)
            hw = max(hw, w if kind != 'circlex' else w * .9); hs.append((pos, k))
            for lp in list(range(10, pos + 1, 2)) + list(range(-2, pos - 1, -2)): pg.line(x - S, pg.y(lp), x + S, pg.y(lp), st.line)
            if st.ghost and kind == 'black' and r.random() < .35:
                c['paren'].append(pos); y = pg.y(pos)
                if st.parstyle: pg.glyph('parL', x - hw - .45 * S, y); pg.glyph('parR', x + hw + .05 * S, y)
                else:
                    for s, a0 in ((-1, 120), (1, -60)): d.arc([x + s * .55 * S - .65 * S, y - .8 * S, x + s * .55 * S + .65 * S, y + .8 * S], a0, a0 + 120, fill=0, width=2)
            if dots: a = .19 * S; yy = pg.y(pos + (1 if pos % 2 == 0 else 0)); d.ellipse([x + hw + .35 * S - a, yy - a, x + hw + .35 * S + a, yy + a], fill=0)
        c['heads'] += hs; c[key] = (dur, dots); c['tup'] = str(tup) if tup else c['tup']
        items.append(dict(rest=False, x=x, sx=x - sgn * (hw - .06 * S), lo=min(p for p, _ in ch), hi=max(p for p, _ in ch), dur=dur, dots=dots, tg=tg, tup=tup, bg=bg, t=t, c=c, trem=0))
        if r.random() < st.trem and dur not in ('1', '32'): items[-1]['trem'] = r.choice([1, 2, 3, 3]); c['trem'] = items[-1]['trem']
        g = graces.get(t, 0)
        if g:
            gp = min(p for p, k in ch if True) if r.random() < .2 else next((p for p, k in ch if k == 'black'), ch[0][0]); gx = x - hw - S * .35
            tip = pg.y(gp) - S * r.uniform(1.9, 2.5); xs = []
            for i in range(g):
                xx = gx - (g - 1 - i) * S * .9 - .3 * S; w = pg.head('black', xx, gp, .6); xs.append(xx + w); pg.line(xx + w - 1, pg.y(gp), xx + w - 1, tip, st.stem * .8); ans['graces'].append(dict(x=xx, pos=gp))
            if g == 1:
                pg.glyph('f8u', xs[0] - 2, tip, .55)
                if r.random() < .6: pg.line(xs[0] - .5 * S, tip + 1.2 * S, xs[0] + .6 * S, tip + .35 * S, .09)
            else:
                for q in range(2): pg.line(xs[0], tip + q * .42 * S, xs[-1], tip + q * .42 * S, .28)
            if r.random() < .5: d.arc([xs[0] - .6 * S, pg.y(gp) + .1 * S, x, pg.y(gp) + 1.1 * S], 20, 160, fill=0, width=2)
            if st.acc and r.random() < .4: pg.glyph('acc', xs[0] - .3 * S, tip - .25 * S, .5, True)
    # Beams: neighbors in the same beat with flags (or two beats of eighths together).
    groups, cur = [], []
    def flush():
        nonlocal cur
        while cur and cur[-1]['rest']: cur.pop()
        while cur and cur[0]['rest']: cur.pop(0)
        if sum(not i['rest'] for i in cur) > 1: groups.append(cur)
        cur = []
    for it in items:
        short = it['dur'] in ('8', '16', '32')
        join = cur and short and (it['bg'] == cur[-1]['bg'] or st.beam2 and it['dur'] == '8' == cur[-1]['dur'] and not it['tg'] and not cur[0]['tg'] and it['bg'] == cur[0]['bg'] + 1 and cur[0]['bg'] % 2 == 1)
        if not join: flush()
        if short and it['bg'] and not (it['rest'] and not cur): cur.append(it)
        if it['rest'] and r.random() < .7: flush()
    flush(); beamed = {id(i) for g in groups for i in g}
    for g in groups:
        ns = [i for i in g if not i['rest']]
        tips = [(pg.y(i['hi']) - st.stemlen * S) if up else (pg.y(i['lo']) + st.stemlen * S) for i in ns]
        y = min(tips) if up else max(tips)
        if st.beamtop and up: y = min(y, pg.y(st.beamtop))
        slope = r.uniform(-1, 1) * st.slant * S / max(1, ns[-1]['sx'] - ns[0]['sx']) * 2
        ya = lambda xx: y + slope * (xx - ns[0]['sx'])
        n = lambda i: {'8': 1, '16': 2, '32': 3}[i['dur']]
        for i in ns: i['tip'] = ya(i['sx']); stem(pg, st, i, up)
        for lev in range(3):
            off = -sgn * lev * (st.beam + st.gap) * S * 1; th = st.beam * S
            def seg(a, b):
                y0, y1 = ya(a) - sgn * 0 + (off if True else 0), ya(b) + off
                s2 = th if up else -th; pg.poly([(a - .05 * S, y0), (b + .05 * S, y1), (b + .05 * S, y1 + s2), (a - .05 * S, y0 + s2)])
            j = 0
            while j < len(ns):
                if n(ns[j]) <= lev: j += 1; continue
                k = j
                while k + 1 < len(ns) and n(ns[k + 1]) > lev: k += 1
                if k > j: seg(ns[j]['sx'], ns[k]['sx'])
                else:
                    a = ns[j]['sx']; w = .9 * S
                    if j > 0: seg(a - w, a)
                    else: seg(a, a + w)
                j = k + 1
    for it in items:
        if it['rest'] or id(it) in beamed or it['dur'] == '1': continue
        y = (pg.y(it['hi']) - st.stemlen * S) if up else (pg.y(it['lo']) + st.stemlen * S)
        it['tip'] = y; stem(pg, st, it, up)
        if it['dur'] in ('8', '16', '32'): pg.glyph(f"f{it['dur']}{'u' if up else 'd'}", it['sx'] - st.stem * S / 2, y)
    # Signs above and below, stacked outward from the stem or the head.
    openp = False
    for it in items:
        if it['rest']: continue
        c, x = it['c'], it['x']; stemend = it.get('tip', pg.y(it['hi']) if up else pg.y(it['lo']))
        above = min(pg.y(it['hi']) - .7 * S, stemend if up else 1e9, pg.y(8) - .2 * S); below = max(pg.y(it['lo']) + .75 * S, stemend if not up else -1e9)
        above -= st.accY * S * .7; below += st.accB * S
        ax = x if r.random() < .6 else (x + it['sx']) / 2
        if r.random() < st.acc:
            mar = r.random() < st.marc
            if up or r.random() < .3: c['marA' if mar else 'accA'] = 1; pg.glyph('marc' if mar and r.random() < .5 else 'acc' if not mar else 'marc', ax, above, 1, True, st.bold) if not (mar and st.jazz) else pg.text('v', ax, above - .4 * S, 1.3, bold=st.bold); above -= 1.1 * S
            else: c['accB'] = 1; pg.glyph('accb', ax, below, 1, True, st.bold); below += 1.1 * S
        if st.split and up and not st.snareonly and r.random() < max(.15, st.acc): c['accB'] = 1; pg.glyph('accb', ax, below, 1, True, st.bold); below += 1.1 * S
        if st.oc and v != 'down' and (any(k == 'x' for _, k in c['heads']) and r.random() < .18 or openp):
            if openp: c['closed'] = 1; a = .42 * S; yy = above - .5 * S; pg.line(x - a, yy, x + a, yy, .15); pg.line(x, yy - a, x, yy + a, .15)
            else: c['open'] = 1; a = r.uniform(.32, .48) * S; yy = above - .5 * S; d.ellipse([x - a, yy - a, x + a, yy + a], outline=0, width=max(2, int(.14 * S)))
            if c['open'] and r.random() < .6:                  # a little bow from the "o" to where the hi-hat closes
                xn = next((i['x'] for i in items if i['x'] > x + 1 and not i['rest']), x + 4 * S); d.arc([x + .2 * S, yy - r.uniform(.9, 1.5) * S, xn, yy + .7 * S], 200, 340, fill=0, width=r.choice([2, 3]))
            openp = not openp and r.random() < .8; above -= 1.2 * S
        if st.stick and v != 'down' and r.random() < .9:
            s = r.choices(['R', 'L', 'F', 'B'], [10, 10, .6, .6])[0]; c['stick'] = s; pg.text(s, x, pg.y(1.2) if st.instaff else max(pg.y(0) + (st.stickY - 2) * S, below + .6 * S), r.uniform(1.0, 1.2) if st.instaff else 1.35)
        if r.random() < .03 and it is not items[-1]:
            c['tie'] = 1; d.arc([x + .2 * S, pg.y(it['lo']) + 0, x + 3 * S, pg.y(it['lo']) + 1.5 * S], 15, 165, fill=0, width=2)
    # Tuplet numbers, with or without a bracket.
    for tg in {i['tg'] for i in items if i['tg']}:
        g = [i for i in items if i['tg'] == tg]; n = g[0]['tup']; n6 = n == 3 and len(g) == 6
        if n6 and r.random() < .6:
            n = 6
            for i in g:
                if not i['rest']: i['c']['tup'] = '6'
        ys = [i['tip'] for i in g if 'tip' in i] or [pg.y(8) - S if up else pg.y(0) + S]
        y = min(ys + [pg.y(9)]) - st.tupY * S - .5 * S if up else max(ys + [pg.y(-1)]) + st.tupY * S + .5 * S
        parts = [g[:3], g[3:]] if n6 and n == 3 else [g]
        for q in parts:
            a, b = q[0]['x'] - .4 * S, q[-1]['x'] + .8 * S; m = (a + b) / 2
            if st.music and r.random() < .5: d.text((m, y + .5 * S), chr(0xE880 + n) if has(st.music, 0xE880 + n) else str(n), fill=0, font=font(st.music, 4 * S) if has(st.music, 0xE880 + n) else textfont(st.text, int(1.5 * S)), anchor='ms')
            else: pg.text(str(n), m, y, 1.5)
            if st.brkt and any(id(i) not in beamed for i in q):
                h = -sgn * .5 * S
                for u, w in ((a, m - .7 * S), (m + .7 * S, b)): pg.line(u, y, w, y, .1)
                pg.line(a, y, a, y + h, .1); pg.line(b, y, b, y + h, .1)


def stem(pg, st, i, up):
    pg.line(i['sx'], pg.y(i['lo'] if up else i['hi']), i['sx'], i['tip'], st.stem)
    if i.get('trem'):
        base = pg.y(i['hi']) if up else pg.y(i['lo']); m = base + (i['tip'] - base) * i.setdefault('tm', .5 if id(i) % 3 else .95) + (.1 if up else -.1) * S; a = .55 * S
        for k in range(i['trem']):
            y = m + (k - (i['trem'] - 1) / 2) * .62 * S; pg.poly([(i['sx'] - a, y + .3 * S), (i['sx'] + a, y - .2 * S), (i['sx'] + a, y + .1 * S), (i['sx'] - a, y + .6 * S)])


# ---- making it look photographed ------------------------------------------
def damage(im, ans, st, r, other=None):
    """Drawing -> ink strip (0..1, OUT px per space), plus the answer with x in strip pixels."""
    g = np.random.default_rng(r.randrange(1 << 30)); w0 = im.width
    sx, sy = r.uniform(.93, 1.07), r.uniform(.96, 1.04); w = int(w0 * OUT / S * sx); h = (UP + DOWN) * OUT
    a = np.asarray(im, 'f4')
    if other is not None:                                    # the next staff's music peeking in at the top or bottom
        o = np.asarray(other, 'f4'); k = int(r.uniform(.5, 4) * S); ww = min(o.shape[1], a.shape[1]); a = a.copy()
        if r.random() < .5: a[:k, :ww] = np.minimum(a[:k, :ww], o[H - k - int(r.uniform(0, 2) * S):][:k, :ww])
        else: a[-k:, :ww] = np.minimum(a[-k:, :ww], o[int(r.uniform(0, 2) * S):][:k, :ww])
    f = r.random()
    if f < .25: a = np.asarray(Image.fromarray(a.astype('u1')).filter(ImageFilter.MinFilter(3)), 'f4')   # thicker ink
    elif f < .35 : a = np.asarray(Image.fromarray(a.astype('u1')).filter(ImageFilter.MaxFilter(3)), 'f4')  # thinner
    # Bend: the straightening isn't perfect, so leave a gentle wave and lean.
    xs = np.arange(w); wave = sum(r.uniform(0, .13) * OUT * np.sin(xs / (OUT * r.uniform(8, 60)) + r.uniform(0, 6)) for _ in range(2)) + r.uniform(-.12, .12) * OUT
    lean = r.uniform(-.05, .05); rough = r.random() < .3
    yy, xx = np.mgrid[0:h, 0:w].astype('f4'); mid = UP * OUT
    src_y = MID + (yy - mid - wave[None, :]) / OUT * S / sy; src_x = (xx / sx + lean * (yy - mid)) / OUT * S
    if rough: n = smooth(g, h, w, OUT * .8); m = smooth(g, h, w, OUT * .8); src_y += n * S * .07; src_x += m * S * .07
    a = cv2.GaussianBlur(a, (0, 0), S / OUT * .45)
    o = bilinear(a, src_x, src_y) / 255
    ink = (1 - o) * r.uniform(.6, 1.0)
    ink *= 1 + .25 * smooth(g, h, w, OUT * r.uniform(2, 12)) * r.random()
    b = r.choice([0, 0, r.uniform(.3, 1.1)])
    if b: ink = cv2.GaussianBlur(ink.astype('f4'), (0, 0), b)
    if r.random() < .6: ink = ink + g.normal(0, r.uniform(.01, .09), ink.shape)
    if r.random() < .2: ink = ink + np.maximum(0, smooth(g, h, w, 1.2) - 1.5) * r.uniform(.1, .5)          # specks
    if r.random() < .35:                                     # phone "sharpening"
        bl = cv2.GaussianBlur(ink.astype('f4'), (0, 0), r.uniform(.8, 2)); ink = ink + r.uniform(.4, 1.5) * (ink - bl)
    ink = (ink - r.uniform(0, .1)) * r.uniform(1, 2.2)
    if r.random() < .08: ink = (ink > .4).astype('f4')
    ink = np.clip(ink, 0, 1)
    fx = lambda x: x * OUT / S * sx                          # where an x in the drawing ended up
    for k in ans.values():
        for o in k: o['x'] = fx(o['x'])
    return ink.astype('f4'), ans


def smooth(g, h, w, s):
    """Blotchy random field, roughly -1..1, with blobs about s pixels wide."""
    hh, ww = max(2, int(h / s) + 2), max(2, int(w / s) + 2)
    return cv2.resize(g.normal(0, 1, (hh, ww)).astype('f4'), (w, h), interpolation=cv2.INTER_CUBIC)


def bilinear(a, x, y):
    return cv2.remap(a, x.astype('f4'), y.astype('f4'), cv2.INTER_LINEAR, borderMode=cv2.BORDER_CONSTANT, borderValue=255)


def sample(seed):
    r = random.Random(seed); im, ans, st = draw_strip(r); other = draw_strip(r)[0] if r.random() < .25 else None
    return (*damage(im, ans, st, r, other), st)


if __name__ == '__main__':
    import sys, time
    t = time.time(); n = 8; rows = []
    for s in range(n):
        ink, ans, st = sample(s + int(sys.argv[2]) if len(sys.argv) > 2 else s); im = Image.fromarray((255 - 255 * ink).astype('u1')).convert('RGB'); d = ImageDraw.Draw(im)
        for o in ans['notes']: d.line([(o['x'], 0), (o['x'], 5)], fill='red'); 
        for o in ans['bars']: d.line([(o['x'], 0), (o['x'], 12)], fill='blue')
        for o in ans['rests']: d.line([(o['x'], 186), (o['x'], 192)], fill='green')
        for o in ans['graces']: d.line([(o['x'], 180), (o['x'], 192)], fill='magenta')
        rows.append(im)
    print((time.time() - t) / n, 's each')
    W = Image.new('RGB', (max(i.width for i in rows), 200 * n), 'white')
    for k, i in enumerate(rows): W.paste(i, (0, 200 * k))
    W.save(sys.argv[1])
