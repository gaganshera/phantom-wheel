# Phantom Wheel

A racing game you steer in front of your webcam, with bare hands or by tilting a paper or a book. Race five rivals down
the coast, collect stars and nitro, and dodge or jump barriers and cones, by day, at night, in mist and in rain.

**[Play it in your browser](https://gaganshera.github.io/phantom-wheel/)** (best in Chrome, with a webcam)

![Two fists turn like a steering wheel in the camera picture, and the red car follows](screenshots/steering.webp)

To run it on your own computer you need [Node.js](https://nodejs.org) 24, or 22.12 or newer in the 22 series:

```bash
git clone https://github.com/gaganshera/phantom-wheel.git
cd phantom-wheel
npm install
npm run dev
```

Open the address it prints, choose **Race with camera**, and hold your hands up like on a steering wheel:

- two fists held together,
- two fists held apart, or
- a paper, a book or anything flat, with one hand at each end.

There is nothing to choose: the game notices whether something is turning with your hands, and
otherwise steers by the hands alone.

| Move | With the camera | With keys |
|---|---|---|
| Steer | Turn your hands left or right | Arrow keys, or A and D |
| Nitro | Push both hands quickly towards the camera | Space |
| Jump | Lift both hands quickly | Up arrow or W |
| Horn | Open your mouth wide, with your face in the picture | H |
| Sound on or off | | M |
| Next song | | N |
| Pause | Take your hands out of view | Esc |
| Race again | Hold your hands turned right on the results screen | Enter |

![Racing past the village at sunset](screenshots/gameplay.png)

In the menus, use the mouse, or the arrow keys and Enter. Your best score and time, your
settings and a recording of your fastest race are kept in the browser. That recording is the ghost car you race against.

The hand and face models are downloaded from Google the first time. Without them the game can
still follow a pale sheet of paper, but not bare hands, and has no mouth horn.
Camera video stays on the computer. The published game counts visits and races with GoatCounter, without cookies;
games on `localhost` are not counted.

For the story of how it was made and how it works inside, read [How I built Phantom Wheel](docs/how-i-built-it.md).

## How tracking works

The game keeps one running angle. Movement between pictures carries it along, and these cues nudge it, each by as much
as it can be trusted:

1. the dark line on the paper
2. the edges of a pale sheet
3. the direction of everything on and around the object: edges, ruled lines, printing
   (any color, so notebooks, cardboard and dark books work)
4. the line between both hands

With bare hands only the last one counts. The first three are ignored until what they find has been
seen turning with the hands, so a zip or a striped shirt is not mistaken for a paper.

| Path | What it does |
|---|---|
| `src/vision/paper.ts` | Finds the sheet and the line |
| `src/vision/grain.ts` | Reads the direction of any flat object from its edges and printing |
| `src/vision/motion.ts` | Follows how the hands and the object move from one picture to the next |
| `src/vision/fuse.ts` | Keeps the running angle from all the cues, and carries on when hands are hidden |
| `src/vision/trackerWorker.ts` | Follows the object on every camera frame |
| `src/vision/handsWorker.ts` | Finds the hands separately, so it never delays steering |
| `src/vision/faceWorker.ts` | Watches whether the mouth is open, about ten times a second |
| `src/steering.ts` | Calibration, smoothing, lost-paper handling, and spotting a push, lift or open mouth. Feel settings are in `TUNING` |
| `src/main.ts` | Runs the game from menu to start lights, race, finish and results |
| `src/settings.ts` | Saved choices, and which sky comes next |
| `src/menus.ts` | Menu screens, results table and best scores |
| `src/game/car.ts` | Driving model. Speed and grip settings are in `CAR` |
| `src/game/race.ts` | Rules: grid, course layout, rivals, finishing order, hits, nitro and points. Settings are in `RACE` and `POINTS` |
| `src/game/raceView.ts` | Draws rivals, obstacles, pickups, the grid, start lights and the finish |
| `src/game/sound.ts` | Engine, gears, passing cars, effects and music. Loudness of each is in `LEVELS`, songs in `SONGS` |
| `public/sounds/CREDITS.md` | Where every recording and song came from. All are CC0, free for any use |
| `src/game/scene.ts` | Puts the picture together: light, car and final effects |
| `src/game/director.ts` | Where the camera is, and how it swings between views |
| `src/game/confetti.ts` | Paper confetti for the top three |
| `src/game/effects.ts` | Smoke, dust, sparks, tyre marks and rushing air |
| `src/game/sharpness.ts` | Lowers the picture's sharpness on slow computers and raises it again when it can |
| `src/game/coast.ts` | Generates the coast, plants and roadside as you drive |
| `src/game/places.ts` | Where the landmarks are, and how the land makes room for them |
| `src/game/landmarks.ts` | Lighthouse, village, bridge, windmills, gallery, castle, sunflowers, crowds, boats, gulls, balloons and signs |
| `src/game/skies.ts` | The five skies: every colour and strength that changes with time and weather |
| `src/game/sky.ts` | Draws the sky, haze, mountains and sea |
| `src/game/rain.ts` | Falling rain |
| `src/game/ghost.ts` | Records a race and plays it back |
| `src/game/carModel.ts` | Loads the car, paints it and works its wheels and lights |
| `public/car/CREDITS.md` | Who made the car. **The credit must stay visible in the game** (it is at the bottom of the menu) |

Run `npm test` to check tracking, driving and race fairness against generated images.

## Publishing

`npm run build` puts the finished game in `dist`. Copy that folder to any web host. It works from any
address, including a folder within a site, but the address must start with `https://`: browsers only
allow the camera there and on this computer. No server code, accounts or keys are needed.
`npm run preview` shows the finished game on this computer first.

It has been tested in Chrome on a Mac. Edge works the same way. Safari has been tested with a simulated player, but not
with real hands. Firefox has not been tested.

**Publishing your own copy?** Remove the GoatCounter line near the end of `index.html`, or put your own GoatCounter
address in it. Otherwise your visitors are counted with this game's. If you remove it, also take out the sentence
about GoatCounter in the menu, in the same file.

## Licence

The code is under the [MIT licence](LICENSE): use it, change it and share it, as long as you keep the copyright notice.

The car, sounds and music were made by others and keep their own licences:

- The car is "V12 Goblin" by ollitei, under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Its credit must stay
  visible. See [public/car/CREDITS.md](public/car/CREDITS.md).
- The sounds and music are CC0, free for any use. See [public/sounds/CREDITS.md](public/sounds/CREDITS.md).
