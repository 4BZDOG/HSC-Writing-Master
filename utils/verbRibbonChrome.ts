/**
 * The command verb ribbon's class vocabulary, in the same shape as
 * `utils/headerChrome.ts`, `utils/cardChrome.ts` and `utils/panelStyles.ts`.
 *
 * The ribbon is the workspace's loudest surface, the HERO, and this file is where
 * that is written down. The reference panels beneath it are secondary heroes
 * (DesignSpec §3) and are drawn to stay under it. It has two zones, and the
 * difference between them is the whole design:
 *
 * - The STAGE — the verb at poster scale, the scoreboard and the ceiling
 *   staircase — has a PALETTE OF ITS OWN in each theme: a spotlit near-black in
 *   the dark theme, lit in the tier's own colour, and a soft light sheet with dark
 *   ink in the light theme, where a near-black slab between the pale page and the
 *   white drawer read as abrasive. The palette is a table of custom properties in
 *   `index.css` (`.ribbon-stage`), and every constant painted on the stage is named
 *   `RIBBON_INK_*` and draws from it, naming no ground, ink or hairline of its own.
 *   `tests/unit/verbRibbonChrome.test.tsx` holds the rules that follow: nothing
 *   named INK carries a `dark:` or `light:` partner (the palette switches the
 *   theme, in one place), nothing named INK reads a theme token (the page's tokens
 *   are not the stage's ground in either theme), and the table is read back and
 *   every pair in it measured for contrast in both themes.
 * - The BANNER above it — the header row — takes its fill per theme in `index.css`
 *   (`.ribbon-bar`): the selected tier's own colour under the selected card's header
 *   sheen, in both themes, so the bar matches the card it stands for. With no verb
 *   chosen it is slate-200 in the light theme and the slate-600 band in the dark. Its
 *   ink is slate-950 on a tier and white on the dark neutral band. It is
 *   `RIBBON_HEADER_*`, `RIBBON_SELECTED_*` and `RIBBON_MINI_*`, and each carries a
 *   `dark:` partner where the dark theme differs.
 * - The DRAWER beneath it — the six tier cards and their thirty-eight verb
 *   chips — is an ordinary themed surface, so every colour on it is a
 *   light/`dark:` pair and the tier colours come from the tier config.
 *
 * This file holds the ribbon's THEME-NEUTRAL CHROME only. Everything
 * tier-coloured on the drawer stays interpolated from `getTierScaleConfig(tier)`
 * at the call site: baking six tiers into constants here would duplicate
 * `utils/renderUtils.ts`, which is pinned by `tests/unit/bandColors.test.ts` and
 * shared by a dozen other surfaces. The stage takes its hue another way — the
 * stage root sets `--band-rgb` once, from `getBandRgb` (and `--band-ink`, the same
 * tier's `-700` shade for text on the light stage, from `getBandInkRgb`), and
 * everything on it draws from those at whatever alpha it needs — so the palette is
 * still written down in one place.
 *
 * Each constant records what it is painted ON, because that is the question
 * DesignSpec §2 asks of every colour and it is not answerable from the class
 * string alone.
 *
 * New code here is `dark:`-first: light is the base, `dark:` carries the
 * override (DesignSpec §2, "Which variant to write in new code"). The project's
 * own `light:` variant stays valid elsewhere and the tier config keeps it, so a
 * rendered `className` in this component legitimately contains both idioms —
 * but nothing in THIS file may, and `tests/unit/verbRibbonChrome.test.tsx`
 * pins that.
 */

/** The ribbon's outermost box, and the stage's ground. Painted on the page.
 *
 *  It is a workspace CARD in rank — `rounded-surface`, the 32px of the Writing
 *  Prompt and Written Response cards — where it used to be a 20px panel beside
 *  the accordions. The accordions are reference material of equal weight; this
 *  is the thing that explains the one fact that sets a student's ceiling, and
 *  the radius says so.
 *
 *  The ground is `--stage-ground` from the stage palette, not a token: the
 *  surface tokens are the PAGE's, and the stage is not the page in either theme.
 *  In the dark theme it is `#070b14`, the deep-sea navy (DesignSpec §3,
 *  `#0a0f1a`) taken one step down, so the slab reads as a stage with its lights
 *  lowered rather than as a second page background; in the light theme it is
 *  slate-50, a soft sheet that is distinct from the white banner and drawer
 *  around it without being a slab. The tier-lit border and the glow beneath it
 *  are inline at the call site, because they come from `--band-rgb`; so is the
 *  outline that makes the tier edge 2px without moving the content.
 *
 *  `ribbon-stage-hue` is where `--band-text` is declared, because a custom
 *  property that reads another resolves on the element that declares it, and
 *  `--band-rgb` and `--band-ink` are set inline here.
 *
 *  `isolate` so the aura and the mesh, which sit behind the content at `z-0`,
 *  cannot be reordered against anything outside the ribbon.
 *
 *  NOT `clip-stable`, which it used to be. That class is a permanent compositing
 *  layer plus an opaque `-webkit-mask-image`, and on the root of a panel that
 *  fades in, grows and shrinks its height, and re-lights itself, it asked iOS
 *  Safari to re-mask the entire stage on every frame of every one of those.
 *  `isolate` + `overflow-hidden` + the radius is what clips the corners, and the
 *  two full-bleed children that could otherwise show a square corner for a frame
 *  (the aura and the mesh) round themselves with `rounded-[inherit]`.
 *
 *  `touch-manipulation` turns off double-tap-to-zoom across the ribbon. Verb
 *  chips and staircase steps are tapped in quick succession, and on iOS Safari a
 *  second tap within ~300ms of the first was read as a zoom gesture: the page
 *  lurched instead of the selection moving. Panning and pinching are untouched. */
export const RIBBON_ROOT =
  'relative isolate overflow-hidden rounded-surface border border-slate-400 dark:border-white/15 shadow-sm bg-[rgb(var(--stage-ground))] text-[rgb(var(--stage-ink))] touch-manipulation animate-fade-in ribbon-stage-hue';

/** The light that falls on the stage, in the tier's own hue. Painted on the
 *  stage's ground; its gradient is inline at the call site and is built from
 *  `--band-rgb`, so it re-tints with the question.
 *
 *  A SOURCE of light, not a wash: one pool at the top left, where the verb is,
 *  and a fainter one low on the right, under the staircase. It is keyed by tier
 *  at the call site, so changing to a verb of another tier cross-fades the
 *  light rather than snapping it, and it ends at rest — `animate-fade-in` is a
 *  one-shot, so nothing here moves between question changes.
 *
 *  It is a SIBLING of the content and never an ancestor of any text. That is
 *  deliberate: `tests/e2e/support/contrast.ts` returns `unassessable` for any
 *  text whose background chain meets a gradient, so a text node inside a
 *  gradient-painted element would be taken out of the light-theme audit — the
 *  blind spot that let this component's first three contrast defects ship. With
 *  the aura beside the content, every text node's nearest background is the
 *  flat ground. */
export const RIBBON_INK_AURA =
  'absolute inset-x-0 top-0 h-[80rem] z-0 rounded-[inherit] pointer-events-none animate-fade-in';

/** The light the stage is leaving. When the tier changes the call site keeps the
 *  previous aura mounted for the length of the cross-fade and fades it out while
 *  the new one fades in; this is that layer. Before it, the aura was simply
 *  re-keyed — the old light vanished on the first frame and the new one rose
 *  from nothing, so every tier change dipped the stage to bare black for a beat
 *  and read as a flicker. The two share a duration and a curve, so their
 *  opacities sum to one across the whole fade. Same sibling-never-ancestor rule
 *  as the aura itself, and it is removed once it has finished. */
