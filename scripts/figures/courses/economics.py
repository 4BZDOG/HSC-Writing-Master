"""Figures for Economics (app-written questions). Data: public/courseData/HSCEconomics.json.

File names are eco-fig-<rest>.png, where <rest> is the prompt id with its prefix removed.
The course's ids use two prefixes, "prompt-eco-" and "prompt-ec-". Both are stripped, so
prompt-eco-11-markets-6-2-n0-n1 becomes eco-fig-11-markets-6-2-n0-n1.png and
prompt-ec-88 becomes eco-fig-88.png.

Drawn (10):
  prompt-eco-11-introduction-to-economics-4-3-n0  circular flow of income (closed economy)
  prompt-eco-11-financial-sector-3-6-n0-n1        loanable funds graph, two shifts
  prompt-eco-11-markets-4-2-n0                    supply and demand, equilibrium at $5.00 and 300
  prompt-eco-11-markets-6-2-n0-n1                 two supply curves, Good P and Good Q
  prompt-ec-34-n1                                 bar chart of employment and home ownership rates
  prompt-ec-37-n1                                 scatterplot of Gini and Year 12 completion, Regions A to F
  prompt-ec-43-n1                                 private and social demand for bus trips (not to scale)
  prompt-ec-62-n1                                 timeline of the fiscal policy lags (months)
  prompt-ec-88                                    negative externality graph, private and social supply (not to scale)
  prompt-ec-106                                   world wheat market, export subsidy shifts supply (not to scale)

Skipped (no figure needed):
  prompt-eco-11-markets-4-2-n0-n1: asks the student to construct the graph (STYLE rule 7).
  prompt-eco-11-markets-5-2-n0: both demand curves are fully described in the scenario (horizontal at $5, vertical at 200).
  prompt-ec-5-n1: all figures are in the text and no graph is referred to.
  prompt-ec-11-n1: all figures are in the text and no graph is referred to.
  prompt-ec-39-n1: all figures are in the text and no graph is referred to.
  prompt-ec-41-n1: all figures are in the text and no graph is referred to.
  prompt-ec-45-n1: all figures are in the text and no graph is referred to.
  prompt-ec-46-n1: the data is a table, which is text, not an image (STYLE rule 8). The scenario gives it only as prose.
  prompt-ec-47-n1: definitions; figures are in the text.
  prompt-ec-51-n1: all figures are in the text and no graph is referred to.
  prompt-ec-67-n1: all figures are in the text and no graph is referred to.
  prompt-ec-75-n1: all figures are in the text and no graph is referred to.
  prompt-ec-88-n1: a calculation from the equations in the text; no graph is referred to.
  prompt-ec-102-n1: a calculation from the equations in the text; no graph is referred to.
  prompt-ec-127-n1: the data is a table, which is text, not an image (STYLE rule 8). The scenario gives it only as prose.
"""

from __future__ import annotations

import numpy as np

from common import figure, new_figure, blank_canvas, label, line, arrow, box


def _spines(ax):
    ax.spines["top"].set_visible(False)
    ax.spines["right"].set_visible(False)


# ---------------------------------------------------------------------------
# prompt-eco-11-introduction-to-economics-4-3-n0: circular flow of income
# ---------------------------------------------------------------------------


