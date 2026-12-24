# Web Wizard

A calm, well-made website about shelves. There is also a wizard.

Play it at https://mathijs-04.github.io/Web-Wizard/

Lodd is a made-up Norwegian shelving brand with the tagline "Everything in its place." A small wizard lives behind the headline, and everything on the page can be broken: letters, shelves, books, cards, whole sections. Behind the holes you find the page's own source code.

## Controls

| Input | What it does |
| --- | --- |
| A, D | Walk |
| W | Hover, and land on anything solid, including lines of text |
| S | Drop through what you stand on. In the air: slam |
| Mouse | Aim |
| Click | Fireball |
| Hold and release | Bigger fireball |
| R | Put everything back |
| M | Sound on or off |
| Scroll | Scroll as usual, the wizard follows |

Arrow keys and the space bar work too. Touch screens get on-screen buttons, and tapping casts.

## Run it locally

The scripts are ES modules, which browsers do not load from `file://`, so opening `index.html` directly shows the website without the wizard. Use any static server:

```
python -m http.server 8123
```

Then open http://localhost:8123.

## Deployment

Every push to `main` publishes the site to https://mathijs-04.github.io/Web-Wizard/ through GitHub Actions, see `.github/workflows/deploy.yml`. You can also start it by hand from the Actions tab.

It needs one setting in the repository: Settings, Pages, Source set to "GitHub Actions".

There is no build step and there are no dependencies. All paths are relative, so the site works under any folder. The two fonts come from Google Fonts.

## How it works

The website is ordinary HTML and CSS. When the page loads, `scan.js` paints every element and every letter into a texture. The first hit on a section swaps its HTML for an identical WebGL copy, and from then on that copy can break.

| File | Job |
| --- | --- |
| `js/scan.js` | Reads the page: elements, letters, colours |
| `js/world.js` | Destruction: cracks, what still hangs on what, collapse, repair |
| `js/physics.js` | Rigid bodies, stacking, sleeping, hinges |
| `js/geometry.js` | Polygons and Voronoi cells |
| `js/render.js` | WebGL2 drawing: cracks, scorch marks, shockwaves |
| `js/fx.js` | Fire, smoke, dust, sparks |
| `js/wizard.js` | The wizard: movement and drawing |
| `js/audio.js` | All sounds, generated in code |
| `js/main.js` | Input, camera, spells, game loop |

### Make your own things breakable

Add attributes to any element in `index.html`:

- `data-kind`: `wall`, `board`, `bar`, `prop` or `ghost` (a shadow). Without it, an element with a background is treated as a card.
- `data-mat`: `wood`, `steel`, `paper`, `ceramic` or `glass`. This sets weight, friction and how easily it shatters.
- `data-letters`: every letter becomes its own heavy block.

Dials worth turning: `MATS` and `MAX_DEBRIS` at the top of `js/world.js`, gravity (`this.g`) in `js/physics.js`, and the blast radius in `cast()` in `js/main.js`.

Add `?debug` to the URL to get the running game as `window.game` in the console.

Needs a browser with WebGL2. Without it you simply get the website. With "reduce motion" switched on, the screen shake, shockwaves and slow motion stay off.
