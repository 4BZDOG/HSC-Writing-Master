"""Figures for Geography (app-written questions). Drawn: prompt-geo-3, -4, -163, -166, -173, -174, -200, -226.

Skipped (no figure needed):
prompt-geo-22 (data table; the text gives every value and tables are not drawn)
prompt-geo-62 (describes how to draft a map; no visual is read)
prompt-geo-63 (format choice; no visual is read)
prompt-geo-65 (refers to Table 3 but the scenario does not give its contents; a figure would invent data)
prompt-geo-83 (Table 5 values are given in the text)
prompt-geo-96 (Table 8 values are given in the text)
prompt-geo-99 (Table 8 median ages are given in the text)
prompt-geo-152 (the lake's dimensions are given in the question; the calculation needs no map reading)
prompt-geo-156 (highest and lowest heights are given in the text)
prompt-geo-159 (no scenario; conceptual)
prompt-geo-160 (construct: the student draws the cross-section)
prompt-geo-162 (no scenario; calculation from given scales)
prompt-geo-170 (dwelling count and area are given in the text)
prompt-geo-172 (construct: the student builds the key; all values are in the text)
prompt-geo-176 (values for all six suburbs are in the text; a map would need an invented layout beyond the NW and SE endpoints)
prompt-geo-190 (diameters and count are given in the text)
prompt-geo-210 (conceptual comparison; no values given)
prompt-geo-211 (conceptual evaluation; the four options are described in the text)
prompt-geo-218 (scale from two given lengths; no map reading)
prompt-geo-219 (conceptual assessment; no values given)
prompt-geo-224 (construct: the student draws the precis map)
prompt-geo-225 (the scenario lists the features; a drawn image would invent a layout and sizes)
prompt-geo-228 (bearings and distances are in the table in the text)
prompt-geo-230 (construct: the student draws the transect; the sample values are in the text)
prompt-geo-232 (the scenario states the pattern and association, so a figure would give the answer)
prompt-geo-233 (the scenario orders only one flow and one density; drawing both panels would invent data)
prompt-geo-234 (the scenario gives no content for the three images)
prompt-geo-311 (construct: the student builds the choropleth map)
prompt-geo-312 (counts are in the text; conceptual question)
"""

from __future__ import annotations

import numpy as np
import matplotlib.pyplot as plt
from matplotlib.patches import Ellipse, Polygon, Rectangle

from common import blank_canvas, figure, label, new_figure, xy_graph


# ---------------------------------------------------------------------------
# prompt-geo-3: temperature record, no values given (described trend only)
# ---------------------------------------------------------------------------


@figure(
    "prompt-geo-3",
    "geo-fig-3.png",
    alt="Line graph of annual mean temperature against year over 70 years, with the yearly values rising gradually overall, varying around that rise, and a few points standing well above the rest. Neither axis has numbers.",
)
def _():
    fig, ax = new_figure(5.0, 3.2)
    rng = np.random.default_rng(3)
    yrs = np.arange(70)
    trend = 13.0 + 0.018 * yrs
    temps = trend + rng.normal(0, 0.16, 70)
    for i, bump in ((12, 0.8), (38, 0.7), (63, 0.9)):
        temps[i] = trend[i] + bump
    xy_graph(
        ax, yrs, temps, "Year (70 years of record)", "Annual mean temperature (°C)",
        xlim=(-1, 70), ylim=(12.4, 15.2), xticks=[], yticks=[], marker="o",
    )
    return fig


# ---------------------------------------------------------------------------
# prompt-geo-4: temperature and CO2, values from the scenario table
# ---------------------------------------------------------------------------


