"""
Cross-validates the "second opinion" model on calibration speakers only. numpy only.

One regularised logistic regression (baseline) and one small gradient-boosted tree model per
confusion type, on the evidence features.ts exports. The operating threshold of every outer fold is
chosen by an inner cross-validation on that fold's training data, so the reported figures do not
come from a threshold picked on the rows they are measured on.

usage: python second_opinion.py cv --data <folder> --model lr|gbm [--types a,b] --out <results.json>
       python second_opinion.py table --data <folder> <results.json>...
"""
import argparse, hashlib, json, os, sys
os.environ.setdefault('OMP_NUM_THREADS', '1')
os.environ.setdefault('OPENBLAS_NUM_THREADS', '1')
import numpy as np

# Fixed before looking at any result.
OUTER, INNER = 8, 5
AIM_PRECISION, AIM_FALSE_ALARM, MIN_FLAGGED = 0.92, 0.04, 10      # threshold choice, on training data
NEED_PRECISION, NEED_FALSE_ALARM, NEED_FLAGGED = 0.90, 0.05, 15   # acceptance
MIN_ERRORS, MIN_CORRECT = 30, 20                                  # to model a type at all
CORPUS_ERRORS, CORPUS_CORRECT, CORPUS_FLAGGED = 20, 20, 5         # "enough data" in one corpus
RATE_RATIO, RATE_GAP = 2.5, 0.15                                  # label conventions disagree
L2_ONLY = {'th'}                                                  # EpaDB cannot tell θ from aspirated t


def load(folder):
    rows = []
    for name in sorted(os.listdir(folder)):
        if name.startswith('features-') and name.endswith('.jsonl'):
            with open(os.path.join(folder, name), encoding='utf-8') as f:
                rows += [json.loads(line) for line in f if line.strip()]
    return [r for r in rows if not (r['type'] in L2_ONLY and r['corpus'] != 'l2arctic')]


def agreement(rows):
    """Per type and corpus: how often the experts call the sound wrong."""
    out = {}
    for t in sorted({r['type'] for r in rows}):
        by = {}
        for c in ('epadb', 'l2arctic'):
            of = [r for r in rows if r['type'] == t and r['corpus'] == c]
            if of:
                errors = sum(r['y'] for r in of)
                named = sum(r['y'] and r['truth'] == t for r in of)
                by[c] = {'n': len(of), 'errors': errors, 'rate': errors / len(of), 'named': named / max(1, errors)}
        agree = True
        if len(by) == 2 and all(v['n'] >= 50 for v in by.values()):
            lo, hi = sorted(v['rate'] for v in by.values())
            agree = not (hi - lo > RATE_GAP and hi > RATE_RATIO * max(lo, 1e-9))
        out[t] = {'corpora': by, 'agree': agree}
    return out


def modelled(rows):
    info = agreement(rows)
    chosen = []
    for t, v in info.items():
        errors = sum(c['errors'] for c in v['corpora'].values())
        correct = sum(c['n'] - c['errors'] for c in v['corpora'].values())
        if v['agree'] and errors >= MIN_ERRORS and correct >= MIN_CORRECT:
            chosen.append(t)
    return chosen, info


def folds(rows, key, k):
    """Group id -> fold, spreading each corpus evenly. Returns the fold of every row."""
    fold_of = {}
    offset = 0
    for corpus in sorted({r['corpus'] for r in rows}):
        groups = sorted({r[key] for r in rows if r['corpus'] == corpus},
                        key=lambda g: hashlib.sha1(g.encode()).hexdigest())
        for i, g in enumerate(groups):
            fold_of[(corpus, g)] = (offset + i) % k
        offset += len(groups)
    return np.array([fold_of[(r['corpus'], r[key])] for r in rows])


def fit_lr(X, y, lam=3.0):
    mean, std = X.mean(0), X.std(0)
    std[std < 1e-6] = 1
    Z = np.column_stack([np.ones(len(X)), np.clip((X - mean) / std, -6, 6)])
    w = np.zeros(Z.shape[1])
    penalty = np.full(Z.shape[1], lam)
    penalty[0] = 0

    def loss(w):
        s = Z @ w
        return np.sum(np.logaddexp(0, s) - y * s) + 0.5 * np.sum(penalty * w * w)

    for _ in range(50):
        p = 1 / (1 + np.exp(-Z @ w))
        grad = Z.T @ (p - y) + penalty * w
        H = (Z * (p * (1 - p))[:, None]).T @ Z + np.diag(penalty + 1e-9)
        step = np.linalg.solve(H, grad)
        scale, now = 1.0, loss(w)
        while loss(w - scale * step) > now and scale > 1e-4:
            scale /= 2
        w -= scale * step
        if np.abs(scale * step).max() < 1e-6:
            break
    return lambda A: np.column_stack([np.ones(len(A)), np.clip((A - mean) / std, -6, 6)]) @ w