export const RIBBON_INK_AURA_LEAVING =
  'absolute inset-x-0 top-0 h-[80rem] z-0 rounded-[inherit] pointer-events-none animate-fade-out';

/** Where the mesh sits on the stage: the aura's own box. See `RIBBON_INK_AURA`
 *  for why it is a fixed height and not `inset-0`. */
export const RIBBON_INK_MESH_BOX = 'inset-x-0 top-0 h-[80rem]';

/** The tier's glow beneath the stage, and what replaces a `box-shadow` on the
 *  root. A soft ellipse, centred a little below the stage's bottom edge, so half
 *  of it is behind the (opaque) stage and half shows under it as a pool of the
 *  tier's light.
 *
 *  The root used to carry `0 28px 70px -32px` as an inline shadow. A shadow is
 *  painted from the box it belongs to, and the root's box changes height on
 *  every frame of the panel's open and close — so a 70px blur over the whole
 *  stage was re-rastered once per frame, which measured as the single largest
 *  paint in the move. This is a small element at a fixed size that is only moved
 *  (its position follows the stage's bottom edge) and never repainted by a
 *  resize; the gradient falls off to the SAME colour at zero alpha, because
 *  `transparent` is rgba(0,0,0,0) and Safari interpolates through grey. It is a
 *  sibling BEFORE the stage, so the stage paints over it, and it fades in with
 *  the stage. */
export const RIBBON_INK_GLOW =
  'absolute inset-x-8 -bottom-7 h-20 pointer-events-none animate-fade-in ' +
  'bg-[radial-gradient(closest-side,rgb(var(--band-rgb)/var(--stage-glow)),rgb(var(--band-rgb)/0))]';

/** The glow the stage is leaving: the same layer, fading out while the new one
 *  fades in, for the reason `RIBBON_INK_AURA_LEAVING` gives. */
export const RIBBON_INK_GLOW_LEAVING =
  'absolute inset-x-8 -bottom-7 h-20 pointer-events-none animate-fade-out ' +
  'bg-[radial-gradient(closest-side,rgb(var(--band-rgb)/var(--stage-glow)),rgb(var(--band-rgb)/0))]';

/** The positioning context for the glow: the stage's wrapper, which has no
 *  overflow of its own, so the glow can paint outside the stage's clip. */
export const RIBBON_FRAME = 'relative ribbon-stage';

/** The banner: the header row, which is also the disclosure toggle. Its FILL is set in
 *  `index.css` (`.ribbon-bar`), per theme, from the tier's properties on the root: the
 *  selected tier's colour under the selected card's header sheen, in both themes. With
 *  no verb chosen it is slate-200 in the light theme and the slate-600 band in the dark.
 *  The classes here carry the ink and the rule for each theme, in pairs, and no
 *  background colour.
 *
 *  The bar matches the selected card beside it. The solid band on a light page once read
 *  as a second, unrelated header, so the light theme takes the tier's own colour and
 *  sheen, the same surface as that card's header, with its `-700` rule along the foot.
 *
 *  It used to be a washed, translucent bar: a white banner in the light theme with
 *  a faint tier tint, and transparent in the dark so the stage showed through. The
 *  tier then sat in the 32px tile and the mini staircase only, and read as a tint
 *  beside the title rather than as the header's own colour. The filled band makes
 *  the tier the header, and the card headers beside it are the same surface.
 *
 *  The text and glyphs are solid, never `white/60` or the like, for the reason
 *  `CARD_HEADER_META` is solid white: a translucent ink composites towards the band's
 *  ground and fails on the yellow. Slate-950 on a tier clears 4.5:1 on all six hues
 *  (5.1:1 at the lowest, purple), and white sits on the dark neutral band. The hierarchy
 *  comes from the type scale and weight, not from opacity.
 *
 *  The hover and the press darken or lighten the whole fill, as a filter, so they
 *  read on any tier and on either fill. The focus ring is inset, because the root's
 *  `overflow-hidden` would clip an outside one: slate-950 on a tier, white on the dark
 *  neutral band.
 *
 *  The bar carries `ribbon-bar` as the hook for its fill in `index.css`. It is
 *  `relative` so the mesh sits behind the content, and the content is `z-10` above it.
 *
 *  The height is LOCKED, and it takes both halves: `min-h` against shrinking, and
 *  `whitespace-nowrap` / `truncate` on the pieces below against growing.
 *  `tests/unit/commandVerbHierarchy.test.tsx` pins it. A long verb —
 *  DIFFERENTIATE is thirteen characters — must not widen the chip, squeeze the
 *  title and take it to a second line; nothing in the ribbon's chrome should move
 *  when the question changes. */
export const RIBBON_HEADER_BAR =
  'ribbon-bar relative z-10 w-full py-3.5 px-4 sm:px-6 flex items-center justify-between gap-3 text-left group/header text-slate-950 dark:text-white dark:data-[tier=on]:text-slate-950 ' +
  'shadow-[inset_0_-2px_0_rgb(var(--band-ink))] dark:shadow-[inset_0_-2px_0_rgb(0_0_0/0.2)] transition-[filter] duration-300 ' +
  'can-hover:hover:brightness-[0.96] active:brightness-[0.92] dark:can-hover:hover:brightness-110 dark:active:brightness-95 ' +
  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-slate-950 dark:focus-visible:ring-white/80 dark:data-[tier=on]:focus-visible:ring-slate-950';

/** The 32px icon tile at the head of the bar: the glass tile the workspace card
 *  headers use (`CARD_HEADER_ICON`), without that tile's backdrop blur and larger
 *  shadow. Its tone is the same whatever the verb, because the tier colour is the
 *  bar's own fill now and the tile does not need to repeat it. On a tier it is a white
 *  glass tile with a slate-950 glyph, in both themes.
 *  Painted on the bar. */
export const RIBBON_HEADER_TILE =
  'w-8 h-8 shrink-0 rounded-xl flex items-center justify-center border shadow-sm transition-colors duration-500 bg-white/35 border-white/60 text-slate-950 dark:bg-white/20 dark:border-white/30 dark:text-white dark:group-data-[tier=on]/header:bg-white/35 dark:group-data-[tier=on]/header:border-white/60 dark:group-data-[tier=on]/header:text-slate-950';

/** "HSC Command Verb Hierarchy" — the panel's NAME, in the section voice every
 *  title in the workspace takes. Truncates rather than wraps: an ellipsis on a
 *  title the reader already knows costs nothing, a second line costs the height
 *  lock. Painted on the bar.
 *
 *  The tracking comes in below `sm`. At the section voice's 0.16em the title is
 *  about 50px wider than at 0.06em, and on a 390px phone — a 32px tile, a
 *  chevron and the bar's padding already spoken for — that was the difference
 *  between the whole name and "HSC COMMAND VERB HIERAR…". It is `!important`
 *  because `.t-section` sets its own tracking and is declared after the
 *  utilities, so a plain utility would lose to it. Below 380px — a 360px Android
 *  is the common case — it comes in a second step, to 0.02em, which is what a
 *  218px title box needs; a 320px screen still ellipsises, and is the one width
 *  this does not try to save. */
export const RIBBON_HEADER_TITLE =
  't-section block truncate text-slate-950 dark:text-white dark:group-data-[tier=on]/header:text-slate-950 max-sm:!tracking-[0.06em] max-[379px]:!tracking-[0.02em]';

/** "Reference · 6 cognitive tiers", under the title. Solid ink, as `CARD_HEADER_META`
 *  is: translucent ink fails on the yellow tier. Slate-950 on a tier, white on the dark
 *  neutral band. Painted on the bar. */
