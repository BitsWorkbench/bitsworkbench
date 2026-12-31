# CircuitPython's storage, for the simulated CodeAIR: the SD card mounts on
# /sd, where the program's open() then reads and writes the card's files
# (runtime/engine.js keeps them). Nothing else mounts.
import _simsd
import sdcardio


class VfsFat:
    def __init__(self, block_device):
        self.block_device = block_device


def mount(filesystem, mount_path, *, readonly=False):
    device = getattr(filesystem, "block_device", None)
    if mount_path.rstrip("/") != "/sd" or not isinstance(device, sdcardio.SDCard):
        raise OSError("the simulator mounts only the SD card, on /sd")
    device._check()
    if not _simsd.mount():
        raise OSError("no SD card")


def umount(mount):
    if mount == "/sd" or mount == "/sd/" or isinstance(mount, VfsFat):
        _simsd.umount()


def remount(mount_path, readonly=False, *, disable_concurrent_write_protection=False):
    pass
