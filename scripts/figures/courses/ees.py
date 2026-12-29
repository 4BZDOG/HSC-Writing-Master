"""Figures for Earth and Environmental Science (EES).

Prompt ids are prompt-ees-<rest>; file names are ees-fig-<rest>.png, where <rest> is
the id without the leading "prompt-ees-". The ids in the course data use that prefix,
so no other prefix applies.

Figures drawn (4): 11-dynamic-earth-3-1-n0 (coastal map of epicentres and volcanoes),
11-dynamic-earth-3-2-n0 (seafloor map of an offset ridge and fault zone),
11-dynamic-earth-3-8-n0 (three force diagrams) and 11-dynamic-earth-3-8-n0-n1 (thrust
fault cross-section with force arrows). Map and
diagram figures are schematic and not to scale unless a scale bar is drawn.

Skipped (no figure needed):
  11-working-scientifically-2-2-n0-n1 (rain gauge set-up is fully described; a picture would pre-empt it)
  11-working-scientifically-2-5-n0 (instrument comparison is fully described in text)
  11-working-scientifically-2-6-n0 (ethics outline; no visual)
  11-working-scientifically-4-1-n0 (the four items are fully described by type in the text)
  11-working-scientifically-4-2-n0-n1 (class graph has no values in the scenario; a graph would need invented data)
  11-working-scientifically-4-3-n0-n1 (justifying a spreadsheet; no visual to read)
  11-working-scientifically-7-3-n0-n1 (rewriting a paragraph; text only)
  11-dynamic-earth-1-7-n0 (recall of layer properties; a layers diagram would give away what the student must describe)
  11-dynamic-earth-2-2-n0-n1 (syrup tank model is fully described; a single process in text)
  11-dynamic-earth-3-3-n0-n1 (rift valley features given in full; the question is a deduction from the text)
  11-dynamic-earth-3-4-n0 (no figure: the scenario puts the trench apart from the coastline, which one drawn line cannot show without inventing a distance)
  11-dynamic-earth-3-4-n0-n1 (crust types cannot be shown without labels that give the answer; text is complete)
  11-dynamic-earth-3-5-n0 (fold-thrust evidence given in full; the question asks for meaning, not a reading)
  11-dynamic-earth-3-5-n0-n1 (features given in full; the question asks for a deduction)
  11-dynamic-earth-3-6-n0-n1 (boundaries described in the poster; the question asks for processes)
  11-dynamic-earth-3-7-n0-n1 (sand model assessment; text only)
  11-dynamic-earth-3-9-n0 (student must draw and label the cross-section; a figure would pre-empt it)
  11-dynamic-earth-3-9-n0-n1 (student must construct the cross-section; a figure would pre-empt it)
  11-dynamic-earth-3-10-n0 (student must sketch and label the cross-section; a figure would pre-empt it)
  11-australia-s-geological-and-energy-resources-1-2-n0 (table of settings; tables are text)
  11-australia-s-geological-and-energy-resources-1-2-n0-n1 (rock data is a table; text, per STYLE rule 8)
  11-australia-s-geological-and-energy-resources-1-3-n0 (mineral chemistry; text only)
  11-australia-s-geological-and-energy-resources-2-9-n0-n1 (impact assessment; text only)
  11-australia-s-geological-and-energy-resources-3-4-n0 (map data for locations, elevation, rainfall, sunshine and population are not given; a map would need invented values)
  11-australia-s-geological-and-energy-resources-3-4-n0-n1 (site characteristics are given in the text)
  11-human-impacts-1-9-n0 (conveyor belt path and properties are given in full; a schematic would add no data)
  11-human-impacts-1-9-n0-n1 (freshwater effect is given in full; text only)
  12-evolving-earth-2-5-n0-n1 (sequence is given in text with no readings; a figure would be qualitative only)
  12-natural-hazards-2-2-n0 (student draws the labelled fault diagram; a figure would pre-empt it)
  12-climate-science-1-9-n0 (recall of sources and sinks; text only)
  12-climate-science-2-7-n0 (mechanism of tree-ring climate inference; ring pattern is qualitative in text)
  12-climate-science-3-1-n0-n1 (distinction is conceptual; the anthropogenic sources are given in text)
  12-climate-science-3-3-n0-n1 (CO2 records have no values in the scenario; a graph would need real data supplied by the author)
  12-climate-science-3-4-n0 (student outlines the experiment; setup is given in text)
  12-climate-science-3-4-n0-n1 (model assessment; outcome given in text)
  12-climate-science-4-3-n0 (two houses are fully described in text)
  12-sustainability-1-6-n0 (circular economy example given in text)
"""