export const RIBBON_HEADER_SUBLABEL =
  't-label block truncate text-slate-950 dark:text-white dark:group-data-[tier=on]/header:text-slate-950';

/** The word "Selected:" before the chip. Solid ink, slate-950 on a tier and white on
 *  the dark neutral band, and `whitespace-nowrap` is half of the height lock. Painted on
 *  the bar. */
export const RIBBON_SELECTED_LABEL =
  't-label whitespace-nowrap text-slate-950 dark:text-white dark:group-data-[tier=on]/header:text-slate-950';

/** The chip carrying the selected verb: on a tier, a white glass pill with a slate-950
 *  label in both themes, the same glass as the tile beside it. On the dark neutral band
 *  it is a dark glass pill with white text: black/20 rather than white, because white
 *  over that band lifts the ground under the white ink.
 *  `whitespace-nowrap` is the other half of the height lock — DIFFERENTIATE is
 *  thirteen characters. Painted on the bar. */
export const RIBBON_SELECTED_CHIP =
  't-label px-2.5 py-0.5 rounded-lg whitespace-nowrap border text-slate-950 bg-white/35 border-white/60 dark:text-white dark:bg-black/20 dark:border-white/40 dark:group-data-[tier=on]/header:text-slate-950 dark:group-data-[tier=on]/header:bg-white/35 dark:group-data-[tier=on]/header:border-white/60';

/** The ceiling in miniature, in the header: six ascending bars, lit to the
 *  tier. It is what the staircase below says, small enough to say it while the
 *  ribbon is shut — which is when most students see this surface. The lit bars
 *  wear `RIBBON_MINI_BAR_LIT` and the unlit ones `RIBBON_MINI_BAR_UNLIT`. On the
 *  filled bar the lit bars are slate-950 on a tier and white on the dark neutral band, so
 *  they read on every fill. Decorative, so
 *  `aria-hidden` there; the chip beside it and the live region say the same thing
 *  in words. Painted on the bar.
 *
 *  Not below `sm`. On a 390px phone the bars cost the title about 30px, which is
 *  the difference between the whole name and "HSC COMMAND VERB HIER…" — and the
 *  bar's fill is already the tier's colour there, which is the part of this glyph
 *  a phone has room for. */
export const RIBBON_MINI_STAIR = 'hidden sm:flex items-end gap-[3px] h-4 shrink-0';

/** A mini-staircase bar the verb's tier reaches. Slate-950 on a tier, white on the dark
 *  neutral band; each reads on its own fill. Painted on the bar. */
export const RIBBON_MINI_BAR_LIT =
  'bg-slate-950 dark:bg-white dark:group-data-[tier=on]/header:bg-slate-950';

/** A mini-staircase bar the verb's tier does not reach: slate-950 at a third on a tier, and
 *  white at a third on the dark neutral band, which is visibly off without vanishing
 *  into the fill. Painted on the bar. */
export const RIBBON_MINI_BAR_UNLIT =
  'bg-slate-950/30 dark:bg-white/30 dark:group-data-[tier=on]/header:bg-slate-950/30';

/** The disclosure chevron, by state. Solid ink in both states, slate-950 on a tier and
 *  white on the dark neutral band; the state is the rotation. Painted on the bar. */
export const RIBBON_HEADER_CHEVRON_OPEN =
  'text-slate-950 dark:text-white dark:group-data-[tier=on]/header:text-slate-950';
export const RIBBON_HEADER_CHEVRON_SHUT =
  'text-slate-950 dark:text-white dark:group-data-[tier=on]/header:text-slate-950';

/** The stage's body: the verb and its brief on the left, the staircase on the
 *  right, the scoreboard across the foot. Painted on the stage.
 *
 *  `z-10` over the aura and the mesh. One column below `lg`, where the
 *  staircase takes the full width and so keeps six columns wide enough to touch;
 *  from `lg` the left column gets slightly more than half, because it carries a
 *  96px verb. From `xl` the two columns are equal, and the definition and the
 *  brief widen to fill the left one (`RIBBON_INK_DEFINITION` and `StrategyBrief`
 *  step their measures there), so the words span the space instead of stopping
 *  short of it. The gutter and the padding open up to match the larger type. */
export const RIBBON_INK_HERO =
  'relative z-10 grid gap-8 lg:gap-10 xl:gap-14 px-5 sm:px-8 xl:px-10 2xl:px-12 pt-4 pb-8 ' +
  'lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)] xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] lg:items-start ' +
  'shadow-[inset_0_3px_0_var(--stage-rule)]';

/** The tier chip above the verb. Its words are the tier's, derived at the call
 *  site. Painted on the stage. */
export const RIBBON_INK_TIER_CHIP =
  't-label inline-flex items-center rounded-full border px-3 py-1 whitespace-nowrap text-[rgb(var(--stage-ink))] ' +
  'bg-[rgb(var(--band-rgb)/var(--chip-fill))] border-[rgb(var(--band-rgb)/var(--chip-edge))]';

/** The verb itself, at poster scale. THE hero element, and the only one that is
 *  allowed to be this loud: Inter 900 italic caps — the display voice that names
 *  the product and the two workspace cards — lit from behind by the tier's own
 *  hue, so it reads as a sign rather than as a heading.
 *
 *  The size is not here: it depends on how long the verb is, and CRITICALLY
 *  EVALUATE does not fit where IDENTIFY sets at 96px. `ribbonVerbSize` below
 *  chooses it, and `tests/e2e/verb-ribbon.spec.ts` measures all thirty-eight
 *  against the column at six widths.
 *
 *  The glow is NOT a `text-shadow`, which it was: a 48px blur on a 96px glyph is
 *  a Gaussian pass over a bitmap about 1000px wide at 3x, redone from scratch
 *  every time the word is re-created — which is every time a chip is tapped — and
 *  on iOS that was the hitch at the start of each swap. It is a radial gradient
 *  in a sibling behind the word (`RIBBON_INK_VERB_GLOW`), which the compositor
 *  can fade and move for nothing. `relative` so the word stays above it.
 *  Painted on the stage. */
export const RIBBON_INK_VERB =
  't-display relative uppercase italic leading-[0.92] tracking-tighter text-[rgb(var(--stage-ink))] break-words';

/** The box the verb and its glow share, which is what `RIBBON_INK_VERB_GLOW` is
 *  positioned against. It carries the verb's top margin. */
export const RIBBON_INK_VERB_STAGE = 'relative mt-4';

/** The tier's light, behind the verb: a soft ellipse in `--band-rgb` that fades
 *  to the SAME colour at zero alpha (`transparent` is rgba(0,0,0,0), which Safari
 *  interpolates through grey). A sibling of the word and never its ancestor, for
 *  the reason the aura gives. It reaches past the column's edges and above and
 *  below the line so the light has somewhere to fall off. */
export const RIBBON_INK_VERB_GLOW =
  'absolute -inset-x-8 -inset-y-5 rounded-[inherit] pointer-events-none ' +
  'bg-[radial-gradient(closest-side,rgb(var(--band-rgb)/var(--verb-glow)),rgb(var(--band-rgb)/0))]';

/** The type size for a verb, by what the verb is.
 *
 *  A function, not a constant, because the size is a property of the word. The
 *  steps are set from Inter 900 italic caps measuring about 0.72em an
 *  advance, against the left column's width at each breakpoint: the single-word
 *  verbs of up to eight letters set at the full 96px only from 1440px, and the
 *  long ones — DIFFERENTIATE, and the two-word CRITICALLY ANALYSE and CRITICALLY
 *  EVALUATE, which wrap — step down so none of them is ever wider than its
 *  column.
 *
 *  Measured at the 1920px viewport, where the column is about 690px: the widest
 *  eight-letter word, EVALUATE, is about 480px at its 96px, so it has room, but
 *  the eleven-letter words are about 530px at 72px and would be about 700px at
 *  96px, which overflows. So the short words stay where they are and only the
 *  long single word gains a step from `2xl`: DIFFERENTIATE is about 520px at
 *  72px. At the 1536px viewport the column is about 660px, and the widest verb
 *  at 72px is then about 80% of it, so the step holds there too. */
