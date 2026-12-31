"""
Runs the notebook's data cells (tagged "local") with plain Python and numpy against the local
corpora, calibration speakers only, and checks that their labels equal the project's (TypeScript)
ones. Torch and the model are not needed. Nothing is written, and only totals are printed.

usage: python training/colab/verify_local.py [--data <folder with epadb/ and l2arctic/>]
"""
import argparse, ast, json, random, sys
from pathlib import Path

HERE = Path(__file__).parent
NOTEBOOK = HERE / 'reentrenar_pronunciacion.ipynb'


def load_cells():
    nb = json.loads(NOTEBOOK.read_text(encoding='utf-8'))
    code = [c for c in nb['cells'] if c['cell_type'] == 'code']
    for n, cell in enumerate(code):
        compile(''.join(cell['source']), f'celda de código {n}', 'exec')
        for node in ast.walk(ast.parse(''.join(cell['source']))):  # the export steps are scripts kept in strings
            if isinstance(node, ast.Assign) and getattr(node.targets[0], 'id', '').endswith('_SCRIPT'):
                script = {'source': [node.value.value]}
                assert not undefined_names([script]), f'{node.targets[0].id}: {undefined_names([script])}'
        assert cell['outputs'] == [] and cell['execution_count'] is None, 'El cuaderno tiene salidas'
    space = {}
    for cell in code:
        if 'local' in cell['metadata'].get('tags', []):
            exec(compile(''.join(cell['source']), 'cuaderno', 'exec'), space)
    return nb, code, space


def undefined_names(code):
    """Names that no cell defines: a cheap check for typos in the cells that cannot run here."""
    import builtins
    known = set(dir(builtins))
    used = set()
    for cell in code:
        for node in ast.walk(ast.parse(''.join(cell['source']))):
            if isinstance(node, ast.Name):
                (used if isinstance(node.ctx, ast.Load) else known).add(node.id)
            elif isinstance(node, (ast.FunctionDef, ast.ClassDef)):
                known.add(node.name)
            elif isinstance(node, ast.arg):
                known.add(node.arg)
            elif isinstance(node, (ast.Import, ast.ImportFrom)):
                known.update((a.asname or a.name).split('.')[0] for a in node.names)
            elif isinstance(node, ast.ExceptHandler) and node.name:
                known.add(node.name)
    return sorted(used - known)


