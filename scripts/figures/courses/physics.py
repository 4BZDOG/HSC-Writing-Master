"""Figures for the Physics app-written questions (prompts prompt-phy-*).

Skipped (no figure needed):
- prompt-phy-11-working-scientifically-4-1-n0: the diagram's only content is its labels, which are the answer; text and table are in the scenario.
- prompt-phy-11-working-scientifically-4-3-n0-n1: a justification of a representation with no data given in the scenario to plot.
- prompt-phy-11-fundamentals-of-mechanics-2-1-n0-n1: CONSTRUCT a written plan; nothing to draw.
- prompt-phy-11-fundamentals-of-mechanics-3-2-n0: outlining the forces for a free-body diagram; a drawn FBD would give the answer.
- prompt-phy-11-fundamentals-of-mechanics-4-2-n0: outlining the forces for a free-body diagram on an incline; a drawn FBD would give the answer.
- prompt-phy-11-waves-3-2-n0: the wavefront diagram is fully described in the scenario (parallel crests, arrows at right angles).
- prompt-phy-11-waves-3-9-n0: asks the student to construct a ray diagram.
- prompt-phy-11-electricity-and-magnetism-2-9-n0: text-only energy question; no visual is needed.
- prompt-phy-11-electricity-and-magnetism-3-5-n0: the field-line shape is the answer, so drawing the field lines would give it away.
- prompt-phy-12-nature-of-light-1-2-n0: one oscillating charge is fully described in words; field lines drawn would give the answer.
- prompt-phy-12-nature-of-light-3-12-n0: text-only photoelectric question.
- prompt-phy-12-matter-energy-and-the-cosmos-1-14-n0: two arrows only; the question asks what each arrow means, which is the answer.
- prompt-phy-12-matter-energy-and-the-cosmos-1-17-n0 and prompt-phy-12-matter-energy-and-the-cosmos-1-17-n0-n1: loop counts are given in words and the orbit diagram is qualitative only.
- prompt-phy-12-matter-energy-and-the-cosmos-3-7-n0: the fusion reaction is written out in full in the question.
- prompt-phy-12-matter-energy-and-the-cosmos-4-4-n0: a blank H-R diagram carries only its axes; the question is recall.
- prompt-phy-12-matter-energy-and-the-cosmos-4-9-n0: the diagram shows only the main sequence, and the evolutionary path being described is the answer (the -n1 variant shows the paths).

Conventions: qualitative graphs have labelled axes with units but no tick values
where the scenario gives no numbers. Letters (A, B, f0) are used only where the scenario names them.
"""

from __future__ import annotations

import numpy as np
import matplotlib.pyplot as plt
from matplotlib.patches import Circle, Polygon, Rectangle

from common import (  # noqa: F401
    figure,
    new_figure,
    blank_canvas,
    box,
    arrow,
    label,
    line,
    wire,
    draw_cell,
    draw_lamp,
    draw_meter,
    draw_switch,
    _finish_axes,
)


def qual(ax, xlabel, ylabel, xlim=None, ylim=None):
    """Axes for a qualitative graph: labelled, with no tick values."""
    _finish_axes(ax, xlabel, ylabel, xlim, ylim, [], [])


def clip_segment(p, d, bounds):
    """The part of the line through p with direction d that lies inside bounds (x0, x1, y0, y1)."""
    x0, x1, y0, y1 = bounds
    s = np.linspace(-200, 200, 40001)
    xs = p[0] + s * d[0]
    ys = p[1] + s * d[1]
    ok = (xs >= x0) & (xs <= x1) & (ys >= y0) & (ys <= y1)
    if not ok.any():
        return None
    return p + s[ok].min() * d, p + s[ok].max() * d


# ---------------------------------------------------------------------------
# Mechanics and waves
# ---------------------------------------------------------------------------


