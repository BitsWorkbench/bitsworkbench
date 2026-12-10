# Bench check: CodeBot's accelerometer, power and speed.
# Follow the terminal: hold CodeBot the way it says, then press BTN-0.
from botcore import *
from time import sleep, monotonic

def wait_for_btn0(how):
    print("")
    print(how + ", then press BTN-0 and keep it still")
    buttons.was_pressed(0)
    while not buttons.was_pressed(0):
        sleep(0.02)
    sleep(0.5)

def average():
    total = [0, 0, 0]
    for i in range(10):
        x, y, z = accel.read()
        total[0] += x
        total[1] += y
        total[2] += z
        sleep(0.05)
    return [t // 10 for t in total]

print("CHECK cb7: tilt, power and speed")
for name, how in (
    ("flat", "1. Set CodeBot flat on the table, wheels down"),
    ("nose up", "2. Hold CodeBot nose straight up (its back on the table)"),
    ("left side down", "3. Hold CodeBot on its left side (left wheel down)"),
    ("upside down", "4. Turn CodeBot upside down (wheels up)"),
):
    wait_for_btn0(how)
    x, y, z = average()
    print("RESULT cb7 accelerometer %s: x %d y %d z %d" % (name, x, y, z))

print("RESULT cb7 power: %.2f V, on USB %s, temperature %.1f C" % (system.pwr_volts(), system.pwr_is_usb(), system.temp_C()))

# How fast CodeBot runs Python: a simple loop counted for 2 seconds.
n = 0
end = monotonic() + 2
while monotonic() < end:
    n += 1
print("RESULT cb7 speed: %d loops a second" % (n // 2))
print("DONE cb7")