def manifest(path, speakers=None):
    rows = [json.loads(line) for line in path.read_text(encoding='utf-8').splitlines() if line.strip()]
    return [r for r in rows if r['split'] == 'calibration' and (speakers is None or r['speaker'] in speakers)]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--data', default=str(Path.home() / 'english-data'))
    data = Path(ap.parse_args().data)
    nb, code, nbk = load_cells()
    print(f"cuaderno: {len(nb['cells'])} celdas, {len(code)} de código compilan, sin salidas")
    print('nombres sin definir:', undefined_names(code) or 'ninguno')

    import numpy as np
    vocab = json.loads((Path.home() / 'english-models' / 'pronunciation' / 'vocab.json').read_text(encoding='utf-8'))
    assert nbk['sha256_file'](Path.home() / 'english-models' / 'pronunciation' / 'vocab.json') == nbk['VOCAB_SHA256']

    # --- EpaDB: the parquet is read in Colab with pyarrow; here the rows come from raw.jsonl.
    epadb = data / 'epadb'
    raw = [json.loads(line) for line in (epadb / 'raw.jsonl').read_text(encoding='utf-8').splitlines()]
    raw = [r for r in raw if r['split'] == 'train']
    theirs = {r['wav']: r['phones'] for r in manifest(epadb / 'manifest.jsonl')}
    same = sum(nbk['labels_for'](' '.join(r['text'].split()), r['g2p'], r['ipa'])[0] == theirs[r['wav']] for r in raw)
    print(f'EpaDB: etiquetas iguales a las de epadb.ts en {same}/{len(theirs)} grabaciones')
    assert same == len(theirs) == len(raw)
    items, skipped = nbk['load_epadb']({'wav': (epadb / r['wav']).read_bytes(), 'ipa': r['ipa'], 'text': r['text'],
                                        'g2p': r['g2p'], 'speaker': r['speaker']} for r in raw)
    print(f'EpaDB: {len(items)} utilizables, {skipped} descartadas')

    # --- L2-ARCTIC: the local zips are byte-identical to the pinned ones.
    for speaker in nbk['L2_SPANISH']:
        path = data / 'l2arctic' / 'downloads' / f'{speaker}.zip'
        assert nbk['sha256_file'](path) == nbk['L2_SHA256'][speaker], f'{speaker}.zip no coincide'
        found, skipped = nbk['load_l2_speaker'](path, speaker)
        mine = sorted(json.dumps(i['labels'], sort_keys=True) for i in found)
        ref = [json.dumps(r['phones'], sort_keys=True) for r in manifest(data / 'l2arctic' / 'corpus' / 'manifest.jsonl', [speaker])]
        missing = list(mine)
        for x in ref:
            if x in missing:
                missing.remove(x)
        print(f'{speaker}: huella correcta, {len(found)} utilizables, {skipped} descartadas, '
              f'{len(mine) - len(missing)}/{len(mine)} con las mismas etiquetas que l2arctic.ts')
        assert not missing
        items += found

    unknown = sorted({t for i in items for t in i['target'] if t not in vocab})
    assert not unknown, f'fuera del vocabulario: {unknown}'

    assert nbk['held_speakers'](i['speaker'] for i in items if i['corpus'] == 'epadb') == nbk['HELD_SPEAKERS']['epadb']
    train, speakers, sentences = nbk['split_items'](items)
    trained = {i['speaker'] for i in train}
    held = set(nbk['HELD_SPEAKERS']['epadb']) | set(nbk['HELD_SPEAKERS']['l2arctic'])
    assert not trained & held
    assert not {i['sentence'] for i in train} & {i['sentence'] for i in sentences}
    print(f'separación: entrenamiento {len(train)}, hablantes apartados {len(speakers)}, frases apartadas {len(sentences)}')

    # --- audio, augmentation, crops, alignment and metric, with made-up model outputs.
    cfg, rng = nbk['CONFIG'], random.Random(1)
    tone = np.sin(2 * np.pi * 440 * np.arange(44100) / 44100).astype(np.float32)
    down = nbk['resample'](tone, 44100)
    assert len(down) in (15999, 16000) and abs(np.abs(down[1000:-1000]).max() - 1) < 0.02
    assert len(nbk['augment'](down, rng, cfg)) != 0

    def fake_logp(target):
        """Frames that read `target`, three per symbol with a blank between."""
        frames = [0]
        for t in target:
            frames += [vocab[t]] * 3 + [0]
        x = np.full((len(frames), len(vocab)), -12.0)
        x[np.arange(len(frames)), frames] = 0
        return x - np.log(np.exp(x).sum(1, keepdims=True))

    sample = [i for i in items if i['corpus'] == 'epadb'][:5] + [i for i in items if i['corpus'] == 'l2arctic'][:5]
    scores = []
    for item in sample:
        ids = [vocab[t] for t in item['target']]
        logp = fake_logp(item['target'])
        spans = nbk['viterbi_spans'](logp, ids)
        assert [s[1] - s[0] for s in spans] == [2] * len(ids)
        crop = (nbk['word_crop'](item, rng) if item.get('words') else
                nbk['span_crop'](item['audio'], item['target'], spans, rng))
        assert crop is None or (len(crop[0]) > 0 and len(crop[1]) > 0)
        scores += nbk['phone_scores'](logp, item['labels'], vocab)
    # A model that hears exactly what the experts heard must score far better than 5%.
    result = nbk['detection'](scores, cfg['false_alarm_rate'])
    print(f"métrica con un modelo perfecto simulado: detecta {result['detection']:.0%} de {result['errors']} errores")
    assert result['detection'] > 0.5
    print('OK')


if __name__ == '__main__':
    main()