@figure(
    "prompt-eco-11-introduction-to-economics-4-3-n0",
    "eco-fig-11-introduction-to-economics-4-3-n0.png",
    alt="Circular flow of income diagram with boxes for households, businesses, the financial sector and government, "
        "and arrows labelled with each flow and its $ billion amount.",
)
def _circular_flow():
    fig, ax = blank_canvas(120, 76, width_in=5.0)
    # Sector boxes: households left, businesses right, financial sector top, government bottom.
    box(ax, 2, 30, 24, 12, "Households", size=10.5)
    box(ax, 94, 30, 24, 12, "Businesses", size=10.5)
    box(ax, 48, 58, 24, 12, "Financial\nsector", size=10.5)
    box(ax, 48, 6, 24, 12, "Government", size=10.5)

    # Factor incomes, businesses to households: $500b.
    arrow(ax, (94, 38.5), (26, 38.5))
    label(ax, 60, 40.3, "Wages, rent, interest\nand profit: $500b", size=10, va="bottom")

    # Consumer spending, households to businesses: $380b.
    arrow(ax, (26, 33.5), (94, 33.5))
    label(ax, 60, 31.5, "Consumer spending on goods\nand services: $380b", size=10, va="top")

    # Saving, households to financial sector: $70b.
    line(ax, [(14, 42), (14, 64)])
    arrow(ax, (14, 64), (48, 64))
    label(ax, 16.5, 53, "Saving: $70b", size=10, ha="left")

    # Lending, financial sector to businesses: $70b.
    line(ax, [(72, 64), (106, 64)])
    arrow(ax, (106, 64), (106, 42))
    label(ax, 89, 66, "Lending for\ninvestment: $70b", size=10, va="bottom")

    # Taxes, households to government: $50b.
    line(ax, [(14, 30), (14, 12)])
    arrow(ax, (14, 12), (48, 12))
    label(ax, 16.5, 21, "Taxes: $50b", size=10, ha="left")

    # Government spending, government to businesses: $50b.
    line(ax, [(72, 12), (106, 12)])
    arrow(ax, (106, 12), (106, 30))
    label(ax, 92, 10.5, "Government spending on\ngoods and services: $50b", size=10, va="top")
    return fig


# ---------------------------------------------------------------------------
# prompt-eco-11-financial-sector-3-6-n0-n1: loanable funds, two shifts
# ---------------------------------------------------------------------------


@figure(
    "prompt-eco-11-financial-sector-3-6-n0-n1",
    "eco-fig-11-financial-sector-3-6-n0-n1.png",
    alt="Loanable funds graph with the real interest rate (%) on the vertical axis and the quantity of loanable funds "
        "($ billion) on the horizontal axis, showing demand curves D1 and D2 and supply curves S1 and S2, "
        "with the equilibria labelled E1 and E2.",
)
def _loanable_funds():
    fig, ax = new_figure(5.0, 3.6)
    q = np.linspace(100, 400, 50)
    qs = np.linspace(150, 400, 50)
    ax.plot(q, 10 - q / 60, color="black", lw=1.6)  # D1, initial demand
    ax.plot(q, 10 - (q + 40) / 60, color="black", lw=1.6)  # D2, demand shifted left
    ax.plot(qs, 5 + (qs - 300) / 50, color="black", lw=1.6)  # S1, initial supply
    ax.plot(qs, 5 + (qs - 370) / 50, color="black", lw=1.6)  # S2, supply shifted right
    ax.plot([300, 320], [5, 4], "o", color="black", ms=5)
    ax.annotate("D1", (400, 10 - 400 / 60), xytext=(4, 3), textcoords="offset points", fontsize=11)
    ax.annotate("D2", (400, 10 - 440 / 60), xytext=(4, -9), textcoords="offset points", fontsize=11)
    ax.annotate("S1", (400, 7.0), xytext=(4, 2), textcoords="offset points", fontsize=11)
    ax.annotate("S2", (400, 5.6), xytext=(4, -4), textcoords="offset points", fontsize=11)
    ax.annotate("E1", (300, 5), xytext=(0, 8), textcoords="offset points", ha="center", fontsize=11)
    ax.annotate("E2", (320, 4), xytext=(0, -10), textcoords="offset points", ha="center", va="top", fontsize=11)
    ax.set_xlim(0, 450)
    ax.set_ylim(0, 9)
    ax.set_xticks([0, 100, 200, 300, 400])
    ax.set_yticks(range(0, 10))
    ax.set_xlabel("Quantity of loanable funds ($ billion)", labelpad=6)
    ax.set_ylabel("Real interest rate (%)", labelpad=6)
    _spines(ax)
    return fig


# ---------------------------------------------------------------------------
# prompt-eco-11-markets-4-2-n0: supply and demand, equilibrium at $5.00 and 300
# ---------------------------------------------------------------------------


