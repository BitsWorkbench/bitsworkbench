# Bench check: CodeBot buttons.
# Run it, then press BTN-0 three times and BTN-1 three times. It stops by itself after 20 seconds.
from botcore import *
from time import sleep, monotonic

print("CHECK cb2: buttons")
print("Press BTN-0 three times, then BTN-1 three times (20 seconds)")
count = [0, 0]
buttons.was_pressed(0)
buttons.was_pressed(1)
end = monotonic() + 20
while monotonic() < end:
    for b in (0, 1):
        if buttons.was_pressed(b):
            count[b] += 1
            print("  BTN-%d pressed (%d)" % (b, count[b]))
            leds.user(0b00001111 if b == 0 else 0b11110000)
    sleep(0.02)
leds.user(0)
print("RESULT cb2 buttons: BTN-0 %d presses, BTN-1 %d presses" % (count[0], count[1]))
print("DONE cb2")
