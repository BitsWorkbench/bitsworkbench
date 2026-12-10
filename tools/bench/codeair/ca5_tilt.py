# Bench check: CodeAIR's accelerometer and gyroscope by hand. The motors never run.
# Follow the terminal: hold CodeAIR the way it says, then press BTN-0 and keep still.
from codeair import *
from flight import get_data, ACCEL, GYRO, ATTITUDE
from time import sleep, monotonic

def wait_for_btn0(how):
    print("")
    print(how + ", then press BTN-0")
    buttons.was_pressed(BTN_0)
    while not buttons.was_pressed(BTN_0):
        sleep(0.02)
    sleep(0.5)

def average(group):
    # A reading with a value missing (just after switching sensors) is skipped.
    total = [0.0] * len(group)
    got = 0
    for i in range(10):
        values = get_data(group, rate=0.1)
        sleep(0.1)
        if values is None or None in values:
            continue
        for n in range(len(group)):
            total[n] += values[n]
        got += 1
        if got == 5:
            break
    return [t / max(got, 1) for t in total]

def fmt(values):
    return " ".join("%.2f" % v for v in values)

print("CHECK ca5: tilt and turn by hand")
for name, how in (
    ("flat", "1. Set CodeAIR flat on the desk"),
    ("nose down", "2. Hold it with the nose tipped down a lot (about 45 degrees)"),
    ("right side down", "3. Hold it level, then roll it so the right side is down a lot"),
):
    wait_for_btn0(how)
    print("RESULT ca5 %s: accelerometer x y z %s, attitude roll pitch yaw %s" % (name, fmt(average(ACCEL)), fmt(average(ATTITUDE))))

wait_for_btn0("4. Set it flat. When you press BTN-0, SLOWLY turn it to the LEFT on the desk (counterclockwise from above) for 3 seconds")
peak = [0.0, 0.0, 0.0]
end = monotonic() + 3
while monotonic() < end:
    g = get_data(GYRO, rate=0.05)
    if g is None or None in g:
        continue
    for n in range(3):
        if abs(g[n]) > abs(peak[n]):
            peak[n] = g[n]
print("RESULT ca5 gyroscope while turning left, biggest x y z: %s" % fmt(peak))
print("DONE ca5")