export const ribbonVerbSize = (term: string): string => {
  const length = term.length;
  if (!term.includes(' ') && length <= 8) {
    return 'text-5xl sm:text-6xl xl:text-7xl min-[1440px]:text-8xl';
  }
  if (!term.includes(' ') && length <= 11) {
    return 'text-4xl sm:text-5xl xl:text-6xl min-[1440px]:text-7xl';
  }
  return 'text-3xl sm:text-4xl xl:text-5xl min-[1440px]:text-6xl 2xl:text-7xl';
};

/** The tier-lit rule under the verb — the same device as the dotted underline
 *  the question card puts under the verb in the prompt, so a student sees one
 *  gesture in two places. It draws in from the left (`animate-rule-draw`, a
 *  one-shot that ends at rest) when the verb changes. Painted on the stage. */
export const RIBBON_INK_VERB_RULE =
  'mt-4 h-1.5 w-24 rounded-full origin-left animate-rule-draw bg-[rgb(var(--band-rgb))] ' +
  'shadow-[0_0_18px_rgb(var(--band-rgb)/var(--rule-glow))]';

/** The verb's definition. Painted on the stage. Plain `slate-100` at full
 *  strength: 18:1 here, and nothing on this ground is dimmed with `opacity`.
 *
 *  Capped at `max-w-xl` (36rem) below `xl`, where the left column is narrower
 *  than that anyway. From `xl` it fills the column at `text-xl`: the definition
 *  is the hero's second line, and the 36rem cap left the end of the column bare
 *  beside it. `PROSE_BLOCK` balances the lines. */
export const RIBBON_INK_DEFINITION =
  'mt-5 max-w-xl xl:max-w-none text-lg xl:text-xl font-semibold leading-snug text-[rgb(var(--stage-ink-2))]';

/* RIBBON_DETAIL_TIP_ACCENT is gone with `StrategyTip`, which it dressed. The brief
 * itself is `StrategyBrief tone="ink"`, which takes its colours from a table of
 * its own rather than from theme tokens — see the note on `tone` there.
 */

/** The scoreboard across the foot of the stage: marks, band cap, time, terms.
 *  Painted on the stage.
 *
 *  Hairlines are the `gap-px` showing a `bg-white/10` ground between opaque
 *  cells, which is why each cell is a flat fill and not a wash: the lines cost no
 *  elements and cannot misalign with the cells they divide. Two columns below
 *  `sm` — all four stats fit a phone this way, where the old tray hid "Terms"
 *  to make room — and four from there, except from `lg` to 1279px, where the
 *  stage's right column is too narrow for four figures with their units: two
 *  across there, so each figure keeps its cell. */
export const RIBBON_INK_SCOREBOARD =
  'grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-2 min-[1280px]:grid-cols-4 gap-px overflow-hidden rounded-2xl border border-[rgb(var(--band-rgb)/0.8)] outline outline-1 -outline-offset-1 outline-[rgb(var(--band-rgb)/0.8)] bg-[rgb(var(--stage-line)/var(--line-soft))]';

/** One scoreboard cell. A flat fill, a step lighter than the stage, so the
 *  hairlines between cells show. Painted on the stage. */
export const RIBBON_INK_STAT_CELL = 'flex flex-col px-4 sm:px-5 py-3.5 bg-[rgb(var(--stage-cell))]';

/** "Marks", "Band Cap", "Time", "Terms". Painted on the cell. */
export const RIBBON_INK_STAT_LABEL = 't-label mb-1.5 text-[rgb(var(--stage-ink-3))]';

/** The number under each label; its colour is the tier's. Painted on the cell.
 *
 *  Mono, because these four are telemetry: DesignSpec §4 gives `JetBrains Mono`
 *  to "marks, token counts, and system logs", and marks are the first example in
 *  that sentence. `tabular-nums` because a two-digit mark range must not shove
 *  its neighbours along as the verb changes. Large type, so the tier hue's
 *  4.65–10:1 on this ground clears the 3:1 that big text asks for with room.
 *
 *  From `lg` to 1439px the stage's right column is narrow. At 1024px a cell has
 *  about 60px inside its padding, and "5–11 min" at `text-3xl` (about 103px) ran
 *  past it into the next cell. The figure steps down to `text-2xl` there, and
 *  the scoreboard is two cells across from `lg` to 1279px (see
 *  `RIBBON_INK_SCOREBOARD`). Below `lg` the scoreboard is full width and keeps
 *  `text-3xl`. */
export const RIBBON_INK_STAT_VALUE =
  'whitespace-nowrap font-mono text-2xl sm:text-3xl lg:text-2xl min-[1440px]:text-3xl font-black tabular-nums leading-none text-[rgb(var(--band-text))]';

/** The sentence that says what the staircase means: the verb's ceiling, in
 *  words. It is the staircase's headline — the one line of the whole ribbon that
 *  is the point of it — and it used to be a 10px caption under a tray.
 *
 *  Plural rather than "A {TERM} question": eleven of the thirty-eight verbs begin
 *  with a vowel, and "A EXPLAIN question" is what that sentence renders for every
 *  one of them. Painted on the stage. */
export const RIBBON_INK_CAPTION =
  'text-lg sm:text-xl font-bold leading-snug text-[rgb(var(--stage-ink))]';

/** The staircase itself: the ribbon's second centre of gravity, and the picture
 *  of what the verb costs. Six columns rising from tier 1 to tier 6; the ones a
 *  student can reach with this verb are lit in their tiers' hues, the ones above
 *  the ceiling are hatched and dashed — present, and out of reach. Painted on
 *  the stage.
 *
 *  Geometry is ONE scale, which is what the old bar's own comment records as the
 *  thing it kept getting wrong. Band `i` owns `[(i-1)/6, i/6]` of the width; its
 *  step button is centred on that band and is one sixth wide less a gutter, so
 *  the column, its numeral, its label and the Deep Learning Threshold at 50% all
 *  agree by construction.
 *
 *  The three custom properties are the whole of its vertical rhythm: `--plot`
 *  is the tallest column (tier 6), `--label` the row of tier names beneath, and
 *  the `1.5rem` between them is the numeral that sits on every column. They
 *  step down on a phone, where the strip is a third of the width. */
export const RIBBON_INK_STAIR =
  'relative [--plot:6.5rem] sm:[--plot:8.5rem] lg:[--plot:9.5rem] [--label:2.25rem] h-[calc(var(--plot)+1.5rem+var(--label))]';

/** One step: a button that is the column, its band numeral and its tier name
 *  at once, so the target a student aims at is the thing they are looking at —
 *  a column 50px wide and 100px tall, where the old dot was 16px. It is centred
 *  on its band (`left` at the call site, with the translate) and sized by a
 *  `calc` from the band's width.
 *
 *  `group/step` so the column and the label can answer the hover and the focus
 *  of the one control. The focus ring is white and sits on the button's own
 *  rounded top. Painted on the stage. */