def _velocity_time():
    fig, ax = new_figure(5.0, 3.0)
    ax.plot([0, 4], [1.0, 1.0], color="black", lw=1.8)
    ax.plot([4, 8], [1.0, 1.9], color="black", lw=1.8)
    _finish_axes(ax, "Time (s)", "Velocity", (0, 8.6), (0, 2.2), [0, 4, 8], [])
    return fig


def _rope_and_tube():
    fig, ax = blank_canvas(100, 72, width_in=5.0)
    x = np.linspace(4, 96, 500)
    label(ax, 3, 66, "(a) Wave on a rope", size=10, ha="left")
    ax.plot([4, 96], [45, 45], ls="--", color="black", lw=0.8)
    ax.plot(x, 45 + 8 * np.sin(2 * np.pi * (x - 4) / 36), color="black", lw=1.8)
    label(ax, 3, 30, "(b) Sound wave in a tube", size=10, ha="left")
    ax.plot([4, 96], [12, 12], color="black", lw=1.2)
    ax.plot([4, 96], [22, 22], color="black", lw=1.2)
    x0 = np.linspace(8, 92, 26)
    xd = x0 + 2.4 * np.sin(2 * np.pi * x0 / 30)
    ax.plot(xd, np.full_like(xd, 17.0), "o", color="black", ms=5)
    return fig


def _displacement_time():
    fig, ax = new_figure(5.0, 2.9)
    t = np.linspace(0, 3.2, 500)
    ax.plot([0, 3.3], [0, 0], ls="--", color="black", lw=0.8)
    ax.text(1.25, -0.12, "rest", ha="center", va="top", fontsize=10)
    ax.plot(t, np.sin(2 * np.pi * t), color="black", lw=1.8)
    qual(ax, "Time", "Displacement", (0, 3.3), (-1.5, 1.5))
    return fig


def _transverse_snapshot():
    fig, ax = new_figure(5.0, 2.9)
    x = np.linspace(0, 2.2, 500)
    ax.plot([0, 2.25], [0, 0], ls="--", color="black", lw=0.8)
    ax.plot(x, np.sin(2 * np.pi * x), color="black", lw=1.8)
    qual(ax, "Distance", "Displacement", (0, 2.3), (-1.5, 1.5))
    return fig


def _longitudinal_snapshot():
    fig, ax = new_figure(5.0, 2.9)
    x = np.linspace(0, 2.2, 500)
    ax.plot([0, 2.25], [0, 0], ls="--", color="black", lw=0.8)
    ax.plot(x, np.sin(2 * np.pi * x), color="black", lw=1.8)
    qual(ax, "Distance", "Particle displacement", (0, 2.3), (-1.5, 1.5))
    return fig


REGIONS = ["Radio", "Micro-\nwaves", "Infra-\nred", "Visible", "Ultra-\nviolet", "X-rays", "Gamma\nrays"]


def _spectrum_bands(ax, y0, y1):
    w = 100 / len(REGIONS)
    for i, name in enumerate(REGIONS):
        x = i * w
        ax.add_patch(Rectangle((x, y0), w, y1 - y0, fc="white", ec="black", lw=1.1))
        label(ax, x + w / 2, (y0 + y1) / 2, name, size=9.5)


def _em_spectrum_frequency():
    fig, ax = blank_canvas(100, 40, width_in=6.5)
    _spectrum_bands(ax, 18, 30)
    arrow(ax, (4, 11), (96, 11))
    label(ax, 50, 6, "Frequency", size=10.5)
    return fig


def _em_spectrum_both_arrows():
    fig, ax = blank_canvas(100, 50, width_in=6.5)
    _spectrum_bands(ax, 18, 30)
    arrow(ax, (4, 38), (96, 38))
    label(ax, 50, 43, "Frequency", size=10.5)
    # Wavelength scale beneath: a plain line with tick marks at the band boundaries, no direction
    ax.plot([4, 96], [10, 10], color="black", lw=1.2)
    for i in range(1, len(REGIONS)):
        bx = i * 100 / len(REGIONS)
        ax.plot([bx, bx], [8.5, 11.5], color="black", lw=1.1)
    label(ax, 50, 5, "Wavelength", size=10.5)
    label(ax, 96, 1, "Not to scale", size=9, ha="right")
    return fig


