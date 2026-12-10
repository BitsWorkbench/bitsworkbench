# Bench check: CodeX buttons.
# Run it, then press each of the six buttons once: up, right, down, left, A, B.
# The screen and the terminal name each button as it is pressed. Stops after 25 seconds.
from codex import *
from time import sleep, monotonic

NAMES = ("UP", "RIGHT", "DOWN", "LEFT", "A", "B")

print("CHECK cx2: buttons")
print("Press each button once: up, right, down, left, A, B (25 seconds)")
display.print("Press each button", WHITE)
seen = [0, 0, 0, 0, 0, 0]
buttons.was_pressed()
end = monotonic() + 25
while monotonic() < end:
    pressed = buttons.was_pressed()
    for n in range(6):
        if pressed[n]:
            seen[n] += 1
            print("  " + NAMES[n] + " pressed")
            display.print(NAMES[n], GREEN)
    sleep(0.02)
missing = [NAMES[n] for n in range(6) if not seen[n]]
print("RESULT cx2 buttons: pressed %s; never seen: %s" % (" ".join(NAMES[n] for n in range(6) if seen[n]), " ".join(missing) or "none"))
print("DONE cx2")
