# Paper Steering

A racing game you steer by tilting a sheet of paper in front of your webcam. Race five rivals down
the coast, collect stars and nitro, and dodge barriers and cones.

```bash
npm install
npm run dev
```

Open the address it prints, choose **Race with camera**, and hold up a sheet of paper, or anything
flat, with one hand at each end. A thick dark line across the middle makes tracking stronger.

| Move | With paper | With keys |
|---|---|---|
| Steer | Tilt it left or right | Arrow keys, or A and D |
| Nitro | Push it quickly towards the camera | Space or up arrow |
| Sound on or off | | M |
| Next song | | N |
| Pause | Lower it out of view | Esc |
| Race again | Hold it tilted right on the results screen | Enter |

In the menus, use the mouse, or the arrow keys and Enter. Your best score and time are kept in the browser.

The hand model is downloaded from Google the first time. Without it the game still tracks the paper.
Camera video stays on the computer.

## How tracking works

Each frame uses the best cue available, in this order:

1. the dark line on the paper
2. the edges of a pale sheet
3. the direction of everything on and around the object: edges, ruled lines, printing
   (any color, so notebooks, cardboard and dark books work)
4. the line between both hands

| Path | What it does |
|---|---|
| `src/vision/paper.ts` | Finds the sheet and the line |
| `src/vision/grain.ts` | Reads the direction of any flat object from its edges and printing |
| `src/vision/fuse.ts` | Chooses the best cue and carries on when hands are hidden |
| `src/vision/trackerWorker.ts` | Follows the object on every camera frame |
| `src/vision/handsWorker.ts` | Finds the hands separately, so it never delays steering |
| `src/steering.ts` | Calibration, smoothing, lost-paper handling. Feel settings are in `TUNING` |
| `src/main.ts` | Runs the game from menu to start lights, race, finish and results |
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
| `src/game/carModel.ts` | Loads the car, paints it and works its wheels and lights |
| `public/car/CREDITS.md` | Who made the car. **The credit must stay visible in the game** (it is at the bottom of the menu) |

Run `npm test` to check tracking, driving and race fairness against generated images.

## Roadmap

1. **Steering prototype:** done.
2. **Playable race** (this version): rivals, obstacles, score, restart, and nitro by pushing the
   paper forward.
3. **Extra moves:** lower the paper to brake, lift it to jump, open your mouth for the horn.
4. **More to see and hear:** sound (done), more places to drive, times of day, ghost car.
5. **Release:** tutorial, more browsers and laptops, hosting.