def _refraction_wavefronts():
    fig, ax = blank_canvas(100, 70, width_in=5.0)
    th1 = np.radians(35.0)
    th2 = np.arcsin(0.6 * np.sin(th1))  # shallow water is slower, so the ray bends towards the normal
    B = 35.0
    Lam = 6.0 / np.sin(th1)  # wavefront spacing along the boundary, the same on both sides
    k1 = np.array([np.sin(th1), -np.cos(th1)])
    k2 = np.array([np.sin(th2), -np.cos(th2)])
    t1 = np.array([np.cos(th1), np.sin(th1)])
    t2 = np.array([np.cos(th2), np.sin(th2)])
    for n in range(-6, 7):
        p = np.array([50 + n * Lam, B])
        seg = clip_segment(p, t1, (0, 100, B, 70))
        if seg:
            ax.plot([seg[0][0], seg[1][0]], [seg[0][1], seg[1][1]], color="black", lw=1.0)
        seg = clip_segment(p, t2, (0, 100, 0, B))
        if seg:
            ax.plot([seg[0][0], seg[1][0]], [seg[0][1], seg[1][1]], color="black", lw=1.0)
    b0 = np.array([50.0, B])
    arrow(ax, b0 - 28 * k1, b0, lw=1.3)
    arrow(ax, b0, b0 + 24 * k2, lw=1.3)
    ax.plot([50, 50], [6, 64], ls="--", color="black", lw=0.8)
    tag = dict(fc="white", ec="none", pad=1.5)
    label(ax, 3, 66, "Deep water", size=10, ha="left", bbox=tag)
    label(ax, 3, 4, "Shallow water", size=10, ha="left", bbox=tag)
    return fig


# ---------------------------------------------------------------------------
# Electricity and magnetism
# ---------------------------------------------------------------------------


def _series_parallel_circuit():
    fig, ax = blank_canvas(100, 72, width_in=5.5)
    # Left side: cell. Top wire: closed switch, ammeter, lamp L1.
    wire(ax, [(8, 37), (8, 62), (14.5, 62)])
    draw_cell(ax, 8, 35, horizontal=False)
    wire(ax, [(8, 33), (8, 8), (84, 8), (84, 50)])
    # Closed switch: a plain blade between two contacts, labelled S so it is not mistaken for a gap
    ax.plot([17.4, 18.6], [62, 62], color="black", lw=1.2)
    for sx in (17.4, 18.6):
        ax.plot(sx, 62, "o", mfc="white", mec="black", ms=3.2)
    label(ax, 18, 68, "S", size=10.5)
    wire(ax, [(21.5, 62), (33.6, 62)])
    draw_meter(ax, 36, 62, "A", r=2.4)
    wire(ax, [(38.4, 62), (47.6, 62)])
    draw_lamp(ax, 50, 62, r=2.4)
    label(ax, 50, 68, "L1", size=10.5)
    wire(ax, [(52.4, 62), (60, 62), (60, 22)])
    # Two branches between the two junctions at x = 60 and x = 84
    wire(ax, [(60, 50), (69.6, 50)])
    draw_lamp(ax, 72, 50, r=2.4)
    label(ax, 72, 55.5, "L2", size=10.5)
    wire(ax, [(74.4, 50), (84, 50)])
    wire(ax, [(60, 22), (69.6, 22)])
    draw_lamp(ax, 72, 22, r=2.4)
    label(ax, 72, 16.5, "L3", size=10.5)
    wire(ax, [(74.4, 22), (84, 22)])
    for jx, jy in [(60, 50), (60, 22), (84, 50), (84, 22)]:
        ax.plot(jx, jy, "o", color="black", ms=3.5)
    # Voltmeter connected across the two branches
    wire(ax, [(84, 50), (94, 50), (94, 38.4)])
    draw_meter(ax, 94, 36, "V", r=2.4)
    wire(ax, [(94, 33.6), (94, 22), (84, 22)])
    return fig


