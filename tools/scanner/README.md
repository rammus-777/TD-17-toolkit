# Training the scanner's reader

The Scanner reads photos of drum music in two halves:

1. **Plain code** finds each line of music and straightens it
   (`js/modules/scanner/staves.js`), and works out the rhythm afterward
   (`read.js`).
2. **A small neural network** in between looks at the straightened line and says
   what's printed where. This folder is how that network was made.

It never saw a real book while learning. `engrave.py` invents drum music, draws
it in 12 music fonts (5 handwritten jazz styles, 7 classic ones), makes it look
like a phone photo, and keeps the right answer. The real book pages we have were
only used to test it, and aren't in this repository because they're copyrighted.

| File | What it does |
|---|---|
| `engrave.py` | Draws practice lines with their answers |
| `model.py` | The network, and how its answers are laid out |
| `train.py` | Makes practice data, and trains |
| `export_onnx.py` | Saves it in the format the browser runs |

## Doing it again

You need Python with `torch`, `numpy`, `opencv-python-headless`, `Pillow` and
`onnx`, and the fonts. They come from npm as `@vexflow-fonts/<name>`. Convert each
`.woff2` to `.otf` (fontTools does it) and put them in one folder, named as in
`engrave.py`.

```
export SCANNER_FONTS=/path/to/fonts
python engrave.py preview.png 1                  # look at a few examples first
python train.py data  data/ 0 9000               # make practice lines (run several at once)
python train.py fit   data/ reader.pt 50         # train for 50 minutes
python export_onnx.py reader.pt ../../models/scanner.onnx
```

To teach it something new without starting over, draw it in `engrave.py`, make a few thousand new lines, and give
`fit` the last model as a starting point (`python train.py fit data/ new.pt 25 old.pt`). If the new one gets worse at old
things, average the two models' numbers: that kept the gains and undid most of the loss (70% new, 30% old in January 2027).

All fonts are open: SIL Open Font License, except Gonville (its own license,
with no restrictions) and Roboto Slab (Apache 2.0). They're only used for drawing and aren't
included in the network.
