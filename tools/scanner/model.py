"""
model.py - the scanner's reader, and how its answers are laid out
=================================================================
IN:  a strip, [1, 1, 192, W]: ink from 0 to 1, 12 pixels per space.
OUT: for every 4th pixel column, a list of numbers that answers two questions.
     1. "Is something here?"  One likelihood each for: a note (or chord), an
        upper rest, a lower rest, a grace note, a bar line, a repeat-the-last-bar
        sign, a time signature.
     2. "If so, what is it?"  Which head at each of 16 staff positions, how long,
        accents, open/closed, sticking and so on. Only meaningful where (1) says yes.

WHY COLUMNS INSTEAD OF A LIST OF SYMBOLS
Music is read left to right, and everything that belongs to one moment (heads,
stem, accent, sticking letter) is stacked in one column. Asking the network
about a whole column lets it use all of that together: a smudged head under a
clear hi-hat "+" is still probably a hi-hat.
"""
import torch, torch.nn as nn, torch.nn.functional as F
from engrave import LO, HI, HEADS, DURS, BARS, STICK, TUP, NUMS, DENS

NPOS = HI - LO + 1
SPOTS = ['note', 'restU', 'restD', 'grace', 'bar', 'simile', 'sig']
FLAGS = ['accA', 'accB', 'marA', 'marB', 'open', 'closed', 'tie']
# name, size, kind: 'bin' yes/no each, 'cat' pick one, 'pos' pick one at every staff position
FIELDS = [('spot', len(SPOTS), 'bin'), ('heads', NPOS * len(HEADS), 'pos'), ('paren', NPOS, 'bin'),
          ('up', len(DURS), 'cat'), ('upDot', 1, 'bin'), ('down', len(DURS), 'cat'), ('downDot', 1, 'bin'), ('flags', len(FLAGS), 'bin'),
          ('stick', len(STICK), 'cat'), ('trem', 4, 'cat'), ('tup', len(TUP), 'cat'),
          ('restU', len(DURS), 'cat'), ('restUDot', 1, 'bin'), ('restD', len(DURS), 'cat'), ('restDDot', 1, 'bin'),
          ('bar', len(BARS), 'cat'), ('num', len(NUMS), 'cat'), ('den', len(DENS), 'cat')]
SLICE, _n = {}, 0
for _k, _s, _ in FIELDS: SLICE[_k] = slice(_n, _n + _s); _n += _s
NOUT = _n


class Block(nn.Module):
    """Two convolutions whose result is ADDED to the input, so the network can be deep and still learn."""
    def __init__(s, c, dx=1):
        super().__init__(); s.a = nn.Conv2d(c, c, 3, padding=(1, dx), dilation=(1, dx), bias=False); s.b = nn.Conv2d(c, c, 3, padding=1, bias=False)
        s.n1, s.n2 = nn.BatchNorm2d(c), nn.BatchNorm2d(c)
    def forward(s, x): return F.relu(x + s.n2(s.b(F.relu(s.n1(s.a(x))))))


class Across(nn.Module):
    """Looks left and right along the staff (beams, tuplets and repeats need context)."""
    def __init__(s, c, d):
        super().__init__(); s.a = nn.Conv1d(c, c, 5, padding=2 * d, dilation=d, groups=c, bias=False); s.b = nn.Conv1d(c, c, 1, bias=False); s.n = nn.BatchNorm1d(c)
        s.c = nn.Conv1d(c, c, 1)
    def forward(s, x): return x + s.c(F.relu(s.n(s.b(s.a(x)))))


def down(a, b, stride): return nn.Sequential(nn.Conv2d(a, b, 3, stride=stride, padding=1, bias=False), nn.BatchNorm2d(b), nn.ReLU())


class Reader(nn.Module):
    def __init__(s, c=(16, 32, 56, 80), d=224):
        super().__init__()
        s.l1 = down(1, c[0], 2)                                  # 96 rows, W/2
        s.l2 = nn.Sequential(down(c[0], c[1], 2), Block(c[1]))   # 48 rows, W/4
        s.l3 = nn.Sequential(down(c[1], c[2], (2, 1)), Block(c[2]), Block(c[2], 2))   # 24 rows
        s.l4 = nn.Sequential(down(c[2], c[3], (2, 1)), Block(c[3]), Block(c[3], 2))   # 12 rows
        s.fine = nn.Conv2d(c[2], 16, 1)                          # a shortcut that keeps exact heights
        s.join = nn.Sequential(nn.Conv1d(12 * c[3] + 24 * 16, d, 1, bias=False), nn.BatchNorm1d(d), nn.ReLU(), nn.Dropout(.1))
        s.across = nn.Sequential(*[Across(d, k) for k in (1, 2, 4, 8, 1, 2, 4)])
        s.out = nn.Conv1d(d, NOUT, 1)
        with torch.no_grad(): s.out.bias[SLICE['spot']] = -4.    # most columns are empty, so start from "probably not"
    def forward(s, x):
        x = s.l3(s.l2(s.l1(x))); y = s.l4(x)
        y = torch.cat([y.flatten(1, 2), s.fine(x).flatten(1, 2)], 1)
        return s.out(s.across(s.join(y))).transpose(1, 2)        # [batch, columns, NOUT]