def _student_field_loop():
    fig, ax = blank_canvas(100, 100, width_in=3.8)
    ax.add_patch(Circle((50, 50), 4, fc="white", ec="black", lw=1.8))
    for r in range(8, 46, 4):
        ax.add_patch(Circle((50, 50), r, fc="none", ec="black", lw=1.0))
    return fig


# ---------------------------------------------------------------------------
# Working scientifically: data graphs
# ---------------------------------------------------------------------------


def _spring_load():
    fig, ax = new_figure(5.0, 3.3)
    x = np.linspace(0, 4, 200)
    y = np.where(x <= 2, 0.3 * x, 0.6 + 0.3 * (x - 2) + 0.25 * (x - 2) ** 2)
    ax.plot(x, y, color="black", lw=1.6)
    xp = np.arange(0.5, 4.01, 0.5)
    yp = np.where(xp <= 2, 0.3 * xp, 0.6 + 0.3 * (xp - 2) + 0.25 * (xp - 2) ** 2)
    ax.plot(xp, yp, "o", mfc="white", mec="black", ms=4.5)
    _finish_axes(ax, "Load (N)", "Extension", (0, 4.2), (0, 2.6), [0, 1, 2, 3, 4], [])
    return fig


def _lamp_one_repeat():
    fig, ax = new_figure(5.0, 3.3)
    f = lambda v: 0.35 * v + 0.1 * v ** 2  # noqa: E731
    xx = np.linspace(0, 5.2, 200)
    ax.plot(xx, f(xx), color="black", lw=1.6)
    xp = np.array([1.0, 2.0, 3.0, 4.0, 5.0])
    yp = f(xp)
    yp[2] -= 0.7  # the reading at the third voltage lies well below the curve
    ax.plot(xp, yp, "o", mfc="white", mec="black", ms=6)
    qual(ax, "Voltage", "Current", (0, 5.6), (0, 4.8))
    return fig


def _lamp_repeats():
    fig, ax = new_figure(5.0, 3.4)
    V = np.linspace(0, 6, 200)
    ax.plot(V, 1.2 * np.sqrt(V), color="black", lw=1.6)
    pts = [(0.0, 0.0)]
    for v in [1, 2, 3, 4, 5]:
        m = 1.2 * np.sqrt(v)
        pts += [(v, m - 0.05), (v, m + 0.05)]
    m6 = 1.2 * np.sqrt(6)
    pts += [(6, m6 - 0.2), (6, m6 + 0.2)]
    pts = np.array(pts)
    ax.plot(pts[:, 0], pts[:, 1], "o", mfc="white", mec="black", ms=5.5)
    _finish_axes(ax, "Voltage (V)", "Current", (-0.15, 6.4), (-0.15, 3.6), list(range(7)), [])
    return fig


def _pendulum_period():
    fig, ax = new_figure(5.0, 3.3)
    L = np.linspace(0.1, 1.05, 200)
    ax.plot(L, 2.0 * np.sqrt(L), color="black", lw=1.6)
    xp = np.array([0.2, 0.4, 0.6, 0.8, 1.0])
    yp = 2.0 * np.sqrt(xp)
    yp[-1] += 0.25  # the longest length gives a period above the curve
    ax.plot(xp, yp, "o", mfc="white", mec="black", ms=6)
    qual(ax, "Length", "Period", (0, 1.15), (0, 2.6))
    return fig


def _escape_energy_graphs():
    x = np.linspace(1, 5, 300)  # distance from the centre, in units of the surface radius
    panels = [
        (1 / x, "Kinetic energy", (0, 1.15), False),
        (-1 / x, "Gravitational\npotential energy", (-1.15, 0.15), False),
        (1 - 1 / x, "Work done against\ngravity", (0, 1.15), True),
    ]
    fig = plt.figure(figsize=(5.0, 6.4))
    for i, (y, ylab, yl, bottom) in enumerate(panels):
        ax = fig.add_axes([0.3, 0.08 + (2 - i) * 0.31, 0.66, 0.25])
        ax.plot(x, y, color="black", lw=1.8)
        if i == 1:
            ax.axhline(0, color="black", lw=0.8, ls="--")
        _finish_axes(ax, "Distance from planet's centre" if bottom else "", ylab, (1, 5), yl, [], [])
    return fig


