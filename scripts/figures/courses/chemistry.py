"""Figures for chemistry (app-written questions).

Figures drawn (9): the two energy-profile prompts, the diamond and CO2 representations,
the gas-volume curves, the concentration-time graph, the dissolving NaCl sequence, the
boiling-point graph, the mass spectrum and the carbon-13 NMR spectrum.

Skipped (no figure needed):
- prompt-chem-11-working-scientifically-3-3-n0-n1: the error discussion uses only the scenario's words; no visual is read.
- prompt-chem-11-working-scientifically-4-2-n0-n1: the mixed-unit problem is fully described in the text.
- prompt-chem-11-working-scientifically-5-2-n0: all four boiling points are given in the text; the student plots them.
- prompt-chem-11-properties-and-structure-of-matter-4-8-n0: the melting points are listed in the text.
- prompt-chem-11-properties-and-structure-of-matter-4-10-n0: the student must construct the electron dot diagram (STYLE rule 7).
- prompt-chem-11-properties-and-structure-of-matter-4-14-n0: the student must draw the labelled hydrogen-bonding diagram (STYLE rule 7).
- prompt-chem-11-properties-and-structure-of-matter-4-14-n0-n1: the student must construct the labelled dispersion-force diagram (STYLE rule 7).
- prompt-chem-11-chemical-reactions-3-1-n0-n1: the energy profile is described in words and the relative levels are given in the text.
- prompt-chem-12-working-scientifically-7-2-n0: asks about visual media in general, not a reading of a particular visual.
- prompt-chem-12-organic-chemistry-1-9-n0: the source is a table (STYLE rule 8) and the scenario gives no values. Needs the table values from the lead.
- prompt-chem-12-organic-chemistry-2-8-n0-n1: the enthalpy values are a table (STYLE rule 8) and the scenario gives no values. Needs the table values from the lead.
- prompt-chem-12-applying-chemical-ideas-1-7-n0: the question asks for a general outline of an IR spectrum and the scenario gives the absorption regions in words.
"""

import math

import matplotlib.pyplot as plt
from matplotlib.lines import Line2D
from matplotlib.patches import Circle

from common import (
    blank_canvas,
    energy_profile,
    figure,
    label,
    arrow,
    line,
    new_figure,
    spectrum,
    xy_graph,
)


# ---------------------------------------------------------------------------
# Helpers local to this module
# ---------------------------------------------------------------------------


def _atom(ax, x, y, text, r=2.0, size=9):
    ax.add_patch(Circle((x, y), r, fc="white", ec="black", lw=1.1, zorder=3))
    ax.text(x, y, text, ha="center", va="center", fontsize=size, zorder=4)


def _co2(ax, cx, cy):
    """O=C=O drawn as two double bonds on a straight line, centred on (cx, cy)."""
    for dy in (-0.9, 0.9):
        line(ax, [(cx - 6 + 2, cy + dy), (cx - 2, cy + dy)], lw=1.2)
        line(ax, [(cx + 2, cy + dy), (cx + 6 - 2, cy + dy)], lw=1.2)
    _atom(ax, cx - 6, cy, "O")
    _atom(ax, cx, cy, "C")
    _atom(ax, cx + 6, cy, "O")


def _ion(ax, x, y, symbol, positive, r=3.4):
    if positive:
        ax.add_patch(Circle((x, y), r, fc="0.35", ec="black", lw=1.0, zorder=3))
        ax.text(x, y, symbol, ha="center", va="center", fontsize=9, color="white", zorder=4)
    else:
        ax.add_patch(Circle((x, y), r, fc="0.92", ec="black", lw=1.0, zorder=3))
        ax.text(x, y, symbol, ha="center", va="center", fontsize=9, color="black", zorder=4)


def _water(ax, x, y, angle_deg, r_o=1.8, r_h=1.2, bond=3.3, half=52):
    """A bent H2O drawn with its bisector pointing along angle_deg (O at x, y)."""
    for sgn in (-1, 1):
        a = math.radians(angle_deg + sgn * half)
        hx, hy = x + bond * math.cos(a), y + bond * math.sin(a)
        ax.plot([x, hx], [y, hy], color="black", lw=1.0, zorder=1)
        ax.add_patch(Circle((hx, hy), r_h, fc="white", ec="black", lw=1.0, zorder=2))
    ax.add_patch(Circle((x, y), r_o, fc="white", ec="black", lw=1.1, zorder=2))