@figure(
    "prompt-geo-4",
    "geo-fig-4.png",
    alt="Graph of annual mean temperature (solid line with circles, left axis) and carbon dioxide concentration (dashed line with squares, right axis) plotted against year from 1975 to 2024, with a key identifying each line.",
)
def _():
    fig, ax = new_figure(5.4, 3.5, ax_rect=[0.14, 0.17, 0.70, 0.78])
    yrs = [1975, 1990, 2005, 2020, 2024]
    temp = [13.6, 13.9, 14.3, 14.6, 14.8]
    co2 = [331, 354, 380, 414, 424]
    l1, = ax.plot(yrs, temp, "-o", color="black", lw=1.6, ms=5, mfc="white", mec="black")
    ax.set_xlim(1970, 2030)
    ax.set_xticks([1975, 1985, 1995, 2005, 2015, 2024])
    ax.set_ylim(13.0, 15.0)
    ax.set_yticks(np.arange(13.0, 15.01, 0.5))
    ax.set_xlabel("Year")
    ax.set_ylabel("Annual mean temperature (°C)")
    ax.spines["top"].set_visible(False)

    ax2 = ax.twinx()
    l2, = ax2.plot(yrs, co2, "--s", color="0.2", lw=1.6, ms=5, mfc="white", mec="black")
    ax2.set_ylim(320, 440)
    ax2.set_yticks(range(320, 441, 20))
    ax2.set_ylabel("Carbon dioxide (ppm)")
    ax2.spines["top"].set_visible(False)
    ax2.spines["left"].set_visible(False)

    ax.legend(
        [l1, l2],
        ["Annual mean temperature (left axis)", "Carbon dioxide (right axis)"],
        loc="upper left", frameon=False, fontsize=10,
    )
    return fig


# ---------------------------------------------------------------------------
# prompt-geo-163: cross-section of a valley, drawn with exaggerated relief
# ---------------------------------------------------------------------------


@figure(
    "prompt-geo-163",
    "geo-fig-163.png",
    alt="Cross-section of a valley with a narrow floor at the base and valley sides rising to a ridge top on each side; the distance and elevation axes are labelled but have no numbers.",
)
def _():
    fig, ax = blank_canvas(112, 72, width_in=5.0)
    base = 10
    profile = [(0, 34), (12, 40), (24, 48), (38, 36), (46, 24), (50, 18), (54, 18), (62, 27), (74, 38), (88, 46), (100, 36)]
    pts = [(x + 8, y + base) for x, y in profile]
    ax.add_patch(Polygon([(8, base)] + pts + [(108, base)], closed=True, fc="0.92", ec="black", lw=1.4))
    ax.plot([8, 108], [base, base], color="black", lw=1.2)
    label(ax, 58, 3, "Distance across valley", size=10)
    ax.text(3.5, base + 28, "Elevation", rotation=90, ha="center", va="center", fontsize=10)
    return fig


# ---------------------------------------------------------------------------
# prompt-geo-166: topographic map extract with contours, river and points A and B
# ---------------------------------------------------------------------------

_C = (1.0, 9.0)  # centre of a depression in the north-west
_S = 1.6  # width of the depression
_D = 80.0  # depth of the depression


def _elev(x, y):
    base = 210 + 10 * (x + y)
    hill = 25 * np.exp(-((x - 9) ** 2 + (y - 9) ** 2) / 5.0)
    dip = _D * np.exp(-((x - _C[0]) ** 2 + (y - _C[1]) ** 2) / (2 * _S**2))
    return base + hill - dip


def _solve_on_ray(target):
    """Distance along the south-east ray from the depression where elevation equals target."""
    u = np.array([1.0, -1.0]) / np.sqrt(2)
    lo, hi = 0.0, 8.0
    for _ in range(60):
        mid = (lo + hi) / 2
        p = np.array(_C) + mid * u
        val = _elev(p[0], p[1])
        # elevation falls towards the centre, so rising from the centre means moving outwards
        if val > target:
            hi = mid
        else:
            lo = mid
    return np.array(_C) + ((lo + hi) / 2) * u


