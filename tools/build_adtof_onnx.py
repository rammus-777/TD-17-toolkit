"""
build_adtof_onnx.py - make the drum transcription model files for the browser
==============================================================================

The Toolkit's drum transcription uses ADTOF (Zehren, Alunno & Bientinesi:
"High-Quality and Reproducible Automatic Drum Transcription from
Crowdsourced Data", Signals 2023), as ported to PyTorch by Xavier Riley
(github.com/xavriley/ADTOF-pytorch). Licence: CC BY-NC-SA 4.0 (credit the
authors, non-commercial use only, share changes under the same licence).

This script turns that project's weights file into the two ONNX files in
models/, which ONNX Runtime Web runs in the browser:
  adtof-cnn.onnx  the "listening" layers (convolutions). They only look a
                  few 10 ms slices around each moment, so the app runs
                  them on the song in pieces (keeps memory low on phones).
  adtof-rnn.onnx  the "memory" layers (bidirectional GRUs) that read the
                  whole song forwards and backwards at once, then output
                  five likelihoods per slice: kick, snare, toms, hi-hat,
                  cymbals.

No PyTorch needed: the weights file is read directly (it's a zip of
numbered arrays plus a small "pickle" index), and the network is written
out node by node. A plain numpy version of the network (reference()) is
included to check the ONNX version against.

Usage (needs numpy, onnx, onnxruntime):
    git clone https://github.com/xavriley/ADTOF-pytorch
    python tools/build_adtof_onnx.py ADTOF-pytorch/data/adtof_frame_rnn_pytorch_weights.pth
"""
import collections, io, pickle, sys, zipfile


def read_pth(path):
    """The weights out of a PyTorch .pth file, as numpy arrays (no PyTorch)."""
    import numpy as np
    z = zipfile.ZipFile(path)
    prefix = z.namelist()[0].split('/')[0]
    types = {'FloatStorage': np.float32, 'LongStorage': np.int64, 'IntStorage': np.int32,
             'HalfStorage': np.float16, 'DoubleStorage': np.float64}

    def rebuild(storage, offset, size, stride, *_):
        return np.lib.stride_tricks.as_strided(storage[offset:], shape=size,
                                               strides=[s * storage.itemsize for s in stride]).copy()

    class Reader(pickle.Unpickler):
        def find_class(self, mod, name):
            if name == '_rebuild_tensor_v2': return rebuild
            if name in types: return name
            if name == 'OrderedDict': return collections.OrderedDict
            return super().find_class(mod, name)

        def persistent_load(self, pid):
            _, stype, key, _loc, _n = pid
            return np.frombuffer(z.read(f'{prefix}/data/{key}'), dtype=types.get(stype, np.float32))

    obj = Reader(io.BytesIO(z.read(f'{prefix}/data.pkl'))).load()
    w = obj.get('model_weights', obj)
    return {k: v.astype(np.float32) for k, v in w.items() if hasattr(v, 'shape')}

import numpy as np, onnx
from onnx import helper, TensorProto, numpy_helper
W = read_pth(sys.argv[1] if len(sys.argv) > 1 else 'adtof_frame_rnn_pytorch_weights.pth')
EPS = 1e-3; H = 60

# ---------- numpy reference (PyTorch semantics) ----------
def conv3x3(x, w, b):            # x [C,T,F], w [O,C,3,3]
    C, T, F = x.shape
    p = np.pad(x, ((0,0),(1,1),(1,1)))
    out = np.zeros((w.shape[0], T, F), np.float32)
    for i in range(3):
        for j in range(3):
            out += np.einsum('oc,ctf->otf', w[:, :, i, j], p[:, i:i+T, j:j+F])
    return out + b[:, None, None]
def bn(x, k): return (x - W[k+'.running_mean'][:,None,None]) / np.sqrt(W[k+'.running_var'][:,None,None] + EPS) * W[k+'.weight'][:,None,None] + W[k+'.bias'][:,None,None]
def pool(x, padval):
    F = x.shape[2]; ow = (F + 2) // 3; need = max(0, (ow-1)*3 + 3 - F); l = need // 2; r = need - l
    p = np.pad(x, ((0,0),(0,0),(l,r)), constant_values=padval)
    return p.reshape(x.shape[0], x.shape[1], ow, 3).max(-1)