def _hydrate(ax, x, y, positive, angles, d=6.5):
    """Water molecules round an ion. Water O faces the ion; Cl- gets H atoms pointing in."""
    for ang in angles:
        u = math.radians(ang)
        ox, oy = x + d * math.cos(u), y + d * math.sin(u)
        # bisector from O points away from the ion for a cation, towards it for an anion
        bis = ang if positive else ang + 180
        _water(ax, ox, oy, bis)


def _profile_axes(ax, e_r, e_p, e_peak):
    energy_profile(ax, 8, 92, e_r, e_p, e_peak)
    ax.set_xlim(0, 100)
    ax.set_ylim(0, 70)
    ax.set_xticks([])
    ax.set_yticks([])
    ax.spines["top"].set_visible(False)
    ax.spines["right"].set_visible(False)
    ax.set_xlabel("Reaction progress", labelpad=5)
    ax.set_ylabel("Potential energy", labelpad=5)
    ax.text(8, e_r - 3, "Reactants", ha="left", va="top", fontsize=10)
    ax.text(92, e_p - 3, "Products", ha="right", va="top", fontsize=10)
    ax.text(50, e_peak + 3, "Activation energy", ha="center", va="bottom", fontsize=10)
    arrow(ax, (50, e_r), (50, e_peak), head=6, double=True)


# ---------------------------------------------------------------------------
# Structure of matter: diamond network and solid CO2 molecules
# ---------------------------------------------------------------------------


@figure(
    "prompt-chem-11-properties-and-structure-of-matter-4-9-n0-n1",
    "chem-fig-11-properties-and-structure-of-matter-4-9-n0-n1.png",
    alt="Two schematic diagrams labelled A and B: A is a section of a carbon network in which each carbon atom is joined to "
        "four others, with dashed bonds running off the edges of the section, and B is six separate O=C=O molecules "
        "arranged in rows.",
)
def _():
    fig, ax = blank_canvas(110, 66, width_in=5.0)
    # Panel A: carbon network drawn as a 4 x 4 grid of atoms, each joined to its neighbours.
    # Dashed stubs on the edge atoms show bonds that continue past the section, so every atom has four bonds.
    label(ax, 3, 62, "A", size=12, ha="left")
    cols = [9, 18, 27, 36]
    rows = [14, 23, 32, 41]
    for i, y in enumerate(rows):
        for j, x in enumerate(cols):
            if j < len(cols) - 1:
                line(ax, [(x, y), (cols[j + 1], y)], lw=1.3)
            if i < len(rows) - 1:
                line(ax, [(x, y), (x, rows[i + 1])], lw=1.3)
            if j == 0:
                line(ax, [(x - 2, y), (x - 6, y)], lw=1.3, dashed=True)
            if j == len(cols) - 1:
                line(ax, [(x + 2, y), (x + 6, y)], lw=1.3, dashed=True)
            if i == 0:
                line(ax, [(x, y - 2), (x, y - 6)], lw=1.3, dashed=True)
            if i == len(rows) - 1:
                line(ax, [(x, y + 2), (x, y + 6)], lw=1.3, dashed=True)
    for y in rows:
        for x in cols:
            _atom(ax, x, y, "C")
    # Panel B: solid CO2 as separate molecules
    label(ax, 52, 62, "B", size=12, ha="left")
    for cy in (50, 34, 18):
        for cx in (70, 94):
            _co2(ax, cx, cy)
    ax.set_xlim(0, 110)
    ax.set_ylim(0, 66)
    return fig


# ---------------------------------------------------------------------------
# Energy profiles
# ---------------------------------------------------------------------------


@figure(
    "prompt-chem-11-chemical-reactions-3-4-n0",
    "chem-fig-11-chemical-reactions-3-4-n0.png",
    alt="Energy profile diagram: a curve rises from a reactant level to an activation energy peak, then falls to a product "
        "level, with the two levels at different heights, a double-headed arrow between them labelled ΔH < 0, and axes "
        "labelled potential energy and reaction progress.",
)
def _():
    fig, ax = new_figure(5.0, 3.3)
    ax.set_xlim(0, 100)
    ax.set_ylim(0, 70)
    energy_profile(ax, 10, 80, 36, 18, 54)
    # dashed guide from the reactant level out to the ΔH arrow, and the ΔH arrow itself
    ax.plot([70, 92], [36, 36], color="black", lw=1.0, ls="--")
    arrow(ax, (90, 36), (90, 18), head=6, double=True)
    ax.text(93, 27, "ΔH < 0", ha="left", va="center", fontsize=11)
    ax.text(10, 33, "Reactants", ha="left", va="top", fontsize=10)
    ax.text(80, 15, "Products", ha="right", va="top", fontsize=10)
    ax.text(45, 58, "Activation energy", ha="center", va="bottom", fontsize=10)
    arrow(ax, (45, 36), (45, 54), head=6, double=True)
    ax.set_xticks([])
    ax.set_yticks([])
    ax.spines["top"].set_visible(False)
    ax.spines["right"].set_visible(False)
    ax.set_xlabel("Reaction progress", labelpad=6)
    ax.set_ylabel("Potential energy", labelpad=6)
    return fig


