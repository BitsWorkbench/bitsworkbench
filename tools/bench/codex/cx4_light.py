# Bench check: CodeX light sensor.
# Needs: a phone with a flashlight. The light sensor is on the front of CodeX
# (see the CodeX diagram if unsure). Follow the terminal, then press A.
from codex import *
from time import sleep

def wait_for_a(how):
    print("")
    print(how + ", then press A")
    display.print(how, WHITE, scale=1)
    buttons.was_pressed(BTN_A)
    while not buttons.was_pressed(BTN_A):
        sleep(0.02)
    sleep(0.5)

print("CHECK cx4: light sensor")
for name, how in (
    ("covered", "1. Cover the light sensor with your thumb"),
    ("room", "2. Uncover it and hold CodeX in the room's normal light"),
    ("flashlight", "3. Shine a phone flashlight on it from about 10 cm"),
):
    wait_for_a(how)
    raw = light.read()
    lux = light.read_lux()
    ir = light.read_ir()
    print("RESULT cx4 light %s: read %d, lux %d, ir %d" % (name, raw, lux, ir))
display.print("Done!", GREEN)
print("DONE cx4")
