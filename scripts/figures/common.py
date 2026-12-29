"""Shared drawing kit for the app-written, HSC-style figures.

Every figure is black line art on white, drawn with matplotlib and saved as a
greyscale PNG, so it reads the same in light and dark themes and on the printed
question sheet. Nothing here should use colour to carry meaning.

A course module (scripts/figures/courses/<course>.py) registers one function per
figure with the @figure decorator. build.py imports every module, renders each
figure to public/courseData/images/<file> and writes scripts/figures/manifest.json,
which scripts/attachFigures.mjs reads to set `scenarioImage` on the prompts.

    from common import figure, new_figure, xy_graph, ...

    @figure('prompt-chem-12-equilibrium-1-2-n0-n1', 'chem-equilibrium-1-2.png',
            alt='Concentration of hydrogen iodide against time, rising then levelling off')
    def _():
        fig, ax = new_figure()
        xy_graph(ax, xs, ys, xlabel='Time (min)', ylabel='[HI] (mol L⁻¹)')
        return fig
"""

from __future__ import annotations

import math
import os
from dataclasses import dataclass, field
from typing import Callable, Iterable, Sequence

import matplotlib

matplotlib.use("Agg")

import matplotlib.pyplot as plt  # noqa: E402
from matplotlib.patches import Circle, FancyArrowPatch, FancyBboxPatch, Polygon, Rectangle  # noqa: E402
from matplotlib.patches import Arc  # noqa: E402

REPO = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
IMAGE_DIR = os.path.join(REPO, "public", "courseData", "images")
DPI = 200
MAX_PX = 1300  # a figure wider than this is scaled down by build.py

plt.rcParams.update(
    {
        "font.family": ["Liberation Sans", "DejaVu Sans"],
        "font.size": 11,
        "axes.edgecolor": "black",
        "axes.linewidth": 1.1,
        "axes.labelcolor": "black",
        "axes.titlecolor": "black",
        "xtick.color": "black",
        "ytick.color": "black",
        "xtick.direction": "out",
        "ytick.direction": "out",
        "text.color": "black",
        "lines.color": "black",
        "patch.edgecolor": "black",
        "figure.facecolor": "white",
        "axes.facecolor": "white",
        "savefig.facecolor": "white",
        "mathtext.fontset": "custom",
        "mathtext.rm": "Liberation Sans",
        "mathtext.it": "Liberation Sans:italic",
        "mathtext.bf": "Liberation Sans:bold",
    }
)

HATCHES = ["", "///", "...", "xxx", "\\\\\\", "++"]  # greyscale-safe fills for bars


# ---------------------------------------------------------------------------
# Registry
# ---------------------------------------------------------------------------


@dataclass
class Spec:
    prompt_id: str
    file: str
    alt: str
    render: Callable[[], plt.Figure]
    module: str = ""


REGISTRY: list[Spec] = []


def figure(prompt_id: str, file: str, alt: str):
    """Register a figure for one prompt. The function returns a matplotlib Figure."""

    if not file.endswith(".png"):
        raise ValueError(f"{file}: figure files are PNGs")

    def wrap(fn: Callable[[], plt.Figure]):
        REGISTRY.append(Spec(prompt_id=prompt_id, file=file, alt=alt, render=fn, module=fn.__module__))
        return fn

    return wrap


def new_figure(width_in: float = 5.0, height_in: float = 3.3, ax_rect=None):
    """A figure with one axes. Pass ax_rect=(l, b, w, h) for a custom layout, or
    ax_rect=False for a blank canvas (no axes) to draw diagrams on."""
    fig = plt.figure(figsize=(width_in, height_in))
    if ax_rect is False:
        ax = fig.add_axes([0, 0, 1, 1])
        ax.set_axis_off()
        ax.set_xlim(0, width_in)
        ax.set_ylim(0, height_in)
        ax.set_aspect("equal")
        return fig, ax
    ax = fig.add_axes(ax_rect or [0.12, 0.16, 0.84, 0.8])
    return fig, ax