def _double_slit_intensity():
    fig, ax = new_figure(5.0, 3.0)
    s = np.linspace(-3.5, 3.5, 1200)
    intensity = np.sinc(s / 3) ** 2 * np.cos(np.pi * s) ** 2
    ax.plot(s, intensity, color="black", lw=1.6)
    qual(ax, "Position on screen", "Intensity", (-3.6, 3.6), (0, 1.08))
    return fig


def _stopping_voltage_frequency():
    fig, ax = new_figure(5.0, 3.3)
    f0, f1, k = 0.35, 0.6, 1.4
    xs1 = np.linspace(f0, 1.0, 50)
    xs2 = np.linspace(f1, 1.0, 50)
    ax.plot(xs1, k * (xs1 - f0), color="black", lw=1.6)
    ax.plot(xs2, k * (xs2 - f1), color="black", lw=1.6)
    ax.text(0.7, 0.64, "Metal 1", fontsize=10, ha="right")
    ax.text(0.92, 0.2, "Metal 2", fontsize=10, ha="right")
    _finish_axes(ax, "Frequency", "Stopping voltage", (0, 1.05), (0, 1.1), [f0], [])
    ax.set_xticklabels([r"$f_0$"], fontsize=11)
    return fig


# ---------------------------------------------------------------------------
# Matter, energy and the cosmos
# ---------------------------------------------------------------------------


def _energy_levels_absorb_emit():
    fig, ax = blank_canvas(100, 80, width_in=5.0)
    arrow(ax, (8, 3), (8, 78))
    label(ax, 3, 40, "Energy", size=10.5, rotation=90)
    for y, name in [(10, "Ground level"), (38, "Intermediate level"), (66, "High level")]:
        line(ax, [(14, y), (66, y)], lw=1.6)
        label(ax, 69, y, name, size=10, ha="left")
    arrow(ax, (26, 10), (26, 66), lw=1.4)  # absorption
    arrow(ax, (42, 66), (42, 38), lw=1.4)  # emission
    arrow(ax, (56, 38), (56, 10), lw=1.4)  # emission
    label(ax, 97, 2, "Not to scale", size=9, ha="right")
    return fig


def _decay_curves():
    fig, ax = new_figure(5.0, 3.3)
    t = np.linspace(0, 12, 300)
    A = 100 * np.exp(-0.35 * t)
    B = 100 * np.exp(-0.12 * t)
    ax.plot(t, A, color="black", lw=1.8)
    ax.plot(t, B, color="black", lw=1.8, ls="--")
    ax.text(2.2, 100 * np.exp(-0.35 * 2.2) + 6, "A", ha="center", fontsize=12)
    ax.text(11.2, 100 * np.exp(-0.12 * 11.2) + 7, "B", ha="center", fontsize=12)
    qual(ax, "Time", "Amount of radioisotope", (0, 12.6), (0, 112))
    return fig


def _fission_reactor():
    fig, ax = blank_canvas(100, 100, width_in=5.2)
    box(ax, 24, 12, 52, 70, rounded=True, fill="0.93", lw=1.4)  # moderator fills the vessel
    for x in (34, 44, 56, 66):
        ax.add_patch(Rectangle((x - 1.5, 22), 3, 50, fc="0.45", ec="black", lw=1.0))
    for x in (39, 61):
        ax.add_patch(Rectangle((x - 1.5, 56), 3, 26, fc="white", ec="black", lw=1.0, hatch="///"))
    arrow(ax, (50, 2), (50, 12), lw=1.4)
    label(ax, 46, 6, "Coolant in", size=10, ha="right")
    arrow(ax, (50, 82), (50, 95), lw=1.4)
    label(ax, 53, 93, "Coolant out", size=10, ha="left")
    label(ax, 2, 40, "Moderator", size=10, ha="left")
    line(ax, [(21, 40), (30, 46)], lw=0.8)
    label(ax, 80, 40, "Fuel rods", size=10, ha="left")
    line(ax, [(79, 41), (67.5, 41)], lw=0.8)
    label(ax, 80, 79, "Control\nrods", size=10, ha="left")
    line(ax, [(79, 79), (62.5, 79)], lw=0.8)
    return fig


