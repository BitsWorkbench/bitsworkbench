# Bench check: CodeBot lights and sound.
# Run it and watch CodeBot. The terminal says what should light up as it happens.
from botcore import *
from time import sleep

print("CHECK cb1: lights and sound")
print("1. The 8 user lights come on one at a time, 0 to 7")
for n in range(8):
    leds.user_num(n, True)
    sleep(0.3)
sleep(0.5)
leds.user(0)

print("2. The 5 line sensor lights come on one at a time, 0 to 4")
for n in range(5):
    leds.ls_num(n, True)
    sleep(0.3)
sleep(0.5)
leds.ls(0)

print("3. The proximity lights: one, then the other, then both")
for v in (1, 2, 3):
    leds.prox(v)
    sleep(0.6)
leds.prox(0)

print("4. The power light goes off for a second, then back on")
leds.pwr(False)
sleep(1)
leds.pwr(True)

print("5. Three beeps: low, middle, high")
for f in (440, 660, 880):
    spkr.pitch(f)
    sleep(0.3)
    spkr.off()
    sleep(0.15)

print("DONE cb1")
