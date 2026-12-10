# Bench check: CodeAIR's distance sensors (rangers). The motors never run.
# Needs: a tape measure and a book or a sheet of stiff card.
# CodeAIR has three rangers: front, up and down. Follow the terminal, then press BTN-0.
from codeair import *
from flight import get_data, RANGERS
from time import sleep

def wait_for_btn0(how):
    print("")
    print(how + ", then press BTN-0")
    buttons.was_pressed(BTN_0)
    while not buttons.was_pressed(BTN_0):
        sleep(0.02)
    sleep(0.5)

def read_rangers():
    # A reading with a value missing is skipped.
    total = [0, 0, 0]
    got = 0
    for i in range(10):
        values = get_data(RANGERS, rate=0.1)
        sleep(0.1)
        if values is None or None in values:
            continue
        for n in range(3):
            total[n] += values[n]
        got += 1
        if got == 5:
            break
    return [t // max(got, 1) for t in total]

print("CHECK ca4: rangers (front, up, down, in mm)")
for name, how in (
    ("card 10 cm in front", "1. CodeAIR flat on the desk. Hold the card upright 10 cm in front of its nose"),
    ("card 30 cm in front", "2. Move the card to 30 cm in front"),
    ("card 10 cm above", "3. Hold the card flat 10 cm above CodeAIR"),
    ("finger over up ranger", "4. Rest a finger right on top of the up ranger (the small window on top)"),
    ("held 50 cm above the floor", "5. Hold CodeAIR level, 50 cm above the floor (measure from the floor to its bottom)"),
    ("front at open space", "6. Point its nose at the far side of the room or a long hallway, nothing within 4 metres"),
    ("up at open space", "7. Hold it level under open ceiling, nothing above it within 4 metres if you can"),
):
    wait_for_btn0(how)
    f, u, d = read_rangers()
    print("RESULT ca4 rangers, %s: front %d up %d down %d" % (name, f, u, d))
print("DONE ca4")