export const RIBBON_INK_STAIR_STEP =
  'absolute inset-y-0 z-10 -translate-x-1/2 flex flex-col justify-end cursor-pointer rounded-t-lg group/step ' +
  // The press. A step answers the finger the moment it lands rather than when
  // the selection has re-rendered: it sinks 4% toward its foot, on `transform`
  // only, and comes back on release. `touch-manipulation` and `select-none` so a
  // quick second tap is not a zoom and a long press is not a text selection.
  'origin-bottom touch-manipulation select-none transition-transform duration-150 ease-out active:scale-[0.96] ' +
  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[rgb(var(--stage-ink)/0.8)] focus-visible:ring-offset-2 focus-visible:ring-offset-[rgb(var(--stage-ground))]';

/** A column's band numeral, above it: mono, because it is a figure, and
 *  the secondary or the primary ink because the column it names is ghosted or lit. These are
 *  NOT `aria-hidden`: `contrast.ts` skips everything inside an `aria-hidden`
 *  subtree, and hiding a new block of text from the audit is the blind spot that
 *  let this component's first three contrast defects ship. The button's
 *  `aria-label` is the name a screen reader gets, so the numeral costs it
 *  nothing. Painted on the stage. */
export const RIBBON_INK_STAIR_NUMERAL =
  'block pb-1.5 text-center font-mono text-xs font-bold tabular-nums transition-colors duration-300';

/** The column. Fill, glow and hatch are inline at the call site, because they
 *  come from the tier's `--tier-rgb` and from whether the column is reachable;
 *  this is the shape and the response. `brightness` on hover is a filter and so
 *  paints on the compositor; nothing here is `opacity` over text. The hover is
 *  `can-hover:` — gated to devices that can hover, because on a phone a tap
 *  leaves it stuck at 125% until the next tap elsewhere. Painted on the
 *  stage.
 *
 *  It RISES from its foot when the ribbon is opened, each column a beat after
 *  the one to its left — the staircase builds itself. That is the one
 *  orchestrated moment this surface has, and it is written down as a delay per
 *  column at the call site, so the stagger belongs to the column's position and
 *  not to a class. `transform` only, so it stays on the compositor, and the last
 *  frame is full height, so a reader who has asked for no motion is left with the
 *  whole staircase (and no wait: `index.css` zeroes this one delay for them). */
export const RIBBON_INK_STAIR_COLUMN =
  'relative block w-full rounded-t-lg origin-bottom animate-stair-rise transition-[filter] duration-300 can-hover:group-hover/step:brightness-125';

/** The one-shot flare up the column the reader has just reached, keyed on the
 *  tier at the call site so it replays when the question changes. It is the
 *  bar's `tier-ignite`, growing from the foot of the column. Its fill is the
 *  tier's own hex, inline. Painted over the column. Its peak is half strength
 *  and stays inside the column's box (`tierIgnite` in tailwind.config.js), so it
 *  reads as light on the column rather than a solid block beside it.
 *
 *  `opacity-0` is its RESTING state, not a dim: the flare has a delay, so that it
 *  fires after its column has finished rising, and `tier-ignite` fills forwards
 *  only, so without this the overlay would sit at full strength in the tier's
 *  hex for the length of the delay. It carries no text. */
export const RIBBON_INK_STAIR_IGNITION =
  'absolute inset-0 rounded-t-lg pointer-events-none origin-bottom opacity-0 animate-tier-ignite';

/** The ceiling: a dashed line across the whole staircase at the height of the
 *  verb's tier. Everything lit is at or below it; the columns that climb through
 *  it are the ones this verb will not let you reach. It draws in from the left
 *  when the tier changes. Painted on the stage, over the columns. */
export const RIBBON_INK_CEILING =
  'absolute inset-x-0 z-20 h-0 border-t-[3px] border-dashed pointer-events-none origin-left animate-rule-draw';

/** The Deep Learning Threshold, as a dashed rule down the middle of the
 *  staircase — between tier 3 and tier 4, where a Band 3 cap stops being the
 *  ceiling. Its chip is on the rail above, and the rule reaches up to it.
 *  Painted on the stage, under the columns. */
export const RIBBON_INK_THRESHOLD_RULE =
  'absolute -top-2 bottom-0 z-0 w-px -translate-x-1/2 border-r-2 border-dashed border-[rgb(var(--stage-line)/var(--line-mid))] pointer-events-none';

/** The scale rail above the staircase — the two sides the Deep Learning
 *  Threshold divides the ladder into, and the chip that names the gate.
 *  Painted on the stage.
 *
 *  A row in the flow, which it was not for a long time: it used to hang in air
 *  that belonged to a different element's margin, and deleting that element
 *  dropped it 64px through the footer's divider. The rail occupies its own row
 *  and the chip is positioned inside it, so the only thing either depends on is
 *  this element.
 *
 *  `hidden sm:flex`, the same floor the chip had: below `sm` there is no room for
 *  two captions and a pill across a 360px stage.
 *
 *  Flush to the staircase's own edges, so the captions start and end where the
 *  columns do and the chip's 50% is the threshold's 50%. */
export const RIBBON_INK_SCALE_RAIL =
  'hidden sm:flex relative items-center justify-between mb-2 pointer-events-none';

/** One span's caption, in the stage's secondary ink (13.3:1 on the dark stage,
 *  7:1 on the light one — held by the palette test). Not `aria-hidden`,
 *  for the reason on `RIBBON_INK_STAIR_NUMERAL`. Painted on the stage. */
export const RIBBON_INK_SCALE_SPAN =
  't-label inline-flex items-center leading-snug text-[rgb(var(--stage-ink-3))]';

/** The width a side caption may take: the half of the rail on its own side,
 *  less the chip's half-width and a gap. The chip is centred on the 50% line and
 *  is about 150px wide. At 1024px the staircase column is about 430px, and "Show
 *  what you know" ran into "Deep Learning Threshold" with no gap. Capped, the
 *  caption wraps onto a second line there instead; at 1280px and wider it is
 *  one line. */
export const RIBBON_INK_SCALE_SIDE = 'max-w-[calc(50%-5.5rem)]';

/** The "Deep Learning Threshold" marker on the rail. Painted on the stage, in a
 *  pill that is the stage's own lighter fill, so it sits on the dashed rule
 *  rather than being crossed by it. */
export const RIBBON_INK_THRESHOLD_CHIP =
  't-label absolute left-1/2 -translate-x-1/2 px-2.5 py-0.5 rounded-full border whitespace-nowrap ' +
  'bg-[rgb(var(--stage-cell))] text-[rgb(var(--stage-ink-2))] border-[rgb(var(--stage-line)/0.45)]';

/** A step's tier name, under its column. Painted on the stage. */
export const RIBBON_INK_STEP_LABEL =
  't-label flex h-[var(--label)] items-center justify-center sm:tracking-widest transition-colors duration-300';

/** The five names that are not the reader's current tier. On phones six tracked
 *  labels collide, so only the current one keeps its name below `sm`. The hover
 *  lift is colour, not opacity — the rule this component spent three fixes
 *  learning. */
export const RIBBON_INK_STEP_LABEL_IDLE =
  'hidden sm:flex text-[rgb(var(--stage-ink-3))] can-hover:group-hover/step:text-[rgb(var(--stage-ink))]';

/** The drawer: the six tier cards. A themed surface under the stage — paper in
 *  the light theme, the surface token in the dark one — so the hero is a slab
 *  sitting on a sheet, and the sheet is the ordinary workspace. Opaque in both,
 *  because the aura is `inset-0` over the whole root and would otherwise show
 *  through a translucent fill in one theme and not the other. */
export const RIBBON_DRAWER =
  'relative z-10 p-4 sm:p-6 border-t border-slate-300 bg-white ' +
  'dark:border-white/10 dark:bg-[rgb(var(--color-bg-surface))]';