def fit_gbm(X, y, trees=150, depth=3, rate=0.05, min_leaf=20, lam=1.0, bins=32):
    n, d = X.shape
    edges = [np.unique(np.quantile(X[:, j], np.linspace(0, 1, bins + 1)[1:-1])) for j in range(d)]
    B = np.column_stack([np.searchsorted(edges[j], X[:, j], side='left') for j in range(d)])
    flat = B + np.arange(d) * bins
    base = np.log((y.mean() + 1e-6) / (1 - y.mean() + 1e-6))
    score = np.full(n, base)
    forest = []
    for _ in range(trees):
        p = 1 / (1 + np.exp(-score))
        g, h = p - y, p * (1 - p)
        node = np.zeros(n, dtype=np.int64)
        splits = []
        for level in range(depth):
            nodes = 2 ** level
            key = (flat + (node * d * bins)[:, None]).ravel()
            size = nodes * d * bins
            G = np.bincount(key, np.repeat(g, d), size).reshape(nodes, d, bins).cumsum(2)
            H = np.bincount(key, np.repeat(h, d), size).reshape(nodes, d, bins).cumsum(2)
            N = np.bincount(key, minlength=size).reshape(nodes, d, bins).cumsum(2)
            Gt, Ht, Nt = G[:, :, -1:], H[:, :, -1:], N[:, :, -1:]
            gain = G ** 2 / (H + lam) + (Gt - G) ** 2 / (Ht - H + lam) - Gt ** 2 / (Ht + lam)
            gain[(N < min_leaf) | (Nt - N < min_leaf)] = -np.inf
            level_splits = []
            for k in range(nodes):
                j, b = divmod(int(np.argmax(gain[k])), bins)
                if not gain[k, j, b] > 1e-9:
                    j, b = 0, bins  # no split: everything goes left
                level_splits.append((j, b))
            features = np.array([s[0] for s in level_splits])[node]
            cuts = np.array([s[1] for s in level_splits])[node]
            node = 2 * node + (B[np.arange(n), features] > cuts)
            splits.append(level_splits)
        leaves = 2 ** depth
        value = -rate * np.bincount(node, g, leaves) / (np.bincount(node, h, leaves) + lam)
        score += value[node]
        forest.append((splits, value))

    def predict(A):
        C = np.column_stack([np.searchsorted(edges[j], A[:, j], side='left') for j in range(d)])
        out = np.full(len(A), base)
        rows = np.arange(len(A))
        for splits, value in forest:
            node = np.zeros(len(A), dtype=np.int64)
            for level_splits in splits:
                features = np.array([s[0] for s in level_splits])[node]
                cuts = np.array([s[1] for s in level_splits])[node]
                node = 2 * node + (C[rows, features] > cuts)
            out += value[node]
        return out

    return predict


def threshold(score, y):
    """Lowest score that still meets both aims on these rows; +inf when none does."""
    order = np.argsort(-score, kind='stable')
    true = np.cumsum(y[order])
    flagged = np.arange(1, len(y) + 1)
    false_alarm = (flagged - true) / max(1, int((1 - y).sum()))
    ok = (flagged >= MIN_FLAGGED) & (true / flagged >= AIM_PRECISION) & (false_alarm <= AIM_FALSE_ALARM)
    ok &= np.isfinite(score[order])
    return score[order][np.nonzero(ok)[0].max()] if ok.any() else np.inf


def cross_validate(rows, fit, key):
    X = np.array([list(r['x'].values()) for r in rows], dtype=float)
    y = np.array([r['y'] for r in rows], dtype=float)
    free = np.array([not r['blocked'] for r in rows])
    outer = folds(rows, key, OUTER)
    flagged = np.zeros(len(rows), dtype=bool)
    for f in np.unique(outer):
        train = np.nonzero((outer != f) & free)[0]
        test = np.nonzero((outer == f) & free)[0]
        if not len(test) or y[train].sum() < 5 or (1 - y[train]).sum() < 5:
            continue
        sub = [rows[i] for i in train]
        # With fewer speakers than folds in the training part, the inner split is by sentence.
        inner_key = key if len({(r['corpus'], r[key]) for r in sub}) >= INNER else 'sentence'
        inner = folds(sub, inner_key, INNER)
        held = np.full(len(train), -np.inf)
        for g in np.unique(inner):
            a, b = train[inner != g], train[inner == g]
            if y[a].sum() and (1 - y[a]).sum():
                held[inner == g] = fit(X[a], y[a])(X[b])
        cut = threshold(held, y[train])
        flagged[test] = fit(X[train], y[train])(X[test]) >= cut
    return flagged