def _binding_energy_curve():
    fig, ax = new_figure(5.0, 3.3)
    Z = np.linspace(2, 92, 400)
    BE = np.where(Z <= 26, 8.8 - 0.0045 * (Z - 26) ** 2, 8.8 - 0.0004 * (Z - 26) ** 2)
    ax.plot(Z, BE, color="black", lw=1.8)
    qual(ax, "Atomic number (Z)", "Binding energy per nucleon", (0, 94), (0, 10))
    return fig


def _spectra_stack(names, shifts, base, tops, H, arrow_y, label_y):
    fig, ax = blank_canvas(100, H, width_in=5.0)
    for name, sh, top in zip(names, shifts, tops):
        bottom = top - 10
        ax.add_patch(Rectangle((12, bottom), 80, 10, fc="0.88", ec="black", lw=1.1))
        for xb in base:
            x = xb + sh
            ax.plot([x, x], [bottom, top], color="black", lw=2.2)
        label(ax, 12, top + 2.5, name, size=10, ha="left")
    arrow(ax, (12, arrow_y), (92, arrow_y))
    label(ax, 52, label_y, "Wavelength (increases to the right)", size=10)
    return fig


def _two_star_spectra():
    return _spectra_stack(
        ["Spectrum 1", "Spectrum 2"], [0, 6], [24, 38, 52, 66, 78], [50, 28], H=60, arrow_y=10, label_y=4
    )


def _three_galaxy_spectra():
    return _spectra_stack(
        ["Galaxy 1", "Galaxy 2", "Galaxy 3"], [3, 9, 16], [16, 28, 40, 52, 64], [62, 42, 22],
        H=82, arrow_y=9, label_y=4,
    )


def _hr_paths():
    fig, ax = new_figure(5.0, 4.3)
    ax.add_patch(Polygon([(0.1, 0.97), (0.9, 0.17), (0.9, 0.03), (0.1, 0.83)], closed=True,
                         fc="0.9", ec="black", lw=1.0))
    ax.text(0.52, 0.07, "Main sequence", fontsize=10, ha="left")
    path1 = [(0.5, 0.5), (0.74, 0.6), (0.9, 0.84), (0.5, 0.9), (0.22, 0.6), (0.1, 0.08)]
    path2 = [(0.36, 0.64), (0.62, 0.74), (0.88, 0.93)]  # the more massive star starts higher on the main sequence
    for path in (path1, path2):
        xs, ys = zip(*path)
        ax.plot(xs, ys, color="black", lw=1.6)
        arrow(ax, path[-2], path[-1], lw=1.4)
    ax.text(0.26, 0.25, "1 solar mass", fontsize=10, ha="left")
    ax.text(0.6, 0.965, "> 3 solar masses", fontsize=10, ha="left")
    qual(ax, "Surface temperature (hotter to the left)", "Luminosity (brighter upwards)", (0, 1.0), (0, 1.0))
    return fig


# ---------------------------------------------------------------------------
# Registrations: one per prompt (a shared builder may serve two prompts)
# ---------------------------------------------------------------------------

figure(
    "prompt-phy-11-fundamentals-of-mechanics-2-2-n0",
    "phy-fig-11-fundamentals-of-mechanics-2-2-n0.png",
    alt="Velocity-time graph with a horizontal line at a constant positive velocity from 0 to 4 s, then a straight line sloping upward from 4 s to 8 s.",
)(_velocity_time)

