# Design Language & Style Specification (v2.2.1)

## 1. Design Philosophy

**Cognitive Clarity First**: The interface is designed to reduce cognitive load while providing deep context. It uses a split-pane architecture to keep the user's work (Writing) and the AI's assistance (Context/Feedback) visible simultaneously.

**Luminous Progression**: The UI is "alive" and reacts to user progress. The **Editor** and **Action Buttons** shift through a chromatic scale (Slate -> Emerald -> Sky -> Indigo) as the response quality and word count increase.

**The "Studio" Aesthetic**: A premium, professional feel achieved through:

- **Cubic Mesh Textures**: Subtle SVG overlays used in headers and cards to provide tactile depth.
- **Glassmorphism**: Heavy use of `backdrop-blur-3xl` and semi-transparent surfaces (`bg-surface/80`).
- **Aurora Motion**: Deep-layer animated blobs in the background to prevent a static feel. They hold still while the student is writing (the response has focus), to spare the processor and battery, and drift on from where they were afterwards.

## 2. Colour System

### Brand & Tier Colors (Semantic)

The application uses a 6-tier system mapped to NESA Command Verbs:

- **Tier 1 (Retrieving)**: Red (`#ef4444`) - Recall, Define.
- **Tier 2 (Comprehending)**: Orange (`#f97316`) - Describe, Outline.
- **Tier 3 (Applying)**: Yellow/Amber (`#f59e0b`) - Apply, Calculate.
- **Tier 4 (Analysing)**: Green/Emerald (`#10b981`) - Explain, Analyse.
- **Tier 5 (Synthesising)**: Blue/Sky (`#0ea5e9`) - Discuss, Synthesise.
- **Tier 6 (Evaluating)**: Purple/Indigo (`#6366f1`) - Evaluate, Justify.

### Chromatic Progression (Editor States)

1.  **Draft** (0-15%): Slate themes, focused on initial input.
2.  **Forming** (15-40%): Emerald themes, indicates a viable response is taking shape.
3.  **Polishing** (40-75%): Sky/Blue themes, indicates structural completeness.
4.  **Mastery** (75%+): Indigo/Purple "Glow", indicates potential Exemplar (Band 6) quality.

### Light Theme Parity

The app was drawn dark-first, so light is where colour quietly goes missing.
Five rules. The two numbered 0 are the ground the other three stand on and were
both missing for most of this app's life; of the rest, the second is the one
that gets broken, and the third is the one that gets re-derived from scratch
every time it is broken.

**0. Both themes have a depth ladder, and light's runs the other way.**

Depth in the dark theme is luminance — the page at `10 15 26`, a card at
`18 24 38`, something lifted above the card at `30 41 59`. Translated
token-for-token into light, those became `248 250 252` / `255 255 255` /
`255 255 255`: a card sat ΔL\* 1.8 off the page it was on, and `surface` and
`elevated` were literally the same white. Every boundary in the light theme was
therefore carried by a 1px border, and those borders were alphas tuned against
near-black (see rule 2). The result is the "white on white" a bright monitor
turns into a lightbox.

The light ladder is now built on the relationship a light interface actually
has — **paper is the bright thing, and the desk it sits on is not**:

| token                         | light         | job                                                                                 |
| ----------------------------- | ------------- | ----------------------------------------------------------------------------------- |
| `--color-bg-base`             | `226 232 240` | the desk                                                                            |
| `--color-bg-surface`          | `255 255 255` | the paper — unchanged, because it is what ~520 hard-written `bg-white`s already are |
| `--color-bg-surface-elevated` | `248 250 252` | a strip or menu lying **on** the paper                                              |
| `--color-bg-surface-inset`    | `231 237 244` | a well cut **into** the paper                                                       |
| `--color-bg-surface-light`    | `215 222 233` | a chip raised off the paper                                                         |

Note the direction. In dark, `elevated` is **lighter** than `surface`; in light
it is **darker**. Elevation reads as separation from the surface, and which way
that runs flips with the theme, because white has no headroom above it. An
"elevated" token that is brighter than the card it sits on is the light theme's
version of the mistake rule 2 describes.

`tests/unit/surfaceLadder.test.ts` holds both halves — a card at least ΔL\* 3
off its page, and no two rungs the same colour — in **both** themes. It measures
in ΔL\* rather than in a WCAG contrast ratio on purpose: WCAG contrast is built
for text and carries a `+0.05` that swamps the luminances near black, so the
same perceptual step scores 1.08:1 on the dark ramp and 1.23:1 on the light one.
Held to a ratio, the check would either wave the light defect through or fail
the dark theme for a step that has always been fine.

The corollary, and the thing that actually breaks when the ground moves: **a
literal is not a token.** Anything painting "the page's own colour" — a fade
that ends in it, a gap cut through a bar to show it — names `bg-base` /
`from-base`, never a `slate-50` measured off the screen once and written down.
The verb ribbon had two of those, each with a comment recording the value it had
been measured at, and both would have gone on painting near-white slots on a
page that is no longer near-white.

**0b. A theme pair has a DIRECTION, and it is not the same for ink and fills.**

For TEXT the rule is one line — **the light side is the higher Tailwind step**,
because ink has to move opposite to its ground. `text-slate-600
dark:text-slate-400` is right; `text-slate-400 dark:text-slate-500` is that
declaration with its two values swapped, and a swapped pair is the wrong tone on
_both_ grounds rather than one. Six shipped that way, between 1.25:1 and 4.34:1,
including a criterion number whose own comment said it existed to be read out
loud. `tests/unit/themePairDirection.test.ts` holds it.

For a FILL or a BORDER the relationship reverses, and the check deliberately
does not look at them: a divider is _darker_ than white and _lighter_ than
near-black, so `bg-slate-300 dark:bg-slate-700` is correct and reads as inverted
to the ink rule. Nineteen such pairs are in the codebase and every one is right.

**1. A tint must be visible against the surface it is on.** Dark surfaces are
near-black, so an alpha wash (`bg-<hue>-500/10`) reads clearly. Light surfaces
are white, where the matching `-50` shade is a ~2% difference and effectively
is not there. The light steps are therefore one stop deeper than their dark
counterparts _look_: `-100` for a surface wash, `-200` for a tile sitting on
one. `getBandConfig` is the source of truth and `bandColors.test.ts` pins it.

**2. Whether a white-alpha token needs a light partner depends on what is
BEHIND it, not on the token.** This is what makes a blanket find-and-replace
the wrong tool — most white-alpha classes in this codebase are already correct:

- **On a coloured gradient or a modal backdrop** — the editor header, the
  verb ribbon's tier tile, the marking report's header tiles, and the icon tile and band chip on
  its selected tier card, `bg-black/80` scrims. These are the same colour in both themes, so
  `bg-white/20` and `border-white/20` are right as written and must be left
  alone.

  This example has moved three times. It used to read "the ribbon header", and
  that surface is gone — the verb ribbon's header was a full-bleed tier gradient,
  then a glass rail, then the same row every accordion wears, and is now a themed
  banner — light in the light theme, dark in the dark — over a dark stage (see
  "The hero" in §3), with its tier colour on a 32px tile. It
  later named the ribbon's detail-card icon, which went when that card stopped
  being a wash of the tier. The rule is unchanged; only the illustration moved.
  Check what a class is painted on, not what this list happened to name when it
  was written.

- **On a theme surface** — anything over `--color-bg-surface`, a `bg-white`
  card, or a `slate-100/200` track. Here white-alpha is invisible in light
  mode, and the element silently loses its ring, rim, tick or divider. These
  need an explicit pair: `ring-slate-900/10 dark:ring-white/10`.