def gru_dir(x, wi, wh, bi, bh, reverse):
    T = x.shape[0]; h = np.zeros(H, np.float32); out = np.zeros((T, H), np.float32)
    rng = range(T-1, -1, -1) if reverse else range(T)
    gi_all = x @ wi.T + bi
    for t in rng:
        gi = gi_all[t]; gh = wh @ h + bh
        r = 1/(1+np.exp(-(gi[:H]+gh[:H]))); z = 1/(1+np.exp(-(gi[H:2*H]+gh[H:2*H])))
        n = np.tanh(gi[2*H:] + r*gh[2*H:]); h = (1-z)*n + z*h; out[t] = h
    return out
def reference(spec, padval):     # spec [T,84]
    x = spec[None].astype(np.float32)
    for b in range(2):
        k = f'cnn_blocks.{b}'
        x = bn(np.maximum(conv3x3(x, W[k+'.0.weight'], W[k+'.0.bias']), 0), k+'.2')
        x = bn(np.maximum(conv3x3(x, W[k+'.3.weight'], W[k+'.3.bias']), 0), k+'.5')
        x = pool(x, padval)
    x = x.transpose(1, 2, 0).reshape(x.shape[1], -1)      # [T, F*C]
    for l in range(3):
        k = f'gru_layers.{l}.'
        f = gru_dir(x, W[k+'weight_ih_l0'], W[k+'weight_hh_l0'], W[k+'bias_ih_l0'], W[k+'bias_hh_l0'], False)
        bw = gru_dir(x, W[k+'weight_ih_l0_reverse'], W[k+'weight_hh_l0_reverse'], W[k+'bias_ih_l0_reverse'], W[k+'bias_hh_l0_reverse'], True)
        x = np.concatenate([f, bw], 1)
    return 1/(1+np.exp(-(x @ W['output_layer.weight'].T + W['output_layer.bias'])))

