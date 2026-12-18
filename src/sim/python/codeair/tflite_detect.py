# CodeAIR's C module tflite_detect, for the simulator: a TensorFlow Lite
# model file loaded and run on camera frames (bridge/codeair-tflite.js runs
# it, with the drone's own integer arithmetic).
import _sim
from displayio import Bitmap


class TFLiteModel:
    def __init__(self, ident, width, height, channels):
        self._id = ident
        self._shape = (width, height, channels)

    def _input(self, i):
        if self._id is None:
            raise AttributeError("'TFLiteModel' object has no attribute")
        return self._shape[i]

    @property
    def input_width(self):
        return self._input(0)

    @property
    def input_height(self):
        return self._input(1)

    @property
    def input_channels(self):
        return self._input(2)

    def infer(self, frame):
        if self._id is None:
            raise ValueError("Model has been freed")
        if not isinstance(frame, Bitmap):
            raise TypeError("Expected a displayio.Bitmap")
        if frame.bits_per_value != 16:
            raise ValueError("Only 16bpp bitmaps supported")
        outs = [o for o in _sim.tfl_infer(self._id, bytes(frame._buf).hex(), frame.width, frame.height)]
        if outs[0]:
            raise ValueError("TFLite: " + outs[1])
        try:
            return [[float(v) for v in out.split(",")] if out else [] for out in outs[1:]]
        finally:
            _sim.tfl_done()

    def free(self):
        if self._id is not None:
            _sim.tfl_free(self._id)
            self._id = None

    def __del__(self):
        self.free()


def load_tflite_model(*args, **kwargs):
    if kwargs:
        raise TypeError("function doesn't take keyword arguments")
    if not 1 <= len(args) <= 2:
        raise TypeError("function takes 1 to 2 positional arguments")
    path = args[0]
    arena_kb = args[1] if len(args) > 1 else 512
    if not isinstance(arena_kb, int) or isinstance(arena_kb, bool):
        raise TypeError("can't convert %s to int" % type(arena_kb).__name__)
    if arena_kb < 16 or arena_kb > 8192:
        raise ValueError("arena_kb must be between 16 and 8192")
    with open(path, "rb") as f:
        data = f.read()
    if not data:
        raise OSError(2)  # ENOENT, as the drone says of an empty file
    r = _sim.tfl_load(data.hex(), arena_kb)
    if r[0] == "MemoryError":
        raise MemoryError("TFLite: " + r[1])
    if r[0] == "ValueError":
        raise ValueError("TFLite: " + r[1])
    return TFLiteModel(r[0], r[1], r[2], r[3])