When auditing, the question is never "is this class dark-only?" but "what is it
painted on?".

**3. Never de-emphasise text with `opacity`. Change the colour instead.**

Opacity does not scale a contrast ratio — it composites the text _towards_ its
background, and the loss is far from linear. That is why the arithmetic is
never what it looks like, and why every fix that tried to keep the dimming and
just soften it has come back:

| what shipped                                                    | measured        |
| --------------------------------------------------------------- | --------------- |
| `slate-500` on a card, undimmed                                 | 4.81:1          |
| the same text under `opacity-90`                                | 3.91:1          |
| the same text under `opacity-70`                                | 2.66:1          |
| `slate-500 opacity-80` on the insights panel                    | 3.22:1          |
| `slate-500 opacity-60` on the editor's spent-strategy row       | 2.30:1          |
| the exemplar caption's band tone, undimmed / under `opacity-80` | 9.37:1 / 5.62:1 |

An `opacity` on an ancestor is the same fault at a distance and is harder to
see: it reaches every reading inside that subtree, including 32 buttons' worth
of text in the verb ribbon's case, and nothing in the class list of the failing
element mentions it.

De-emphasis is a job for tone, weight and size, all three of which are
measurable at the element that wears them:

```
- <span className="text-slate-500 opacity-70">
+ <span className="text-slate-600 dark:text-slate-400">
```

The exemption is anything that is not read: a decorative wash, a mesh overlay,
a gradient scrim, an icon that repeats an adjacent label. Opacity on those is
fine and common. The rule is about text.

`tests/unit/textDimming.test.ts` holds this at zero across `components/` and
`utils/`, with four named exemptions that each carry their reason: two disabled
controls, which WCAG 1.4.3 exempts, one deliberately blurred `aria-hidden`
teaser, and one decorative glyph. It shipped as a per-file count over eleven
recorded sites; the count was replaced once those were read, because a number
records how much debt a file carries and nothing about whether any of it is a
defect — and it failed on the fix as loudly as on the regression.

It also matches the band palette, not just spelled-out Tailwind tones. A colour
that arrives as `${bandConfig.text}` puts no `text-purple-300` in the source for
a pattern to find, so four band-coloured lines carried an `opacity` the check
never looked at while it reported a clean sweep — the worst thing a guard can
do. The last of them was `opacity-60` stacked on `animate-pulse`, which is
itself an opacity animation.

`tests/e2e/light-theme.spec.ts` is the other half, and the better one: it
MEASURES rather than pattern-matches. It only sees states it is driven into,
though, so the two are complementary — the sweep proves a ratio, the unit test
covers everywhere the sweep has not reached yet.

**Which variant to write in new code.** Light is the base and `dark:` carries
the override — `bg-white/80 dark:bg-[rgb(var(--color-bg-surface))]/70` — as in
`utils/panelStyles.ts`, `components/PdfExportOptions.tsx` and
`utils/headerChrome.ts`. That is the Tailwind-native form, and putting the pair
in one place makes the §2 audit above a reading exercise rather than a search.
The project-local `light:` variant (`tailwind.config.js`) remains
valid and existing components are **not** being migrated, because `App.tsx`
maintains both the `.dark` class and `[data-theme='light']`. Expect to meet
both idioms; write the new one.

**4. Four guards cover what rules 0–3 cannot see.** Each was added after a
round-1 defect that no committed test could have caught:

- **`npm run check:build`** (in `test:all`) runs `vite build` and the two chunk
  checks CI runs after it. A staff-only module imported by an eager component
  joined the first load and failed CI while every unit test passed.
- **Text over gradients** (`light-theme.spec.ts`, "text over gradients"). The
  solid-background sweep skips text on an image, so white text on the band and
  amber gradients (1.9–2.8:1) was never measured. The guard measures each run
  against every colour its gradient can paint, worst case, in both themes. It is
  not ratcheted. It found the band headers' white labels, the Plus chip and the
  feedback highlights, and those were fixed in the components, not in the guard.
- **Stark surfaces** (`light-stark-surfaces.spec.ts`). A painted surface over
  20,000 px², within 1.08:1 of white, on a white parent, with no border or
  shadow and no 1.1:1 step, is a defect: the white slab on the white page that
  rule 0 describes. It walks computed styles and hit-tests, not pixels, so it is
  deterministic and names the element.
- **A border carries its own alpha** (`edgeToken.test.ts`).
  `--color-border-secondary` is pure white in the dark theme, because it is only
  ever meant to be thinned (`…]/20`). Written bare it is a solid white box in
  dark and looks right in light, which is how 99 of them reached 31 files. Reach
  for `border-edge`, `divide-edge` or `bg-edge`: finished in both themes.

The browser draws tick boxes, radio buttons and drop-down lists itself, and
paints them for a light page unless told otherwise. `index.css` sets their
`color-scheme` once per theme, so a call site adds only an `accent-*`. A
drop-down in a dialog takes `CREATOR_SELECT`, whose arrow sits inside the
padding instead of against the border.

## 3. Component Patterns

### Layering & Hierarchy

- **Base**: Deep deep-sea navy (`#0a0f1a`) with noise and radial gradients.
- **Surface**: Card containers with 1px border (`white/10`) and slight elevation.
- **Inlay**: Darker, recessed wells (`bg-surface-inset`) for inputs and code blocks.

### Interaction States

- **Haptic Buttons**: Heavy shadows, 105% hover scaling, and active state compression (95%).
- **Syllabus Nodes**: Circular "nodes" in the navigator indicate path completeness with pulsing glows.

### Keyboard Reach

The rule: **a keyboard user must be able to reach exactly what is on screen —
no more, no less.** Both halves get broken in the same way, by treating a visual
state as if it were a DOM state.

- **Modal dialogs** (`aria-modal="true"`) must use `useFocusTrap`. The
  attribute tells assistive technology the rest of the page is inert; only the
  trap makes that true. Put the ref on the element carrying `role="dialog"`
  and give it `tabIndex={-1}`. The hook also restores focus to whatever opened
  the dialog — without that, closing a modal drops a keyboard user back at the
  top of the document.
- **Non-modal popovers** (`role="dialog"` _without_ `aria-modal`, e.g.
  `PdfExportOptions`) must NOT trap. The page behind them is live and Tab is
  expected to move on.
- **Collapsed disclosures** need `inert` while shut. The grid-rows animation
  takes a panel to zero height, which is a visual collapse and nothing more —
  its buttons stay in the tab order and in the accessibility tree. `inert`
  costs nothing visually, unlike hiding the content, which fights the
  animation.
- **A set of buttons is a group, not a tab list or a toolbar.** The mode switch and
  the scenario slide toggle are `role="group"` with `aria-pressed`; the maths symbols
  are a plain `role="group"` of buttons that insert text. `tablist` and `toolbar`
  promise arrow-key movement, Home and End, and one tab stop for the set; a control
  that does not implement that model must not claim the role.

Both concerns arbitrate by stack, matching `useEscapeKey`: only the topmost
surface acts, because dialogs do open over each other.

### The navigator bar and its pickers

- **The path is 13px from `lg`** (11px below), because it is the thing to read there.
  Short names keep their full width. Only a long name shrinks, and only to a floor for
  its level (`--crumb-floor`: half an em a character, up to 6em for an ancestor and 12em
  for the deepest level). A short name cut to "Cont…" reads as nothing, which is why the
  short ones are exempt. Below `sm` the path does not shrink at all: it scrolls to the
  deepest level.
- **Marks and band leave the bar below `xl`.** The prompt card repeats them, so the bar
  keeps the path, and the verb chip's title carries what is left out.
