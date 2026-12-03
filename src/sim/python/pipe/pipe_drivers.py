# What the embedded data pipe needs from the board, for the simulated CodeX
# and CodeBot (embedded_data.py beside this is CodeAIR's own module, its two
# imports pointed here). Their firmware has no pipe; the simulator gives them
# CodeAIR's, so a program sends charts and messages the same way on all three.
import sys
import _sim


class _ConsoleBytes:
    """Bytes to the console as they are (the records are binary). An object,
    not a function, so `write = console_bytes` in a class stays unbound, as
    CodeAIR's C function does."""

    def __call__(self, data):
        if isinstance(data, str):
            data = data.encode()
        sys.stdout.buffer.write(data)


console_bytes = _ConsoleBytes()


def get_bitmap_bytes(bitmap):
    """A CodeX bitmap's pixels: RGB565, high byte first."""
    h = getattr(bitmap, "_h", None)
    if h is None:
        raise TypeError("pipe.image() needs a Bitmap")
    return bytes.fromhex(_sim.gfx_rgb565(h))
