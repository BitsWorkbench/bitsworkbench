# Bench check: CodeAIR's flight sensors, resting flat on the desk. The motors never run.
# Set CodeAIR flat on the desk, right side up, with nothing within 50 cm in front of it,
# then press BTN-0 and do not touch it for about 15 seconds.
from codeair import *
from flight import get_data, RANGERS, FLOW, ACCEL, GYRO, BAROMETER, MAG, ATTITUDE, STATE_EST_POS
from time import sleep

def wait_for_btn0(how):
    print("")
    print(how + ", then press BTN-0 and let go")
    buttons.was_pressed(BTN_0)
    while not buttons.was_pressed(BTN_0):
        sleep(0.02)
    sleep(1)

def average(group, samples=10):
    # A reading with a value missing (just after switching sensors) is skipped.
    total = [0.0] * len(group)
    got = 0
    for i in range(samples * 2):
        values = get_data(group, rate=0.1)
        sleep(0.1)
        if values is None or None in values:
            continue
        for n in range(len(group)):
            total[n] += values[n]
        got += 1
        if got == samples:
            break
    return [t / max(got, 1) for t in total]

def show(label, values):
    print("RESULT ca3 %s: %s" % (label, " ".join("%.3f" % v for v in values)))

print("CHECK ca3: flight sensors at rest")
wait_for_btn0("Set CodeAIR flat on the desk, right side up, nothing close in front")
show("rangers front up down (mm)", average(RANGERS))
show("accelerometer x y z (g)", average(ACCEL))
show("gyroscope x y z (raw)", average(GYRO))
show("flow x y", average(FLOW))
show("barometer height (m) temperature (C) pressure (mbar)", average(BAROMETER))
show("magnetometer x y z", average(MAG))
show("attitude roll pitch yaw (degrees)", average(ATTITUDE))
show("position x y z (m) yaw", average(STATE_EST_POS))
print("DONE ca3")