- **A picker menu opens on the side with more room**, above its trigger when there is
  more space there. It scrolls within the smaller of 480px and 60% of the viewport. When
  neither side has room for that, it is still held on screen so every option can be reached.
- **A locked option stays a live control.** Clicking it, or pressing Enter, opens the
  upgrade request. It must not do nothing: a student who cannot see why nothing happened
  will not find the upgrade.
- **Single-pick lists close on a choice; a multi-pick list stays open while ticking**
  (`keepOpenOnSelect`). It is an `aria-multiselectable` listbox, and each row reports its
  own state as `aria-selected`. Tab closes any list.

### The question card's corner and foot

Two rules, both from the two-column layout, where the question card is only ~490px
wide at 1280.

- **The foot wraps; it never scrolls.** The brief button ("Read before you write"),
  the AI auto-link wand and the outcome chips are one `flex-wrap` row, with the flag
  fixed at the right. It was a nowrap row with a horizontally scrolling chip strip in
  the middle, and at 1280 the strip was left a few pixels: the second outcome code
  was clipped to "S…" with no scrollbar to find the rest. Every chip shares
  `FOOTER_CHIP` (36px, 44px below `sm`, `whitespace-nowrap`), so a code is whole or it
  moves to the next line. `workspace-chrome.spec.ts` checks every footer button is
  inside the card, uncut and unscrolled at 1600, 1440, 1280, 1024 and 390.
  The chips' line is set by the footer's own width (`.outcome-footer`, a container
  query), in three steps: below 25rem they take a row of their own under the button;
  from 25rem they sit on the button's row, and a pair drops its decorative target
  icon below 32rem so both fit beside "Read before you write"; from 32rem everything
  is inline with its icons. The brief button is a book (it is read); the flag's rest
  edge is neutral, and amber only while a flag is open.
- **The reading size lives in the heading's corner.** `CARD_HEADER_CORNER` stacks it
  (`CARD_HEADER_ZOOM`, 28px) over the stat bar on the header's floor, so the bar is
  still level with the writing card's across the gap, and the header stays under the
  96px ceiling. On a phone the corner is one 44px row, reading size left and bar
  right. In the header it is reachable in Focus Mode, where a footer with no linked
  outcomes is not drawn at all. The bar is found by `data-card-bar`, not by position.
  In exactly that case the flag joins it there, as a pill of the same size beside the
  reading size: anyone can raise a flag, so it cannot go with the footer.

The info sheets opened from the card take their facts from existing data:
`QuestionExpectations` states a question's word range (`getFullMarkWordRange`), time
(`getRecommendedTime`, the figure the metrics strip counts down from) and what a
full-mark answer holds (`getStructureExpectation`). It is in the outcome brief and the
verb guide, and is not repeated by either.

### The writing card's footer and header tools

- **Three groups, in one order at every width.** On the left, the draft's status: the
  word count, then whether it is saved. In the middle, readiness: the meter takes the
  spare width from `lg`. On the right, the free-markings count, then Evaluate. Gaps are
  12px inside a group and 16px between groups. Below `lg` the footer wraps to two rows;
  the reading order is the same, so a screen reader hears one sequence at every width.
- **The band is stated once,** in the header's chip. The footer does not repeat it, and
  the completeness word lives on the readiness meter and nowhere else in the footer.
- **"Saved" is only ever true of the store.** When the save to this device fails the
  footer says "Not saved", and never "Saved" while the store refuses writes.
- **An empty draft's Evaluate is `aria-disabled`, not `disabled`,** and points at its
  reason through `aria-describedby`. A disabled button leaves the tab order and takes its
  reason with it, so a keyboard or screen-reader user would not learn why it is off.
- **Header toolbar buttons are 32px from `sm`,** and 44px below, which is the touch size.
  The mode labels "Coach", "Exam" and "Focus" are spelt out from 1600px wide; below that they
  are icons, so the tray stays on one line and the header keeps its height.

### A notice on the writing card is one line

The card has a fixed height, so whatever is added above the writing area is taken
from it. Draft sync listed the versions it had kept there in full, and a response
with two of them had nowhere left to write. A notice says what happened in one
line, with one button; what there is to read or choose opens in a dialog
(`DraftSyncPanel` and `DraftVersionsModal`, `GuestDraftNotice` and `GuestDraftModal`).
The grounds are in `utils/noticeStrip.ts`. A notice about the question rather
than the draft, such as `CourseLockNotice`, goes across both cards, or the writing
card starts lower than the question beside it.

### Focus Mode and Exam Mode on desktop

On a desktop Focus Mode opens with the question in view: the layout's top edge, the
question card, is scrolled to the top of the window when the page was scrolled
elsewhere. The writing card's own scroll brought the writing area to the top instead,
which left the question above the fold on a laptop. On a phone the writing card still
comes to the top, as it always did.

On a short window (at least 1280px wide and no taller than 819px; `FOCUS_SHORT` in
`utils/cardChrome.ts`) Focus Mode gives the writing area back the height its chrome
took. Only in Focus Mode, and only at that size: the writing card's header is one row
of 56px (the band line hidden, the title on the row with the verb or the Exam label);
the strategy strip is one 44px row (the verb and "How to answer", the definition
left out); the footer is trimmed to stay within 60px; and the question card's corner
puts the reading size, the flag and the marks and band chips on one row. Measured at
1280x720 this lifts the writing surface from 5 ruled lines to 7 or more. Taller screens
and phones keep the full headers, which is what the media query is for.

In Exam Mode the footer's "Exam conditions" text is replaced by the exam clock: the
same figure and caption as the strip above (`05:07 left of 6 min`, or `+00:42 over 6
min` in the overrun tone). The strip keeps the running clock and its spoken name. The
footer copy is hidden from assistive technology, because it is a second visual copy.
It is shown so the clock can be seen without scrolling, and its line does not change
the footer's height.

The clock has no pause or reset. A sitting does not stop while the student thinks, so
the controls are removed rather than disabled, and the clock is read from the wall clock:
a hidden tab catches up when it is shown again. Leaving Exam keeps the elapsed time.

Exam Mode also puts the aids away. The command verb reference bar is not rendered
(it is the verb guide, which is assistance), and the question and scenario text are
set plain: no verb or syllabus-term highlights, no colour and no click target on a
term. The writing surface already turns its highlights off in Exam Mode.

Handing in ends the sitting. Evaluate in Exam Mode switches the workspace back to Coach as
the response goes for marking, so the aids come back and the exam clock stops at the time
it had reached (Coach waits for writing). The placard says exactly that.

Focus Mode also leaves out the corner notices that its writing card would sit over: the
healthy connection dot (`focus-hides-healthy-dot` in `index.css`; a degraded connection
still shows) and the admin API usage counter.

Exam Mode, side by side, fills the window. With nothing put away beside the writing card
but the conditions row, the question and the writing card take the height down to that row
(`EXAM_CARD_FIXED_RESERVE` in `utils/layoutConstants.ts`), so the writing area is the height
of the screen. The conditions row is one line of explanation with its way back, and the timer
strip sits level with it. The clock in the writing card's footer steps aside where the strip
is on the same screen (1280px wide and 800px tall or more); shorter windows keep it, because
the strip is below the fold there.

Focus Mode's Wide arrangement sets the question, its scenario and the writing lines across the
full width of the card, with normal padding, as §4 "Measure" asks. There is no narrow centred
column. The question, the scenario and the writing text share one left edge: the writing text's
inset (`px-5 sm:px-7`), which the prompt body takes in Wide and Stacked. At 1920 wide a line runs
about 200 characters at the reading size. Stacked is the arrangement for shorter lines, and its
column grows with the window too (`FOCUS_STACKED_COLUMN` in `utils/focusLayout.ts`): three
quarters of it, from 1024px up to 1440px, or about 155 characters at 1920. The draft check and
the reference panels under the writing card take the same width as the cards.