@figure(
    "prompt-geo-166",
    "geo-fig-166.png",
    alt="Topographic map extract with contour lines at 20 metre intervals, labelled with their heights, a thick river line, a north arrow, and points A and B marked on contour lines.",
)
def _():
    fig = plt.figure(figsize=(5.0, 5.0))
    ax = fig.add_axes([0.02, 0.02, 0.96, 0.96])
    ax.set_axis_off()
    ax.set_xlim(-0.4, 12.2)
    ax.set_ylim(-0.4, 10.5)
    ax.set_aspect("equal")

    g = np.linspace(0, 10, 300)
    X, Y = np.meshgrid(g, g)
    Z = _elev(X, Y)
    levels = np.arange(220, 441, 20)
    cs = ax.contour(X, Y, Z, levels=levels, colors="black", linewidths=0.9)
    # the 240 m label is moved to the lower side of its ring so it does not collide with point B
    ax.clabel(cs, levels=[240.0], manual=[(0.46, 7.6)], inline=True, fontsize=9, fmt="%d", inline_spacing=4)
    ax.clabel(cs, levels=[lv for lv in levels if lv != 240], inline=True, fontsize=9, fmt="%d", inline_spacing=4)
    ax.add_patch(Rectangle((0, 0), 10, 10, fc="none", ec="black", lw=1.0))

    # River: starts near the 400 m contour in the north-east and follows the steepest descent
    lo, hi = 5.0, 10.0  # elevation rises towards the north-east along the diagonal
    for _ in range(60):
        mid = (lo + hi) / 2
        if _elev(mid, mid) < 400:
            lo = mid
        else:
            hi = mid
    p = np.array([(lo + hi) / 2, (lo + hi) / 2])
    path = [p.copy()]
    for _ in range(2000):
        eps = 1e-4
        gx = (_elev(p[0] + eps, p[1]) - _elev(p[0] - eps, p[1])) / (2 * eps)
        gy = (_elev(p[0], p[1] + eps) - _elev(p[0], p[1] - eps)) / (2 * eps)
        grad = np.array([gx, gy])
        n = np.linalg.norm(grad)
        if n < 1e-9:
            break
        p = p - 0.05 * grad / n
        if p[0] <= 0 or p[1] <= 0 or p[0] >= 10 or p[1] >= 10:
            path.append(np.clip(p, 0, 10))
            break
        path.append(p.copy())
    path = np.array(path)
    ax.plot(path[:, 0], path[:, 1], color="black", lw=2.6, solid_capstyle="round")

    # Points A (on the 300 m contour) and B (on the 240 m contour), on the same slope
    A = _solve_on_ray(300.0)
    B = _solve_on_ray(240.0)
    for pt, letter, dx, dy in ((A, "A", 0.22, 0.12), (B, "B", -0.55, 0.12)):
        ax.plot(pt[0], pt[1], "o", color="black", ms=4.5, mfc="white", mec="black", mew=1.2, zorder=5)
        ax.text(pt[0] + dx, pt[1] + dy, letter, fontsize=12, fontweight="bold", ha="center", va="center", zorder=6,
                bbox=dict(fc="white", ec="none", pad=0.5))

    # North arrow (outside the map frame)
    ax.annotate("", xy=(11.6, 9.6), xytext=(11.6, 7.4), arrowprops=dict(arrowstyle="-|>", color="black", lw=1.4, mutation_scale=14))
    ax.text(11.6, 10.1, "N", ha="center", va="center", fontsize=12, fontweight="bold")
    return fig


# ---------------------------------------------------------------------------
# prompt-geo-173: choropleth map of six zones, shading only (no values)
# ---------------------------------------------------------------------------

# Map units: 1 unit^2 = 0.0125 km^2, so each large rural zone (3200 units) is about 40 km^2
# and each small inner-urban zone (160 units) is about 2 km^2, as the scenario gives.
_ZONES_173 = [
    # (polygon, grey fill)
    ([(0, 0), (40, 0), (40, 80), (0, 80)], 0.93),  # large rural, west
    ([(40, 0), (100, 0), (100, 160 / 3), (40, 160 / 3)], 0.93),  # large rural, south-east
    ([(40, 160 / 3), (56, 160 / 3), (56, 160 / 3 + 10), (40, 160 / 3 + 10)], 0.3),  # small inner-urban
    ([(56, 160 / 3), (72, 160 / 3), (72, 160 / 3 + 10), (56, 160 / 3 + 10)], 0.3),  # small inner-urban
    ([(40, 160 / 3 + 10), (72, 160 / 3 + 10), (72, 80), (40, 80)], 0.55),  # intermediate
    ([(72, 160 / 3), (100, 160 / 3), (100, 80), (72, 80)], 0.75),  # intermediate
]


