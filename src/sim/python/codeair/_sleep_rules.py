# CodeAIR's firmware (CircuitPython 9) works a sleep out as milliseconds,
# 1000 * seconds + 0.5, cuts that to a whole number toward 0, and refuses one
# below 0, in these words (shared-bindings/time/__init__.c). So a sleep down
# to just above -1.5 ms is no error. NaN is left to MicroPython's sleep.


def check_sleep(seconds):
    if isinstance(seconds, (int, float)) and seconds == seconds and int(1000 * seconds + 0.5) < 0:
        raise ValueError("seconds must be >= 0")
