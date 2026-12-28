# How I built Phantom Wheel

Phantom Wheel is a racing game that you steer by holding up your hands in front of a webcam, as if there was a steering
wheel in them. It runs fully in the browser, with no server behind it, and the camera video never leaves your computer.

This page covers how it came together and how it works inside. To just run it, the [README](../README.md) is enough.

## The idea

Over the holidays I was looking for something fun to create with AI. I thought about making a racing game, but with a more
natural way to play it than arrow keys.

My first version of the idea was to hold a book and turn it like a wheel. Then I changed it to a sheet of paper, with a line
drawn across it so the camera has something clear to follow. Bare hands came later, and they worked so well that they are now the main way to play.

## How it was built

The game was built using [Claude Code](https://claude.com/claude-code) and its Claude Opus 5.6 model.

| Step | What changed |
|---|---|
| Steering test | An empty road and 60 seconds to stay on it. I managed 58.3 on the first run, so the idea worked |
| The race | Rivals, stars, nitro, obstacles, sound and music |
| Looks | A proper car, a race start, a finish and menus |
| Steering, again | Rebuilt, because a book didn't steer as well as bare fists |
| The world | Landmarks, weather, jumping, a horn and a ghost car |
| Going live | A new name (it was called Paper Steering until then), GitHub Pages, and a much lighter download |

Two things from this are worth explaining.

**The steering had to be rebuilt.** I could ace the game with my fists joined, but with a book it was not as accurate. So I
recorded three short clips of myself: fists together, fists apart, and holding a spiral notebook. Claude played them into the
game as if they were the webcam, and that showed two problems. The game was jumping between different ways of reading the
angle, and at times it was reading my hoodie instead of my hands! The fix for both is in the next section.

**Braking was removed.** Lowering the paper used to slow the car down, but arms sag a little when you hold them up, and the
game took that for braking. It was too hard to control, so I dropped it.

## How the steering works

This is the most important part of the game, and also where most of the effort went.

```mermaid
flowchart LR
  camera[Webcam] --> tracker[Tracker<br/>every frame]
  tracker -- picture --> hands[Hand finder<br/>as often as it can]
  hands -- hand positions --> tracker
  tracker -- small picture --> face[Mouth watcher<br/>about 10 times a second]
  tracker -- tilt, height, closeness --> steering[Steering]
  steering --> game[Game]
  face -- how open the mouth is --> game
```

The tracker, the hand finder and the mouth watcher each run in their own web worker, so none of them has to wait for the
others or for the 3D graphics.

### 1. Finding the hands

[MediaPipe](https://ai.google.dev/edge/mediapipe/solutions/vision/hand_landmarker), Google's hand tracking model, finds the
hands in the picture. The line between your two hands gives the angle of the wheel.

There was one catch. Two fists held together often look like a single hand to the model. So when it finds only one, the
game paints over that hand in a copy of the picture and asks the model to look again. The second fist is usually right
beside it.

### 2. Keeping one steady angle

The hand positions arrive a little late and they shake, so the game doesn't steer by them directly. It keeps one running
angle and updates it in two ways:

- **Movement:** on every frame, it matches small patches of the picture with the previous frame to see how much your hands
  and the object have turned. This is quick, so it moves the angle right away.
- **Clues:** the line on the paper, the edges of the sheet, the printing on a book cover and the line between your hands all
  give their own reading of the angle. Each one only nudges the running angle, by as much as it can be trusted.

Earlier, the game used to pick the best clue and switch to it. These clues can disagree by a few degrees, so every switch was
felt as a jerk in the steering. With one running angle there is nothing to switch.

### 3. Ignoring the background

A striped shirt or a zip has clear lines too, and they can look just like the edge of a paper. The test is simple: whatever
you are holding turns when your hands turn, and the background doesn't. Until something passes that test, only your hands
steer the car.

This is also why the game never asks what you are holding. It works that out on its own.

### 4. From angle to steering

- **Your own centre:** you hold still for 3 seconds before the race, and that position becomes straight ahead.
- **Small shakes:** tilts under 3 degrees are ignored. Full lock comes at 38 degrees, and small tilts are gentler than big ones.
- **Smoothing:** a One Euro filter keeps the wheel still when you are still, and gets out of the way when you turn quickly.
- **Delay:** every camera frame is already a little old by the time it is read, so the game works out where your hands
  should be by now.
- **Losing your hands:** a gap of a quarter of a second makes no difference. After that the car straightens up, and after
  1.5 seconds the race pauses.

### 5. The other moves

| Move | How it is noticed |
|---|---|
| Nitro | Your hands suddenly look about 17% bigger, because they came closer to the camera |
| Jump | Your hands go up by most of a hand's width within half a second |
| Horn | A second MediaPipe model says your mouth is wide open. Normal talking shouldn't set it off |

Heights are measured in hand widths and not in pixels, so a jump needs the same effort whether you sit near the camera or
far from it.

Raising your fists really fast was missed at first, because they are only a blur on the way up. Now, if both hands are
suddenly seen somewhere else, the game takes the new height at once.

## How the game works

There is no game engine. It is TypeScript, with [Three.js](https://threejs.org) drawing the 3D scene and
[Vite](https://vite.dev) building it.

- **Road and coast:** made in code, in pieces of 60 metres. New pieces are added ahead of you and old ones are removed behind you.
- **Driving:** the car only knows how far along the road it is, how far to the side, and its angle to the road. That keeps it
  simple and easy to control.
- **Obstacles:** placed fresh for every race, but one lane is always clear.
- **Rivals:** five cars, each with its own pace. They ease off a little when they are far ahead and push when they are
  behind, to keep the race close.
- **Ghost car:** your fastest run is saved in the browser and played back as an outline of light.
- **Engine sound:** recordings of a real engine at different speeds, blended as you go through the gears.
- **Slower computers:** the picture gets a little less sharp when the computer can't keep up, and sharp again when it can.

The car model, the sounds and the music are not mine. They are free to use, and everyone is credited in
[the car's credits](../public/car/CREDITS.md) and [the sound credits](../public/sounds/CREDITS.md).

## How it is tested

There are 137 automated tests. Many of them draw their own camera pictures, with a paper, a notebook, a dark book or a pair
of fists in a cluttered room, and check that the steering follows. Others drive the car around the course, to make sure that
good driving is rewarded and that every course can be cleared.

They can't tell you how the steering feels though, so I also played it myself, with bare fists, a book and a notebook.

## How it is published

Every push to `main` builds the game and puts it on GitHub Pages. There is nothing else to run or pay for.

The first version made you wait, and one reason was silly: the hand model was being downloaded twice. Now it is downloaded
once, while you are still reading the menu. On a simulated 20 Mbit/s connection, the wait after 8 seconds on the menu went
from 5.3 seconds to 0.8.

## What it can't do yet

- It works best in Chrome on a laptop or desktop. Safari has passed my checks with a simulated player, but not with real
  hands yet. Firefox and phones are not tested.
- It needs decent light, and both hands in view.
- The mouth horn needs your face in the picture too.

If you want to look at the code, start with [`src/vision/fuse.ts`](../src/vision/fuse.ts), where the steady angle is kept. The
README has [a list of what every file does](../README.md#how-tracking-works).