from common import figure, blank_canvas, arrow, label
from matplotlib.patches import Polygon, Rectangle


# ---------------------------------------------------------------------------
# Map symbols
# ---------------------------------------------------------------------------


def _marker(ax, x, y, kind, ms=6):
    """Greyscale symbols: shallow = filled dot, intermediate = grey square,
    deep = open diamond, volcano = filled triangle."""
    if kind == "shallow":
        ax.plot(x, y, "o", color="black", ms=ms, zorder=5)
    elif kind == "intermediate":
        ax.plot(x, y, "s", color="0.5", mec="black", mew=0.8, ms=ms, zorder=5)
    elif kind == "deep":
        ax.plot(x, y, "D", mfc="white", mec="black", mew=1.2, ms=ms, zorder=5)
    elif kind == "volcano":
        ax.plot(x, y, "^", color="black", ms=ms + 3, zorder=5)


def _key(ax, x, y, kind, text, size=10):
    _marker(ax, x, y, kind)
    ax.text(x + 5, y, text, fontsize=size, ha="left", va="center")


# ---------------------------------------------------------------------------
# Force diagrams
# ---------------------------------------------------------------------------


def _section(ax, x0, direction):
    """Cross-section of a fault with two force arrows, one on each block.
    direction 'apart' points the arrows away from the fault; 'together' towards it."""
    y0, h, w = 6, 34, 32
    top = y0 + h
    fx0, fx1 = x0 + 12, x0 + 20
    ax.add_patch(Polygon([(x0, y0), (fx0, y0), (fx1, top), (x0, top)], closed=True, fc="0.92", ec="black", lw=1.2))
    ax.add_patch(Polygon([(fx0, y0), (x0 + w, y0), (x0 + w, top), (fx1, top)], closed=True, fc="white", ec="black", lw=1.2))
    ax.plot([fx0, fx1], [y0, top], color="black", lw=2.0)
    ym = y0 + h / 2
    if direction == "apart":
        arrow(ax, (x0 + 14, ym), (x0 + 3, ym), lw=1.8, head=14)
        arrow(ax, (x0 + 18, ym), (x0 + 29, ym), lw=1.8, head=14)
    else:
        arrow(ax, (x0 + 3, ym), (x0 + 14, ym), lw=1.8, head=14)
        arrow(ax, (x0 + 29, ym), (x0 + 18, ym), lw=1.8, head=14)


def _plan(ax, x0):
    """Plan view of a fault with two horizontal arrows on either side, pointing in
    opposite directions."""
    y0, h, w = 6, 34, 32
    ax.add_patch(Rectangle((x0, y0), w, h, fc="white", ec="black", lw=1.2))
    yf = y0 + h / 2
    ax.plot([x0, x0 + w], [yf, yf], color="black", lw=2.0)
    arrow(ax, (x0 + 9, y0 + h * 0.75), (x0 + 23, y0 + h * 0.75), lw=1.8, head=14)
    arrow(ax, (x0 + 23, y0 + h * 0.25), (x0 + 9, y0 + h * 0.25), lw=1.8, head=14)


@figure(
    "prompt-ees-11-dynamic-earth-3-8-n0",
    "ees-fig-11-dynamic-earth-3-8-n0.png",
    alt="Three small diagrams numbered 1 to 3, each showing a fault with two force arrows acting on the rock: "
        "in 1 the arrows point away from the fault, in 2 they point towards it, and in 3 two arrows on either side "
        "of a horizontal fault, seen from above, point in opposite directions.",
)
def _():
    fig, ax = blank_canvas(120, 46, width_in=6.0)
    _section(ax, 2, "apart")
    _section(ax, 42, "together")
    _plan(ax, 82)
    for x, n in ((18, "1"), (58, "2"), (98, "3")):
        label(ax, x, 2.2, n, size=12, fontweight="bold")
    return fig


@figure(
    "prompt-ees-11-dynamic-earth-3-8-n0-n1",
    "ees-fig-11-dynamic-earth-3-8-n0-n1.png",
    alt="Cross-section of crust with a dipping fault, the block above the fault labelled Upper block and the block "
        "below labelled Lower block, and a large horizontal arrow on each outer side pointing inwards; not to scale.",
)
def _():
    fig, ax = blank_canvas(110, 42, width_in=5.0)
    # Low-angle (about 30 degrees) fault plane, as a thrust is defined.
    hanging = [(10, 6), (30, 6), (80, 34), (10, 34)]
    footwall = [(30, 6), (100, 6), (100, 34), (80, 34)]
    ax.add_patch(Polygon(hanging, closed=True, fc="0.92", ec="black", lw=1.2))
    ax.add_patch(Polygon(footwall, closed=True, fc="white", ec="black", lw=1.2))
    ax.plot([30, 80], [6, 34], color="black", lw=2.0)
    arrow(ax, (1, 20), (9, 20), lw=2.2, head=16)
    arrow(ax, (109, 20), (101, 20), lw=2.2, head=16)
    label(ax, 26, 26, "Upper block", size=11)
    label(ax, 72, 14, "Lower block", size=11)
    label(ax, 108, 1.5, "Not to scale", size=9, ha="right", style="italic")
    return fig


