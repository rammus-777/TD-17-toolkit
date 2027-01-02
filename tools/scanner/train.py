"""
train.py - teaches the reader
=============================
    python train.py data  <folder> <first seed> <how many>     make practice strips (run a few at once)
    python train.py fit   <folder> <out.pt> <minutes> [start.pt]

Each round the model guesses on a batch of strips, the guesses are compared
with the answers, and every number in the model is nudged to make the next guess
a little less wrong. New strips keep arriving while it trains, so it
can't just memorize them.
"""
import glob, os, pickle, random, sys, time
import numpy as np


def target(ans, cols):
    """The answer key for one strip, in the model's layout: Y (targets) and M (which columns count, per group)."""
    from model import SPOTS, FLAGS, NPOS
    from engrave import LO, HI, HEADS, DURS, BARS, STICK, TUP, NUMS, DENS
    spot = np.zeros((cols, len(SPOTS)), 'f4'); cat = -np.ones((cols, 12), 'i8'); heads = -np.ones((cols, NPOS), 'i8'); bins = -np.ones((cols, NPOS + 4 + len(FLAGS)), 'f4')
    def put(x, k):
        c = x / 4 - .5
        for i in range(int(c) - 3, int(c) + 5):
            if 0 <= i < cols: spot[i, k] = max(spot[i, k], np.exp(-((i - c) ** 2) / 1.3))
        i = int(round(c)); near = [j for j in (i - 1, i, i + 1) if 0 <= j < cols]; near.sort(key=lambda j: abs(j - c))
        return near[:2]
    for n in ans['notes']:
        for i in put(n['x'], 0):
            heads[i] = 0
            for p, h in n['heads']:
                if LO <= p <= HI: heads[i, p - LO] = HEADS.index(h)
            b = np.zeros(NPOS + 4 + len(FLAGS)); 
            for p in n['paren']: b[p - LO] = 1
            b[NPOS], b[NPOS + 1] = n['up'][1], n['down'][1]; bins[i, :NPOS + 2] = b[:NPOS + 2]; bins[i, NPOS + 4:] = [n[f] for f in FLAGS]
            cat[i, 0] = DURS.index(n['up'][0]); cat[i, 1] = DURS.index(n['down'][0]); cat[i, 2] = STICK.index(n['stick']); cat[i, 3] = n['trem']; cat[i, 4] = TUP.index(n['tup'])
    for n in ans['rests']:
        u = n['voice'] == 'U'
        for i in put(n['x'], 1 if u else 2): cat[i, 5 if u else 6] = DURS.index(n['dur']); bins[i, NPOS + (2 if u else 3)] = n['dots']; 
        if cat[i, 4] < 0:
            for i in put(n['x'], 1 if u else 2): cat[i, 4] = TUP.index(n.get('tup', 'none'))
    for n in ans['graces']: put(n['x'], 3)
    for n in ans['bars']:
        for i in put(n['x'], 4): cat[i, 7] = BARS.index(n['kind'])
    for n in ans['similes']: put(n['x'], 5)
    for n in ans['sigs']:
        for i in put(n['x'], 6): cat[i, 8] = NUMS.index(n['num']); cat[i, 9] = DENS.index(n['den'])
    return spot, heads, bins, cat


def make(folder, first, count):
    from engrave import sample
    os.makedirs(folder, exist_ok=True); out = []
    for s in range(first, first + count):
        try: ink, ans, st = sample(s)
        except Exception as e: print('skipped', s, repr(e)); continue
        out.append(((ink * 255).astype('u1'), ans))
        if len(out) == 250: save(folder, s, out); out = []
    if out: save(folder, s, out)
def save(folder, s, out):
    with open(f'{folder}/.{s}', 'wb') as f: pickle.dump(out, f)
    os.rename(f'{folder}/.{s}', f'{folder}/{s}.pkl')