figure(
    "prompt-phy-11-waves-1-3-n0-n1",
    "phy-fig-11-waves-1-3-n0-n1.png",
    alt="Two diagrams: a sine-shaped wave on a rope about a dashed rest line, labelled (a) Wave on a rope, and a row of particle dots in a tube, labelled (b) Sound wave in a tube.",
)(_rope_and_tube)

figure(
    "prompt-phy-11-waves-1-5-n0",
    "phy-fig-11-waves-1-5-n0.png",
    alt="Displacement-time graph of one particle: a smooth repeating curve that rises above and falls below a dashed rest line, with no numerical scale.",
)(_displacement_time)

figure(
    "prompt-phy-11-waves-1-6-n0",
    "phy-fig-11-waves-1-6-n0.png",
    alt="Displacement-distance graph of a transverse wave on a rope: a smooth repeating curve about a dashed rest line, with the axes labelled distance and displacement.",
)(_transverse_snapshot)

figure(
    "prompt-phy-11-waves-1-6-n0-n1",
    "phy-fig-11-waves-1-6-n0-n1.png",
    alt="Displacement-distance graph of a sound wave in air: a smooth repeating curve, with the axes labelled distance and particle displacement.",
)(_longitudinal_snapshot)

figure(
    "prompt-phy-11-waves-2-7-n0",
    "phy-fig-11-waves-2-7-n0.png",
    alt="Electromagnetic spectrum drawn as a row of labelled regions from radio waves to gamma rays, with a frequency arrow beneath pointing from left to right.",
)(_em_spectrum_frequency)

figure(
    "prompt-phy-11-waves-2-7-n0-n1",
    "phy-fig-11-waves-2-7-n0-n1.png",
    alt="Electromagnetic spectrum drawn as a row of labelled regions including microwaves and X-rays, with a frequency arrow above pointing right and a plain wavelength scale line with tick marks below.",
)(_em_spectrum_both_arrows)

figure(
    "prompt-phy-11-waves-3-2-n0-n1",
    "phy-fig-11-waves-3-2-n0-n1.png",
    alt="Plane water wavefronts (parallel lines) with incident and refracted ray arrows crossing a horizontal boundary, deep water above and shallow water below, with a dashed normal at the boundary.",
)(_refraction_wavefronts)

figure(
    "prompt-phy-11-electricity-and-magnetism-2-14-n0-n1",
    "phy-fig-11-electricity-and-magnetism-2-14-n0-n1.png",
    alt="Circuit diagram of a cell, a closed switch, an ammeter (A), lamps L1, L2 and L3, and a voltmeter (V) connected across L2 and L3.",
)(_series_parallel_circuit)

figure(
    "prompt-phy-11-electricity-and-magnetism-3-2-n0-n1",
    "phy-fig-11-electricity-and-magnetism-3-2-n0-n1.png",
    alt="Student's field line diagram: a small circle for one current-carrying loop, surrounded by evenly spaced concentric circles, with no arrows on the lines.",
)(_student_field_loop)

figure(
    "prompt-phy-12-working-scientifically-5-1-n0",
    "phy-fig-12-working-scientifically-5-1-n0.png",
    alt="Graph of extension against load: a straight line through the origin that then curves upward, with markers at regular loads on a load axis in newtons.",
)(_spring_load)

figure(
    "prompt-phy-12-working-scientifically-5-2-n0",
    "phy-fig-12-working-scientifically-5-2-n0.png",
    alt="Graph of current against voltage with five plotted points: four lie close to a smooth rising curve and the third lies well below it.",
)(_lamp_one_repeat)

figure(
    "prompt-phy-12-working-scientifically-5-2-n0-n1",
    "phy-fig-12-working-scientifically-5-2-n0-n1.png",
    alt="Graph of current against voltage from 0 to 6 V: a smooth rising curve with pairs of repeated readings at each voltage, the pair at 6 V spread further apart than the others.",
)(_lamp_repeats)