### Radius

Radius is chosen by ROLE, from `theme.extend.borderRadius` in
`tailwind.config.js`. Never write an arbitrary `rounded-[Npx]`.

| Token                       | Value      | Role                                                                                      |
| --------------------------- | ---------- | ----------------------------------------------------------------------------------------- |
| `rounded-surface`           | 32px       | A modal shell or a workspace card — the outermost box of a surface floating over the page |
| `rounded-surface-inner`     | 30px       | That surface's inner edge: a header or footer inside its border                           |
| `rounded-panel`             | 20px       | A section within a surface: an accordion, a reference panel, a bordered block             |
| `rounded-tile`              | 32%        | A fixed-size square: an icon tile, an avatar, a badge                                     |
| `rounded-xl` / `rounded-lg` | 12px / 8px | Controls, and the smaller controls nested inside them                                     |
| `rounded-full`              | —          | Pills, dots, avatars                                                                      |

Two things this replaced. Arbitrary values had drifted to ten — 14, 18, 20, 24,
28, 30, 32, 36, 40, 44, 48px — across four real jobs; modal shells alone used
five of them. And `rounded`, `rounded-sm` and `rounded-md` (4, 2 and 6px) sat
around `rounded-lg` doing the same job at near-identical values.

**Why the scale is not flatter.** Radius has to decrease with nesting: a chip at
its card's radius reads wrong. So `xl`/`lg` stay as a pair, and `2xl` remains on
cards that are neither a surface nor a panel. Collapsing everything to one value
would be a simpler rule and a worse interface.

**`rounded-tile` is a percentage on purpose.** The same 32px on a 56px tile and
a 112px one reads as two different shapes; a percentage keeps the corner
proportional at every size. It is the one place a non-token radius was doing
real work rather than drifting.

**`surface` and `surface-inner` move together.** A `rounded-surface` box with
`border-2` has an inner edge of 32 − 2 = 30px, which is what a header or footer
sitting inside it must use, or the corner shows a sliver of the wrong curve.
Change one and change the other.

### Elevation

Two steps, and one effect:

- `shadow-sm` — resting. A panel sitting on the page.
- `shadow-lg` — lifted. A modal, a popover, a dragged item, and every
  `hover:`/`focus:` lift. An interactive shadow always means lift, whatever step
  it was written at; a hover that resolved to the resting step did nothing.
- `shadow-inner` is not an elevation and is unaffected.

Band glows (`getBandConfig().glow`) are part of the colour system, not this
scale, and keep their own coloured shadows. Three modal shells keep a bespoke
`shadow-[0_64px_128px…]`: a deliberately deep shadow no step on this scale
provides.

### The hero

One surface in the application is allowed to be louder than the rest, and it is
the verb ribbon (`components/CommandVerbHierarchy.tsx`). It explains the single
fact that decides a student's ceiling — **the command verb caps the band** — and
the design makes that fact the picture: the verb is set at poster scale, and a
staircase of six tier columns shows how far it lets a response climb.

The drawer under the stage is a centred carousel at every width. The staircase is the overview, with all six tiers at once, and the carousel is the detail: one card at a time, the selected tier in the middle and its neighbours a step smaller either side. On a desktop the cards scale by position, so the middle reads as the one in focus; a phone, or a reader who has asked for less motion, gets the same carousel at full size, and a pager of six dots browses it without selecting. Do not bring back a grid at `xl`: the staircase already shows the whole ladder, and narrow, tall cards stack the chips and leave the short tiers half empty.

**The ribbon is still the loudest surface, on purpose.** A workspace where every
panel is loud has no hero, only noise. The accordions, the tier cards and everything
else stay calm so that this one does not have to compete with them.

**Three reference panels are secondary heroes, and the ribbon outranks them.** The
Syllabus Terms, Marking Guide and Sample Answers panels are where a student does the
reading that the ribbon sends them to, so they are drawn richer than a calm
accordion. They are not drawn like the ribbon. The ribbon owns the display type,
the staircase and the stage; a panel owns a solid tile, a wash, a fill and a lit
edge, and nothing it draws is larger than the ribbon's verb.

All three read the question's ceiling band (`questionCeilingBand` in
`utils/markingGuideParse.ts`), so their headers agree with each other and with the
guide's rows beside them. The panels are `AccordionSection` with `hero`, and the
treatment is stated in `utils/ladderChrome.ts`:

| Element   | Secondary hero                                                                                                 | Why                                                                                                                                                               |
| --------- | -------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Gutter    | Solid band fill (`solidBg`), the figure as mark over total ("5/6") in mono numerals, in the band's `solidText` | A figure has to read against a full band, not against a wash. Every pair is held at AA by `bandColors.test.ts`                                                    |
| Row fill  | `band-fill`: the band at 18% from the gutter, fading to 7% at the right, with a faint top sheen                | A pale wash let the gutter carry all the colour. The alpha is the limit: the verb highlight is sky text on the fill, and it must hold 4.5:1 on the strongest tint |
| Header    | `band-header-wash`: the band at 16%, fading to the band's own hue at zero alpha (not `transparent`)            | Safari takes `transparent` through grey on a gradient                                                                                                             |
| Icon tile | 40px solid tile with `band-glow`, so the first thing the eye lands on in the header                            | The tile is the one solid thing in an otherwise tinted header                                                                                                     |
| Open      | `band-lit`: the panel's edge at 50% of the band, and a soft tier glow beneath it                               | The open panel is the one being read, so it says so. It is on the panel root and `PANEL_SURFACE` stays the root's class                                           |
| Motion    | None added. The existing transition on the panel is neutralised by `prefers-reduced-motion`                    | A lit edge is a state, not an animation                                                                                                                           |

The band reaches every part of a hero through `--band-rgb`, set once on the panel
root, so no colour is written at a call site. The lit edge is written `:root .band-lit`
because the panel's dark-theme border is a `.dark .` selector with two classes of
specificity, and one class would lose to it.

What makes it a different object, and not a bigger panel:

| Decision | The hero                                                                                                    | Why                                                                                                  |
| -------- | ----------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| Rank     | `rounded-surface` (32px), the workspace cards' radius                                                       | Panels are 20px. The radius says this is a card, not reference material                              |
| Ground   | A **stage with its own palette per theme**: near-black in the dark theme, a soft slate-50 tint in the light | A spotlit stage in the dark theme; a lit sheet, not a black slab, in the light one                   |
| Banner   | The header bar is **themed**: white in the light theme, the stage itself in dark                            | A dark bar among white panels is the one defect a contrast audit cannot see (see below)              |
| Light    | The tier's own hue, from one custom property (`--band-rgb`), as an aura and edge                            | The six tier colours carry meaning, so the accent is not a free choice and changes with the question |
| Type     | The verb in Inter 900 italic caps, up to 96px, sized to the word                                            | The display voice that already names the product, at the one place it is the subject                 |
| Picture  | A ceiling staircase: lit columns up to the verb's tier, hatched ones above                                  | "Locked" is hatched and dashed — present and out of reach — and the dashed line is the ceiling       |
| Motion   | One orchestrated moment on a change of verb, and responses to input                                         | A line draws in, a flare crosses one column, the aura cross-fades. Nothing loops                     |

