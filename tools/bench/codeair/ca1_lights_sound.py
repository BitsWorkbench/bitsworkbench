# Bench check: CodeAIR lights and sound. The motors never run.
# Run it and watch CodeAIR. The terminal says what should light up as it happens.
from codeair import *
from time import sleep

PLACES = (
    (TOP_FRONT_RIGHT, "top front right"),
    (TOP_FRONT_LEFT, "top front left"),
    (TOP_REAR_LEFT, "top rear left"),
    (TOP_REAR_RIGHT, "top rear right"),
    (BOTTOM_FRONT_RIGHT, "bottom front right"),
    (BOTTOM_FRONT_LEFT, "bottom front left"),
    (BOTTOM_REAR_LEFT, "bottom rear left"),
    (BOTTOM_REAR_RIGHT, "bottom rear right"),
)

print("CHECK ca1: lights and sound")
print("1. Each color light (NeoPixel) turns green in turn. CHECK each is where the terminal says")
for num, place in PLACES:
    print("   " + place)
    pixels.set(num, GREEN)
    sleep(0.8)
    pixels.set(num, BLACK)

print("2. The 8 blue LEDs come on one at a time, 0 to 7")
for n in range(8):
    leds.set(n, 255)
    sleep(0.3)
sleep(0.5)
leds.set_mask(0, 0)

print("3. The status light blinks three times")
for i in range(3):
    leds.set_status(255)
    sleep(0.3)
    leds.set_status(0)
    sleep(0.3)

print("4. Three beeps: low, middle, high")
for f in (440, 660, 880):
    speaker.beep(f, 300)
    sleep(0.45)

print("RESULT ca1 power: battery %.2f V, on USB %s, charging current %s" % (power.battery_voltage(), power.is_usb(), power.charger_current()))
print("DONE ca1")