# ---------- ONNX ----------
def build(pad_mode):
    nodes, inits = [], []
    def init(name, arr):
        a = np.asarray(arr)
        if a.dtype == np.float64: a = a.astype(np.float32)
        inits.append(numpy_helper.from_array(a, name)); return name
    def node(op, ins, out, **kw): nodes.append(helper.make_node(op, ins, [out], **kw)); return out
    x = node('Unsqueeze', ['spec', init('ax1', np.array([1], np.int64))], 'x0')      # [1,1,T,84]
    for b in range(2):
        k = f'cnn_blocks.{b}'
        for c, bnk in (('0', '2'), ('3', '5')):
            x = node('Conv', [x, init(f'{k}.{c}.w', W[f'{k}.{c}.weight']), init(f'{k}.{c}.b', W[f'{k}.{c}.bias'])], f'{k}.{c}.conv', pads=[1,1,1,1], kernel_shape=[3,3])
            x = node('Relu', [x], f'{k}.{c}.relu')
            x = node('BatchNormalization', [x] + [init(f'{k}.{bnk}.{n}', W[f'{k}.{bnk}.{m}']) for n, m in (('s','weight'),('b','bias'),('m','running_mean'),('v','running_var'))], f'{k}.{bnk}.bn', epsilon=EPS)
        Fin = 84 if b == 0 else 28
        ow = (Fin + 2) // 3; need = max(0, (ow-1)*3 + 3 - Fin); l = need // 2; r = need - l
        if pad_mode == 'zero' and need:
            # PyTorch port: zero padding, so the edge windows also compare with 0.
            # (A Pad node would be merged into MaxPool by onnxruntime's optimizer,
            # which turns it into -inf padding. Instead: pool without the padding
            # winning, then max() the two edge columns with 0.)
            x = node('MaxPool', [x], f'poolraw{b}', kernel_shape=[1,3], strides=[1,3], pads=[0,l,0,r])
            edge = np.full((1, 1, 1, ow), -3.0e38, np.float32)
            if l: edge[..., 0] = 0
            if r: edge[..., -1] = 0
            x = node('Max', [x, init(f'edge{b}', edge)], f'pool{b}')
        else:   # TF "same": padding never wins the max
            x = node('MaxPool', [x], f'pool{b}', kernel_shape=[1,3], strides=[1,3], pads=[0,l,0,r])
    x = node('Transpose', [x], 'tr', perm=[2,0,3,1])                                  # [T,1,10,64]
    x = node('Reshape', [x, init('shp640', np.array([0,1,640], np.int64))], 'seq0')   # [T,1,640]
    def reorder(m):  # PyTorch gates (r,z,n) -> ONNX (z,r,h)
        return np.concatenate([m[H:2*H], m[:H], m[2*H:]], 0)
    for li in range(3):
        k = f'gru_layers.{li}.'
        Wt = np.stack([reorder(W[k+'weight_ih_l0']), reorder(W[k+'weight_ih_l0_reverse'])])
        Rt = np.stack([reorder(W[k+'weight_hh_l0']), reorder(W[k+'weight_hh_l0_reverse'])])
        Bt = np.stack([np.concatenate([reorder(W[k+'bias_ih_l0']), reorder(W[k+'bias_hh_l0'])]),
                       np.concatenate([reorder(W[k+'bias_ih_l0_reverse']), reorder(W[k+'bias_hh_l0_reverse'])])])
        y = node('GRU', [x, init(f'gW{li}', Wt), init(f'gR{li}', Rt), init(f'gB{li}', Bt)], f'gru{li}', hidden_size=H, direction='bidirectional', linear_before_reset=1)  # [T,2,1,H]
        y = node('Transpose', [y], f'gtr{li}', perm=[0,2,1,3])                          # [T,1,2,H]
        x = node('Reshape', [y, init(f'shp120_{li}', np.array([0,1,120], np.int64))], f'seq{li+1}')
    x = node('MatMul', [x, init('outW', W['output_layer.weight'].T.copy())], 'mm')
    x = node('Add', [x, init('outB', W['output_layer.bias'])], 'logits')
    x = node('Sigmoid', [x], 'act')                                                    # [T,1,5]
    node('Transpose', [x], 'activations', perm=[1,0,2])                                # [1,T,5]
    g = helper.make_graph(nodes, 'adtof_frame_rnn',
        [helper.make_tensor_value_info('spec', TensorProto.FLOAT, [1, 'T', 84])],
        [helper.make_tensor_value_info('activations', TensorProto.FLOAT, [1, 'T', 5])], inits)
    m = helper.make_model(g, opset_imports=[helper.make_opsetid('', 17)], producer_name='drummers-toolkit')
    m.ir_version = 8
    m.doc_string = 'ADTOF Frame_RNN (Zehren et al.), weights via ADTOF-pytorch (X. Riley). CC BY-NC-SA 4.0. Outputs: kick, snare, toms, hi-hat, cymbals.'
    onnx.checker.check_model(m)
    return m

if __name__ == '__main__':
    import onnxruntime as ort
    # 'zero' = the PyTorch port's pooling (zero padding), which reproduces its test transcription exactly.
    full = onnx.shape_inference.infer_shapes(build('zero'))
    rng = np.random.default_rng(0)
    spec = rng.random((300, 84), dtype=np.float32) * 0.8
    out = ort.InferenceSession(full.SerializeToString(), providers=['CPUExecutionProvider']).run(None, {'spec': spec[None]})[0][0]
    print('ONNX vs numpy reference, largest difference:', float(np.abs(out - reference(spec, 0.0)).max()))
    for part, ins, outs in (('cnn', ['spec'], ['seq0']), ('rnn', ['seq0'], ['activations'])):
        m = onnx.utils.Extractor(full).extract_model(ins, outs)
        m.doc_string = full.doc_string
        onnx.save(m, f'models/adtof-{part}.onnx')
        print('wrote', f'models/adtof-{part}.onnx')