/** The horizontal tier strip: a carousel of the six tier cards, at every width.
 *
 *  This is the detail to the staircase's overview. The staircase shows all six
 *  tiers at once, one step each; the strip shows the tiers one at a time, with the
 *  selected one in the middle. It was a six-column grid from `xl`, because the top
 *  of the ladder used to be off screen. The staircase now answers that, and a grid
 *  of narrow cards was tall and empty: chips stacked one to a row, with a band of
 *  unused card under the short tiers. Wider cards hold the chips two or three to a row.
 *
 *  Every card can sit in the middle, the first and the last included. The strip's
 *  inline padding is half the strip less half a card, so the end cells can scroll
 *  to the centre. The card width is one custom property, `--tier-card-w`, set here,
 *  so the padding and the cells cannot drift apart.
 *
 *  `snap-proximity`, not `snap-mandatory`. Three things move this strip: the reader,
 *  the auto-scroll that centres the selected tier, and the browser's scroll-into-view
 *  when Tab takes focus into a card off screen. Mandatory snapping contests the last
 *  two. Proximity settles without the argument.
 *
 *  It carries `role="group"` and a name at the call site. Deliberately NOT
 *  `tabIndex={0}`: WCAG 2.1.1 is already satisfied because the verb controls inside
 *  it are focusable, and a tab stop in front of them buys nothing. Do not add one. */
export const RIBBON_STRIP =
  // `relative`, so the cells' `offsetLeft`, which the auto-scroll is built on, is
  // measured from THIS box in every browser. Without it the nearest positioned
  // ancestor, the panel, would be the reference, and its left edge is not the strip's.
  // `ribbon-strip` is the hook `index.css` uses for the drag cursor and the snap
  // switch-off while a mouse drags the strip.
  'ribbon-strip relative flex gap-3 sm:gap-4 lg:gap-5 overflow-x-auto snap-x snap-proximity scrollbar-hide ' +
  // The card width, in one place. On a phone the card takes most of the screen, so
  // its neighbours show at the edges and say there is more. From `sm` it is 320px,
  // and from `lg` 340px, which holds the chips two or three to a row.
  '[--tier-card-w:min(68vw,300px)] sm:[--tier-card-w:320px] lg:[--tier-card-w:340px] ' +
  // Centre padding: half the strip, less half a card, on each side, so the first and
  // last cards can be scrolled into the middle. The 1rem floor keeps a card off the
  // screen edge on a phone, where the strip is narrower than two cards.
  'px-[max(1rem,calc(50%_-_var(--tier-card-w)/2))] ' +
  // Vertical room for the selected card's ring and glow, and the 2px hover rise. An
  // overflow box clips both axes. The glow falls further than it rises (the halo's
  // shadow is `0 20px 56px -10px`, which reaches 38px below the card), so the
  // bottom gets the larger share and no more than the glow needs.
  'pt-3 pb-10 ' +
  // A flick that reaches either end bounces here and stops, instead of chaining to
  // the page or, at the screen edge in Safari, starting the browser's swipe-back.
  'overscroll-x-contain';

/** The strip's frame: the positioning context the two edge fades are placed
 *  against. It is the strip's parent and nothing else, so the fades stay put
 *  while the cards scroll under them. */
export const RIBBON_STRIP_FRAME = 'relative';

/** The two edge fades. Sibling overlays of the strip, drawn in the drawer's own
 *  colour (`index.css`); `aria-hidden` and empty at the call site. */
export const RIBBON_STRIP_FADE_START = 'strip-fade strip-fade-start';
export const RIBBON_STRIP_FADE_END = 'strip-fade strip-fade-end';

/** The pager under the strip: a quiet row of six dots between two chevrons, one dot per
 *  tier. It browses. It centres a tier in the strip and does not select, so selection
 *  stays on the card headers, the chips and the staircase. Painted on the drawer, which is
 *  white in the light theme and the surface token in the dark one.
 *
 *  It is `aria-hidden` at the call site, with `tabIndex={-1}` on every control, because
 *  the tier headers already give a keyboard or screen-reader user this movement (the arrow
 *  keys, Home and End). A pointer convenience should not add eight tab stops beside them. */
export const RIBBON_PAGER = 'flex items-center justify-center gap-1.5 select-none';

/** A pager dot's hit area: 24px square, 32px on a phone, where the thumb is the pointer.
 *  The dot itself is drawn inside it (`RIBBON_PAGER_MARK`). */
export const RIBBON_PAGER_DOT =
  'inline-flex items-center justify-center w-6 h-6 max-sm:w-8 max-sm:h-8 rounded-full touch-manipulation cursor-pointer';

/** A previous or next chevron: 32px, and 44px on a phone. It is dimmed and inert at the
 *  first and last tier, through the `disabled` attribute. Its hover is gated to devices that
 *  can hover, as the rest of the ribbon's is. Painted on the drawer. */
export const RIBBON_PAGER_ARROW =
  'inline-flex items-center justify-center w-8 h-8 max-sm:w-11 max-sm:h-11 rounded-full touch-manipulation cursor-pointer ' +
  'text-slate-600 dark:text-[rgb(var(--color-text-muted))] transition-colors duration-200 ' +
  'can-hover:hover:enabled:bg-slate-100 dark:can-hover:hover:enabled:bg-white/10 ' +
  'disabled:opacity-40 disabled:cursor-default';

/** The dot itself. Its colour is the tier's hue, from `--band-rgb` on the button, and it is set in
 *  `index.css` (`.ribbon-pager-mark*`), not here: the same hue serves both themes, as the halo's
 *  does, and the colour belongs with the other tier colours. Its width says whether it is the tier
 *  now in the middle: a pill when it is, 8px when it is not. Only the width and the colour move,
 *  and both are transitioned there. */
export const RIBBON_PAGER_MARK = 'block h-2 rounded-full ribbon-pager-mark';

/** The centred tier's pill: full strength, 20px wide. */
export const RIBBON_PAGER_MARK_CENTRED = 'w-5 ribbon-pager-mark-centred';

/** Every other tier's dot: 8px, at 60% of its hue, so the centred one reads at once. */
export const RIBBON_PAGER_MARK_IDLE = 'w-2 ribbon-pager-mark-idle';

/** The selected verb's tier: a 2px ring in its hue, set off from the dot by a see-through 2px gap,
 *  so it shows the drawer in either theme. It is applied whether or not that tier is the one in the
 *  middle, so "where I am looking" and "what I have selected" are both legible when they differ. */
export const RIBBON_PAGER_MARK_SELECTED = 'ribbon-pager-mark-selected';

/** One tier card. Its edge comes from `band-edge` (or `band-edge-strong` when it is
 *  the selected tier, set at the call site), its fill from `RIBBON_TIER_CARD_IDLE`
 *  or `RIBBON_TIER_CARD_CURRENT`. Painted on the strip, which is painted on the
 *  drawer.
 *
 *  No minimum height. The strip is a flex row, so every card stretches to the
 *  tallest one's height for free, and the tallest is set by its chips. A fixed
 *  minimum on top of that only added empty space under the short cards. */
export const RIBBON_TIER_CARD =
  'flex-1 min-w-0 relative isolate overflow-hidden rounded-2xl border flex flex-col group/card ribbon-tier-card';

/** The cell a tier card sits in: the strip's flex item. It owns the width
 *  (`--tier-card-w`, set on the strip), the snap point, and the box the auto-scroll
 *  measures. It holds the card and its halo side by side. Splitting them lets the card
 *  clip its own corners (`overflow-hidden`) while the halo, a ring and a glow painted
 *  OUTSIDE the box, is not clipped with it.
 *
 *  `ribbon-tier-slot` is where the position-based focus is set, in `index.css`: the
 *  cell scales by how far it is from the middle of the strip. That is a scroll-driven
 *  animation, so it is off on phones and under reduced motion. */