def blank_canvas(width: float = 100, height: float = 70, width_in: float = 5.0):
    """A diagram canvas in data units (0..width, 0..height), with equal aspect.
    Use it for particle, circuit, flow and energy diagrams."""
    height_in = width_in * height / width
    fig = plt.figure(figsize=(width_in, height_in))
    ax = fig.add_axes([0, 0, 1, 1])
    ax.set_axis_off()
    ax.set_xlim(0, width)
    ax.set_ylim(0, height)
    ax.set_aspect("equal")
    return fig, ax


# ---------------------------------------------------------------------------
# Graphs and charts
# ---------------------------------------------------------------------------


def xy_graph(
    ax,
    xs: Sequence[float],
    ys: Sequence[float],
    xlabel: str,
    ylabel: str,
    xlim=None,
    ylim=None,
    xticks=None,
    yticks=None,
    marker: str | None = None,
    style: str = "-",
    linestyle_label: str | None = None,
    grid: bool = False,
    smooth: bool = False,
):
    """A plotted line with labelled axes, arrow-free and greyscale. Set smooth=True
    for a fitted curve through the points (quadratic spline via numpy polyfit)."""
    if smooth:
        import numpy as np

        xs_arr, ys_arr = np.asarray(xs, float), np.asarray(ys, float)
        xx = np.linspace(xs_arr.min(), xs_arr.max(), 200)
        deg = min(3, len(xs_arr) - 1)
        yy = np.polyval(np.polyfit(xs_arr, ys_arr, deg), xx)
        ax.plot(xx, yy, "-", color="black", lw=1.6)
        ax.plot(xs, ys, "o" if marker is None else marker, color="black", ms=4.5, mfc="white", mec="black")
    else:
        ax.plot(xs, ys, style, color="black", lw=1.6, marker=marker, ms=4.5, mfc="white", mec="black")
    _finish_axes(ax, xlabel, ylabel, xlim, ylim, xticks, yticks, grid)
    return ax


def _finish_axes(ax, xlabel, ylabel, xlim=None, ylim=None, xticks=None, yticks=None, grid=False):
    ax.spines["top"].set_visible(False)
    ax.spines["right"].set_visible(False)
    if xlim:
        ax.set_xlim(*xlim)
    if ylim:
        ax.set_ylim(*ylim)
    if xticks is not None:
        ax.set_xticks(xticks)
    if yticks is not None:
        ax.set_yticks(yticks)
    ax.set_xlabel(xlabel, labelpad=6)
    ax.set_ylabel(ylabel, labelpad=6)
    if grid:
        ax.grid(True, color="0.8", lw=0.6)
        ax.set_axisbelow(True)


def bar_chart(
    ax,
    labels: Sequence[str],
    values: Sequence[float],
    ylabel: str,
    xlabel: str = "",
    ylim=None,
    yticks=None,
    value_labels: bool = True,
    fmt: str = "{:g}",
    horizontal: bool = False,
    hatch: bool = False,
    grid: bool = False,
):
    """A column chart with black outlines. Set hatch=True to tell series apart
    without colour (for one series, each bar takes its own hatch)."""
    xs = list(range(len(values)))
    fills = [HATCHES[i % len(HATCHES)] if hatch else "" for i in xs]
    if horizontal:
        bars = ax.barh(xs, values, color="white", edgecolor="black", lw=1.1, height=0.62)
        ax.set_yticks(xs)
        ax.set_yticklabels(labels)
        ax.invert_yaxis()
    else:
        bars = ax.bar(xs, values, color="0.92" if hatch else "white", edgecolor="black", lw=1.1, width=0.62)
        ax.set_xticks(xs)
        ax.set_xticklabels(labels)
    for bar, h in zip(bars, fills):
        if h:
            bar.set_hatch(h)
    if value_labels:
        for i, v in enumerate(values):
            if horizontal:
                ax.text(v, i, " " + fmt.format(v), va="center", ha="left", fontsize=10)
            else:
                ax.text(i, v, fmt.format(v), ha="center", va="bottom", fontsize=10)
    _finish_axes(ax, xlabel, ylabel, None, ylim, None, yticks, grid)
    if horizontal:
        ax.set_xlabel(ylabel)
        ax.set_ylabel(xlabel)
    return ax


