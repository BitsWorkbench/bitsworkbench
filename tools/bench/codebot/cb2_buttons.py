# Bench check: CodeBot buttons.
# Run it, then press BTN-0 three times and BTN-1 three times. It stops by itself after 20 seconds.
# A press counts once the button has been let go for a moment first, so a switch that
# bounces (makes and breaks contact a few times in one press) still counts one press.
# buttons.was_pressed counts every time contact is made: its count is printed too, and
# more of those than presses means that board's switch bounces.
from botcore import *
from time import sleep, monotonic_ns

SETTLE = 50000000  # let go this long (50 ms, in nanoseconds) before the next press counts

print("CHECK cb2: buttons")
print("Press BTN-0 three times, then BTN-1 three times (20 seconds)")
count = [0, 0]
edges = [0, 0]
last_down = [-SETTLE, -SETTLE]  # when each button was last seen pressed
# In whole nanoseconds: a float of seconds loses the milliseconds once a board has been on a day.
buttons.was_pressed(0)
buttons.was_pressed(1)
end = monotonic_ns() + 20000000000
while monotonic_ns() < end:
    now = monotonic_ns()
    for b in (0, 1):
        if buttons.was_pressed(b):
            edges[b] += 1
        if buttons.is_pressed(b):
            # Pressed after being let go long enough: a new press. Pressed again
            # sooner is the same press bouncing.
            if now - last_down[b] >= SETTLE:
                count[b] += 1
                print("  BTN-%d pressed (%d)" % (b, count[b]))
                leds.user(0b00001111 if b == 0 else 0b11110000)
            last_down[b] = now
    sleep(0.005)
leds.user(0)
print("RESULT cb2 buttons: BTN-0 %d presses, BTN-1 %d presses" % (count[0], count[1]))
print("RESULT cb2 was_pressed counted: BTN-0 %d, BTN-1 %d%s" % (edges[0], edges[1], ", MORE THAN PRESSES: that switch bounces" if edges[0] > count[0] or edges[1] > count[1] else ""))
print("DONE cb2")