figure(
    "prompt-phy-12-working-scientifically-5-6-n0-n1",
    "phy-fig-12-working-scientifically-5-6-n0-n1.png",
    alt="Graph of pendulum period against length: a smooth curve through five points, with the point at the longest length lying above the curve.",
)(_pendulum_period)

figure(
    "prompt-phy-12-advanced-mechanics-2-13-n0",
    "phy-fig-12-advanced-mechanics-2-13-n0.png",
    alt="Three stacked graphs of kinetic energy, gravitational potential energy and work done against gravity, each plotted against distance from the planet's centre.",
)(_escape_energy_graphs)

figure(
    "prompt-phy-12-advanced-mechanics-2-13-n0-n1",
    "phy-fig-12-advanced-mechanics-2-13-n0-n1.png",
    alt="Three stacked graphs of kinetic energy, gravitational potential energy and work done against gravity, each plotted against distance from the planet's centre.",
)(_escape_energy_graphs)

figure(
    "prompt-phy-12-nature-of-light-2-3-n0-n1",
    "phy-fig-12-nature-of-light-2-3-n0-n1.png",
    alt="Theoretical intensity graph against position on a screen: a central bright peak, smaller peaks on each side, and points where the intensity falls to zero.",
)(_double_slit_intensity)

figure(
    "prompt-phy-practice-13",
    "phy-fig-practice-13.png",
    alt="Two parallel straight lines of stopping voltage against frequency, labelled Metal 1 and Metal 2, with the first meeting the frequency axis at f0.",
)(_stopping_voltage_frequency)

figure(
    "prompt-phy-12-matter-energy-and-the-cosmos-1-14-n0-n1",
    "phy-fig-12-matter-energy-and-the-cosmos-1-14-n0-n1.png",
    alt="Energy level diagram with three horizontal levels labelled ground, intermediate and high, and arrows between them: one upward arrow and two downward arrows, on an energy axis.",
)(_energy_levels_absorb_emit)

figure(
    "prompt-phy-12-matter-energy-and-the-cosmos-2-10-n0-n1",
    "phy-fig-12-matter-energy-and-the-cosmos-2-10-n0-n1.png",
    alt="Two decay curves of amount of radioisotope against time on the same axes, labelled A and B.",
)(_decay_curves)

figure(
    "prompt-phy-12-matter-energy-and-the-cosmos-3-6-n0",
    "phy-fig-12-matter-energy-and-the-cosmos-3-6-n0.png",
    alt="Schematic of a thermal fission reactor: a vessel with fuel rods, control rods, moderator and coolant inlet and outlet arrows, with the parts labelled.",
)(_fission_reactor)

figure(
    "prompt-phy-12-matter-energy-and-the-cosmos-3-15-n0",
    "phy-fig-12-matter-energy-and-the-cosmos-3-15-n0.png",
    alt="Graph of binding energy per nucleon against atomic number: a single smooth curve, with no numerical scale.",
)(_binding_energy_curve)

figure(
    "prompt-phy-12-matter-energy-and-the-cosmos-4-1-n0-n1",
    "phy-fig-12-matter-energy-and-the-cosmos-4-1-n0-n1.png",
    alt="Two stellar spectra as grey bands with black absorption lines, where the lines of Spectrum 2 sit at different positions along the wavelength axis from Spectrum 1.",
)(_two_star_spectra)

figure(
    "prompt-phy-12-matter-energy-and-the-cosmos-4-3-n0-n1",
    "phy-fig-12-matter-energy-and-the-cosmos-4-3-n0-n1.png",
    alt="Three galaxy spectra as grey bands with black absorption lines, stacked one above another, with the lines of each at different positions along the wavelength axis.",
)(_three_galaxy_spectra)

figure(
    "prompt-phy-12-matter-energy-and-the-cosmos-4-9-n0-n1",
    "phy-fig-12-matter-energy-and-the-cosmos-4-9-n0-n1.png",
    alt="H-R diagram with a shaded main sequence band and two evolutionary paths drawn with arrows, labelled 1 solar mass and > 3 solar masses.",
)(_hr_paths)