def fit(folder, dest, minutes, start=None):
    import torch, torch.nn.functional as F
    from model import Reader, SLICE, NPOS
    from engrave import HEADS
    torch.manual_seed(0); net = Reader()
    if start: net.load_state_dict(torch.load(start))
    print('numbers in the model:', sum(p.numel() for p in net.parameters()))
    peak = 2e-3 if not start else 1e-3
    opt = torch.optim.AdamW(net.parameters(), peak, weight_decay=.01); WID, B = 640, 16; t0 = time.time(); rng = random.Random(1); step = 0
    avg = {k: v.clone() for k, v in net.state_dict().items()}     # a running average of the model is steadier than its latest state
    cats = ['up', 'down', 'stick', 'trem', 'tup', 'restU', 'restD', 'bar', 'num', 'den']; log = {}
    while True:
        files = sorted(glob.glob(f'{folder}/*.pkl')); rng.shuffle(files); pool = []
        for f in files:
            pool += pickle.load(open(f, 'rb'))
            if len(pool) < 1000 and f != files[-1]: continue
            rng.shuffle(pool)
            while len(pool) >= (B if f != files[-1] else B):
                done = (time.time() - t0) / 60 / minutes
                if done >= 1: torch.save(avg, dest); print('saved', dest, step, 'steps'); return
                for g in opt.param_groups: g['lr'] = peak * min(1, (step + 1) / 300) * (.02 + .98 * (1 - done) ** 1.0)
                X = np.zeros((B, 1, 192, WID), 'f4'); Y = []
                for b in range(B):
                    ink, ans = pool.pop(); o = rng.randint(0, max(0, ink.shape[1] - WID)) // 4 * 4; c = ink[:, o:o + WID]; X[b, 0, :, :c.shape[1]] = c / 255.
                    Y.append(target({k: [dict(e, x=e['x'] - o) for e in v if -8 < e['x'] - o < WID + 8] for k, v in ans.items()}, WID // 4))
                spot, heads, bins, cat = [torch.from_numpy(np.stack(y)) for y in zip(*Y)]
                out = net(torch.from_numpy(X)); L = {}
                p = torch.sigmoid(out[..., SLICE['spot']]).clamp(1e-5, 1 - 1e-5); hit = spot > .8
                # Focal loss: near misses count less, and the many empty columns don't drown out the few full ones.
                L['spot'] = -(torch.where(hit, (1 - p) ** 2 * p.log() * spot, (1 - spot) ** 4 * p ** 2 * (1 - p).log())).sum() / hit.sum() * 1.5
                h = out[..., SLICE['heads']].reshape(B, -1, NPOS, len(HEADS)); m = heads[..., 0] >= 0
                L['heads'] = F.cross_entropy(h[m].flatten(0, 1), heads[m].flatten()) * 12
                lb = torch.cat([out[..., SLICE[k]] for k in ('paren', 'upDot', 'downDot', 'restUDot', 'restDDot', 'flags')], -1); mb = bins >= 0
                L['marks'] = F.binary_cross_entropy_with_logits(lb[mb], bins[mb]) * 8
                for i, k in enumerate(cats):
                    mk = cat[..., i] >= 0
                    if mk.any(): L[k] = F.cross_entropy(out[..., SLICE[k]][mk], cat[..., i][mk]) * {'up': 1.5, 'down': 1.5, 'num': .3, 'den': .2, 'stick': .7, 'trem': .7}.get(k, 1)
                loss = sum(L.values()); opt.zero_grad(); loss.backward(); torch.nn.utils.clip_grad_norm_(net.parameters(), 5.); opt.step(); step += 1
                dec = min(.998, step / (step + 20))
                for k, v in net.state_dict().items(): avg[k] = v.clone() if not v.is_floating_point() else avg[k] * dec + v * (1 - dec)
                for k, v in L.items(): log[k] = .98 * log.get(k, v.item()) + .02 * v.item()
                if step % 100 == 0: print(step, f'{done:.2f}', f'{time.time() - t0:.0f}s', ' '.join(f'{k} {v:.3f}' for k, v in log.items()), flush=True)
                if step % 1000 == 0: torch.save(avg, dest)


if __name__ == '__main__':
    if sys.argv[1] == 'data': make(sys.argv[2], int(sys.argv[3]), int(sys.argv[4]))
    else: fit(sys.argv[2], sys.argv[3], float(sys.argv[4]), sys.argv[5] if len(sys.argv) > 5 else None)
