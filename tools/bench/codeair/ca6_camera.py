# Bench check: which way CodeAIR's camera picture faces. The motors never run.
# Needs: a sheet of paper with a big arrow drawn on it, pointing up the page,
# and the word TOP written at the top of the page.
# Lay the paper on the desk. Hold CodeAIR level about 30 cm above it, its nose pointing
# the same way as the arrow. Press BTN-0: it takes a picture, which shows in the Data tab
# beside the Terminal. Save it there (or take a screenshot).
from codeair import *
from time import sleep

print("CHECK ca6: camera picture")
if camera is None:
    print("RESULT ca6 camera: no camera found")
else:
    for n in (1, 2):
        print("")
        print("Hold CodeAIR 30 cm above the arrow, nose pointing the way the arrow points, then press BTN-0")
        buttons.was_pressed(BTN_0)
        while not buttons.was_pressed(BTN_0):
            sleep(0.02)
        pixels.fill(WHITE)
        sleep(0.3)
        picture = camera.take()
        pixels.off()
        pipe.image(picture)
        print("RESULT ca6 picture %d sent: open the Data tab and save it" % n)
print("DONE ca6")
