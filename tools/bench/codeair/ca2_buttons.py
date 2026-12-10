# Bench check: CodeAIR buttons. The motors never run.
# Run it, then press BTN-0 three times and BTN-1 three times. It stops by itself after 20 seconds.
from codeair import *
from time import sleep, monotonic

print("CHECK ca2: buttons")
print("Press BTN-0 three times, then BTN-1 three times (20 seconds)")
count = [0, 0]
buttons.was_pressed(BTN_0)
buttons.was_pressed(BTN_1)
end = monotonic() + 20
while monotonic() < end:
    for b in (BTN_0, BTN_1):
        if buttons.was_pressed(b):
            count[b] += 1
            print("  BTN-%d pressed (%d)" % (b, count[b]))
            pixels.fill(BLUE if b == 0 else YELLOW)
    sleep(0.02)
pixels.off()
print("RESULT ca2 buttons: BTN-0 %d presses, BTN-1 %d presses" % (count[0], count[1]))
print("DONE ca2")