@figure(
    "prompt-geo-173",
    "geo-fig-173.png",
    alt="Choropleth map of six zones shaded in grey tones, with two small central zones shaded darkest and two large outer zones shaded lightest, and a shading key running from lower to higher density.",
)
def _():
    fig, ax = blank_canvas(100, 104, width_in=5.0)
    for poly, shade in _ZONES_173:
        ax.add_patch(Polygon(poly, closed=True, fc=str(shade), ec="black", lw=1.2))
    # shading key, above the map
    label(ax, 0, 99, "Dwelling density", size=10, ha="left")
    shades = [0.93, 0.75, 0.55, 0.3]
    x0 = 30
    for i, s in enumerate(shades):
        ax.add_patch(Rectangle((x0 + i * 12, 89), 12, 6, fc=str(s), ec="black", lw=1.0))
    label(ax, x0, 85.5, "Lower", size=10, ha="left")
    label(ax, x0 + 4 * 12, 85.5, "Higher", size=10, ha="right")
    return fig


# ---------------------------------------------------------------------------
# prompt-geo-174: synoptic chart, isobars at 4 hPa and a cold front
# ---------------------------------------------------------------------------

_COAST_174 = [(30, 80), (40, 64), (48, 50), (56, 36), (64, 20), (72, 0)]
_FRONT_174 = [(52, 78), (58, 62), (64, 46), (69, 30), (73, 12), (74, 4)]


def _pressure_174(x, y):
    # gentle gradient: about 1024 hPa over the west of the map, and 1017.6 hPa at the low's longitude
    base = 1024 - 0.1 * (x - 20)
    # depth chosen so the centre of the low is 996 hPa (base 1017.6 at x = 84)
    low = 21.6 * np.exp(-((x - 84) ** 2 + (y - 22) ** 2) / (2 * 16.0**2))
    return base - low


@figure(
    "prompt-geo-174",
    "geo-fig-174.png",
    alt="Synoptic chart of isobars at 4 hPa intervals, with a low-pressure centre marked L off a coast to the south-east, a cold front drawn with triangles, the sea shaded and the land to the north-west unshaded.",
)
def _():
    fig, ax = blank_canvas(100, 80, width_in=5.0)
    sea = Polygon(_COAST_174 + [(100, 0), (100, 80)], closed=True, fc="0.9", ec="none")
    ax.add_patch(sea)
    xs = np.linspace(0, 100, 300)
    ys = np.linspace(0, 80, 240)
    X, Y = np.meshgrid(xs, ys)
    Z = _pressure_174(X, Y)
    levels = np.arange(1000, 1029, 4)
    cs = ax.contour(X, Y, Z, levels=levels, colors="black", linewidths=1.2)
    # the 1012 label is placed on its ring away from the coast, which it would otherwise cross
    ax.clabel(cs, levels=[1012.0], manual=[(56.1, 22.5)], inline=True, fontsize=9, fmt="%d", inline_spacing=4)
    ax.clabel(cs, levels=[lv for lv in levels if lv != 1012], inline=True, fontsize=9, fmt="%d", inline_spacing=4)
    ax.plot([p[0] for p in _COAST_174], [p[1] for p in _COAST_174], color="black", lw=1.6)

    # cold front: a line with triangles on the side it moves towards (east)
    fx = np.array(_FRONT_174, float)
    ax.plot(fx[:, 0], fx[:, 1], color="black", lw=1.8)
    for (x1, y1), (x2, y2) in zip(fx[:-1], fx[1:]):
        for t in (0.3, 0.75):
            mx, my = x1 + (x2 - x1) * t, y1 + (y2 - y1) * t
            d = np.array([x2 - x1, y2 - y1])
            d = d / np.linalg.norm(d)
            nrm = np.array([d[1], -d[0]])
            if nrm[0] < 0:
                nrm = -nrm
            tri = [(mx - 1.6 * d[0], my - 1.6 * d[1]), (mx + 1.6 * d[0], my + 1.6 * d[1]), (mx + 2.8 * nrm[0], my + 2.8 * nrm[1])]
            ax.add_patch(Polygon(tri, closed=True, fc="black", ec="black", lw=0.5))

    ax.text(84, 22, "L\n996 hPa", ha="center", va="center", fontsize=11, fontweight="bold",
            bbox=dict(fc="white", ec="none", pad=1.0), zorder=6)
    ax.text(9, 40, "LAND", ha="center", va="center", fontsize=10)
    ax.text(80, 72, "SEA", ha="center", va="center", fontsize=10)
    ax.annotate("", xy=(96, 74), xytext=(96, 66), arrowprops=dict(arrowstyle="-|>", color="black", lw=1.4, mutation_scale=14))
    ax.text(96, 77.5, "N", ha="center", va="center", fontsize=11, fontweight="bold")
    return fig


