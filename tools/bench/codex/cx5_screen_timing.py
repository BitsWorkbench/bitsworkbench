# Bench check: how CodeX's screen prints and how fast it redraws.
# Run it and watch the screen. TAKE A PHOTO of the screen when the terminal says so.
from codex import *
from time import sleep, monotonic

print("CHECK cx5: screen printing and speed")
print("1. Lines of growing length print on the screen, then it scrolls")
for n in range(1, 21):
    display.print("%d %s" % (n, "word " * (n // 3)))
    sleep(0.15)
print("   TAKE A PHOTO of the screen now (how long lines wrap, where the text ends up)")
sleep(5)

print("2. The screen flashes 20 times as fast as it can")
start = monotonic()
for n in range(20):
    display.fill(RED if n % 2 else BLUE)
elapsed = monotonic() - start
print("RESULT cx5 full screen redraw: %d ms each" % int(elapsed / 20 * 1000))
print("RESULT cx5 power: battery %.2f V, on USB %s" % (power.get_battery_voltage(), power.is_usb()))
display.fill(BLACK)
print("DONE cx5")