def spectrum(ax, peaks: Sequence[tuple[float, float]], xlabel: str, ylabel: str, xlim, ylim=(0, 100), inverted=False, labels=None):
    """Stick spectrum (NMR, IR, mass). peaks = [(x, height), ...]. Set inverted=True
    for NMR and IR, where the x axis runs high to low. labels: optional text per peak."""
    for i, (x, h) in enumerate(peaks):
        ax.plot([x, x], [0, h], color="black", lw=1.3)
        if labels and i < len(labels) and labels[i]:
            ax.text(x, h + 2, labels[i], ha="center", va="bottom", fontsize=10)
    _finish_axes(ax, xlabel, ylabel, xlim, ylim)
    if inverted:
        lo, hi = xlim
        ax.set_xlim(hi, lo)
    return ax


def pie_chart(ax, labels, values, hatch=True):
    """A pie with greyscale hatch fills. Use only where the question asks for a pie."""
    total = float(sum(values))
    start = 90
    for i, (lab, v) in enumerate(zip(labels, values)):
        ang = 360 * v / total
        wedge = matplotlib.patches.Wedge((0, 0), 1, start - ang, start, facecolor="white", edgecolor="black", lw=1.1)
        if hatch:
            wedge.set_hatch(HATCHES[i % len(HATCHES)])
        ax.add_patch(wedge)
        mid = math.radians(start - ang / 2)
        ax.text(0.62 * math.cos(mid), 0.62 * math.sin(mid), f"{lab}\n{v:g}%" if total == 100 else f"{lab}\n{v:g}", ha="center", va="center", fontsize=10,
                bbox=dict(fc="white", ec="none", pad=1))
        start -= ang
    ax.set_xlim(-1.25, 1.25)
    ax.set_ylim(-1.25, 1.25)
    ax.set_aspect("equal")
    ax.set_axis_off()
    return ax


def population_pyramid(ax, age_labels, left_values, right_values, left_name="Male", right_name="Female", xlabel="Percentage of population (%)"):
    """Back-to-back horizontal bars, age groups bottom to top. left_values are
    drawn to the left of the axis (negative)."""
    import numpy as np

    y = np.arange(len(age_labels))
    ax.barh(y, [-v for v in left_values], color="white", edgecolor="black", lw=1.1, height=0.8, hatch="///")
    ax.barh(y, right_values, color="0.92", edgecolor="black", lw=1.1, height=0.8)
    lim = max(max(left_values), max(right_values)) * 1.15
    ax.set_xlim(-lim, lim)
    ax.set_yticks(y)
    ax.set_yticklabels(age_labels)
    ax.set_xticks([t for t in ax.get_xticks() if abs(t) <= lim])
    ax.set_xticklabels([f"{abs(t):g}" for t in ax.get_xticks()])
    ax.axvline(0, color="black", lw=1)
    ax.text(-lim * 0.6, len(age_labels) - 0.4, left_name, ha="center", fontsize=11)
    ax.text(lim * 0.6, len(age_labels) - 0.4, right_name, ha="center", fontsize=11)
    _finish_axes(ax, xlabel, "Age group (years)")
    return ax


