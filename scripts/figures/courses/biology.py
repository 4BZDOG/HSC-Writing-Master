"""Figures for biology. Skipped (no figure needed):
prompt-bio-11-year-11-working-scientifically-1-1-n0-n1 (CONSTRUCT: the student writes the questions; the data are in the scenario text),
prompt-bio-11-year-11-working-scientifically-3-2-n0 (OUTLINE a procedure; nothing visual to read),
prompt-bio-11-year-11-working-scientifically-4-1-n0 (EXTRACT from a table whose data are given as text in the scenario),
prompt-bio-11-year-11-working-scientifically-4-1-n0-n1 (DISTINGUISH; the table and the clip are described in words),
prompt-bio-11-year-11-working-scientifically-7-2-n0 (OUTLINE why a visual suits; no data to show),
prompt-bio-11-cells-as-the-basis-of-life-2-1-n0 (recall of the fluid mosaic model; the components are listed and the answer does not depend on reading the textbook diagram),
prompt-bio-11-cells-to-systems-2-5-n0 (recall of sucrose loading at a source; the leaf diagram is not needed to answer),
prompt-bio-12-year-12-working-scientifically-7-2-n0 (OUTLINE advantages of a bar graph; no data to show),
prompt-bio-12-heredity-1-1-n0-n1 (mRNA and tRNA features are fully stated in words; the answer is structure recall),
prompt-bio-12-heredity-1-2-n0 (describes a paper-model practical; recall, no figure to read),
prompt-bio-12-heredity-1-2-n0-n1 (mRNA sequence given in full in the question; codon reading is text),
prompt-bio-12-diseases-3-2-n0 (CLASSIFY three study descriptions given in full in text),
prompt-bio-12-biodiversity-1-3-n0-n1 (quadrat data given in full in the scenario; the question says "the table" but the scenario has the data as prose, so the lead may want a rendered table, which is text, not a figure),
prompt-bio-12-biodiversity-2-8-n0 (OUTLINE a classroom method; the bead model is described in words),
prompt-bio-12-biodiversity-3-9-n0 (CLASSIFY three pressures described in text),
prompt-bio-12-biotechnology-2-6-n0 (the data table is already rendered as text in the scenario),
prompt-bio-12-biotechnology-2-6-n0-n1 (ASSESS; the same table in text, no figure to read).
"""
from common import figure, new_figure


@figure(
    'prompt-bio-11-evolution-and-ecosystems-2-7-n0-n1',
    'bio-fig-11-evolution-and-ecosystems-2-7-n0-n1.png',
    alt=('Phylogenetic tree on a vertical time axis labelled Time (million years) from 0 to 5, with three '
         'lineages rising from the base, each splitting into four species tips near the top of the axis.'),
)
def _():
    fig, ax = new_figure(5.0, 3.9, ax_rect=[0.13, 0.12, 0.84, 0.84])
    stem_top = 5.0  # end of the unbranched stem (million years)
    tip = 5.2       # species tips (million years)
    lineages = [1.2, 3.2, 5.2]
    offsets = [-0.9, -0.3, 0.3, 0.9]
    for x in lineages:
        # Unbranched lineage stem from the base of the axis up to the branch point.
        ax.plot([x, x], [0, stem_top], color="black", lw=1.8, solid_capstyle="butt")
        ax.plot([x], [stem_top], "o", color="black", ms=3.5)
        # Splitting into several species, each drawn up to the tips.
        for dx in offsets:
            ax.plot([x, x + dx], [stem_top, tip], color="black", lw=1.8, solid_capstyle="butt")
            ax.plot([x + dx], [tip], "o", color="black", ms=3.5)
    ax.spines["top"].set_visible(False)
    ax.spines["right"].set_visible(False)
    ax.spines["bottom"].set_visible(False)
    ax.set_xlim(0, 6.4)
    ax.set_ylim(0, 5.4)
    ax.set_xticks([])
    ax.set_yticks([0, 1, 2, 3, 4, 5])
    ax.set_ylabel("Time (million years)", labelpad=6)
    ax.text(0.5, -0.03, "Horizontal spacing not to scale", transform=ax.transAxes, ha="center", va="top", fontsize=9)
    return fig