@figure(
    "prompt-chem-11-chemical-reactions-3-4-n0-n1",
    "chem-fig-11-chemical-reactions-3-4-n0-n1.png",
    alt="Two energy profile diagrams, A and B, each with a curve from a reactant level up to an activation energy peak and "
        "down to a product level; the levels sit at different heights in A and B, and both axes are labelled potential "
        "energy and reaction progress.",
)
def _():
    fig = plt.figure(figsize=(5.2, 2.9))
    ax1 = fig.add_axes([0.11, 0.17, 0.37, 0.72])
    ax2 = fig.add_axes([0.6, 0.17, 0.37, 0.72])
    _profile_axes(ax1, e_r=15, e_p=40, e_peak=55)
    _profile_axes(ax2, e_r=40, e_p=15, e_peak=55)
    fig.text(0.02, 0.93, "A", fontsize=12, fontweight="bold")
    fig.text(0.51, 0.93, "B", fontsize=12, fontweight="bold")
    return fig


# ---------------------------------------------------------------------------
# Gas volume against time at three concentrations
# ---------------------------------------------------------------------------


@figure(
    "prompt-chem-12-working-scientifically-5-1-n0-n1",
    "chem-fig-12-working-scientifically-5-1-n0-n1.png",
    alt="Graph of volume of gas in millilitres against time in seconds, with three curves for low, medium and high acid "
        "concentration, each rising and then flattening out.",
)
def _():
    fig, ax = new_figure(5.0, 3.3)
    t = list(range(0, 301, 10))
    # Shapes only: no numbers on the axes. All three curves level off at the same final volume.
    vol = lambda k: [60 * (1 - math.exp(-k * s)) for s in t]
    xy_graph(
        ax, t, vol(0.04), "Time (s)", "Volume of gas (mL)",
        xlim=(0, 300), ylim=(0, 70), xticks=[], yticks=[],
    )
    ax.plot(t, vol(0.02), color="black", lw=1.6, ls="--")
    ax.plot(t, vol(0.016), color="black", lw=1.6, ls=":")
    handles = [
        Line2D([], [], color="black", lw=1.6, ls="-", label="High acid concentration"),
        Line2D([], [], color="black", lw=1.6, ls="--", label="Medium acid concentration"),
        Line2D([], [], color="black", lw=1.6, ls=":", label="Low acid concentration"),
    ]
    ax.legend(handles=handles, loc="lower right", frameon=False, fontsize=10)
    return fig


# ---------------------------------------------------------------------------
# Concentration of product against time (dynamic equilibrium)
# ---------------------------------------------------------------------------


@figure(
    "prompt-chem-12-equilibrium-1-2-n0-n1",
    "chem-fig-12-equilibrium-1-2-n0-n1.png",
    alt="Graph of the concentration of hydrogen iodide in mol per litre against time in minutes: a curve that rises steeply "
        "at first and then flattens out.",
)
def _():
    fig, ax = new_figure(5.0, 3.3)
    t = list(range(0, 21))
    c = [0.6 * (1 - math.exp(-0.35 * s)) for s in t]
    # Shape only: no numbers on the axes, as the scenario gives none
    xy_graph(
        ax, t, c, "Time (min)", "[HI] (mol L⁻¹)",
        xlim=(0, 20), ylim=(0, 0.8), xticks=[], yticks=[],
    )
    return fig


# ---------------------------------------------------------------------------
# Three particle diagrams: sodium chloride dissolving in water
# ---------------------------------------------------------------------------