@figure(
    "prompt-eco-11-markets-4-2-n0",
    "eco-fig-11-markets-4-2-n0.png",
    alt="Demand and supply graph with price ($ per cone) on the vertical axis and cones per day on the horizontal axis, "
        "showing a downward-sloping demand curve D and an upward-sloping supply curve S that cross at a point labelled E.",
)
def _supply_demand_equilibrium():
    fig, ax = new_figure(5.0, 3.6)
    ax.plot([50, 550], [7.5, 2.5], color="black", lw=1.6)  # D
    ax.plot([50, 550], [2.0, 8.0], color="black", lw=1.6)  # S
    ax.plot([300], [5], "o", color="black", ms=5)
    ax.annotate("D", (550, 2.5), xytext=(4, -3), textcoords="offset points", fontsize=12)
    ax.annotate("S", (550, 8.0), xytext=(4, 0), textcoords="offset points", fontsize=12)
    ax.annotate("E", (300, 5), xytext=(0, -10), textcoords="offset points", ha="center", va="top", fontsize=11)
    ax.set_xlim(0, 620)
    ax.set_ylim(0, 9)
    ax.set_xticks(range(0, 601, 100))
    ax.set_yticks(range(0, 9))
    ax.set_yticklabels([f"${v}" for v in range(0, 9)])
    ax.set_xlabel("Quantity (cones per day)", labelpad=6)
    ax.set_ylabel("Price ($ per cone)", labelpad=6)
    _spines(ax)
    return fig


# ---------------------------------------------------------------------------
# prompt-eco-11-markets-6-2-n0-n1: two supply curves, price elasticity of supply
# ---------------------------------------------------------------------------


@figure(
    "prompt-eco-11-markets-6-2-n0-n1",
    "eco-fig-11-markets-6-2-n0-n1.png",
    alt="Supply graph with price ($ per unit) on the vertical axis and quantity supplied (units) on the horizontal axis, "
        "showing two short supply curves labelled Good P and Good Q.",
)
def _supply_two_goods():
    fig, ax = new_figure(5.0, 3.6)
    # Each curve is drawn only between the two points the scenario gives.
    ax.plot([100, 103], [20, 24], color="black", lw=1.8, marker="o", ms=5, mfc="white", mec="black")
    ax.plot([200, 240], [10, 11], color="black", lw=1.8, marker="o", ms=5, mfc="white", mec="black")
    ax.annotate("Good P", (103, 24), xytext=(6, 2), textcoords="offset points", fontsize=11, ha="left")
    ax.annotate("Good Q", (240, 11), xytext=(6, 4), textcoords="offset points", fontsize=11, ha="left")
    ax.set_xlim(0, 300)
    ax.set_ylim(0, 30)
    ax.set_xticks(range(0, 301, 50))
    ax.set_yticks(range(0, 31, 5))
    ax.set_xlabel("Quantity supplied (units)", labelpad=6)
    ax.set_ylabel("Price ($ per unit)", labelpad=6)
    _spines(ax)
    return fig


# ---------------------------------------------------------------------------
# prompt-ec-34-n1: employment and home ownership rates, two groups
# ---------------------------------------------------------------------------


@figure(
    "prompt-ec-34-n1",
    "eco-fig-34-n1.png",
    alt="Grouped column chart of rates in per cent for the employment rate and the home ownership rate, comparing "
        "Aboriginal and Torres Strait Islander people with other people, with each bar labelled with its value.",
)
def _ec34():
    fig, ax = new_figure(5.0, 3.8, ax_rect=[0.12, 0.24, 0.85, 0.7])
    cats = ["Employment rate", "Home ownership rate"]
    aboriginal = [58, 22]
    other = [74, 61]
    x = np.arange(len(cats))
    w = 0.36
    b1 = ax.bar(x - w / 2 - 0.01, aboriginal, w, color="white", edgecolor="black", lw=1.1, hatch="////",
                label="Aboriginal and Torres Strait Islander")
    b2 = ax.bar(x + w / 2 + 0.01, other, w, color="0.88", edgecolor="black", lw=1.1, label="Other")
    for bars in (b1, b2):
        for b in bars:
            ax.text(b.get_x() + b.get_width() / 2, b.get_height() + 1.5, f"{b.get_height():g}%",
                    ha="center", va="bottom", fontsize=10)
    ax.set_xticks(x)
    ax.set_xticklabels(cats)
    ax.set_ylim(0, 100)
    ax.set_yticks(range(0, 101, 20))
    ax.set_ylabel("Rate (%)", labelpad=6)
    ax.legend(loc="upper center", bbox_to_anchor=(0.5, -0.12), ncol=2, frameon=False, fontsize=9.5)
    _spines(ax)
    return fig


