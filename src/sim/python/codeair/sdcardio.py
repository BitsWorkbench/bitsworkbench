# CircuitPython's sdcardio, for the simulated CodeAIR: the card in its slot,
# when the simulator has one in (a mission can leave the slot empty). Its
# files are the engine's (runtime/engine.js); storage.mount puts them on /sd.
import _simsd


class SDCard:
    def __init__(self, spi, cs, baudrate=8000000):
        if not _simsd.present():
            raise OSError("no SD card")
        self._live = True

    def _check(self):
        if not self._live or not _simsd.present():
            raise OSError(5)  # EIO, as a card taken out answers

    def count(self):
        self._check()
        return 8 * 1024 * 1024 * 2  # an 8 GB card, in 512-byte blocks

    def readblocks(self, start_block, buf):
        self._check()
        for i in range(len(buf)):
            buf[i] = 0

    def writeblocks(self, start_block, buf):
        self._check()

    def sync(self):
        pass

    def deinit(self):
        self._live = False
