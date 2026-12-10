# Bench check: CodeBot driving on the floor.
# Needs: batteries in and the power switch on, about 2 metres of clear, hard floor,
# a tape measure, and a few pieces of masking tape to mark the floor.
# Keep the USB cable slack and walk beside CodeBot. Each move waits for BTN-0.
from botcore import *
from time import sleep, monotonic

SLOTS = 20

def wait_for_btn0(what):
    print("")
    print(what + ", then press BTN-0 and step back")
    buttons.was_pressed(0)
    while not buttons.was_pressed(0):
        sleep(0.02)
    sleep(1)

def count_changes(seconds):
    changes = [0, 0]
    last = [enc.is_slot(0), enc.is_slot(1)]
    end = monotonic() + seconds
    while monotonic() < end:
        for w in (0, 1):
            s = enc.is_slot(w)
            if s != last[w]:
                changes[w] += 1
                last[w] = s
    return changes

def drive(left, right, seconds):
    motors.run(LEFT, left)
    motors.run(RIGHT, right)
    changes = count_changes(seconds)
    motors.run(LEFT, 0)
    motors.run(RIGHT, 0)
    return changes

print("CHECK cb6: driving on the floor")
motors.enable(True)
print("RESULT cb6 battery before: %.2f V" % system.pwr_volts())

wait_for_btn0("1. Lowest power that moves it: put CodeBot on the floor with room ahead")
moved = None
for power in range(6, 41, 2):
    changes = drive(power, power, 0.8)
    if changes[0] >= 4 and changes[1] >= 4:
        moved = power
        break
    sleep(0.2)
print("RESULT cb6 lowest power that drives it straight: %s" % moved)
sleep(1)

wait_for_btn0("2. Lowest power that spins it in place")
spun = None
for power in range(6, 41, 2):
    changes = drive(power, -power, 0.8)
    if changes[0] >= 4 and changes[1] >= 4:
        spun = power
        break
    sleep(0.2)
print("RESULT cb6 lowest power that spins it: %s" % spun)

wait_for_btn0("3. Mark the floor at CodeBot's front edge with tape. It drives straight at 50% for 2 seconds")
changes = drive(50, 50, 2)
print("RESULT cb6 50%% for 2 s: slot changes left %d right %d. MEASURE how far it went (cm) and write it on the form" % (changes[0], changes[1]))

wait_for_btn0("4. Mark the floor again. It drives straight at 100% for 1 second")
changes = drive(100, 100, 1)
print("RESULT cb6 100%% for 1 s: slot changes left %d right %d. MEASURE how far it went (cm)" % (changes[0], changes[1]))

wait_for_btn0("5. Put a piece of tape on the floor pointing where CodeBot's nose points. It spins right at 50% for 3 seconds")
changes = drive(50, -50, 3)
print("RESULT cb6 spin at 50%% for 3 s: slot changes left %d right %d. COUNT how many turns it made (for example 2 and a quarter)" % (changes[0], changes[1]))

wait_for_btn0("6. Coasting: room ahead again. It drives at 100% for 1 second, then lets go. MEASURE how far it rolls after the beep")
motors.run(LEFT, 100)
motors.run(RIGHT, 100)
sleep(1)
motors.run(LEFT, 0)
motors.run(RIGHT, 0)
spkr.pitch(880)
sleep(0.2)
spkr.off()
print("RESULT cb6 coast: MEASURE how far it rolled after the beep (cm)")

motors.enable(False)
print("RESULT cb6 battery after: %.2f V" % system.pwr_volts())
print("DONE cb6")
