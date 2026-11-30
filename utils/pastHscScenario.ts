/**
 * A past HSC question's scenario, in the parts the paper prints it in.
 *
 * Once the front matter moved out (see `hscSection`), what is left of a past
 * paper's scenario has a fixed shape: an extract or stimulus, perhaps a line of
 * instruction ("Refer to the piece you crafted for part (a).", "You are not
 * required to write out the opening words…"), perhaps a note on the model piece
 * the sample answers respond to, and NESA's "Your answer will be assessed on how
 * well you: …" with its criteria joined by semicolons. Drawn as one italic quote,
 * that read as a single block of context; split, each part can look like what it
 * is. Anything else (a Business Studies case, a Geography source) is `context`
 * and keeps the quote it always had. Context can be followed, after a blank
 * line break, by a stimulus ("…its sales database.\nStimulus: | CustID | …", or
 * after a blank line): that is how a past paper's table is held as text beside
 * its screenshot (`Prompt.scenarioImage`), so the marker still reads what the
 * student sees. A scenario can hold several stimuli, each its own `Stimulus:`
 * line; each one is an entry in `lines`.
 *
 * When the question has a screenshot of its figure (`hasImage`), a line of
 * context that is entirely a bracketed description of that figure ("[Figure:
 * Photograph of …]") moves to `imageDescriptions`: the screenshot shows the
 * picture, so the description belongs under "Read as text", not in the prose
 * beside it. A credit (©, "Courtesy of", "Source:") stays in `context`, where
 * attribution stays visible.
 */
export interface PastHscScenarioParts {
  /** The extract or stimulus. An extract's `lines` keep the paper's line breaks. */
  stimulus?: { label: 'Extract' | 'Stimulus'; lines: string[] };
  /** A case, source or anything else the student reads to answer. */
  context?: string;
  /** Whole-line descriptions of the figure, as stored, in the paper's order. Only with `hasImage`. */
  imageDescriptions?: string[];
  /** Lines of instruction, as printed. */
  instructions: string[];
  /** The note on the model part (a) piece the sample answers respond to. */
  sampleNote?: string;
  /** NESA's criteria, one per item, without the lead-in. */
  assessedOn: string[];
}

const ASSESSED_ON = /\s*Your answer will be assessed on how well you:\s*([\s\S]*)$/;
const INSTRUCTION = /^(?:You are not required[^.]*\.|Refer to [^.]*\.|Answer parts? [^.]*\.)\s*/;
const SAMPLE_NOTE = /^The sample answers below [\s\S]*$/;
const STIMULUS = /^(Stimulus|Extract):\s*/;
/** A stimulus after the context, on the next line or after a blank line. */
const LATER_STIMULUS = /\n+(Stimulus|Extract):\s*/;
/** The line break before each further stimulus block. */
const NEXT_STIMULUS = /\n+(?=(?:Stimulus|Extract):)/;
/** A bullet the paper prints in front of a criterion. */
const BULLET = /^[•\-–*◊]\s*/;
/**
 * A whole line that describes a figure, table or source the paper prints
 * ("[Figure: Table of …]", "[Photo: …]", "[Graph 1: …]"). One level of nested
 * brackets is allowed ("[Figure: … [Li⁺] …]").
 */
const IMAGE_DESCRIPTION =
  /^\[(?:Image|Photo(?:graph)?|Figure|Diagram|Graph|Map|Cartoon|Table|Chart|Illustration|Poster|Drawing|Painting|Source|Infographic|Category|Summary|Model|Formula|Column|Geological|Stratigraphic|Two|Three)\b(?:[^[\]]|\[[^[\]]*\])*\]$/;
/** Attribution, which stays visible in the context whatever it sits in. */
const CREDIT = /©|\bcopyright\b|\bcourtesy\b|\bsource:|\bsource line\b|\badapted from\b/i;

export const splitPastHscScenario = (
  scenario: string | undefined,
  hasImage = false
): PastHscScenarioParts => {
  const parts: PastHscScenarioParts = { instructions: [], assessedOn: [] };
  let rest = (scenario ?? '').trim();

  const assessed = rest.match(ASSESSED_ON);
  if (assessed) {
    // Semicolons (English) or one criterion a line, each with its bullet, if any.
    parts.assessedOn = assessed[1]
      .split(/;|\n/)
      .map((item) => item.trim().replace(BULLET, '').trim().replace(/\.$/, ''))
      .filter(Boolean);
    rest = rest.slice(0, assessed.index).trim();
  }

  for (let m = rest.match(INSTRUCTION); m; m = rest.match(INSTRUCTION)) {
    parts.instructions.push(m[0].trim());
    rest = rest.slice(m[0].length).trim();
  }

  const note = rest.match(SAMPLE_NOTE);
  if (note) {
    parts.sampleNote = note[0].trim();
    rest = '';
  }

  const later = rest.match(LATER_STIMULUS);
  if (later && later.index !== undefined) {
    parts.context = rest.slice(0, later.index).trim();
    rest = rest.slice(later.index).trim();
  }

  const stimulus = rest.match(STIMULUS);
  if (stimulus) {
    // Each block is its own stimulus, its repeated label stripped.
    const blocks = rest.split(NEXT_STIMULUS).map((block) => {
      const m = block.match(STIMULUS);
      return m
        ? { label: m[1] as 'Extract' | 'Stimulus', body: block.slice(m[0].length).trim() }
        : { label: 'Stimulus' as const, body: block.trim() };
    });
    const label = blocks[0].label;
    // The seed writes a verse or script line break as " / ".
    parts.stimulus = {
      label,
      lines: blocks.flatMap((b) => (b.label === 'Extract' ? b.body.split(' / ') : [b.body])),
    };
  } else if (rest && !parts.context) {
    parts.context = rest;
  }

  if (hasImage && parts.context) {
    const kept: string[] = [];
    const described: string[] = [];
    for (const line of parts.context.split('\n')) {
      const trimmed = line.trim();
      if (IMAGE_DESCRIPTION.test(trimmed) && !CREDIT.test(trimmed)) described.push(trimmed);
      else kept.push(line);
    }
    if (described.length) {
      parts.imageDescriptions = described;
      const remaining = kept
        .join('\n')
        .replace(/\n{3,}/g, '\n\n')
        .trim();
      if (remaining) parts.context = remaining;
      else delete parts.context;
    }
  }
  return parts;
};
