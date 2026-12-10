# Bench check: CodeX screen, lights and sound.
# Run it and watch CodeX. The terminal says what should happen as it happens.
from codex import *
from time import sleep

print("CHECK cx1: screen, lights and sound")
print("1. The screen fills red, green, blue, white, then black")
for color in (RED, GREEN, BLUE, WHITE, BLACK):
    display.fill(color)
    sleep(0.6)

print("2. The screen says Hello CodeX in yellow")
display.print("Hello CodeX", YELLOW)
sleep(1)

print("3. The 4 color lights (NeoPixels) come on one at a time: red, green, blue, white")
for n, color in enumerate((RED, GREEN, BLUE, WHITE)):
    pixels.set(n, color)
    sleep(0.5)
sleep(0.5)
pixels.off()

print("4. The 6 red LEDs come on one at a time, 0 to 5")
for n in range(6):
    leds.set(n, True)
    sleep(0.4)
sleep(0.5)
for n in range(6):
    leds.set(n, False)

print("5. Only LED A lights for 2 seconds, then only LED B. NOTE where each one is")
leds.set(LED_A, True)
sleep(2)
leds.set(LED_A, False)
leds.set(LED_B, True)
sleep(2)
leds.set(LED_B, False)

print("6. Three beeps: low, middle, high")
for f in (440, 660, 880):
    audio.pitch(f, 0.3)
    sleep(0.1)

print("7. A short tune: four rising notes")
from songplayer import song_player
song_player.play_song("4C5 4E5 4G5 2C6")
sleep(2)

print("DONE cx1")
