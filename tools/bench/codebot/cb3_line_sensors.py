# Bench check: CodeBot line sensors.
# Needs: a sheet of plain white printer paper and a strip of black electrical tape on it.
# Follow the terminal: put CodeBot where it says, then press BTN-0. Each reading is
# an average of 20, one number per sensor, 0 to 4 (left to right as CodeBot faces).
from botcore import *
from time import sleep

def wait_for_btn0(where):
    print("")
    print("Put CodeBot so all five line sensors are over " + where + ", then press BTN-0")
    buttons.was_pressed(0)
    while not buttons.was_pressed(0):
        sleep(0.02)

def average():
    total = [0, 0, 0, 0, 0]
    for i in range(20):
        values = ls.check(0)
        for n in range(5):
            total[n] += values[n]
        sleep(0.02)
    return [t // 20 for t in total]

print("CHECK cb3: line sensors")
for name, where in (
    ("white paper", "the WHITE PAPER"),
    ("black tape", "the BLACK TAPE (lay a strip of tape across all five)"),
    ("floor", "the FLOOR or TABLE you use for CodeBot"),
    ("nothing", "NOTHING: hold CodeBot level, about 10 cm up in the air"),
):
    wait_for_btn0(where)
    v = average()
    print("RESULT cb3 line sensors on %s: %d %d %d %d %d" % (name, v[0], v[1], v[2], v[3], v[4]))
print("DONE cb3")
