---
title: Morse Trainer
date: 2026-12-27
excerpt: Learn Morse code by watching the path light up. Tap the key and follow your dots and dashes down a tree to the letter. Works offline.
status: MVP
tags:
  - Vibe coded
  - Claude
  - JavaScript
  - PWA
  - Web Audio
  - SVG
  - Morse code
images:
  - image: /img/projects/morse.png
    caption: Keying Q, dash dash dot dash, with the path lit
  - image: /img/projects/morse-numbers.png
    caption: Numbers only, practising 2
links:
  - label: Live app
    url: https://morse.bristoljon.uk/
  - label: Source
    url: https://github.com/bristoljon/morse
updates:
  - date: 2026-12-28
    type: update
    title: Numbers, letters and going sideways
    body: You can now show just the letters or just the numbers. Turn your phone sideways and the tree spreads across the whole screen.
  - date: 2026-12-27
    type: new
    title: Morse Trainer arrives
    body: Saw a credit-card-sized Morse trainer on Amazon and asked Claude to "vibe me up a PWA" that does the same. [Have a go](https://morse.bristoljon.uk/).
draft: false
---

There's a pocket gadget on Amazon, a circuit board the size of a credit card, that teaches Morse code by lighting up LEDs along a tree of letters. I sent Claude the link and asked for a web app that does the same thing. Like [Slime Tray](/project/slime/) and [Contour Maker](/project/contours/), it's vibe coded.

## How to use it

[Open the trainer](https://morse.bristoljon.uk/) and press the big key: short for a dot, long for a dash. Every letter has a place on the tree. A dot takes you left and a dash takes you right, so you can see where you are as you tap.

-   **Free key** decodes whatever you tap. You can record your keying and play it back, or type some text and hear it in Morse.
-   **Send it** gives you a letter to key. The path is lit to begin with, and goes away once you've got that letter right a few times.
-   **Hear it** plays a letter and you pick from four.
-   Tap any letter on the tree to hear it.

Settings has the speed and pitch, a lights-only mode, a two-paddle key that does the timing for you, and a choice of letters, numbers or both on the tree. It works offline, and you can add it to your home screen.

<div class="tech">

## Technical details

-   **One HTML file:** no libraries and no build step, plus a small service worker so it works offline. Your progress and recording stay on your device.
-   **Tree:** an SVG worked out in real pixels from the space available and redrawn when that changes. On a narrow screen the bottom row of letters splits in two, dots above dashes, so the letters stay big enough to read.
-   **Timing:** everything is measured in Morse units, where one unit is 1200 ms divided by the words per minute. A press of under two units is a dot. Hand keying gets longer gaps between letters than the textbook three units.
-   **Sound:** one Web Audio oscillator that never stops. The key just turns its volume up and down, with a few milliseconds of fade so it doesn't click.
-   **Paddles:** hold both and it alternates dots and dashes, like an iambic keyer.

</div>