export const RIBBON_TIER_SLOT =
  'ribbon-tier-slot relative flex flex-shrink-0 w-[var(--tier-card-w)] snap-center';

/** The selected tier's halo: a 2px tier-hued border, a 4px ring and the glow
 *  beneath, all drawn on an overlay that sits over the card and is faded in and
 *  out with `opacity`. The border is the band at full strength; the ring and the
 *  glow are the band at 40% and 85%, which is what makes the selected tier the
 *  most saturated thing in the row rather than only the thickest.
 *
 *  This replaces `transition-all duration-700` on the card, with an overshoot
 *  curve, whose job was to animate the same three things. It did so by
 *  re-painting the card, its masked layer and everything inside it on every
 *  frame — border width, a blurred box-shadow and the fill together — and the
 *  overshoot (`cubic-bezier(0.34, 1.56, 0.64, 1)`) pushed the width and the
 *  shadow past their end values and back, which on a phone read as the card
 *  stuttering to a stop. The halo is rastered once and then only its opacity
 *  changes, which is compositor work: 300ms, ease-out, no overshoot, and it
 *  cannot reflow a neighbour or the card's own contents.
 *
 *  `--band-rgb` is set on the cell, so both alphas come off the one band
 *  palette. The 2px border is drawn here, over the card's own 1px edge, rather
 *  than by widening the card's border: the card is the same box in every state,
 *  so selecting a tier moves nothing inside any card. `z-20` so the glow lies
 *  over the neighbouring cells. No text, and `pointer-events-none`. */
export const RIBBON_TIER_HALO =
  'absolute inset-0 z-20 rounded-2xl border-2 border-[rgb(var(--band-rgb))] pointer-events-none ' +
  'shadow-[0_0_0_4px_rgb(var(--band-rgb)/0.4),0_20px_56px_-10px_rgb(var(--band-rgb)/0.85)] ' +
  'transition-opacity duration-300 ease-out';

/** A tier card with no verb selected anywhere, or one that is not the selected
 *  verb's tier. Painted on the drawer.
 *
 *  It states a FILL and a shadow and no border colour, which is a change. It
 *  used to carry `border-slate-300 dark:border-white/5`, and the call site
 *  also applied the tier's own `border` on the five non-current cards — the
 *  "coloured border specific to the tier for visual cue" the render comment
 *  describes. Only one of those can win, and in the dark theme it was never
 *  the tier: `dark:border-white/5` compiles to `.dark .dark\:border-white\/5`
 *  at (0,2,0) and `border-red-500/50` is (0,1,0). Measured in Chromium, all
 *  five idle cards painted `rgba(255,255,255,0.05)` — one grey, six tiers. In
 *  the LIGHT theme the tier colour landed all along, because the config's
 *  `light:border-red-600` and the neutral `border-slate-300` are both (0,1,0)
 *  and the tier one is written later.
 *
 *  So the neutral goes rather than the tier, and the call site now applies the
 *  tier's border on every card in every state. The tier config supplies both
 *  themes itself (`border-red-500/50 light:border-red-600`), which is why
 *  removing the pair from here does not leave a colour with no partner. */
export const RIBBON_TIER_CARD_IDLE = 'bg-white shadow-sm dark:bg-white/[0.03] dark:shadow-none';

/** Added to the card whose tier the selected verb belongs to. What it states is the
 *  stacking order, `z-10`, above the receded cards at `z-0`, and the card's fill:
 *  `band-fill`, the mark ladder's row fill, drawn a step stronger for the ribbon by
 *  `.ribbon-tier-card.band-fill` in `index.css`. What else marks it is its halo
 *  (`RIBBON_TIER_HALO`) and its solid header (`RIBBON_TIER_HEADER_SELECTED`).
 *
 *  No border width, transform or shadow. `border-2` here, and 1px on the others, once
 *  made selecting a tier re-lay out the card's contents by a pixel mid-transition. The
 *  halo draws the heavier edge over a card that is the same box in every state. The
 *  selected card is full size because it sits in the middle; the scale belongs to the
 *  cell (`ribbon-tier-slot`), not the card. */
export const RIBBON_TIER_CARD_CURRENT = 'z-10 band-fill';

/** Added to a card that is NOT the selected verb's tier, and to all six when no verb is
 *  selected. These cards hold most of the ribbon's verb buttons, so everything on them
 *  stays clickable and in the tab order, and a control a keyboard user can reach has to
 *  be legible.
 *
 *  Nothing here dims. The history is worth keeping because it took three passes to land:
 *  `opacity-50 light:opacity-70` took the card subtitle to a measured 2.72:1, and
 *  `opacity-90` left it AT the floor rather than above it. De-emphasis is carried by
 *  colour, by weight and by the cell's position-based scale, so every reading inside a
 *  receded card is at its own full contrast.
 *
 *  `tier-lift` is a 2px rise on hover. It uses the individual `translate` property, so it
 *  composes with the cell's `scale` and never claims `transform`. It is gated to devices
 *  that can hover (`index.css`), so a tap on a phone does not leave the card raised. */
export const RIBBON_TIER_CARD_RECEDED = 'tier-lift z-0';

/** A tier card's header, which is the "select this tier" control. The card cannot
 *  be a button itself — the verb chips inside it are buttons already — so the
 *  shortcut lives on the header. Painted on the card: on the selected card's solid
 *  fill, or on the idle card's wash (`RIBBON_TIER_HEADER_IDLE`).
 *
 *  A two-row grid, placed by the children's own classes rather than by DOM order:
 *  the icon tile and the band chip share row one, with the tile at the left and the
 *  chip at the right; the name takes row two across both columns. So the chip is
 *  read as the card's top-right corner and the name is still the first thing the
 *  button says to a screen reader (`RIBBON_TIER_HEADER_TITLE` comes before
 *  `RIBBON_TIER_BAND` in the markup). Every header is the same height, because the
 *  name's row is floored to its line count (`RIBBON_TIER_HEADER_TITLE`) and the
 *  header takes its height from its rows.
 *
 *  The focus ring is inset, in a pair: the global outline is drawn 2px OUTSIDE the
 *  button, and the card that holds it is `overflow-hidden`, so it would be clipped
 *  away on three sides. Inset is the shape this button can wear. */
export const RIBBON_TIER_HEADER =
  'w-full text-left grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-3 gap-y-2 px-5 pt-4 pb-2.5 border-b relative cursor-pointer transition-[filter] can-hover:hover:brightness-110 active:brightness-95 touch-manipulation select-none ' +
  // From `xl` the header drops to a tighter inset. The cards are a carousel at every
  // width now, so this is a matter of the header's own proportions, not of a column
  // that is narrow. The two rows stay the same.
  'xl:px-4 ' +
  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-slate-900/40 dark:focus-visible:ring-white/60';

/** The header on an unselected card: a wash of the tier's own hue
 *  (`.ribbon-tier-wash` in `index.css`, from `--band-rgb`), with a rule under it in
 *  the same hue at full strength, and a 1px inset line of that hue above it, so the
 *  wash has a 2px tier rule under it and the tier says where it ends. It was a solid `-100` pastel in the light theme, and six of those in a
 *  row beside the saturated selected card read as a sweet shop. The rule is a pair
 *  because the header sits on a theme surface, although the hue is the same in both. */
export const RIBBON_TIER_HEADER_IDLE =
  'ribbon-tier-wash border-[rgb(var(--band-rgb))] dark:border-[rgb(var(--band-rgb))] shadow-[inset_0_-1px_0_rgb(var(--band-rgb))]';