**The banner follows the theme.** The header bar (`RIBBON_HEADER_*`) used to be
part of the stage, so in the light theme the ribbon opened with a dark slab above
a page of white panels whose headers are all light. Its text was perfectly
legible, so no contrast check could object — which is the defect
`tests/e2e/light-theme.spec.ts` warns about by name. It is an ordinary themed bar
now: opaque white with dark ink in the light theme (which also hides the part of
the aura that would tint it), see-through with white ink in the dark theme, where
the stage's light falling through it is the look. The tier is still on the 32px
tile, the selected-verb chip and the miniature staircase, each with a pair for the
unlit bars, the neutral tile and the chevron. The banner is held to the usual rule
for a themed surface — every colour has a `dark:` partner. The root's neutral edge
is a pair too (`border-slate-300 dark:border-white/15`), because a shut ribbon
sits on the page, where white at 15% is invisible.

**The stage has a palette for each theme, written down once.** Under the banner it
was a near-black slab (`#070b14`) in both themes, which in the light theme was a
440px block of the page's darkest colour between a white banner and a white
drawer, and read as abrasive. The obvious fix, lightening the ground, does not
work: the tier hues are the `-500` steps and stop clearing 4.5:1 beyond about
`#0f172a` (purple is 4.5 there, 3.7 on slate-800), so the stage could only ever
have become a shade less black. So the light theme has its own palette — slate-50
ground, white scoreboard cells, slate-900/800/600 ink, the tier's `-700` shade for
text (`BAND_HEX_INK`, 4.8:1 at the lowest) and the tier's own colour drawn strongly
rather than in pastels — the light behind the verb, a faint tint over the whole
stage, full-strength columns, and a tier-coloured edge under the banner — and the
dark theme is the stage exactly as it was. How strong the light can be is a
trade against legibility, and `tests/unit/verbRibbonChrome.test.tsx` holds it:
the neutral inks must still clear 4.5:1 over the light at its brightest.

The palette is a table of custom properties, `.ribbon-stage` in `index.css`
(`--stage-ground`, `--stage-ink`, `--stage-line` …, plus the alphas, because the
tint that glows on near-black is a pastel on near-white and wants a different
strength). Everything painted on the stage is named `RIBBON_INK_*` in
`utils/verbRibbonChrome.ts`, and its class strings draw from the table and name no
colour of their own, so a theme is decided in one place and cannot drift between
two. `tests/unit/verbRibbonChrome.test.tsx` holds it:

