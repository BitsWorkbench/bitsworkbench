# CircuitPython's time, over MicroPython's: the simulator's clock is the
# world's simulated clock, so sleep() lets the world move on.
from utime import *
import utime as _t

# A negative sleep is an error on the boards, in each firmware's own words
# (the board's _sleep_rules.py). MicroPython's own sleep returns at once.
try:
    import _sleep_rules as _rules
except ImportError:
    _rules = None

if _rules:

    def sleep(seconds):
        _rules.check_sleep(seconds)
        _t.sleep(seconds)

    if hasattr(_rules, "check_sleep_ms"):

        def sleep_ms(milliseconds):
            _rules.check_sleep_ms(milliseconds)
            _t.sleep_ms(milliseconds)


def monotonic():
    return _t.ticks_us() / 1000000


def monotonic_ns():
    return _t.ticks_us() * 1000
