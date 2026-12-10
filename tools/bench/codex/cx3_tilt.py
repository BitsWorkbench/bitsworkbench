# Bench check: CodeX accelerometer.
# Follow the screen or the terminal: hold CodeX the way it says, then press A and keep it still.
from codex import *
from time import sleep

def wait_for_a(how):
    print("")
    print(how + ", then press A and keep it still")
    display.print(how, WHITE, scale=1)
    buttons.was_pressed(BTN_A)
    while not buttons.was_pressed(BTN_A):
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

print("CHECK cx3: tilt")
for name, how in (
    ("face up", "1. Lay CodeX flat, screen up"),
    ("upright", "2. Stand CodeX up, screen facing you, buttons at the bottom"),
    ("right edge down", "3. Hold it upright, then tip it so its RIGHT edge points at the floor"),
    ("face down", "4. Lay CodeX flat, screen down (press A from underneath)"),
):
    wait_for_a(how)
    x, y, z = average()
    print("RESULT cx3 accelerometer %s: x %d y %d z %d" % (name, x, y, z))
display.print("Done!", GREEN)
print("DONE cx3")