# ---------------------------------------------------------------------------
# prompt-ec-37-n1: Gini coefficient against Year 12 completion, Regions A to F
# ---------------------------------------------------------------------------


@figure(
    "prompt-ec-37-n1",
    "eco-fig-37-n1.png",
    alt="Scatterplot of Year 12 completion rate (%) against income Gini coefficient for Regions A to F, "
        "with each point labelled by its region letter.",
)
def _ec37():
    fig, ax = new_figure(5.0, 3.6)
    gini = [0.25, 0.28, 0.31, 0.34, 0.38, 0.42]
    completion = [92, 90, 85, 83, 76, 70]
    ax.plot(gini, completion, "o", color="black", mfc="white", mec="black", ms=6)
    for region, x, y in zip("ABCDEF", gini, completion):
        ax.annotate(region, (x, y), xytext=(6, 4), textcoords="offset points", fontsize=11)
    ax.set_xlim(0.20, 0.45)
    ax.set_ylim(60, 100)
    ax.set_xticks([0.20, 0.25, 0.30, 0.35, 0.40, 0.45])
    ax.set_xticklabels(["0.20", "0.25", "0.30", "0.35", "0.40", "0.45"])
    ax.set_yticks(range(60, 101, 10))
    ax.set_xlabel("Income Gini coefficient", labelpad=6)
    ax.set_ylabel("Year 12 completion rate (%)", labelpad=6)
    _spines(ax)
    return fig


# ---------------------------------------------------------------------------
# prompt-ec-43-n1: private and social demand for bus trips (not to scale)
# ---------------------------------------------------------------------------


@figure(
    "prompt-ec-43-n1",
    "eco-fig-43-n1.png",
    alt="Demand graph, not to scale, with price per trip on the vertical axis and quantity of bus trips on the horizontal axis, "
        "showing a downward-sloping private demand curve and a social demand curve lying above it.",
)
def _ec43():
    fig, ax = new_figure(5.0, 3.9)
    ax.plot([8, 92], [80, 20], color="black", lw=1.6, ls="--", label="Private demand")
    ax.plot([8, 92], [92, 32], color="black", lw=1.6, label="Social demand")
    ax.set_xlim(0, 100)
    ax.set_ylim(0, 100)
    ax.set_xticks([])
    ax.set_yticks([])
    ax.set_xlabel("Quantity of bus trips", labelpad=6)
    ax.set_ylabel("Price per trip", labelpad=6)
    ax.text(99, 1, "NOT TO SCALE", ha="right", va="bottom", fontsize=9)
    ax.legend(loc="upper center", bbox_to_anchor=(0.5, -0.13), ncol=2, frameon=False, fontsize=10)
    _spines(ax)
    return fig


# ---------------------------------------------------------------------------
# prompt-ec-62-n1: timeline of the fiscal policy lags
# ---------------------------------------------------------------------------


