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
| `<label>_blueprint.pdf` | 5 × A4: views (first-angle), section A–A, sections B–B and C–C, details Z and Y, parameters and general notes |
| `<label>_report.txt` | check report: validation, thinnest walls, all parameters, changes from the Base Model |
| `<label>_parameters.json` | all parameters – load it again with *Load parameters* |

The label (for example `p10 d2 a0.5 w0.5`) is built from period, diameter, amplitude and wall
thickness. It names the files, fills the title block and is engraved on the part.

## Drawing standards

The detail drawing follows ISO 5457 (A4 sheet, frame with 20 mm filing margin, centring marks, grid
reference), ISO 7200 (title block, 180 mm wide; legal owner, creator, approver, status and material can
be entered on the page), ISO 128-2/-3 (line group 0.5, sections, hatching, cutting planes, detail
views), ISO 5456-2 (first-angle projection), ISO 5455 (scales 20:1 … 1:10), ISO 129-1 (dimensioning,
which replaced DIN 406-10/-11/-12: values in mm without unit, Ø and R, dimension lines 10 mm from the
outline and 7 mm apart, smaller dimensions inside) and ISO 3098 (lettering). Tolerancing ISO 8015 and
ISO 14405-1 are stated; no tolerances are specified. In Switzerland these standards apply as SN EN ISO.

Layout rules applied to every model: tangent edges (where faces meet without a kink, e.g. between the
arcs of the capillary or a bend and a straight inlet) are not drawn; sections show no background
silhouettes through cut holes; leaders meet the outline at an angle and never run along a wall or
through a narrow channel (the note moves to another side, the leader starts on the outer wall);
positions of gas inlets are dimensioned from their axis, extended as a centre line; angles too small
for the arrows get the arrows outside; detail letters and angle values are placed where they touch no
lines or hatching; centre marks of small circles are continuous narrow lines.

## Sensor screw holes

The four holes always run through the inner floor corner of the sensor cutout and end level with
it, so they follow the floor width. *Axis offset from corner* moves the axis sideways, *Extra depth
beyond the corner* drills deeper (or less deep); the angle turns the holes about their end. The total
depth from the sensor face is derived. Every screw hole group can be sized by thread (tap drill) or by
a free diameter.

## Whole number of periods

With *Whole number of periods* switched on, the length is always N × p: the end faces cut the
capillary on a crest (N even) or in a valley (N odd). + / − add or remove one period.

## Centre-line profiles

*Centre-line profile* sets the shape of the capillary centre line; a crest always sits at the body
centre and the section stays round and perpendicular to the centre line everywhere:

- **Tangent arcs** (Base Model) – circular arcs that touch each other, built exactly.
- **Sine** – z = a·cos(2πx/p).
- **Sine power** – z = a·sign(cos φ)·(1 − (1 − |cos φ|)^n): n = 1 is the sine; larger n flattens the
  crests and steepens the flanks towards a square wave, with a finite bend everywhere.
- **Free formula z(s)** – any function of s (position from the left end, sensor side).

Sine, sine power and formula centre lines are modelled as a chain of tangent circular arcs within
1 µm of the exact curve, with one single arc over every crest and valley (no seam where a gas inlet
meets the capillary). Formulas are read by a small safe parser (no code is run): + − * / ^, s, L, d0,
p0, a0, pi, e, sin, cos, tan, exp, ln, log, sqrt, abs, min, max, pow, tanh, clamp, step, smoothstep, lerp.

## Changes along the length

*Along the length* lets d, p and a change from the left end to the right end: a smooth transition
(start, length, new values; S-shaped blend), segments (constant stretches, smooth blends in the gaps),
values at points (monotone cubic curve that never overshoots) or formulas d(s), p(s), a(s). The crests
follow the phase ∫ds/p(s); the gas inlets stay on their crest numbers. A changing diameter is swept
with a radius law. The checks cover the local bend radius against the local capillary radius, loops
touching each other, the room in height and thickness (the thickness rule uses the largest diameter
under the sensor floor), and invalid formula values. A side-view plot shows the centre line, the
capillary outline and the inlet positions while you type.

## Connector types

*Connector type* chooses the **LNF type** (Base Model connector with four screw holes), the **KF type**
(Ø30 flange on a Ø20 neck, bores Ø12.3 and Ø10, no screw holes; read from
`docs/assets/kf_connector.step.txt`) or an **own STEP file**. Every connector dimension has a slider
from half to double the type's own value; the field next to it takes any value. Each type keeps its
own settings when you switch.

## Uploaded connectors

*Own STEP file* takes the connector of another STEP model (one solid, mm, Z up, capillary
along X). Everything above the body top is used; a port funnel below the top is taken along.

A **round connector** is recognised: straight walls, chamfers, cones and arcs around the port axis,
plus vertical blind screw holes (with optional chamfer, drill tip and vent pocket). It is rebuilt
from its profile, so its outer diameters, straight heights, bore diameters and screw holes (thread,
depth, on/off) become fields of their own; the values read from the file are their reset values.
A connector without holes shows no hole settings. Any other shape is used exactly as uploaded.

## Build errors

Impossible values are caught before building. Every red message says what exactly is wrong (with
the numbers), jumps to the parameter, and lists for each parameter involved the range it can take
– the other parameters held as they are – together with the rule that sets each limit (for example
*Amplitude a: 0 … 0.714 mm – maximum set by: wave arc radius R > capillary radius d/2*). When the
rules contradict each other for one parameter, it says what each rule needs. If the
CAD kernel still fails, the message names the failing step (for example *cutting a gas inlet into
the body*) and the parameters that shape it.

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
node tests/test_connector.mjs # connector recognition (Base Model as upload)
python3 tests/compare_with_urmodell.py /tmp/rebuild.step   # needs build123d
```

| File | Role |
|---|---|
| `src/model.js` | parametric geometry, thread table, validation, wall checks |
| `src/blueprint.js` | multi-sheet A4 drawing → SVG and PDF |
| `src/report.js` | parameter table, check report |
| `src/upload.js` | connector (with recognition of round connectors) and gas-inlet routing from uploaded STEP models |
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
