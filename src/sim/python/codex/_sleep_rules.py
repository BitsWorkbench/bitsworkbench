# CodeX's firmware (CircuitPython 6, Firia's CodeX-GA builds) refuses a
# negative sleep, in these words (shared-bindings/time/__init__.c). What is
# not a number is left to MicroPython's sleep, which refuses it as the board does.


def check_sleep(seconds):
    if isinstance(seconds, (int, float)) and seconds < 0:
        raise ValueError("sleep length must be non-negative")


def check_sleep_ms(milliseconds):
    if isinstance(milliseconds, (int, float)) and milliseconds < 0:
        raise ValueError("sleep_ms length must be non-negative")