@figure(
    "prompt-ec-62-n1",
    "eco-fig-62-n1.png",
    alt="Horizontal timeline by month from May to June the following year, with the events labelled: downturn begins, "
        "Treasury identifies it, stimulus announced, legislation passed, spending begins to reach households, and full effect "
        "on demand three months later.",
)
def _ec62():
    fig, ax = blank_canvas(100, 50, width_in=5.0)
    y0 = 12
    ax.plot([4, 96], [y0, y0], color="black", lw=1.4)
    months = ["May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec", "Jan", "Feb", "Mar", "Apr", "May", "Jun"]
    xs = [12 + i * 76 / 13 for i in range(14)]
    for x, m in zip(xs, months):
        ax.plot([x, x], [y0 - 1.5, y0 + 1.5], color="black", lw=1.1)
        label(ax, x, 7.5, m, size=9.5)
    # (month index, text, level): low labels sit close to the line, high labels above them.
    events = [
        (0, "Downturn\nbegins", "low"),
        (2, "Treasury\nidentifies it", "high"),
        (4, "Stimulus\nannounced", "low"),
        (6, "Legislation\npassed", "high"),
        (10, "Spending begins\nto reach\nhouseholds", "low"),
        (13, "Full effect on\ndemand, 3 months\nafter spending", "high"),
    ]
    for i, text, level in events:
        x = xs[i]
        top = 14 if level == "low" else 28
        ax.plot([x, x], [y0, top], color="black", lw=1.1)
        if i == 13:
            ax.text(x + 6, top + 0.8, text, ha="right", va="bottom", fontsize=9.5)
        else:
            ax.text(x, top + 0.8, text, ha="center", va="bottom", fontsize=9.5)
    return fig


# ---------------------------------------------------------------------------
# prompt-ec-88: negative externality graph, private and social supply (not to scale)
# ---------------------------------------------------------------------------


@figure(
    "prompt-ec-88",
    "eco-fig-88.png",
    alt="Graph, not to scale, with price on the vertical axis and quantity on the horizontal axis, showing a demand curve, "
        "a private supply curve and a social supply curve lying above the private supply curve.",
)
def _ec88():
    fig, ax = new_figure(5.0, 3.9)
    ax.plot([10, 90], [90, 10], color="black", lw=1.6, label="Demand")
    ax.plot([10, 90], [10, 90], color="black", lw=1.6, ls="--", label="Private supply")
    ax.plot([5, 75], [20, 90], color="black", lw=1.6, label="Social supply")
    ax.set_xlim(0, 100)
    ax.set_ylim(0, 100)
    ax.set_xticks([])
    ax.set_yticks([])
    ax.set_xlabel("Quantity", labelpad=6)
    ax.set_ylabel("Price", labelpad=6)
    ax.text(99, 1, "NOT TO SCALE", ha="right", va="bottom", fontsize=9)
    ax.legend(loc="upper center", bbox_to_anchor=(0.5, -0.13), ncol=3, frameon=False, fontsize=10)
    _spines(ax)
    return fig


# ---------------------------------------------------------------------------
# prompt-ec-106: world wheat market, export subsidy shifts world supply right (not to scale)
# ---------------------------------------------------------------------------


@figure(
    "prompt-ec-106",
    "eco-fig-106.png",
    alt="Graph, not to scale, of a world market with price on the vertical axis and quantity on the horizontal axis, "
        "showing a world demand curve, a world supply curve, and a second supply curve to the right of it labelled "
        "as the supply with the subsidy, with the initial equilibrium labelled E1.",
)
def _ec106():
    fig, ax = new_figure(5.0, 3.9)
    ax.plot([10, 90], [90, 10], color="black", lw=1.6, label="World demand")
    ax.plot([10, 90], [10, 90], color="black", lw=1.6, label="World supply")
    ax.plot([25, 90], [5, 70], color="black", lw=1.6, ls="--", label="World supply with subsidy")
    ax.plot([50], [50], "o", color="black", ms=5)
    ax.annotate("E1", (50, 50), xytext=(0, 8), textcoords="offset points", ha="center", va="bottom", fontsize=11)
    ax.set_xlim(0, 100)
    ax.set_ylim(0, 100)
    ax.set_xticks([])
    ax.set_yticks([])
    ax.set_xlabel("Quantity of wheat", labelpad=6)
    ax.set_ylabel("World price", labelpad=6)
    ax.text(99, 1, "NOT TO SCALE", ha="right", va="bottom", fontsize=9)
    ax.legend(loc="upper center", bbox_to_anchor=(0.5, -0.13), ncol=2, frameon=False, fontsize=10)
    _spines(ax)
    return fig
