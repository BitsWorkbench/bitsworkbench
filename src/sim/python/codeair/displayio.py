# CircuitPython's displayio, as far as CodeAIR uses it: the Bitmap its camera
# returns and its programs draw into. A value is stored as the device stores
# it, little-endian in 16 bits, so a camera frame's bytes (RGB565, high byte
# first, as the sensor sends them) read back byte-swapped, as on the device.


class Bitmap:
    def __init__(self, width, height, value_count):
        if width < 0 or height < 0:
            raise ValueError("width and height must be positive")
        if value_count < 1 or value_count > 65536:
            raise ValueError("value_count must be in 1-65536")
        self.width = width
        self.height = height
        self._bpv = 8 if value_count <= 256 else 16
        self._max = value_count - 1
        self._buf = bytearray(width * height * (self._bpv // 8))
        self.read_only = False

    @property
    def bits_per_value(self):
        return self._bpv

    def _index(self, key):
        if isinstance(key, tuple):
            x, y = key
        else:
            x, y = key % self.width, key // self.width
        if x < 0 or y < 0 or x >= self.width or y >= self.height:
            raise IndexError("pixel coordinates out of bounds")
        return y * self.width + x

    def __getitem__(self, key):
        i = self._index(key)
        if self._bpv == 8:
            return self._buf[i]
        return self._buf[2 * i] | (self._buf[2 * i + 1] << 8)

    def __setitem__(self, key, value):
        if self.read_only:
            raise TypeError("Read-only")
        if value < 0 or value > self._max:
            raise ValueError("value out of range of target")
        i = self._index(key)
        if self._bpv == 8:
            self._buf[i] = value
        else:
            self._buf[2 * i] = value & 0xFF
            self._buf[2 * i + 1] = value >> 8

    def fill(self, value):
        if self.read_only:
            raise TypeError("Read-only")
        if self._bpv == 8:
            self._buf[:] = bytes([value]) * len(self._buf)
        else:
            self._buf[:] = bytes([value & 0xFF, value >> 8]) * (len(self._buf) // 2)

    def dirty(self, x1=0, y1=0, x2=-1, y2=-1):
        pass

    def __len__(self):
        return self.width * self.height