def climate_graph(ax_bar, ax_line, months, rain_mm, temp_c):
    """Walter-style climate graph: monthly rainfall bars on the left axis, a
    temperature line on a right axis. ax_bar and ax_line share the x positions."""
    xs = list(range(len(months)))
    ax_bar.bar(xs, rain_mm, color="0.92", edgecolor="black", lw=1.0, width=0.7)
    ax_bar.set_xticks(xs)
    ax_bar.set_xticklabels(months)
    ax_bar.set_ylabel("Rainfall (mm)")
    ax_bar.spines["top"].set_visible(False)
    ax_line.plot(xs, temp_c, "-o", color="black", lw=1.6, ms=4.5, mfc="white", mec="black")
    ax_line.set_ylabel("Mean temperature (°C)")
    ax_line.yaxis.set_label_position("right")
    ax_line.yaxis.tick_right()
    ax_line.spines["top"].set_visible(False)
    ax_line.spines["left"].set_visible(False)
    ax_line.set_xticks([])
    ax_line.patch.set_alpha(0)
    return ax_bar, ax_line


def supply_demand(ax, supply: tuple, demand: tuple, p_label="Price", q_label="Quantity", labels=("S", "D")):
    """Supply and demand curves as straight lines. supply/demand are ((x1, y1), (x2, y2))."""
    (sx1, sy1), (sx2, sy2) = supply
    (dx1, dy1), (dx2, dy2) = demand
    ax.plot([sx1, sx2], [sy1, sy2], color="black", lw=1.6)
    ax.plot([dx1, dx2], [dy1, dy2], color="black", lw=1.6)
    ax.text(sx2, sy2, " " + labels[0], va="center", fontsize=12)
    ax.text(dx2, dy2, " " + labels[1], va="center", fontsize=12)
    ax.set_xlim(0, max(sx2, dx2) * 1.1)
    ax.set_ylim(0, max(sy2, dy2) * 1.1)
    ax.set_xticks([])
    ax.set_yticks([])
    ax.set_xlabel(q_label)
    ax.set_ylabel(p_label)
    ax.spines["top"].set_visible(False)
    ax.spines["right"].set_visible(False)
    return ax


# ---------------------------------------------------------------------------
# Diagrams on a blank canvas (data units; use blank_canvas)
# ---------------------------------------------------------------------------


def label(ax, x, y, text, size=11, ha="center", va="center", **kw):
    ax.text(x, y, text, fontsize=size, ha=ha, va=va, **kw)


def line(ax, pts, lw=1.4, dashed=False, **kw):
    xs, ys = zip(*pts)
    ax.plot(xs, ys, color="black", lw=lw, ls="--" if dashed else "-", solid_capstyle="round", **kw)


def arrow(ax, p0, p1, lw=1.3, head=9, style="-|>", dashed=False, double=False, **kw):
    arr = FancyArrowPatch(
        p0, p1, arrowstyle=("<|-|>" if double else style) + f",head_length={head/20},head_width={head/40}",
        color="black", lw=lw, linestyle="--" if dashed else "-", mutation_scale=10, shrinkA=0, shrinkB=0, **kw,
    )
    ax.add_patch(arr)
    return arr


def box(ax, x, y, w, h, text="", size=10.5, rounded=False, fill="white", lw=1.2, hatch=None):
    if rounded:
        patch = FancyBboxPatch((x, y), w, h, boxstyle="round,pad=0.4,rounding_size=2.5", fc=fill, ec="black", lw=lw)
    else:
        patch = Rectangle((x, y), w, h, fc=fill, ec="black", lw=lw)
    if hatch:
        patch.set_hatch(hatch)
    ax.add_patch(patch)
    if text:
        ax.text(x + w / 2, y + h / 2, text, ha="center", va="center", fontsize=size, wrap=True)
    return patch


def circle_particle(ax, x, y, r=1.6, fill="white", lw=1.1):
    ax.add_patch(Circle((x, y), r, fc=fill, ec="black", lw=lw))