1. **No `light:` or `dark:` partner in a class string.** The palette switches the
   theme. (The mesh overlay is switched off in the light theme, where its white
   strokes paint nothing, and the root's neutral edge is the one themed class.)
2. **No ground, ink or hairline named outright.** No `text-white`, no hex, no
   `--color-*`. A component that sits on both a themed surface and the stage takes
   a `tone` (`StrategyBrief tone="ink"`), which reads the stage's properties.
3. **Nothing dimmed with `opacity`.** De-emphasis is a colour.
4. **Measured, in both themes, from the table itself.** The test reads the two
   palettes out of `index.css` and checks every pair: the three neutral inks on the
   ground and on a scoreboard cell, all six tier hues as text on both, and the
   chip's ink over its own tint, each at 4.5:1. A palette that fails is a failing
   test, not a screenshot someone has to look at. The dark palette is also pinned
   to the values it shipped with.

`tests/e2e/verb-ribbon.spec.ts` reads the computed colours of the banner and the
stage in both themes in a real browser, and `light-theme.spec.ts` audits the stage's
text now that its ground is flat in the light theme too.

**The aura is a sibling of the content, never an ancestor of any text.** The e2e
contrast sweep returns `unassessable` for any text whose background chain meets a
gradient. With the light a sibling, every text node's nearest background is the
flat ground and the audit can measure it.

**Geometry is one scale.** Band `i` owns `[(i-1)/6, i/6]` of the staircase; its
step is centred there and is one sixth wide less a gutter, so the column, its
numeral, its name and the Deep Learning Threshold at 50% agree by construction.
Tier 1's column is 28% of the tallest, not a sixth: a sliver cannot carry its
numeral or be hit with a thumb.

**The verb is sized to the word.** `ribbonVerbSize` steps down for longer verbs
and for the two-word ones, which wrap. All thirty-eight were measured against
their column at 1920, 1440, 1280, 1024, 820, 390 and 360px, and none overflows;
if a verb is added or a breakpoint moves, that measurement is the thing to repeat.

**Motion on a phone.** The hero is the one surface that animates a lot, and
iOS Safari is where that is felt first, so it is built to a stricter rule than
the rest of the app. `tests/unit/verbRibbonChrome.test.tsx` and
`tests/e2e/verb-ribbon-touch.spec.ts` (which runs on the phone projects, real
WebKit included) hold it:

- **Animate `transform` and `opacity`, and nothing else.** A selection is marked
  by a halo overlay that fades (`RIBBON_TIER_HALO`), not by a transition on the
  card's border width, shadow and fill. Name the properties a transition covers;
  `transition-all` and overshoot curves (`cubic-bezier(0.34, 1.56, …)`) are out.
- **No `mask-image` on anything that scrolls or moves**, and no `clip-stable` on
  the stage or its cards (a permanent layer plus an opaque mask). A scroller's
  edge fade is two overlays in the container's own colour, ending in the SAME
  colour at zero alpha rather than `transparent`, which Safari takes through grey.
- **No `mix-blend-mode`.** It renders everything beneath it offscreen and blends it
  back, every frame anything beneath it changes. The shared `MeshOverlay` takes
  `plain` for surfaces that animate.
- **No big blur on something that is re-created.** A glow behind a word, or under
  the stage, is a radial gradient in a sibling, not a `text-shadow` or a
  `box-shadow`. A shadow is painted from the box it belongs to, so one on a box
  that is resizing is re-rastered every frame.
- **A layer that must survive a resize has a fixed size.** The aura and mesh are
  top-anchored and 80rem tall, and the stage clips them; `inset-0` on a box that
  changes height repaints the layer on every frame of the change.
- **Hover is `can-hover:`**, a variant wrapping `@media (hover: hover)`. On a
  touch screen a tap leaves `:hover` on the element, so a bare `hover:` is a state
  the control is left in. Press feedback is `active:` on `transform`.
- **Touch targets are `touch-manipulation`** (no double-tap zoom) and `select-none`.
- **A cross-fade is two layers.** Re-keying an element takes the old one away on
  the same frame the new one starts from nothing, which dips to the ground. The
  outgoing layer stays for the length of the fade (`RIBBON_INK_AURA_LEAVING`).
- **Do not move what the reader is touching.** The strip is placed instantly when
  the ribbon opens, and is not re-centred under a tap on a card already in view.

### The marking report: the band identifies the mark, it does not fill it

The marking feedback is the payoff moment, after a student has been marked, so it
must read as coaching and not as an alarm. A band colours what it identifies: a
wash, an edge, an ink or a rule. The saturated fill (`band-solid`) is kept for the
small marks and for the one primary action, and a large area takes a quiet tint or
none. Every band colour is read from `--band-rgb` (`ladderBandVars`, or the modal
frame) or from `getBandConfig` / `getBandRgb` / `getBandDeepInkRgb`; no literal.

| Element                              | Treatment                                                                                                                                                                                                                                                                                          | Why                                                                                                                                                              |
| ------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Score placard                        | Dark: the card's paper with the band as a wash (16% to 6%) and a 1px edge at 75%; the mark in the band's light tint. Light: white with a 7% wash and the band's deep ink edge; the mark in deep ink. Export and its options: `SECONDARY_ACTION`. The progress fill is the band on a neutral track. | The mark is the statement, not the card. The dark edge is 75% because a 55% edge measured 2.45:1 against the desk, under the 3:1 region floor.                   |
| Band chip                            | An outline in the band ink (`border-current`), not a filled pill.                                                                                                                                                                                                                                  | A chip is a label; the outline names the band without a fill.                                                                                                    |
| Criteria rows                        | Each row a neutral card. Its mark gutter is a 14% (light 10%) tint of the row's band, with the mark in band ink.                                                                                                                                                                                   | The row says what happened; the tint is where the band shows, and each row keeps its own band.                                                                   |
| Strong evidence and areas for growth | Neutral: both heading tiles are slate, the strengths keep their emerald ticks, and the growth boxes are neutral slate squares (3:1 or more on the card). Edged at 3:1 or more (`FEEDBACK_CARD_NEUTRAL`).                                                                                           | Emerald and rose are band colours on this screen (Band 4 and Band 1), so a list that is not a verdict must not take them.                                        |
| Your next step                       | A neutral card, a 4px trim down its left edge (`card-rule-left`) and the bulb in the **Improved** band (`--next-rgb`).                                                                                                                                                                             | The tip is the step to the next level: the colour says where it leads, and the card does not take a colour.                                                      |
| Improved response                    | The heading tile, the 4px top rule (`card-rule-top`), the "3/8 · Band 2" chip (`NEXT_GROUND`) in the **Improved** band. The section rescopes `--band-rgb` to the Improved band, so its card's light-theme edge and wash are the Improved band too.                                                 | The rewrite is the improvement, so it takes the Improved band.                                                                                                   |
| Use this version                     | `PRIMARY_ACTION` on `NEXT_GROUND`: the **Improved** band, the band the rewrite reaches. "Back to my response" is neutral (`SECONDARY_ACTION`), or `NEUTRAL_PRIMARY` when it is the only action.                                                                                                    | A Band 1 student is offered the Band 2 colour, and the button names where the rewrite leads.                                                                     |
| Modal frame                          | `band-frame`: the **You** band, a soft glow, not a saturated halo. The 2px band border stays. The frame also carries the Improved band as `--next-rgb`.                                                                                                                                            | The frame is the container, and it says where the student is.                                                                                                    |
| Level key (both windows' headers)    | `LevelKey`: three chips, each filled with its own band at full strength (`BAND_GROUND`, the report's ink on a band) and ringed in white: YOU, IMPROVED (or NEXT) and TOP, with "Band N" beneath. Below `sm` it takes its own row under the title.                                                  | One statement of the three levels, in the same place in both windows.                                                                                            |
| View tabs                            | The selected tab is a neutral raised segment (white in the light theme, `white/12` in the dark) with the **Improved** band as a 2px rule along its foot.                                                                                                                                           | The control's state is carried by the segment; the band is a small mark, and the mark is the forward action's colour.                                            |
| Watch the marker's edits             | One 1px border, the same height as the tabs from `sm`, with the Play icon in the **Improved** band. While the replay runs its controls sit in the toolbar's tray. The replay's progress is a 4px rule along the header's foot, in the Improved band.                                               | The group's border was drawn round the button too, so the control showed a doubled outline. The progress is on the header's foot, not above its rounded corners. |

### The panels beside the writing area

- **A panel keeps its name.** The disclosure reads the same open or shut ("Draft check", "Terms and structure"),
  in sentence case, with a chevron that points down and turns up. A label that changes to "Hide" loses the panel.
- **A header names what is left.** Draft check says "To do: Length, Syllabus terms", not a fraction of a total that
  moves as checks switch on. Its ring counts what is left, with a tick when nothing is.
- **One number.** Progress is stated once per surface: the header's words and the footer's readiness meter. A panel
  does not add a third figure worked out another way.
- **Colour means status or level.** Emerald and amber mark a check clear or to do; a tier colour marks the tier.
  Section icons and control edges that are neither are neutral.
- **A verb's tip has one shape** (`data/commandTerms.ts`): the method as one instruction, an optional second step,
  an optional lead-in ending in a colon with a word list or a quoted template, and one last line that opens with
  "Don't". The card reads that shape (`utils/strategyTip.ts`), and `commandTermTips.test.ts` holds every verb to it.

### Levels in the post-marking windows

After marking, a student sees two windows: the improve review and the marking
feedback. Every band colour in either window means exactly one of three levels,
and the same grammar holds in both themes:

1. **You**: the band of the mark the student got. It colours the **window**: the
   2px frame border, the glow and the header strip of both windows, and the things
   that state the result (the score placard, the criteria marks, the commentary rule,
   the metric tiles).
2. **Improved**: the band the rewrite reaches, or, with no rewrite to show, the next
   level. It colours only what IS the improvement or the step towards it: the
   "Improved response" section, the "Your next step" rule and bulb, the primary
   forward actions ("Use this version", "See my full feedback"), and, in the review,
   the working accents of the edit view (the selected tab, the Play icon, the replay
   progress, the focused edit's ring, the active edit and its number, the bullets).
3. **Top**: the highest band the question can award (the verb's ceiling). It is an
   indicator only: the third tile of the level key and the "Band N goal" card. Nothing
   else takes this colour.

An accent trim on a rounded surface is the surface's own edge (`card-rule-left`,
`card-rule-top` in `index.css`, coloured by `ruleVars` or the surface's `--band-rgb`),
never a flat bar laid inside it: a bar is cut off at an angle by the corner and leaves the
surface's border running round outside it. The trim is 4px everywhere it appears: these
report cards, the syllabus navigator bar, the verb brief, an open exemplar on a phone and
the sample commentary.

Everything else is neutral. The levels are worked out once, by `reportLevels`
(`utils/reportLevels.ts`), from `promptBandForMark`, so the two windows cannot name
different bands for the same mark. The frame's variables are `levelFrameVars`
(`--band-rgb` and `--band-ink-deep-rgb` for You, `--next-rgb` and
`--next-ink-deep-rgb` for Improved). Full marks has no Improved level: the key is one
tile, "Band N · top", and an improvement that reaches the top shows two tiles.

Pinned by `tests/unit/feedbackChrome.test.ts` (the contrast of every ink on a band
and the 44px targets), `tests/unit/improvementReviewChrome.test.tsx` and
`tests/e2e/light-theme.spec.ts` (every region and text floor, in both themes).

## 4. Typography

- **Interface**: `IBM Plex Sans` — high legibility for data-dense controls, in a
  voice that reads as engineered rather than as the default sans of every
  AI-built product. Shipped as its variable font: one 96KB latin file carries
  the whole 100–700 axis, against 289KB for the twelve static Inter faces it
  replaced, so the change made the app lighter as well as more specific.
- **Manuscript**: `Newsreader` (Serif) - Used for the main writing area and AI exemplars to simulate the gravity of an official examination paper.
- **Telemetry**: `JetBrains Mono` - Used for marks, token counts, and system logs.

### Measure

**2026-10-20.** The reading text in the writing prompt card (the question, the
scenario box and the scenario text) and in the marking report (the question
heading, the student's response, the improved answer and the report column
itself) now fills its card at every width. This was the product owner's decision,
and it overrules the rule below. The `70ch` cap on the prompt, the `40rem` cap on
the report prose, and the `max-w-3xl` and `max-w-5xl` bounds on the report column
are removed. The two-column report from `xl` is kept; only the bound on it has
gone. The table and the prose below are kept as the history of how the measure
was chosen.

A reading column is bounded by what prose can be read at, not by the window it
sits in. The report column and the improvement modal's unified view both take
`max-w-3xl`. From `xl` up the report goes further and becomes a document with a
margin: the score placard and the metrics move into the space beside the column,
and the prose narrows behind them.

**Measured across viewports before choosing it.** The line length only ever went
wrong from about 1024px up, because below that the column is already bounded by
the screen:

| Viewport     | Panel  | Fill | Characters | After     |
| ------------ | ------ | ---- | ---------- | --------- |
| 390 phone    | 306px  | 84%  | 38         | unchanged |
| 768 tablet   | 652px  | 90%  | 87         | unchanged |
| 1024 laptop  | 908px  | 93%  | 125        | **104**   |
| 1440 desktop | 1022px | 94%  | 142        | **104**   |
| 1920 wide    | 1022px | 94%  | 142        | **104**   |

Phone and tablet are untouched by construction, not by a breakpoint: their
column is narrower than the cap, so it never engages. The text fills its panel
at every size — 84–94% before, 90–92% after — so filling was never the problem.

**Why the column alone could not get tighter.** It also held the score cards and
the stat grid, and narrowing it took them along. Measured on the same screen:
44rem reached 95 characters but clipped "Key Terms" to "Key…"; 40rem took
"Volume" with it; 38rem hit the 80 the skill asks for and clipped both. `3xl`
(48rem) was the tightest line that layout bought without spending a label to get
it.

**So the layout changed instead, and the trade went away.** Capping the column
left about 400px of nothing beside it on a desktop, which is the half of the
problem a cap cannot reach: the container was the thing that was too wide. From
`xl` the report is a `minmax(0,1fr)` reading column and a 22rem margin holding
the placard, the goal card and the metrics, inside a `5xl` shell:

| Viewport     | Column | Margin | Characters | Was |
| ------------ | ------ | ------ | ---------- | --- |
| 390 phone    | 308px  | —      | 33         | 33  |
| 768 tablet   | 654px  | —      | 88         | 88  |
| 1024 laptop  | 768px  | —      | 106        | 106 |
| 1280 desktop | 640px  | 352px  | **86**     | 106 |
| 1440 desktop | 640px  | 352px  | **86**     | 106 |
| 1920 wide    | 640px  | 352px  | **86**     | 106 |

Below `xl` nothing changed, by construction rather than by a second rule: the
wrapper is a flex column there and the aside is its first child, so a phone
still meets the mark before the report. The `order` swap only applies once there
are two columns to swap between. Nothing clips in the 352px margin at any width,
including the two metric cards side by side. `tests/e2e/report-column.spec.ts`
measures all six widths.

**The margin does not follow the reader.** A sticky aside was built first and
worked — pinned at `top-6` the mark stayed in view through the whole report —
and was taken out. The aside measures 687px against a scroll container of 572px
at 1440x700 and 496px at 1280x620, a laptop with a browser bar. Pinned, the top
holds and the bottom of the column, where the Volume and Key Terms figures are,
can never be scrolled to. A capped height with its own scrollbar inside a 352px
margin is worse than scrolling with the page, and a `min-height` media query
guessing where the sidebar stops fitting breaks the first time the goal card
gains a line.

**Bound the column, never the text inside it.** `max-w-[56ch]` on the prose was
tried and reverted: the card stayed 1022px while the text stopped at 508, which
reads as a defect rather than a margin, and centring it with `mx-auto` put the
prose 240px right of its own card header. The container is the thing that is too
wide; capping its contents only moves the problem inward. Where a reading
surface is one column among wider chrome — the unified diff view — the bound
goes on the wrapper holding the legend AND the prose, so they narrow together.

`ch` is the advance width of "0", about 1.35× wider than Newsreader's average
lowercase, so a `ch` cap renders about 1.35× its number in characters: `68ch`
measured 89, `56ch` measured 74–76. That is why the reverted cap looked correct
in characters while being wrong on screen.

**2026-11-30. Widescreen: the workspace grows at 1880px.** Most use is on a 1920×1080
monitor, and at 1600px the prompt card was 626px with the scenario and figure below its
fold. From 1880px the page cap rises to 1920px (`min-[1880px]:max-w-[1920px]` on the
`App.tsx` main and on `HEADER_INNER`, so the header and body stay in step), and the
workspace goes 6/12 : 6/12 (`min-[1880px]:col-span-6`) instead of 5/12 : 7/12. Both cards
are then 896px at 1880 and 916px at 1920, and at 2560 the 320px margins are the cap's, not
the grid's. The threshold is measured, not chosen by eye: at 876px (a 1840 cap) the
writing card's header wrapped its tool tray or stat bar to a second line, and both
headers grew from 94px to 137px, which costs writing lines. Below 1880px nothing moves,
so 1280, 1366, 1440 and 1600 are unchanged. The prompt's reading text now fills 916px,
about 100 characters a line in the serif, which the measure section already accepts.

### Weight

Weight carries hierarchy, so it has to mean something. One step per job:

| Weight | Class           | Job                                                                                    |
| ------ | --------------- | -------------------------------------------------------------------------------------- |
| 400    | (none)          | Prose. Sentences, messages, help text, descriptions                                    |
| 500    | `.t-label`      | A small label — see below                                                              |
| 600    | `font-semibold` | A title inside a block, sitting above its own body line                                |
| 700    | `font-bold`     | Headings, buttons, numbers, and a chip that has nothing else marking it out            |
| 700    | `font-black`    | Display type (the italic masthead), large headings (`text-xl`+), and telemetry figures |

`font-bold` and `font-black` together were used 842 times against 4 uses of
`font-normal`. When almost everything is heavy, weight stops encoding anything —
so the ladder above is what a new element picks from, and prose picks nothing.

**The ladder has five rungs and four faces.** IBM Plex Sans stops at 700, and so
does Newsreader, so one pair has to share a weight. 600 and 700 must not: a card
title at 600 and its section heading at 700 sit next to each other on nearly
every surface, and merging them flattens the hierarchy people actually read. 700
and 900 can, because display type is already carrying its rank at three times
the size — the weight was a refinement on top of that. So `font-black` emits
700, stated in `tailwind.config.js` rather than left as a 900 to be clamped
silently at paint time, and `font-synthesis-weight: none` in `index.css` stops a
browser faking the difference. `tests/unit/typefaceLadder.test.ts` holds all
three together: the face named in the theme must be one the app imports, and no
weight in the theme may exceed what that face can draw.

**`font-black` still keeps its own rung**, even sharing a value. It marks the
job — display type — so the ladder survives a future face that does have a 900.

**900 was not "more bold".** At 10px the extra 200 was a smudge rather than
emphasis, which is where 23 of its uses were. The rung is still reserved for
type big enough to carry it.

**Measured, not assumed: Plex is narrower here, not wider.** The worry when
choosing it was that a wider face would push the stat labels into truncation.
Measured at 390, 768, 1024 and 1440 against the Inter baseline, the set of
clipped strings is identical — 11 on a phone, 4 above it — and every one of them
overflows _less_ under Plex: "Evaluate, Synthesise & Create" 200px → 187,
"Construct models of the processes" 313 → 296. Part of that is the face and part
is 900 becoming 700. Either way the change introduced no new truncation
anywhere.

**A chip that already has a colour, a border and a fill does not also need 700.** The weight was the fourth thing saying "this is separate", and the first
three were doing it. Those chips take the label weight, 500 — the syllabus terms
in the workspace, the band and tier pills in the sample-answer studio, the tag
row under a question. 700 stays for a chip carrying a number, and for one whose
only marker is its weight.

**A notice's message is prose.** An error or a warning is a sentence, and the
tint, the border and the icon have already said it is a notice — so it reads at
400, not 700. The exception is a notice set below 12px, where the readability
floor renders it at 11.5px and 400 goes thin against a tinted ground: those take 500.

**A `<p>` is not automatically prose.** Some hold a title with a body line
beneath: the error notice's heading, a course name above its topic count, a
backup's date above its size. Those take 600, not 400 — a size-based rule cannot
tell them apart from a sentence, and seven were restored by hand after it tried.

### Headings, and what earns the display voice

The interface has two type voices and one rule for choosing between them.

**Caps mark a boundary. They never mark a caption, a value or a notice.**

| Token        | Face  | Treatment                        | What wears it                                                                                  |
| ------------ | ----- | -------------------------------- | ---------------------------------------------------------------------------------------------- |
| `.t-display` | Inter | 900, italic, caps, `text-lg`+    | The product's name, the two workspace card headings, and the improve and feedback modal titles |
| `.t-section` | Inter | 900, italic, caps, 12px, tracked | A heading that divides a panel into named parts: admin tools, import, the question card        |
| `.t-label`   | Plex  | 500, sentence case, 12px         | Everything smaller: captions, stat names, chips                                                |

The workspace rail is not one of the `.t-section` surfaces. Its panel names are
set by `PANEL_NAME` in `components/PanelDisclosure.tsx`: sentence case, bold, 16px,
the same voice as the marking report's panel headings ("Band N goal").

The marking feedback's own section headings ("Improved response", "Marker's
commentary", via `SectionHeading` and `FEEDBACK_SECTION_HEADING` in
`components/feedback/feedbackChrome.ts`) wear the panel voice, the same as the
workspace's panel names and the report's card titles ("Band 1 goal"): sentence
case, bold, 16px. The capitals belong to the window's title and the workspace's two
card titles only, so the report has one voice for its parts. Before this review they
were italic capitals, which made the report read as a second title per section.

One level of heading wears the voice; the caption inside it never does. That is
the whole rule, and it decides the cases that used to need a judgement call each
time:

- "Cohort activity", "Band trend", "Context Scenario", "Select Content" —
  each names a division of its panel. **Section.**
- A stat tile's name sitting above its own figure is a caption for that value,
  not a division of anything. **Label.**
- A toast's title and an error state's title are transient notices. They are not
  part of the page's structure and disappear from it. **Label.**

**Why the rule and not a preference.** Before it, `.t-label` was carrying both
jobs: **37 of the app's 139 headings** were set in the caption token, so a
section's heading and the caption inside it were the same size, weight and case
on most screens. The display voice reached three headings out of all of them.
The problem was never which case looked better — it was that nothing said which
a given heading was, so the answer was whatever the last author typed.

This is also the boundary that keeps the caps from becoming the voice of the
whole app again, which is the state §4's label rule was written to end. A
section heading is a scarce thing on a screen; a label is not.

### Labels

A small label — a section caption, a stat's name, the text in a chip — is set by
`.t-label` in `index.css`, and by nothing else. Sentence case, 12px, weight 500,
normal tracking. Write `t-label` and add only colour and layout beside it; do
not restate the size, the weight or the tracking at the call site.

This rule exists because the alternative was measured. Labels were written
inline as `text-[10px] font-black uppercase tracking-[0.2em]` or a near-variant
in **467 className regions across 73 of 106 component files**, with four sizes
and eight tracking steps in play. At that density the treatment was not an
accent, it was the voice of the whole app — and it shouted at a size the
`text-[Npx]` readability floor at the bottom of `index.css` had already been
added to compensate for. That floor stays as a backstop for the arbitrary sizes
still used by data readouts; labels no longer depend on it.

Sentence case is _restored_, not imposed: dropping the `uppercase` transform
gives back the casing each label was already authored in, so no copy changed.

**Two exceptions, both deliberate.**

1. The display voice — `.t-display` and `.t-section`, both Inter 900 italic
   caps — is not this pattern and is governed by "Headings" above. It reads as a
   masthead rather than as chrome, and it is bounded: a heading that divides a
   panel, and nothing smaller.
2. Telemetry keeps `font-mono` per §4. `.t-label` sets size, weight, tracking
   and case; it does not set the family, so the two compose.

## 5. Writing in the interface

Words in the UI are design content, not decoration. Three rules, each of which
the app was breaking somewhere.

### Don't dress a page in the default treatments

Four habits read as generic wherever they appear, and all four had collected on
the auth pages — the first screens anyone sees.

**One word of a headline in a different colour.** `Band <span
className="text-indigo-500">6</span>` on both the login and reset-password
pages. The headline is a name; colouring one character of it adds no meaning and
is the single most recognisable tell of a generated page. Set a headline in one
colour.

**A label above a heading that repeats it.** Both pages carried an eyebrow
reading "HSC Writing Coach" above a "Band 6" headline, with a line underneath
saying the product was an HSC writing coach. Three elements, one fact. A label
earns its place by saying something the heading does not.

**An arrow appended to button or link text.** "Sign In →", "Back to sign in →"
(pointing away from where the link went), "Request this course →". A button
already says what pressing it does.

**An infinite animation on a state that is not changing.** A pulsing dot on an
already-selected card, a sparkle throbbing beside a "new" option, a glow
breathing behind a selection. Motion earns its place by showing something
happen: a spinner while work runs, a pulse on an error that just appeared, a
reveal when content arrives. A heartbeat on a static state is decoration that
moves.

Also retired: **a trust badge that asserts nothing checkable.** "Secure System"
sat in the login footer beside the legal terms and the version, which are real.

### Name things as the reader knows them

Not as the system is built. A teacher has courses and topics; the app has
manifests, target courses and discovered JSON files. An import toast read
"1 topic file still need a target course in manifest metadata" — which names a
file format, a resolver's variable, and a data shape, and tells the reader
nothing they can act on. It now names the missing course and says to import it
first.

### An empty screen is an invitation to act

State what is missing AND what closes the gap, and split by who can close it
where that differs. `PromptSelector` already sets the pattern:

> No sub-topics in this topic yet. _(then a curator/student split)_

A bare "No detailed criteria available." or "Nothing selected." is a dead end.

### A transient notice never sits on a control

Toasts dock at the bottom — full width below `sm`, bottom-left above it — and
that corner was chosen by measuring what each one covers, not by convention.

`top-24 right-4` put the card on the breadcrumb bar: at 390px it covered the
whole of it, and at 1440px it still covered "Change", the control for switching
question. Bottom-right cleared that and landed on "Evaluate", the primary
action. Bottom-left covers the syllabus accordions and some verb chips, and no
button a student needs.

An actionable toast lives for fourteen seconds. Nothing under it can be clicked
for that whole time, so where it lands is a layout decision, not a detail.

### One glyph, one job

`·` separates items on a line. `•` starts a list item. Both were being used as
inline separators, which put them in the same rendered line in two places —
"2 levels · 2 exemplars • Band ceiling 4".

The skill lists "meta strings joined with middle dots" among the template
chrome, and it is right that a line of them is a smell. But a compact summary
line does need a separator, and the answer to two glyphs doing one job is one
glyph, not a third. Where a meta line is long enough to need three separators,
that is the signal to write words instead.

### An error says what happened, and what is left

Never apologise, never be vague, and never assert a cause that has not been
established. The most useful sentence is usually about the reader's data:
"Your existing data is unchanged" answers the only question a failed restore
actually raises.

"Please try again" on its own is not an instruction — it names no cause and no
remedy. Where the cause genuinely is not knowable, say what state things are in
rather than filling the space.

Validation messages are already the standard to copy: "Enter a username.",
"Pick the school to place them in." Imperative, specific, and about the next
action rather than the failure.

**About 80 `Failed to …` strings still predate this section.** They were left
rather than rewritten in bulk: an error that confidently asserts the wrong
cause is worse than one that is merely thin, and establishing the real cause is
per-site work. Fix them against these rules as each is touched.

## 6. Print & Export

Custom `@media print` styles ensure:

- Removal of all UI chrome and backgrounds.
- Transformation of serif text to high-contrast black.
- Prevention of page breaks within criteria blocks.
- Standardised 15mm margins.