@figure(
    "prompt-chem-12-equilibrium-4-1-n0",
    "chem-fig-12-equilibrium-4-1-n0.png",
    alt="Three labelled particle diagrams, A, B and C, in sequence: A is a lattice of alternating Na⁺ and Cl⁻ ions; "
        "B shows water molecules gathered at the surface of that lattice; C shows separated Na⁺ and Cl⁻ ions, each "
        "surrounded by water molecules.",
)
def _():
    fig, ax = blank_canvas(110, 60, width_in=5.0)
    # Key for water, at the bottom left
    _water(ax, 6, 6, 90)
    label(ax, 11, 6, r"Water molecule, H$_2$O", size=9, ha="left")

    # Panel A: 3 x 3 ionic lattice, alternating charges
    label(ax, 1, 57, "A", size=12, ha="left")
    xs_a = [9, 18, 27]
    ys = [24, 33, 42]
    for i, y in enumerate(ys):
        for j, x in enumerate(xs_a):
            if (i + j) % 2 == 0:
                _ion(ax, x, y, r"Na$^{+}$", True)
            else:
                _ion(ax, x, y, r"Cl$^{-}$", False)

    # Panel B: the same lattice, with water molecules attacking its surface
    label(ax, 36, 57, "B", size=12, ha="left")
    xs_b = [47, 56, 65]
    for i, y in enumerate(ys):
        for j, x in enumerate(xs_b):
            if (i + j) % 2 == 0:
                _ion(ax, x, y, r"Na$^{+}$", True)
            else:
                _ion(ax, x, y, r"Cl$^{-}$", False)
    # water molecules sitting on the top row, one above each ion: O faces Na+ (H atoms point away),
    # H atoms face Cl- (O points away). The left water has its H atoms facing the Cl- beside it.
    for x in xs_b:
        _water(ax, x, 50, 270 if (x == xs_b[1]) else 90)
    _water(ax, 39, 33, 0)

    # Panel C: separated, hydrated ions in solution
    label(ax, 76, 57, "C", size=12, ha="left")
    _ion(ax, 84, 40, r"Na$^{+}$", True)
    _hydrate(ax, 84, 40, True, [90, 210, 330])
    _ion(ax, 96, 18, r"Cl$^{-}$", False)
    _hydrate(ax, 96, 18, False, [0, 120, 240])
    ax.set_xlim(0, 110)
    ax.set_ylim(0, 60)
    return fig


# ---------------------------------------------------------------------------
# Boiling point against chain length
# ---------------------------------------------------------------------------


@figure(
    "prompt-chem-12-organic-chemistry-1-9-n0-n1",
    "chem-fig-12-organic-chemistry-1-9-n0-n1.png",
    alt="Graph of approximate boiling point in degrees Celsius against the number of carbon atoms, from one to eight, for "
        "straight-chain hydrocarbons, with the points joined by a line.",
)
def _():
    fig, ax = new_figure(5.0, 3.3)
    n = [1, 2, 3, 4, 5, 6, 7, 8]
    # Approximate published boiling points of methane to octane, rounded to the nearest degree
    bp = [-162, -89, -42, 0, 36, 69, 98, 126]
    xy_graph(
        ax, n, bp, "Number of carbon atoms", "Boiling point (°C)",
        xlim=(0, 9), ylim=(-200, 150), xticks=n, yticks=[-200, -100, 0, 100], marker="o",
    )
    return fig


# ---------------------------------------------------------------------------
# Mass spectrum of an unknown compound
# ---------------------------------------------------------------------------


@figure(
    "prompt-chem-12-applying-chemical-ideas-1-1-n0",
    "chem-fig-12-applying-chemical-ideas-1-1-n0.png",
    alt="Mass spectrum drawn as a set of vertical lines of relative abundance against m/z, with no numbers on the axes; "
        "the line furthest to the right is the highest-mass peak.",
)
def _():
    fig, ax = new_figure(5.0, 3.3)
    # Shapes only: the scenario gives no m/z values or abundances, so the axes carry no numbers.
    peaks = [(15, 5), (27, 12), (29, 20), (31, 8), (39, 10), (43, 100), (45, 6), (57, 14), (59, 28), (60, 46)]
    spectrum(
        ax, peaks, "m/z", "Relative abundance", xlim=(0, 70), ylim=(0, 110),
    )
    ax.set_xticks([])
    ax.set_yticks([])
    return fig


# ---------------------------------------------------------------------------
# Carbon-13 NMR spectrum
# ---------------------------------------------------------------------------


@figure(
    "prompt-chem-12-applying-chemical-ideas-1-13-n0",
    "chem-fig-12-applying-chemical-ideas-1-13-n0.png",
    alt="Carbon-13 NMR spectrum drawn as three sharp signals at about 20, 50 and 170 ppm on an axis labelled chemical shift in "
        "ppm that runs from high to low, with the peak intensities not scaled.",
)
def _():
    fig, ax = new_figure(5.0, 3.0)
    spectrum(
        ax, [(20, 80), (50, 80), (170, 80)], "Chemical shift (ppm)", "Signal intensity",
        xlim=(0, 200), ylim=(0, 100), inverted=True, labels=["20", "50", "170"],
    )
    # No scale ticks: the scenario gives only the three signal positions, which are labelled
    ax.set_xticks([])
    ax.set_yticks([])
    return fig
