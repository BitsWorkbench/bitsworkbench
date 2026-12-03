# CircuitPython's espcamera, for the simulated CodeAIR: an OV2640 under the
# drone, looking down. take() asks the simulator for a frame of the drone
# where it is now, and waits for it without simulated time passing; the frame
# comes as the device's does, a read-only displayio Bitmap, RGB565 with each
# pixel's high byte first in memory (so frame[x, y] reads it byte-swapped),
# or 8-bit grey.
import _sim
import time
from displayio import Bitmap


class PixelFormat:
    RGB565 = 0
    GRAYSCALE = 1
    JPEG = 2


class FrameSize:
    R96X96 = 0
    QQVGA = 1
    QCIF = 2
    HQVGA = 3
    R240X240 = 4
    QVGA = 5
    CIF = 6
    HVGA = 7
    VGA = 8


# FrameSize's sizes, wide by high (world/camera.js FRAME_SIZES)
_SIZES = ((96, 96), (160, 120), (176, 144), (240, 176), (240, 240), (320, 240), (400, 296), (480, 320), (640, 480))


class GrabMode:
    WHEN_EMPTY = 0
    LATEST = 1


class Camera:
    def __init__(self, *, data_pins=None, pixel_clock_pin=None, vsync_pin=None, href_pin=None,
                 i2c=None, external_clock_pin=None, external_clock_frequency=20000000,
                 powerdown_pin=None, reset_pin=None, pixel_format=PixelFormat.RGB565,
                 frame_size=FrameSize.QQVGA, jpeg_quality=15, framebuffer_count=1,
                 grab_mode=GrabMode.WHEN_EMPTY):
        self.pixel_format = pixel_format
        self.frame_size = frame_size
        self.framebuffer_count = framebuffer_count
        self.grab_mode = grab_mode
        self.sensor_name = "OV2640"
        self._on = True

    @property
    def width(self):
        return _SIZES[self.frame_size][0]

    @property
    def height(self):
        return _SIZES[self.frame_size][1]

    @property
    def frame_available(self):
        return self._on

    def reconfigure(self, frame_size=None, pixel_format=None, grab_mode=None, framebuffer_count=None):
        if frame_size is not None:
            self.frame_size = frame_size
        if pixel_format is not None:
            self.pixel_format = pixel_format
        if grab_mode is not None:
            self.grab_mode = grab_mode
        if framebuffer_count is not None:
            self.framebuffer_count = framebuffer_count

    def take(self, timeout=0.25):
        if not self._on:
            raise ValueError("Object has been deinitialized and can no longer be used. Create a new object.")
        if self.pixel_format == PixelFormat.JPEG:
            raise ValueError("JPEG frames are not simulated")
        w, h = _SIZES[self.frame_size]
        gray = self.pixel_format == PixelFormat.GRAYSCALE
        _sim.cam_request(w, h, 1 if gray else 0)
        px = _sim.cam_frame()
        while not px:
            time.sleep(0)       # the page draws it meanwhile; no simulated time passes
            px = _sim.cam_frame()
        frame = Bitmap(w, h, 256 if gray else 65536)
        frame._buf[:] = bytes.fromhex(px)
        frame.read_only = True
        return frame

    def deinit(self):
        self._on = False

    def __enter__(self):
        return self

    def __exit__(self, *args):
        self.deinit()
