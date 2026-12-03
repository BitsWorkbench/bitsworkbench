# CircuitPython's supervisor, for the simulated CodeX and CodeBot: what the embedded
# data pipe asks of it.
import _simin


class _Runtime:
    serial_connected = True

    @property
    def serial_bytes_available(self):
        # bytes on sys.stdin: a ping's reply (the engine answers pings)
        return _simin.serial()


runtime = _Runtime()


def reload():
    raise KeyboardInterrupt
