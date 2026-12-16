"""Train the learned card-play model on the practice games from learn/gen.js.

    python3 learn/train.py --data learn/data --out learn/weights.json [--epochs 6] [--hidden 96,48]

A small neural network (two hidden layers) learns to predict, from a position and a card, how well the
player's side will end up: a blend of the share of the 94 card points and the gold won (--gold sets the mix). Only NumPy is needed. The weights are written as
JSON for model.js, and build.js puts them into index.html.
"""
import argparse, base64, glob, json, os, time
import numpy as np

ap = argparse.ArgumentParser()
ap.add_argument('--data', default=os.path.join(os.path.dirname(__file__), 'data'))
ap.add_argument('--out', default=os.path.join(os.path.dirname(__file__), 'weights.json'))
ap.add_argument('--epochs', type=int, default=6)
ap.add_argument('--hidden', default='96,48')
ap.add_argument('--batch', type=int, default=2048)
ap.add_argument('--lr', type=float, default=2e-3)
ap.add_argument('--max-rows', type=int, default=4_000_000, help='cap on positions held in memory')
ap.add_argument('--seed', type=int, default=1)
ap.add_argument('--gold', type=float, default=0.6, help='weight of the gold target (the rest is card points)')
ap.add_argument('--outcome', action='store_true', help='learn plain outcomes instead of comparisons between cards')
a = ap.parse_args()
N_IN = json.load(open(os.path.join(a.data, 'meta.json')))['nIn']  # written by gen.js

xs, ys, gs, rows = [], [], [], 0
for fx in sorted(glob.glob(os.path.join(a.data, 'shard-*.x'))):
    fy, fg = fx[:-2] + '.y', fx[:-2] + '.g'
    y2 = np.fromfile(fy, dtype='<f4').reshape(-1, 2)
    y = (1 - a.gold) * y2[:, 0] + a.gold * (y2[:, 1] + 1) / 2   # both on a 0..1 scale
    x = np.fromfile(fx, dtype=np.uint8).reshape(-1, N_IN)
    g = np.fromfile(fg, dtype='<u4') if os.path.exists(fg) else np.zeros(len(y), np.uint32)
    n = min(len(x), len(y), len(g), a.max_rows - rows)
    if n <= 0: break
    xs.append(x[:n]); ys.append(y[:n]); gs.append(g[:n]); rows += n
X = np.concatenate(xs); Y = np.concatenate(ys).astype(np.float32); G = np.concatenate(gs)
del xs, ys, gs
compare = not a.outcome and (G > 0).any()
if compare:
    # Comparison training: the same moment played out with every card. The target is how much better each
    # card did than the average card at that moment, so the luck of the deal cancels out.
    keep = G > 0
    X, Y, G = X[keep], Y[keep], G[keep]
    _, inv = np.unique(G, return_inverse=True)
    mean = np.bincount(inv, weights=Y) / np.bincount(inv)
    Y = ((Y - mean[inv]) * 10).astype(np.float32)   # x10: differences between cards are small
print(f'{len(X):,} positions from {a.data}' + (' (comparisons between cards)' if compare else ''))

rng = np.random.default_rng(a.seed)
if compare:  # keep each moment's cards together, in training or in validation
    gv = rng.random(inv.max() + 1) < 0.05
    val, tr = np.where(gv[inv])[0], np.where(~gv[inv])[0]
else:
    idx = rng.permutation(len(X))
    nval = max(10_000, len(X) // 20)
    val, tr = idx[:nval], idx[nval:]
sizes = [N_IN] + [int(s) for s in a.hidden.split(',')] + [1]
W = [(rng.standard_normal((sizes[i], sizes[i + 1])) * np.sqrt(2 / sizes[i])).astype(np.float32) for i in range(len(sizes) - 1)]
B = [np.zeros(sizes[i + 1], np.float32) for i in range(len(sizes) - 1)]
B[-1][:] = 0 if compare else Y.mean()
mW = [np.zeros_like(w) for w in W]; vW = [np.zeros_like(w) for w in W]
mB = [np.zeros_like(b) for b in B]; vB = [np.zeros_like(b) for b in B]
t = 0

def forward(xb):
    hs = [xb]
    for i in range(len(W)):
        z = hs[-1] @ W[i] + B[i]
        hs.append(np.maximum(z, 0) if i < len(W) - 1 else z)
    return hs

def mse(ids):
    err, n = 0.0, 0
    for s in range(0, len(ids), 20000):
        b = ids[s:s + 20000]
        p = forward(X[b].astype(np.float32) / 255)[-1][:, 0]
        err += float(((p - Y[b]) ** 2).sum()); n += len(b)
    return err / n

base = float(((Y[val] - (0 if compare else Y[tr].mean())) ** 2).mean())
def picks_best():  # how often the model's favourite card was (one of) the best at a validation moment
    p = np.concatenate([forward(X[val[s:s + 20000]].astype(np.float32) / 255)[-1][:, 0] for s in range(0, len(val), 20000)])
    gi, yv = inv[val], Y[val]
    best_y = np.full(gi.max() + 1, -1e9); np.maximum.at(best_y, gi, yv)
    best_p = np.full(gi.max() + 1, -1e9); np.maximum.at(best_p, gi, p)
    chosen = (p == best_p[gi])
    ok = np.zeros(gi.max() + 1, bool); ok[gi[chosen]] = yv[chosen] >= best_y[gi[chosen]] - 1e-6
    present = np.bincount(gi) > 1
    return ok[present].mean()
print(f'guessing {"no difference" if compare else "the average"}: {base:.5f}  start: {mse(val):.5f}')
for ep in range(a.epochs):
    t0 = time.time()
    rng.shuffle(tr)
    lr = a.lr * (0.5 ** max(0, ep - a.epochs // 2))
    for s in range(0, len(tr), a.batch):
        b = tr[s:s + a.batch]
        xb = X[b].astype(np.float32) / 255
        hs = forward(xb)
        g = (hs[-1][:, 0] - Y[b])[:, None] * (2 / len(b))
        t += 1
        for i in range(len(W) - 1, -1, -1):
            gW = hs[i].T @ g; gB = g.sum(0)
            if i > 0: g = (g @ W[i].T) * (hs[i] > 0)
            for P, G, m_, v_ in ((W, gW, mW, vW), (B, gB, mB, vB)):
                m_[i] = 0.9 * m_[i] + 0.1 * G
                v_[i] = 0.999 * v_[i] + 0.001 * G * G
                P[i] -= lr * (m_[i] / (1 - 0.9 ** t)) / (np.sqrt(v_[i] / (1 - 0.999 ** t)) + 1e-8)
    extra = f'  picks the best card {picks_best():.0%} of the time' if compare else ''
    print(f'epoch {ep + 1}: validation error {mse(val):.5f}{extra}  ({time.time() - t0:.0f} s)')

enc = lambda arr: base64.b64encode(np.ascontiguousarray(arr, dtype='<f4').tobytes()).decode()
out = {'nIn': N_IN, 'sizes': sizes[:-1], 'W': [enc(w) for w in W], 'B': [enc(b) for b in B],
       'trained': {'positions': int(len(X)), 'epochs': a.epochs, 'validation': round(mse(val), 5), 'baseline': round(base, 5)}}
with open(a.out, 'w') as f: json.dump(out, f)
print(f'wrote {a.out} ({os.path.getsize(a.out) // 1024} KB)')
