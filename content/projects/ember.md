---
title: "Ember lantern"
date: 2026-09-18
excerpt: A rechargeable camping lantern where the dome is the only control. Twist it and the light sweeps from a dim deep red through candle amber to bright white; press it to switch on or off.
status: Prototype
tags:
  - "Hardware"
  - "ESP32"
  - "LEDs"
  - "3D printing"
  - "OpenSCAD"
  - "KiCad"
  - "PCB"
  - "Arduino"
  - "Camping"
images:
  - image: /img/projects/ember-lantern.png
    caption: "v0.6: the pleated dome on the fluted base"
  - image: /img/projects/ember-domes.png
    caption: "Dome options for v0.6: soft flutes, zigzag folds (the default) and a twisted spiral, all with a pointed top that prints without sagging"
  - image: /img/projects/ember-section-v06.png
    caption: "Section through v0.6"
  - image: /img/projects/ember-section.png
    caption: "Section through v0.3: dome and control column as one printed part"
  - image: /img/projects/ember-ring.png
    caption: "The 24-LED ring board, routed"
  - image: /img/projects/ember-main.png
    caption: "The main board, placed but not yet routed"
links: []
updates:
  - date: 2026-10-23
    title: Printing the first prototype
    body: >-
      Most of the parts are in and printing has started. The round dome kept failing near its flat
      top, so it now rounds in and rises to a point, with folded walls that spread the light instead
      of a frosted finish.
  - date: 2026-09-18
    type: new
    title: A camping lantern with one control
    body: Twist the dome to sweep from deep red through candle amber to bright white; press it to switch on or off.
draft: true
---

A camping lantern with one control. It's a puck about 9 cm across and 7.5 cm tall, with a translucent dome on top. Twist the dome and the light sweeps continuously from a barely-there deep red, through orange and candle amber, to warm white and finally a bright neutral white. Press it to switch on or off. It always comes back where you left it.

Right way up on a table it lights the whole dome. Flip it over and magnets in the base stick it to a car roof, a tent pole or a steel shelf, with the LEDs shining straight down and nothing in the way. A cheap LED-strip remote works too, for when it's stuck somewhere you can't reach.

On one 18650 cell it should run about 3 hours at full brightness, 13 hours at amber, and for days as a red night light. It charges over USB-C.

## Where it's at

The design is at v0.6 and the first prototype is being printed and wired. It's three printed parts: a base, a deck plate that carries the LEDs and the control, and the dome.

The base and deck plate are straightforward prints. The dome has taken longer. The original round dome went almost flat at the top, and twice the print came loose right at the end, where the printer was laying plastic over thin air. The new dome rounds in at the shoulder and rises as a cone to a point, so no part of it leans over by more than 55 degrees. Instead of a frosted surface it has folded walls, which spread the light from each LED into a soft streak. Zigzag folds are the default; soft flutes and a twisted spiral are options to try.

Next is a bench test with just the controller, the LED ring, the dial and the IR receiver running off a laptop, to tune the colours by eye through the dome. Then the battery build, and after that two custom boards for a small run.

<div class="tech">

## Technical details

**One dial.** The rotary encoder under the dome is clamped to 60 detents, three full turns, and normalised to a single level from 0 to 1. Colour and brightness are both functions of that one number, which is what makes it feel like a dial rather than a menu. The colour comes from a table of keyframes, from pure red at 0 to white with a touch of blue at 1, interpolated between. Brightness follows a 2.2 gamma curve, so the bottom of the range spends lots of detents in the useful night-light zone. Hold the press for 1.5 seconds and it flickers like a candle.

**Light.** A 72 mm ring of 24 SK6812 RGBW LEDs lies flat on the deck plate, facing up into the dome, with the encoder shaft through its middle. Warm tones come from adding red and a little green to the natural-white LEDs.

**The dome is the knob.** The dome and the column that grips the encoder shaft are one printed part, in the same translucent PETG, so the column glows instead of casting a shadow. It meets the dome as a slim tip and three thin fins, which spread the one contact shadow into a faint star. The dome rests on the tip of the encoder shaft and hovers 0.8 mm above the base, just more than the button's travel, so a press clicks the switch and then lands on the base.

**The case.** The dome sits flush with the base, its skirt sliding over a lip that keeps it square as it turns. The deck plate lifts out with everything that faces the dome already wired, and three screws hold it down. The base has vertical fluting outside, and four magnets sit in cups on a thin floor, pulling through it.

**Electronics.** An ESP32-C3 SuperMini, a TP4056 USB-C charger, a TPS61023 5 V boost converter and a 3.3 V regulator, with an optional 74AHCT125 shifting the LED data up to 5 V. The LEDs draw about 1 mA each even when dark, so the ESP32 cuts the whole 5 V rail when it's off and deep-sleeps at around 10 µA, waking on the encoder button or the IR receiver.

**Boards.** For the small run, two PCBs replace the modules. KiCad drafts exist for both: a ring board with the 24 LEDs, fully routed, and a D-shaped main board with everything else, placed but not routed.

The case is modelled in OpenSCAD and the firmware is an Arduino sketch.

</div>
