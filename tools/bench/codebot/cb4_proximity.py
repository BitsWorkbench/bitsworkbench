# Bench check: CodeBot proximity sensors.
# Needs: a ruler or tape measure, and your flat hand (or a sheet of white card).
# Follow the terminal: hold your hand where it says, in front of CodeBot's nose,
# then press BTN-0 with the other hand. Range is 0 to 100 for each side, or -1 for nothing seen.
from botcore import *
from time import sleep

def wait_for_btn0(where):
    print("")
    print(where + ", then press BTN-0")
    buttons.was_pressed(0)
    while not buttons.was_pressed(0):
        sleep(0.02)

print("CHECK cb4: proximity")
for name, where in (
    ("5 cm", "Hold your hand 5 cm in front of CodeBot's nose"),
    ("10 cm", "Hold your hand 10 cm in front"),
    ("20 cm", "Hold your hand 20 cm in front"),
    ("40 cm", "Hold your hand 40 cm in front"),
    ("open room", "Take your hand away and point CodeBot at an empty part of the room"),
):
    wait_for_btn0(where)
    left, right = prox.range()
    seen = prox.detect()
    print("RESULT cb4 proximity at %s: range left %d right %d, detect left %s right %s" % (name, left, right, seen[0], seen[1]))
print("DONE cb4")