# ---------------------------------------------------------------------------
# Maps
# ---------------------------------------------------------------------------


@figure(
    "prompt-ees-11-dynamic-earth-3-1-n0",
    "ees-fig-11-dynamic-earth-3-1-n0.png",
    alt="Schematic map of a coastal region with the sea on the left of a coastline and land on the right, showing "
        "earthquake epicentres marked by depth class (shallow, intermediate and deep) and active volcanoes marked "
        "as triangles.",
)
def _():
    fig, ax = blank_canvas(160, 100, width_in=6.4)
    coast = [(34, 0), (36, 14), (32, 28), (37, 42), (34, 56), (36, 70), (33, 84), (36, 100)]
    ax.add_patch(Polygon([(0, 0)] + coast + [(0, 100)], closed=True, fc="0.93", ec="none"))
    ax.plot([p[0] for p in coast], [p[1] for p in coast], color="black", lw=1.4)
    label(ax, 14, 50, "Sea", size=11)
    label(ax, 72, 96, "Land", size=11)
    label(ax, 3, 3, "Not to scale", size=9, ha="left", style="italic")

    for y in (6, 18, 30, 42, 54, 66, 78, 90):
        _marker(ax, 52 + (0.8 if y % 24 == 6 else -0.8), y, "volcano")
    for x, y in [(47, 10), (50, 16), (45, 27), (49, 33), (54, 38), (46, 47),
                 (51, 58), (48, 63), (53, 72), (46, 80), (50, 86), (55, 22)]:
        _marker(ax, x, y, "shallow")
    for x, y in [(60, 12), (63, 24), (59, 36), (66, 44), (61, 56), (64, 64), (59, 76), (67, 82), (62, 30)]:
        _marker(ax, x, y, "intermediate")
    for x, y in [(74, 20), (78, 34), (73, 48), (80, 52), (76, 66), (82, 72), (74, 80), (79, 86)]:
        _marker(ax, x, y, "deep")
    # A few shallow epicentres away from the band ("most" lie in it).
    _marker(ax, 22, 70, "shallow")
    _marker(ax, 92, 40, "shallow")

    label(ax, 104, 94, "Key", size=11, ha="left", fontweight="bold")
    _key(ax, 106, 82, "shallow", "Shallow earthquake")
    _key(ax, 106, 72, "intermediate", "Intermediate earthquake")
    _key(ax, 106, 62, "deep", "Deep earthquake")
    _key(ax, 106, 52, "volcano", "Active volcano")
    return fig


@figure(
    "prompt-ees-11-dynamic-earth-3-2-n0",
    "ees-fig-11-dynamic-earth-3-2-n0.png",
    alt="Schematic seafloor map showing two mid-ocean ridge segments joined by a fault zone, with shallow earthquake "
        "epicentres marked along the fault zone and a scale bar from 0 to 40 km.",
)
def _():
    fig, ax = blank_canvas(120, 90, width_in=5.5)
    ax.plot([60, 60], [40, 80], color="0.55", lw=7, solid_capstyle="butt")
    ax.plot([20, 20], [0, 40], color="0.55", lw=7, solid_capstyle="butt")
    ax.plot([20, 60], [40, 40], color="black", lw=1.4)
    for x in range(24, 60, 4):
        _marker(ax, x, 40, "shallow")
    label(ax, 40, 46, "Fault zone", size=10)
    label(ax, 66, 74, "Mid-ocean ridge", size=10, ha="left")
    _key(ax, 4, 84, "shallow", "Shallow earthquake", size=9.5)

    ax.plot([74, 114], [7, 7], color="black", lw=1.2)
    for x in (74, 94, 114):
        ax.plot([x, x], [5, 9], color="black", lw=1.2)
    label(ax, 74, 2.4, "0", size=9.5)
    label(ax, 94, 2.4, "20", size=9.5)
    label(ax, 114, 2.4, "40 km", size=9.5)
    return fig
