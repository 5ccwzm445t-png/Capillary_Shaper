# Capillary Shaper

Parametric generator for the 3D-printed capillary test body. It runs completely in the browser:
the CAD kernel (OpenCASCADE via [replicad](https://replicad.xyz)) is compiled to WebAssembly, so
nothing is uploaded to a server and no installation is needed.

Start from the **Base Model** (`original/Urmodell.step`). Every field shows its Base Model value. Change
any value, see the change animated on the Base Model, inspect the result in the 3D viewer (sections,
measuring, screenshots) and export:

| File | Content |
|---|---|
| `<label>.step` | exact geometry (STEP AP242). **Use this file for Formlabs PreForm.** |
| `<label>.stl` | triangle mesh, max. chordal deviation 0.001 mm, coordinates in mm |
| `<label>_blueprint.pdf` | 4 × A4: views, sections A–A, B–B, C–C, details Y and Z, parameters, notes (ISO 5457 / 7200 / 128 / 129-1, first-angle projection) |
| `<label>_report.txt` | check report: validation, thinnest walls, all parameters, changes from the Base Model |
| `<label>_parameters.json` | all parameters – load it again with *Load parameters* |

The label (for example `p10 d2 a0.5 w0.5`) is built from period, diameter, amplitude and wall
thickness. It names the files, fills the title block and is engraved on the part.

## Publish on GitHub Pages (free, worldwide)

1. Create a new public repository on GitHub and upload the whole folder (or `git push` it).
2. In the repository: **Settings → Pages → Build and deployment → Source: Deploy from a branch**,
   branch `main`, folder **`/docs`** → Save.
3. After a minute the tool is online at `https://<user>.github.io/<repository>/`.

`docs/` contains the finished site; nothing has to be built for publishing.

## Run it locally

The page needs a web server (browsers do not start module workers from `file://`):

```sh
cd docs
python3 -m http.server 8000
# open http://localhost:8000
```

Share it in a local network by opening `http://<your-ip>:8000` on other computers.

## Develop

```sh
npm install
npm run build          # bundles src/ into docs/app.js and docs/worker.js
npm run assets         # rebuilds docs/assets from original/Urmodell.step
node tests/test_build.mjs     # builds the default model, writes /tmp/rebuild.step
node tests/test_variants.mjs  # nine parameter variants, validity check
python3 tests/compare_with_urmodell.py /tmp/rebuild.step   # needs build123d
```

| File | Role |
|---|---|
| `src/model.js` | parametric geometry, thread table, validation, wall checks |
| `src/blueprint.js` | multi-sheet A4 drawing → SVG and PDF |
| `src/report.js` | parameter table, check report |
| `src/upload.js` | connector and gas-inlet routing from uploaded STEP models |
| `src/worker.js` | CAD worker (all OpenCASCADE work) |
| `src/app.js`, `src/params.js`, `src/viewer.js` | page, parameter catalogue with explanations, three.js viewers |

Dependency versions are pinned so the same parameters always give the same geometry.

## Accuracy

The default parameters rebuild the Base Model with a volume deviation of 0.033 mm³ in 43 972 mm³
(the rest is the font outline of the engraving). Differences on purpose: the four sensor holes are
M4 with the ISO 2306 tap drill Ø3.3 (Base Model Ø3.5), and the engraving adds `a`.

## Third-party software

replicad (MIT), replicad-opencascadejs / OpenCASCADE Technology (LGPL-2.1 with OCCT exception),
three.js (MIT), jsPDF (MIT), JSZip (MIT/GPLv3 dual), Open Sans (SIL OFL 1.1).