# ---------------------------------------------------------------------------
# prompt-geo-200: scatter graph, band sloping down, a few points outside it
# ---------------------------------------------------------------------------


@figure(
    "prompt-geo-200",
    "geo-fig-200.png",
    alt="Scatter graph of litter items per quadrat against distance from the car park, from 0 to 600 metres, with points forming a band that slopes downwards from the top left to the bottom right and a few points lying outside the band.",
)
def _():
    fig, ax = new_figure(5.0, 3.6, ax_rect=[0.13, 0.17, 0.83, 0.79])
    rng = np.random.default_rng(11)
    n = 70
    x = rng.uniform(0, 600, n)
    y = 27.0 - 0.038 * x + rng.normal(0, 1.9, n)
    out = rng.choice(n, 5, replace=False)
    y[out] += rng.choice([-1, 1], 5) * rng.uniform(6.5, 9.0, 5)
    y = np.clip(y, 0.5, 29.5)
    ax.scatter(x, y, s=18, color="black", zorder=3)
    ax.set_xlim(0, 600)
    ax.set_ylim(0, 30)
    ax.set_xticks(range(0, 601, 100))
    ax.set_yticks(range(0, 31, 5))
    ax.spines["top"].set_visible(False)
    ax.spines["right"].set_visible(False)
    ax.set_xlabel("Distance from car park (m)", labelpad=6)
    ax.set_ylabel("Litter items per quadrat", labelpad=6)
    return fig


# ---------------------------------------------------------------------------
# prompt-geo-226: two schematic images of a lake, earlier and later
# ---------------------------------------------------------------------------


@figure(
    "prompt-geo-226",
    "geo-fig-226.png",
    alt="Two schematic satellite-style images of a shallow lake side by side, labelled Earlier and Later, each showing shaded water, with a hatched band in the later image and a north arrow beside it.",
)
def _():
    fig, ax = blank_canvas(100, 56, width_in=5.0)
    cy, a, b = 26, 20, 16

    # earlier image: water over the whole basin
    cx = 25
    ax.add_patch(Ellipse((cx, cy), 2 * a, 2 * b, fc="0.85", ec="black", lw=1.3))
    label(ax, cx, 48, "Earlier", size=11)

    # later image: water edge drawn back from the north shore, wetland on part of the exposed bed
    cx = 75
    edge = cy + b - 8  # new water edge
    clip_water = Rectangle((cx - a - 1, cy - b - 1), 2 * a + 2, (edge - (cy - b - 1)), transform=ax.transData)
    water = Ellipse((cx, cy), 2 * a, 2 * b, fc="0.85", ec="none")
    ax.add_patch(water)
    water.set_clip_path(clip_water)
    clip_basin = Ellipse((cx, cy), 2 * a, 2 * b, transform=ax.transData)
    wet = Rectangle((cx - a, edge), 2 * a, 4, fc="white", ec="none", hatch="///", lw=0)
    ax.add_patch(wet)
    wet.set_clip_path(clip_basin)
    ax.add_patch(Ellipse((cx, cy), 2 * a, 2 * b, fc="none", ec="black", lw=1.3))
    label(ax, cx, 48, "Later", size=11)

    ax.annotate("", xy=(97, 15), xytext=(97, 6), arrowprops=dict(arrowstyle="-|>", color="black", lw=1.4, mutation_scale=12))
    ax.text(97, 17.5, "N", ha="center", va="center", fontsize=11, fontweight="bold")
    label(ax, 50, 2, "Schematic, not to scale", size=9)
    return fig
