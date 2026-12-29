# Figure style for app-written questions

The figures here are **original** HSC-style figures for questions the app writes.
They are not copies of NESA's images. The aim is the look of a printed HSC paper:
black line art on white, labelled axes with units, letters for points the question
names, and nothing decorative.

## Rules

1. **Greyscale only.** Black, dark grey (0.3–0.6) and light grey fills (0.9–0.95),
   plus hatching, for series. Nothing may rely on colour: the printed sheet is black
   and white, and the figure sits on white in both themes.
2. **The figure matches the scenario exactly.** Every value, unit, label, ordering and
   name in the image must agree with the question's `scenario` text. If the text says
   "45 °C", the axis or label shows 45 °C. Do not add data the text does not give.
3. **Do not give the answer away.** Leave off any label, colour or annotation that
   settles what the question asks the student to work out. Example: if the question
   asks whether a reaction is endothermic or exothermic, do not label ΔH with its
   sign or the word "exothermic". Points the question refers to are labelled with
   letters (A, B, X) and the scenario names them the same way.
4. **No title inside the image.** The question card already carries the question.
   Axis labels, unit labels, point letters and "NOT TO SCALE" where a diagram is not
   to scale are fine.
5. **Readable at card width.** About 5 inches wide at 200 dpi. Text at least 9 pt on
   the figure. Lines at least 1 pt. Keep labels clear of each other and of lines.
6. **Alt text** is one sentence saying what is drawn (type, what the axes or parts
   are, the labels shown). It must not give the answer and must not say "Figure 1".
7. **Do not draw what the student must draw.** For "construct", "draw", "sketch",
   "outline the steps to draw" questions, the figure is not the place for the answer.
   Leave those prompts out of figures unless the question also gives a finished
   figure to read.
8. **Tables are not images.** The app renders a markdown table in the text. Only draw
   a table as a picture when the layout is itself the stimulus (a spreadsheet or a
   screen), and then say so in the alt text.

## When a figure is needed

Give a figure when the answer depends on reading a visual the scenario refers to
("the graph", "this energy profile", "the spectrum", "the circuit", "the map",
"the particle diagram", "the population pyramid") and the scenario's words alone
would make the student rebuild it. Typical cases: a curve or a set of readings over
time; a spectrum with three or more peaks; a circuit with three or more components;
an energy profile; a particle or lattice diagram; a map or a pyramid.

Leave the figure out when the text already gives the full data, when the question
only needs a definition or a concept, or when the question asks the student to build
the figure. Note each skipped prompt, with the reason, in the module docstring.

## How to build one

Write a module `scripts/figures/courses/<course>.py` (only that file, plus its PNGs):

```python
"""Figures for <course>. Skipped (no figure needed): prompt-id (reason), ..."""
from common import figure, new_figure, blank_canvas, xy_graph, bar_chart, spectrum, energy_profile, label, arrow, box, draw_cell, draw_resistor, draw_lamp, draw_meter, draw_switch, wire, circle_particle, population_pyramid, climate_graph, supply_demand, pie_chart

@figure('prompt-chem-12-equilibrium-1-2-n0-n1', 'chem-fig-12-equilibrium-1-2.png',
        alt='Graph of the concentration of hydrogen iodide against time: a steep rise that levels off.')
def _():
    fig, ax = new_figure(5.0, 3.3)
    xy_graph(ax, [0, 5, 10, 15, 20], [0, 0.4, 0.6, 0.66, 0.66], 'Time (min)', '[HI] (mol L⁻¹)', xlim=(0, 20), ylim=(0, 0.8), smooth=True)
    return fig
```

- File names: `<prefix>-fig-<rest of the prompt id>.png`, where `<prefix>` is the
  course's (see the brief) and `<rest>` is the prompt id without `prompt-<course>-`.
- Helpers live in `scripts/figures/common.py`. Do not edit `common.py`; if a helper is
  missing, write it inside your module.
- Build with `python3 scripts/figures/build.py <course>` from the repo root. It writes
  the PNGs to `public/courseData/images/` and the manifest to
  `scripts/figures/manifest/<course>.json`.
- **View every PNG** with the Read tool after building. Check values, labels, clipping,
  overlaps and legibility. Fix and rebuild until each one is clean.
- Use `\n` inside labels for line breaks. Use Unicode for symbols (°, ×, ⁻, →, Δ, λ, ν, π, Ω, µ).
  Chemical formulas use subscripts via mathtext, e.g. `r"CO$_2$"`.
