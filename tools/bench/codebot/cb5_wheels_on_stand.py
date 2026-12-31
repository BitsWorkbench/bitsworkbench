# Bench check: CodeBot wheels, lifted off the table.
# Needs: batteries in and the power switch on, and a cup or small box to stand CodeBot on
# so BOTH WHEELS SPIN IN THE AIR. CodeBot does not move; it takes about 40 seconds.
# It counts the wheel encoder's slots to work out how fast each wheel turns.
from botcore import *
from time import sleep, monotonic

SLOTS = 20  # slots in each encoder disc: a slot and a gap pass for each 1/20 turn

def wait_for_btn0(what):
    print("")
    print(what + ", then press BTN-0")
    buttons.was_pressed(0)
    while not buttons.was_pressed(0):
        sleep(0.02)

def count_changes(seconds):
    # As tight a loop as Python allows: each check must see every slot and gap.
    # enc.is_slot switches the wheel's emitter light on and off around every
    # reading, two writes to the lights' shift register that cost more than
    # the reading itself. So both emitters stay on while counting, and the
    # sensors are read directly: 2000 on the 12-bit scale is_slot uses.
    left = enc.sensor[0]
    right = enc.sensor[1]
    slot = enc.thresh << 4
    clock = monotonic
    leds.enc_emit(3)
    n0 = n1 = 0
    l0 = left.value > slot
    l1 = right.value > slot
    checks = 0
    end = clock() + seconds
    while clock() < end:
        s = left.value > slot
        if s != l0:
            n0 += 1
            l0 = s
        s = right.value > slot
        if s != l1:
            n1 += 1
            l1 = s
        checks += 1
    leds.enc_emit(0)
    return [n0, n1], checks

def run_both(power):
    motors.run(LEFT, power)
    motors.run(RIGHT, power)

print("CHECK cb5: wheels on a stand")
wait_for_btn0("Stand CodeBot on a cup or box so both wheels are off the table")
motors.enable(True)

# The lowest power that turns each wheel.
first = [None, None]
for power in range(4, 41, 2):
    run_both(power)
    sleep(0.4)
    changes, checks = count_changes(0.6)
    for w in (0, 1):
        if first[w] is None and changes[w] >= 4:
            first[w] = power
    if first[0] is not None and first[1] is not None:
        break
run_both(0)
print("RESULT cb5 lowest power that turns a wheel: left %s, right %s" % (first[0], first[1]))
sleep(1)

for power in (20, 30, 50, 75, 100, -50):
    run_both(power)
    sleep(1)
    changes, checks = count_changes(2)
    run_both(0)
    left = changes[0] / (2 * SLOTS) / 2
    right = changes[1] / (2 * SLOTS) / 2
    # A slot or gap shorter than two checks can be missed, and the count comes out low.
    fast = max(changes) / 2 > checks / 2 / 2
    print("RESULT cb5 wheels at %d%%: left %.2f turns a second, right %.2f (slot changes %d %d, %d checks a second)%s" % (power, left, right, changes[0], changes[1], checks // 2, ", TOO FAST TO COUNT: the real speed is higher" if fast else ""))
    sleep(1)

motors.enable(False)
print("RESULT cb5 battery after: %.2f V" % system.pwr_volts())
print("DONE cb5")
