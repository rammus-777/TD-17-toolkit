"""
export_onnx.py - saves the trained reader in the format the browser can run
===========================================================================
    python export_onnx.py <in.pt> <out.onnx>

ONNX is a file format for neural networks that many programs understand,
including ONNX Runtime Web, which the Toolkit already uses. The numbers are
stored as 16-bit instead of 32-bit: half the download, no visible difference.
"""
import sys
import numpy as np, onnx, torch
from onnx import numpy_helper, helper, TensorProto
from model import Reader

net = Reader(); net.load_state_dict(torch.load(sys.argv[1])); net.eval()
torch.onnx.export(net, torch.zeros(1, 1, 192, 640), sys.argv[2], input_names=['ink'], output_names=['out'],
                  dynamic_axes={'ink': {3: 'width'}, 'out': {1: 'columns'}}, opset_version=17, dynamo=False)
m = onnx.load(sys.argv[2]); g = m.graph; casts = []
for t in list(g.initializer):
    a = numpy_helper.to_array(t)
    if a.dtype == np.float32 and a.size > 64:       # big tables: store in 16 bits, and turn back into 32 on loading
        name = t.name; t.CopyFrom(numpy_helper.from_array(a.astype(np.float16), name + '_16'))
        casts.append(helper.make_node('Cast', [name + '_16'], [name], to=TensorProto.FLOAT))
for c in reversed(casts): g.node.insert(0, c)
onnx.checker.check_model(m); onnx.save(m, sys.argv[2])
