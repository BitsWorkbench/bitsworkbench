"""Make tiny.tflite and expected.json, the simulator's TensorFlow Lite test model.

A small 8-bit model with the layers a microcontroller image model (FOMO) is
built from: convolutions (strided, 1 x 1, per-channel weights, ReLU6), depthwise
convolutions (SAME and VALID padding, a depth multiplier of 2), an add, a pad
and a softmax. Every layer's output is also a model output, so a test checks
each one. expected.json holds pictures (RGB, as a camera frame scaled to the
input) and what TensorFlow Lite's reference kernels give for each output
(its int8 values, base64).

    python3 -m venv venv && venv/bin/pip install ai-edge-litert tflite numpy
    venv/bin/python make.py
"""
import base64
import json
import os

import flatbuffers
import numpy as np
import tflite
from ai_edge_litert.interpreter import Interpreter, OpResolverType

HERE = os.path.dirname(os.path.abspath(__file__))
rng = np.random.default_rng(2026)
H, W = 24, 32


def conv(x, w, b, stride, same, depthwise=False, mult=1):
    """Float NHWC convolution, batch 1. w: [oc, kh, kw, ic] or depthwise [1, kh, kw, oc]."""
    _, ih, iw, ic = x.shape
    kh, kw = w.shape[1], w.shape[2]
    if same:
        oh, ow = -(-ih // stride), -(-iw // stride)
        ph = max(0, (oh - 1) * stride + kh - ih) // 2
        pw = max(0, (ow - 1) * stride + kw - iw) // 2
    else:
        oh, ow = (ih - kh) // stride + 1, (iw - kw) // stride + 1
        ph = pw = 0
    oc = w.shape[3] if depthwise else w.shape[0]
    xp = np.zeros((ih + 2 * kh, iw + 2 * kw, ic))
    xp[ph:ph + ih, pw:pw + iw] = x[0]
    y = np.zeros((1, oh, ow, oc))
    for oy in range(oh):
        for ox in range(ow):
            patch = xp[oy * stride:oy * stride + kh, ox * stride:ox * stride + kw]
            if depthwise:
                y[0, oy, ox] = (np.repeat(patch, mult, axis=2) * w[0]).sum(axis=(0, 1))
            else:
                y[0, oy, ox] = np.tensordot(w, patch, axes=([1, 2, 3], [0, 1, 2]))
    return y + b


def per_channel(w, axis):
    m = np.abs(w).max(axis=tuple(i for i in range(4) if i != axis))
    s = np.maximum(m, 1e-6) / 127
    shape = [1, 1, 1, 1]
    shape[axis] = -1
    q = np.clip(np.round(w / s.reshape(shape)), -127, 127).astype(np.int8)
    return q, s.astype(np.float32), q * s.reshape(shape)


def range_q(lo, hi):
    lo, hi = min(lo, 0.0), max(hi, 0.0)
    s = (hi - lo) / 255 if hi > lo else 1 / 255
    return np.float32(s), int(np.clip(round(-128 - lo / s), -128, 127))


# Pictures, as the drone hands the model a camera frame: RGB in 0 to 255.
pics = {}
pics['gradient'] = np.stack([*np.meshgrid(np.linspace(0, 255, W), np.linspace(0, 255, H)), np.full((H, W), 90.0)], -1)
pics['blocks'] = np.zeros((H, W, 3))
pics['blocks'][4:14, 6:18] = (230, 40, 40)
pics['blocks'][12:22, 18:30] = (30, 200, 60)
pics['noise'] = rng.integers(0, 256, (H, W, 3)).astype(float)
pics['grey'] = np.full((H, W, 3), 128.0)
pics = {k: np.round(v).astype(np.uint8) for k, v in pics.items()}
xs = [(p.astype(np.float32) / 255)[None] for p in pics.values()]

# The layers, in float with quantized weights, to set each tensor's range.
layers = []
w1, s1, w1f = per_channel(rng.normal(0, 0.5, (8, 3, 3, 3)), 0)
b1 = rng.normal(0, 0.2, 8)
w2, s2, w2f = per_channel(rng.normal(0, 0.4, (1, 3, 3, 8)), 3)
b2 = rng.normal(0, 0.2, 8)
w3, s3, w3f = per_channel(rng.normal(0, 0.3, (8, 1, 1, 8)), 0)
b3 = rng.normal(0, 0.1, 8)
w5, s5, w5f = per_channel(rng.normal(0, 0.4, (1, 3, 3, 16)), 3)
b5 = rng.normal(0, 0.2, 16)
w6, s6, w6f = per_channel(rng.normal(0, 0.3, (3, 1, 1, 16)), 0)
b6 = rng.normal(0, 0.1, 3)


def forward(x):
    a = np.clip(conv(x, w1f, b1, 2, True), 0, 6)
    d = np.clip(conv(a, w2f, b2, 1, True, depthwise=True), 0, 6)
    c = conv(d, w3f, b3, 1, True)
    s = d + c
    p = np.pad(s, ((0, 0), (1, 1), (1, 1), (0, 0)))
    e = np.clip(conv(p, w5f, b5, 2, False, depthwise=True, mult=2), 0, 6)
    return [a, d, c, s, p, e, conv(e, w6f, b6, 1, True)]


acts = [forward(x) for x in xs]
qs = [range_q(min(float(a[i].min()) for a in acts), max(float(a[i].max()) for a in acts)) for i in range(7)]
qs[4] = qs[3]  # a pad keeps its input's quantization

# The FlatBuffer.
b = flatbuffers.Builder(4096)


def vec(start, items, put):
    start(b, len(items))
    for v in reversed(items):
        put(v)
    return b.EndVector()


buffers_data = [b'']
tensors = []


def tensor(name, shape, ttype, scale, zp, data=None):
    buf = 0
    if data is not None:
        buffers_data.append(data)
        buf = len(buffers_data) - 1
    tensors.append((name, shape, ttype, np.atleast_1d(scale).astype(np.float32), np.atleast_1d(zp).astype(np.int64), buf))
    return len(tensors) - 1


I8, I32 = tflite.TensorType.INT8, tflite.TensorType.INT32
t_in = tensor('input', [1, H, W, 3], I8, 1 / 255, -128)
sh = lambda x: list(x.shape)
f = forward(xs[0])
t_w1 = tensor('w1', list(w1.shape), I8, s1, np.zeros(8), w1.tobytes())
t_b1 = tensor('b1', [8], I32, s1 / 255, np.zeros(8), np.round(b1 / (s1 / 255)).astype('<i4').tobytes())
t_a = tensor('conv', sh(f[0]), I8, *qs[0])
t_w2 = tensor('w2', list(w2.shape), I8, s2, np.zeros(8), w2.tobytes())
t_b2 = tensor('b2', [8], I32, s2 * qs[0][0], np.zeros(8), np.round(b2 / (s2 * qs[0][0])).astype('<i4').tobytes())
t_d = tensor('depthwise', sh(f[1]), I8, *qs[1])
t_w3 = tensor('w3', list(w3.shape), I8, s3, np.zeros(8), w3.tobytes())
t_b3 = tensor('b3', [8], I32, s3 * qs[1][0], np.zeros(8), np.round(b3 / (s3 * qs[1][0])).astype('<i4').tobytes())
t_c = tensor('pointwise', sh(f[2]), I8, *qs[2])
t_s = tensor('add', sh(f[3]), I8, *qs[3])
t_pad = tensor('paddings', [4, 2], I32, 0, 0, np.array([[0, 0], [1, 1], [1, 1], [0, 0]], '<i4').tobytes())
t_p = tensor('pad', sh(f[4]), I8, *qs[4])
t_w5 = tensor('w5', list(w5.shape), I8, s5, np.zeros(16), w5.tobytes())
t_b5 = tensor('b5', [16], I32, s5 * qs[4][0], np.zeros(16), np.round(b5 / (s5 * qs[4][0])).astype('<i4').tobytes())
t_e = tensor('depthwise2', sh(f[5]), I8, *qs[5])
t_w6 = tensor('w6', list(w6.shape), I8, s6, np.zeros(3), w6.tobytes())
t_b6 = tensor('b6', [3], I32, s6 * qs[5][0], np.zeros(3), np.round(b6 / (s6 * qs[5][0])).astype('<i4').tobytes())
t_g = tensor('logits', sh(f[6]), I8, *qs[6])
t_out = tensor('scores', sh(f[6]), I8, 1 / 256, -128)

BO, OPT = tflite.BuiltinOperator, tflite.BuiltinOptions
codes = [BO.CONV_2D, BO.DEPTHWISE_CONV_2D, BO.ADD, BO.PAD, BO.SOFTMAX]
SAME, VALID = tflite.Padding.SAME, tflite.Padding.VALID
RELU6, NONE = tflite.ActivationFunctionType.RELU6, tflite.ActivationFunctionType.NONE


def conv_opts(padding, stride, act):
    tflite.Conv2DOptionsStart(b)
    tflite.Conv2DOptionsAddPadding(b, padding)
    tflite.Conv2DOptionsAddStrideW(b, stride)
    tflite.Conv2DOptionsAddStrideH(b, stride)
    tflite.Conv2DOptionsAddFusedActivationFunction(b, act)
    tflite.Conv2DOptionsAddDilationWFactor(b, 1)
    tflite.Conv2DOptionsAddDilationHFactor(b, 1)
    return OPT.Conv2DOptions, tflite.Conv2DOptionsEnd(b)


def dw_opts(padding, stride, act, mult):
    tflite.DepthwiseConv2DOptionsStart(b)
    tflite.DepthwiseConv2DOptionsAddPadding(b, padding)
    tflite.DepthwiseConv2DOptionsAddStrideW(b, stride)
    tflite.DepthwiseConv2DOptionsAddStrideH(b, stride)
    tflite.DepthwiseConv2DOptionsAddDepthMultiplier(b, mult)
    tflite.DepthwiseConv2DOptionsAddFusedActivationFunction(b, act)
    tflite.DepthwiseConv2DOptionsAddDilationWFactor(b, 1)
    tflite.DepthwiseConv2DOptionsAddDilationHFactor(b, 1)
    return OPT.DepthwiseConv2DOptions, tflite.DepthwiseConv2DOptionsEnd(b)


def add_opts():
    tflite.AddOptionsStart(b)
    tflite.AddOptionsAddFusedActivationFunction(b, NONE)
    return OPT.AddOptions, tflite.AddOptionsEnd(b)


def pad_opts():
    tflite.PadOptionsStart(b)
    return OPT.PadOptions, tflite.PadOptionsEnd(b)


def softmax_opts():
    tflite.SoftmaxOptionsStart(b)
    tflite.SoftmaxOptionsAddBeta(b, 1.0)
    return OPT.SoftmaxOptions, tflite.SoftmaxOptionsEnd(b)


ops = [
    (0, [t_in, t_w1, t_b1], [t_a], conv_opts(SAME, 2, RELU6)),
    (1, [t_a, t_w2, t_b2], [t_d], dw_opts(SAME, 1, RELU6, 1)),
    (0, [t_d, t_w3, t_b3], [t_c], conv_opts(SAME, 1, NONE)),
    (2, [t_d, t_c], [t_s], add_opts()),
    (3, [t_s, t_pad], [t_p], pad_opts()),
    (1, [t_p, t_w5, t_b5], [t_e], dw_opts(VALID, 2, RELU6, 2)),
    (0, [t_e, t_w6, t_b6], [t_g], conv_opts(SAME, 1, NONE)),
    (4, [t_g], [t_out], softmax_opts()),
]
outputs = [t_a, t_d, t_c, t_s, t_p, t_e, t_g, t_out]

op_offs = []
for code, ins, outs, (otype, opt) in ops:
    iv = vec(tflite.OperatorStartInputsVector, ins, b.PrependInt32)
    ov = vec(tflite.OperatorStartOutputsVector, outs, b.PrependInt32)
    tflite.OperatorStart(b)
    tflite.OperatorAddOpcodeIndex(b, code)
    tflite.OperatorAddInputs(b, iv)
    tflite.OperatorAddOutputs(b, ov)
    tflite.OperatorAddBuiltinOptionsType(b, otype)
    tflite.OperatorAddBuiltinOptions(b, opt)
    op_offs.append(tflite.OperatorEnd(b))

t_offs = []
for name, shape, ttype, scale, zp, buf in tensors:
    n = b.CreateString(name)
    shp = vec(tflite.TensorStartShapeVector, shape, b.PrependInt32)
    sv = vec(tflite.QuantizationParametersStartScaleVector, list(scale), b.PrependFloat32)
    zv = vec(tflite.QuantizationParametersStartZeroPointVector, [int(z) for z in zp], b.PrependInt64)
    tflite.QuantizationParametersStart(b)
    tflite.QuantizationParametersAddScale(b, sv)
    tflite.QuantizationParametersAddZeroPoint(b, zv)
    tflite.QuantizationParametersAddQuantizedDimension(b, 3 if name in ('w2', 'w5') else 0)
    q = tflite.QuantizationParametersEnd(b)
    tflite.TensorStart(b)
    tflite.TensorAddShape(b, shp)
    tflite.TensorAddType(b, ttype)
    tflite.TensorAddBuffer(b, buf)
    tflite.TensorAddName(b, n)
    tflite.TensorAddQuantization(b, q)
    t_offs.append(tflite.TensorEnd(b))

tv = vec(tflite.SubGraphStartTensorsVector, t_offs, b.PrependUOffsetTRelative)
iv = vec(tflite.SubGraphStartInputsVector, [t_in], b.PrependInt32)
ov = vec(tflite.SubGraphStartOutputsVector, outputs, b.PrependInt32)
opv = vec(tflite.SubGraphStartOperatorsVector, op_offs, b.PrependUOffsetTRelative)
tflite.SubGraphStart(b)
tflite.SubGraphAddTensors(b, tv)
tflite.SubGraphAddInputs(b, iv)
tflite.SubGraphAddOutputs(b, ov)
tflite.SubGraphAddOperators(b, opv)
sg = tflite.SubGraphEnd(b)

buf_offs = []
for data in buffers_data:
    dv = b.CreateByteVector(data) if data else None
    tflite.BufferStart(b)
    if dv is not None:
        tflite.BufferAddData(b, dv)
    buf_offs.append(tflite.BufferEnd(b))

code_offs = []
for c in codes:
    tflite.OperatorCodeStart(b)
    tflite.OperatorCodeAddDeprecatedBuiltinCode(b, c)
    tflite.OperatorCodeAddBuiltinCode(b, c)
    tflite.OperatorCodeAddVersion(b, 1)
    code_offs.append(tflite.OperatorCodeEnd(b))

cv = vec(tflite.ModelStartOperatorCodesVector, code_offs, b.PrependUOffsetTRelative)
sv = vec(tflite.ModelStartSubgraphsVector, [sg], b.PrependUOffsetTRelative)
bv = vec(tflite.ModelStartBuffersVector, buf_offs, b.PrependUOffsetTRelative)
desc = b.CreateString('BitsWorkbench simulator test model')
tflite.ModelStart(b)
tflite.ModelAddVersion(b, 3)
tflite.ModelAddOperatorCodes(b, cv)
tflite.ModelAddSubgraphs(b, sv)
tflite.ModelAddDescription(b, desc)
tflite.ModelAddBuffers(b, bv)
b.Finish(tflite.ModelEnd(b), file_identifier=b'TFL3')
model = bytes(b.Output())
with open(os.path.join(HERE, 'tiny.tflite'), 'wb') as fh:
    fh.write(model)

# What TensorFlow Lite's reference kernels give, for each picture.
it = Interpreter(model_content=model, experimental_op_resolver_type=OpResolverType.BUILTIN_REF)
it.allocate_tensors()
cases = []
for name, pic in pics.items():
    x = (pic.astype(np.int16) - 128).astype(np.int8)[None]
    it.set_tensor(it.get_input_details()[0]['index'], x)
    it.invoke()
    outs = [base64.b64encode(it.get_tensor(d['index']).reshape(-1).tobytes()).decode() for d in it.get_output_details()]
    cases.append({'name': name, 'width': W, 'height': H, 'rgb': base64.b64encode(pic.tobytes()).decode(), 'outputs': outs})
with open(os.path.join(HERE, 'expected.json'), 'w') as fh:
    json.dump({'model': 'tiny.tflite', 'cases': cases}, fh, separators=(',', ':'))
print(len(model), 'bytes')