def energy_profile(ax, x0, x1, e_reactant, e_product, e_peak, n=300):
    """A reaction energy profile in data units: the curve rises from the reactant
    level to the activation peak at the midpoint, then falls (or rises) to the
    product level. Dashed guide lines mark both levels. Labels are left to the caller."""
    import numpy as np

    def s(u):
        return (1 - np.cos(np.pi * u)) / 2

    t = np.linspace(0, 1, n)
    ys = np.where(
        t <= 0.5,
        e_reactant + (e_peak - e_reactant) * s(np.clip(t / 0.5, 0, 1)),
        e_peak + (e_product - e_peak) * s(np.clip((t - 0.5) / 0.5, 0, 1)),
    )
    xs = x0 + (x1 - x0) * t
    ax.plot(xs, ys, color="black", lw=1.8)
    ax.plot([x0, x0 + 0.15 * (x1 - x0)], [e_reactant] * 2, color="black", lw=1.0, ls="--")
    ax.plot([x1 - 0.15 * (x1 - x0), x1], [e_product] * 2, color="black", lw=1.0, ls="--")
    return ax


def draw_cell(ax, x, y, horizontal=True, length=7):
    """A battery symbol: long line (+), short line (-). Centred on (x, y)."""
    if horizontal:
        ax.plot([x - 0.9, x - 0.9], [y - 2.2, y + 2.2], color="black", lw=2.6)
        ax.plot([x + 0.9, x + 0.9], [y - 1.2, y + 1.2], color="black", lw=1.0)
    else:
        ax.plot([x - 2.2, x + 2.2], [y - 0.9, y - 0.9], color="black", lw=2.6)
        ax.plot([x - 1.2, x + 1.2], [y + 0.9, y + 0.9], color="black", lw=1.0)


def draw_resistor(ax, x, y, horizontal=True, w=6, h=2.2):
    if horizontal:
        ax.add_patch(Rectangle((x - w / 2, y - h / 2), w, h, fc="white", ec="black", lw=1.2))
    else:
        ax.add_patch(Rectangle((x - h / 2, y - w / 2), h, w, fc="white", ec="black", lw=1.2))


def draw_meter(ax, x, y, letter, r=2.4):
    ax.add_patch(Circle((x, y), r, fc="white", ec="black", lw=1.2))
    ax.text(x, y, letter, ha="center", va="center", fontsize=11, fontweight="bold")


def draw_lamp(ax, x, y, r=2.4):
    ax.add_patch(Circle((x, y), r, fc="white", ec="black", lw=1.2))
    d = r * 0.7
    ax.plot([x - d, x + d], [y - d, y + d], color="black", lw=1.0)
    ax.plot([x - d, x + d], [y + d, y - d], color="black", lw=1.0)


def draw_switch(ax, x, y, open_=True, horizontal=True, span=3.0):
    if horizontal:
        ax.plot([x - span / 2, x - 0.6], [y, y], color="black", lw=1.2)
        ax.plot([x + 0.6, x + span / 2], [y, y], color="black", lw=1.2)
        ax.plot([x - 0.6, x + 0.6], [y, y + (1.6 if open_ else 0)], color="black", lw=1.2)
    else:
        ax.plot([x, x], [y - span / 2, y - 0.6], color="black", lw=1.2)
        ax.plot([x, x], [y + 0.6, y + span / 2], color="black", lw=1.2)
        ax.plot([x, x + (1.6 if open_ else 0)], [y - 0.6, y + 0.6], color="black", lw=1.2)


def wire(ax, pts):
    line(ax, pts, lw=1.2)


def finish(fig):
    """Tidy a canvas figure for saving (no stray margins)."""
    return fig


# ---------------------------------------------------------------------------
# Small utilities for module authors
# ---------------------------------------------------------------------------


def degrees(theta):
    return math.degrees(theta)


def frange(start, stop, step):
    out, v = [], start
    while v <= stop + 1e-9:
        out.append(round(v, 10))
        v += step
    return out
