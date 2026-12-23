# City Line

**Live: <https://leekihee.github.io/city-line/>** (needs a browser with WebGPU: a current Chrome or Edge)

An endless drive down a modern Asian city avenue, from golden hour to night, in a browser tab.
three.js on WebGPU. The city, the cars, the trees, the signs, the river, the sky and the sound are all
made in code: there are no image, model or audio files.

Districts follow one another without end: tower rows, apartment complexes, shopping streets hung with
Hangul signs, parks lined with golden ginkgo, and now and then a long bridge over a wide river. As the
sun goes down the street lamps come on, windows light one by one, and traffic turns into rivers of
head and tail lights.

Towers come square, stepped, chamfered, round, tapered, twinned or L-shaped, under spires, glass
pyramids, sloping roofs, lit lattice crowns, helipads and company names (all invented); facades are
glass, ribbon windows, precast grids, staggered panels or red brick. Apartment blocks step down at the
ends and carry their brand, block number and painted stripes. Traffic keeps to the lights: queues form at
red, the side streets cross on their green and people cross on the zebras; the junctions are timed as a
loose green wave, so the drive mostly flows and now and then waits. People walk the pavements, and some
evenings it rains: the streets wet and mirror the lamps, umbrellas go up, and from the driver's seat the
wipers sweep the windscreen.

## Running it

Play it at <https://leekihee.github.io/city-line/>, or open `index.html` in a current Chrome or Edge (it
is one self-contained file). The site is GitHub Pages serving that same `index.html` from the root of
`main`, so a push with a rebuilt `index.html` (`npm run build`, then copy `dist/index.html` over it)
updates it within a minute or two. To work on it:

```
npm install
npm run dev      # http://localhost:5199
npm run build    # rebuilds dist/index.html
```

## Controls

| Key | |
|---|---|
| 1–7 | Chase, drone, tracking, kerbside, rooftop, driver's seat, leading |
| C | Driver's seat on/off |
| D | Director mode: cuts between cameras by itself, no interface |
| W / S | Faster / slower |
| Drag | Look around |
| Q | Graphics preset |
| R | Weather: auto (rain every other evening) / clear / rain |
| H | Photo mode · M sound · ? help |

## Graphics

Press **Q** or use the gear button to pick a preset; the choice is remembered in this browser.

| Preset | Resolution cap | AA | Ambient occlusion | Wet reflections | Shadow map | View distance | M4, 2560×1440: day / rainy night |
|---|---|---|---|---|---|---|---|
| Low | 1080p | off | off | lamp streaks | 1024 | 1.3 km | ~188 / ~186 fps |
| Medium | 1440p | MSAA 4× | off | lamp streaks | 2048 | 1.7 km | ~108 / ~104 fps |
| High | 1440p | MSAA 4× | GTAO ½ res | + screen-space | 4096 | 2.2 km | ~79 / ~72 fps |
| Ultra | 1440p | MSAA 4× | GTAO ½ res | + screen-space | 4096 | 2.6 km, more traffic and people | ~75 / ~67 fps |
| Auto (default) | starts at High, lowers resolution then AO if it can't hold 60 fps |

Screen-space reflections are only traced while the streets are wet. Figures are director-mode medians over
20 s; the slowest second on Ultra in the rain was 64 fps.

Single settings can be overridden in the URL for tuning, e.g. `?q=ultra&ao=1&shadowSize=2048`.

URL options: `q=low|medium|high|ultra|auto`, `weather=auto|clear|rain`, `director=1`, `hud=0`, `cam=drone`, `time=0..1` (0 golden hour, 1 night), `dayspeed=2`, `mirrors=0` (no live mirror view in the cockpit), `heroKind=suv|hatch|taxi|van|truck|bus` (drive another body, to look at it up close).

## Tools

`node tools/shot.mjs <url> <dir> shot:time:s[:yaw,dist,height,look,fov] ...` takes screenshots of composed shots
(the optional last part looks at the hero car from a fixed angle),
`node tools/sheet.mjs <dir>` tiles them, `Q=q=ultra node tools/perf.mjs 2560 1440 12` measures frame rate (`BASE=http://localhost:5201/` points it at
another server, e.g. an older commit run from a worktree) and
`sh tools/perf-all.sh` measures every preset.

## Credits

The renderer core (`src/render/`: sky, atmosphere and haze, far ridges, time of day, lighting,
post-processing) and `src/core/` are taken from
[The Golden Line](https://github.com/StarKnightt/golden-line) by Prasenjit (StarKnightt),
MIT licensed; its licence is kept in `LICENSE.golden-line`. Everything about the city is new.
