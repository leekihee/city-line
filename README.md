# City Line

An endless drive down a modern Asian city avenue, from golden hour to night, in a browser tab.
three.js on WebGPU. The city, the cars, the trees, the signs, the river, the sky and the sound are all
made in code: there are no image, model or audio files.

Districts follow one another without end: tower rows, apartment complexes, shopping streets hung with
Hangul signs, parks lined with golden ginkgo, and now and then a long bridge over a wide river. As the
sun goes down the street lamps come on, windows light one by one, and traffic turns into rivers of
head and tail lights.

## Running it

Open `index.html` in a current Chrome or Edge (it is one self-contained file). To work on it:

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
| H | Photo mode · M sound · ? help |

URL options: `director=1`, `hud=0`, `cam=drone`, `time=0..1` (0 golden hour, 1 night), `dayspeed=2`.

## Tools

`node tools/shot.mjs <url> <dir> shot:time:s ...` takes screenshots of composed shots,
`node tools/sheet.mjs <dir>` tiles them, `node tools/perf.mjs 2560 1440 12` measures frame rate.

## Credits

The renderer core (`src/render/`: sky, atmosphere and haze, far ridges, time of day, lighting,
post-processing) and `src/core/` are taken from
[The Golden Line](https://github.com/StarKnightt/golden-line) by Prasenjit (StarKnightt),
MIT licensed; its licence is kept in `LICENSE.golden-line`. Everything about the city is new.