/** The selected tier's header: the band at full strength, with the sheen the mark
 *  ladder's gutter has (`.ribbon-tier-solid` in `index.css`), under slate-950.
 *
 *  The ink is `slate-950` in both themes because the fill is the same colour in both
 *  (DesignSpec §2, rule 2: a saturated fill on a coloured surface is not a theme
 *  surface). It is 5.1:1 on the weakest hue, purple, at the header's foot, where the
 *  name and its ceiling sit, and 10.5:1 on yellow. The title and the chip inherit
 *  the ink from here rather than naming a colour of their own. Pinned in
 *  `tests/unit/verbRibbonChrome.test.tsx`. */
export const RIBBON_TIER_HEADER_SELECTED = 'ribbon-tier-solid text-slate-950 border-white/35';

/** The icon tile, a 32px square with the app's own line icon in it. It replaced a
 *  system emoji, which is the one thing in the workspace's chrome drawn by the
 *  operating system rather than by the app. It sits in row one, at the left.
 *
 *  Its radius is `rounded-tile`, the role DesignSpec §3 gives an icon tile, so it
 *  is a percentage and reads the same at every size. Structure only: the fill is
 *  `RIBBON_TIER_ICON_SELECTED` or `RIBBON_TIER_ICON_IDLE`, chosen at the call site. */
export const RIBBON_TIER_ICON =
  'row-start-1 col-start-1 w-8 h-8 shrink-0 rounded-tile border flex items-center justify-center ' +
  'transition-transform duration-300 ease-out can-hover:group-hover/card:scale-110';

/** The icon tile on the selected card: white alpha over the solid header, which is
 *  the same colour in both themes, so it needs no partner (DesignSpec §2, rule 2).
 *  It is translucent, so the band shows through it and the tile reads as part of
 *  the header rather than a sticker on it. The glyph is `slate-950`. */
export const RIBBON_TIER_ICON_SELECTED = 'bg-white/35 border-white/60 text-slate-950';

/** The icon tile on an unselected card, where the glyph is the tier's text step.
 *  Its fill is `.ribbon-tier-tile` in `index.css`. */
export const RIBBON_TIER_ICON_IDLE = 'ribbon-tier-tile';

/** The band chip: the ceiling ("≤ B3") as a small pill in the card's top-right
 *  corner. It replaced the mono "Up to Band N" line that sat under the name, which
 *  took a row of its own on every card. It is a figure, so it is the mono face,
 *  the one the ribbon's scoreboard sets its numbers in (DesignSpec §4).
 *
 *  Row one, at the right. The visible text is aria-hidden and a screen-reader-only
 *  "Up to Band N" sits beside it, so the words survive for assistive technology
 *  and for tests, while the sighted reader gets the compact form. Structure only:
 *  the colour is `RIBBON_TIER_BAND_SELECTED` or `RIBBON_TIER_BAND_IDLE` plus the
 *  tier's text step, chosen at the call site. */
export const RIBBON_TIER_BAND =
  'row-start-1 col-start-2 justify-self-end inline-flex items-center h-7 px-2.5 rounded-full border ' +
  'font-mono text-xs font-semibold leading-none tabular-nums whitespace-nowrap';

/** The band chip on the selected card: white alpha over the solid header, the same
 *  in both themes, and `slate-950` ink, which is 8:1 or better over it. */
export const RIBBON_TIER_BAND_SELECTED = 'bg-white/35 border-white/60 text-slate-950';

/** The band chip on an unselected card: the tier's tint and edge
 *  (`.ribbon-tier-band` in `index.css`), with the tier's text step at the call site. */
export const RIBBON_TIER_BAND_IDLE = 'ribbon-tier-band';

/** The tier's name, the words the six cards are told apart by. It leads the button
 *  and is in row two, across both columns.
 *
 *  Built from `.t-display` and the three utilities rather than from `.t-section`,
 *  which sets its own size and tracking and cannot be adjusted from a call site.
 *  The face and weight are shared; the size and tracking are sized for this row.
 *
 *  It WRAPS, where it once truncated, and is clamped at three lines. From `sm`
 *  the card is 320px or wider and the longest name sits on one line, so the row
 *  is as tall as its text. On a phone the card is narrower and a long name takes
 *  two, so the floor reserves two there: one long name cannot then push its own
 *  header out of step with the five beside it. */
export const RIBBON_TIER_HEADER_TITLE =
  'col-span-2 row-start-2 max-sm:min-h-[2.25rem] t-display uppercase italic text-sm tracking-[0.06em] leading-tight line-clamp-3';

/** What the tier asks of the writer, under its header. Painted on the tier
 *  card body. */
export const RIBBON_TIER_SUBTITLE =
  'px-5 xl:px-4 pt-3 text-[11px] font-medium leading-snug relative z-10';

/** The subtitle on the current tier's card, which is the one card the reader is
 *  meant to be reading. */
export const RIBBON_TIER_SUBTITLE_CURRENT =
  'text-slate-700 dark:text-[rgb(var(--color-text-primary))]';

/** The subtitle on the other five cards — the text A2 measured at 2.72:1.
 *
 *  `slate-600` rather than the `slate-500` it was, because opacity does not
 *  cost contrast the way the plan's arithmetic assumed: it composites the text
 *  TOWARDS the background, and the loss is far from linear. Measured in the
 *  browser: `slate-500` on the card reads 4.81:1 at rest and **3.91:1** under
 *  `opacity-90`, still under the 4.5 floor — `opacity-95` would only reach
 *  4.34:1. `slate-600` under the same dimming measures 5.8:1. The dark theme
 *  keeps its muted token, which is not dimmed against a near-black card in the
 *  same way. */
export const RIBBON_TIER_SUBTITLE_IDLE = 'text-slate-600 dark:text-[rgb(var(--color-text-muted))]';

/** One verb chip. The selected/unselected fills are the tier config's, at the
 *  call site. Painted on the tier card body. */
export const RIBBON_VERB_CHIP =
  't-label px-3 py-1.5 max-sm:min-h-11 rounded-xl border touch-manipulation select-none cursor-pointer ' +
  'transition-[transform,background-color,border-color,color] duration-200 ease-out active:scale-95';

/** An unselected verb pill. Its tint and edge are `.ribbon-verb-chip` in `index.css`,
 *  drawn from the card's `--band-rgb`, so a pill is filled in its tier's hue in both
 *  themes; its text is the tier's text step at the call site. Only the unselected pills
 *  wear it: the selected pill keeps the tier's solid fill, which must not be re-tinted
 *  on hover. */
export const RIBBON_VERB_CHIP_IDLE = 'ribbon-verb-chip';

/** The collapsible panel's motion, as a transition and not a state: the row track
 *  and the fade, on their own clocks. The open/closed values (`grid-rows-[1fr]`
 *  and `opacity-100`, or `0fr` and `opacity-0`) are applied at the call site.
 *
 *  Two properties named, where it was `transition-all duration-500 ease-in-out`.
 *  `all` is whatever changes, and on a panel holding the whole stage that is a
 *  larger claim than it looks; naming the two means nothing else can ever be
 *  swept into the animation by a later edit.
 *
 *  The curve is the iOS sheet curve, `cubic-bezier(0.32, 0.72, 0, 1)`: it leaves
 *  fast, so the panel answers the tap on the first frame, and settles slowly, so
 *  it arrives instead of stopping. `ease-in-out` did the opposite — a slow start
 *  after a tap, which reads as lag, and a hard stop. The fade is shorter than the
 *  height (320ms against 420ms), so by the time the panel has finished moving the
 *  content has finished arriving.
 */
export const RIBBON_PANEL =
  'relative z-10 grid [transition:grid-template-rows_420ms_cubic-bezier(0.32,0.72,0,1),opacity_320ms_ease-out]';
