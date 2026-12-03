# CodeAIR's C module img_utils, for the simulator: a bitmap's bytes, a BMP
# file of it, and the colour blob detector (bridge/codeair-camera.js).
import _sim
from displayio import Bitmap


def _need16(bitmap):
    if bitmap.bits_per_value != 16:
        raise ValueError("Only 16bpp bitmaps supported")


def get_bitmap_bytes(bitmap):
    # a copy, as the device returns: RGB565, each pixel's high byte first
    return bytes(bitmap._buf)


def save_bitmap_file(bitmap, filename):
    _need16(bitmap)
    if filename.startswith("/sd/"):
        import os
        try:
            os.stat("/sd")
        except OSError:
            raise OSError("File path not found in VFS")
    w, h = bitmap.width, bitmap.height
    pad = (4 - (w * 3) % 4) % 4
    size = (w * 3 + pad) * h
    le = lambda n, k: n.to_bytes(k, "little")
    head = b"BM" + le(54 + size, 4) + le(0, 4) + le(54, 4)
    head += le(40, 4) + le(w, 4) + le(h, 4) + le(1, 2) + le(24, 2) + le(0, 4) + le(size, 4)
    head += le(2835, 4) + le(2835, 4) + le(0, 4) + le(0, 4)
    buf = bitmap._buf
    with open(filename, "wb") as f:
        f.write(head)
        row = bytearray(w * 3 + pad)
        for y in range(h - 1, -1, -1):
            o = y * w * 2
            for x in range(w):
                v = (buf[o + 2 * x] << 8) | buf[o + 2 * x + 1]
                row[3 * x] = (v & 0x1F) << 3
                row[3 * x + 1] = ((v >> 5) & 0x3F) << 2
                row[3 * x + 2] = ((v >> 11) & 0x1F) << 3
            f.write(row)


def detect_color_blob(bitmap, min_hue, max_hue, min_sat=30, min_val=40, kernel_size=5,
                      density_threshold=13, min_area=100, debug=False):
    _need16(bitmap)
    if min_hue < 0 or min_hue > 360 or max_hue < 0 or max_hue > 360:
        raise ValueError("Hue must be 0-360")
    w, h = bitmap.width, bitmap.height
    if kernel_size < 1 or kernel_size >= w or kernel_size >= h:
        raise ValueError("Kernel size too large")
    r = _sim.cam_blob(bytes(bitmap._buf).hex(), w, h, min_hue, max_hue, min_sat, min_val,
                      kernel_size, density_threshold, min_area, 1 if debug else 0)
    if r is None:
        return None
    if not debug:
        return (r[0], r[1], r[2])
    dbg = Bitmap(w, h, 65536)
    dbg._buf[:] = bytes.fromhex(r[3])
    return (r[0], r[1], r[2], dbg)