def tally(rows, flagged):
    def one(mask):
        of = [(r, f) for r, f, m in zip(rows, flagged, mask) if m]
        errors = sum(r['y'] for r, _ in of)
        return {
            'flagged': int(sum(f for _, f in of)),
            'true': int(sum(f and r['y'] for r, f in of)),
            'named': int(sum(f and r['truth'] == r['type'] for r, f in of)),
            'errors': int(errors),
            'correct': int(len(of) - errors),
        }
    out = {'all': one([True] * len(rows))}
    for c in sorted({r['corpus'] for r in rows}):
        out[c] = one([r['corpus'] == c for r in rows])
    return out


def passes(t):
    a = t['all']
    def good(v, least):
        return v['flagged'] >= least and v['true'] >= NEED_PRECISION * v['flagged'] \
            and v['flagged'] - v['true'] <= NEED_FALSE_ALARM * v['correct']
    if not good(a, NEED_FLAGGED):
        return False
    both = [t[c] for c in ('epadb', 'l2arctic')
            if c in t and t[c]['errors'] >= CORPUS_ERRORS and t[c]['correct'] >= CORPUS_CORRECT]
    for v in both:
        if v['flagged'] - v['true'] > NEED_FALSE_ALARM * v['correct']:
            return False
        if v['flagged'] >= CORPUS_FLAGGED and v['true'] < NEED_PRECISION * v['flagged']:
            return False
    return True


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('command', choices=['cv', 'table'])
    ap.add_argument('results', nargs='*')
    ap.add_argument('--data', required=True)
    ap.add_argument('--model', choices=['lr', 'gbm'], default='lr')
    ap.add_argument('--types')
    # "named": only an expert error of this very confusion counts, i.e. the message would be right.
    ap.add_argument('--target', choices=['wrong', 'named'], default='wrong')
    ap.add_argument('--out')
    args = ap.parse_args()
    rows = load(args.data)
    chosen, info = modelled(rows)
    if args.target == 'named':
        for r in rows:
            r['y'] = int(bool(r['y']) and r['truth'] == r['type'])
        chosen = [t for t in chosen if sum(r['y'] for r in rows if r['type'] == t) >= MIN_ERRORS]

    if args.command == 'cv':
        fit = fit_lr if args.model == 'lr' else fit_gbm
        out = {}
        for t in args.types.split(',') if args.types else chosen:
            of = [r for r in rows if r['type'] == t]
            out[t] = {key: tally(of, cross_validate(of, fit, key)) for key in ('speaker', 'sentence')}
            out[t]['rules'] = tally(of, [bool(r['rule']) for r in of])
            print(t, 'done', flush=True)
        with open(args.out, 'w') as f:
            json.dump({'model': f'{args.model}, target {args.target}', 'types': out}, f)
        return

    print('Label conventions (calibration speakers): share of instances the experts call wrong / share of those'
          ' errors that are this confusion')
    for t, v in info.items():
        cells = '   '.join(f"{c}: n={x['n']} wrong {x['rate']:.0%} this {x['named']:.0%}" for c, x in v['corpora'].items())
        note = '' if t in chosen else ('  <- left out: conventions differ' if not v['agree'] else '  <- left out: too few')
        print(f'  {t:18} {cells}{note}')
    merged = {}
    for path in args.results:
        with open(path) as f:
            d = json.load(f)
        merged.setdefault(d['model'], {}).update(d['types'])
    pct = lambda a, b: f'{a / b:.0%}' if b else '-'
    def cell(v):
        return (f"{v['true']}/{v['flagged']} ({pct(v['true'], v['flagged'])}) det {pct(v['true'], v['errors'])}"
                f" FA {v['flagged'] - v['true']}/{v['correct']}")
    for model, types in merged.items():
        for scheme in ('speaker', 'sentence'):
            print(f'\n== {model}, held-out {scheme}s ==')
            total = {'flagged': 0, 'true': 0, 'errors': 0, 'correct': 0, 'named': 0}
            for t, v in sorted(types.items()):
                a = v[scheme]['all']
                extra = ''.join(f" | {c[:3]} {v[scheme][c]['true']}/{v[scheme][c]['flagged']}"
                                f" FA {v[scheme][c]['flagged'] - v[scheme][c]['true']}/{v[scheme][c]['correct']}"
                                for c in ('epadb', 'l2arctic') if c in v[scheme])
                ok = passes(v['speaker']) and passes(v['sentence'])
                print(f"  {t:18} {cell(a)} named {a['named']}{extra}{'  ACCEPT' if ok else ''}")
                if ok:
                    for k in total:
                        total[k] += a[k]
            print(f'  accepted types together: {cell(total)}')
        print(f'\n== today\'s rules on the same rows ({model} run) ==')
        for t, v in sorted(types.items()):
            if v['rules']['all']['flagged']:
                print(f"  {t:18} {cell(v['rules']['all'])} named {v['rules']['all']['named']}")


if __name__ == '__main__':
    main()
