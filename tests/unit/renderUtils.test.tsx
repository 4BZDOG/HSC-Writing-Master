import { describe, it, expect } from 'vitest';
import { render } from '@testing-library/react';
import { renderToStaticMarkup } from 'react-dom/server';
import React from 'react';
import {
  createKeywordRegex,
  getKeywordVariants,
  renderBriefingText,
  renderEditorHighlights,
  renderFormattedText,
  codeBlockLabel,
  type FormattedTextOptions,
  textContainsKeyword,
} from '../../utils/renderUtils';

/**
 * The writing area paints keyword / command-verb highlights by stacking a
 * coloured overlay (`renderEditorHighlights`) exactly on top of a transparent
 * textarea, and the prompt panel bolds the same terms via `renderFormattedText`.
 *
 * Both used `regex.test(part)` to decide which split fragments were matches —
 * but the shared regex is global (`/gi`), so `.test()` advanced `lastIndex`
 * between calls and silently dropped *every other* occurrence. These tests lock
 * in that repeated terms are all highlighted, so the flicker can't come back.
 */
describe('renderEditorHighlights', () => {
  const countHighlights = (node: React.ReactNode) => {
    const { container } = render(<>{node}</>);
    // Keyword overlay spans carry the emerald class; verb spans the accent ink.
    return {
      keyword: container.querySelectorAll('span.text-emerald-400').length,
      verb: container.querySelectorAll('span.text-\\[rgb\\(var\\(--color-accent-ink\\)\\)\\]')
        .length,
    };
  };

  it('highlights every occurrence of a repeated keyword (not every other one)', () => {
    const text = 'The cell divides. Another cell forms. A third cell dies.';
    const { keyword } = countHighlights(renderEditorHighlights(text, ['cell']));
    expect(keyword).toBe(3);
  });

  it('highlights repeated occurrences of the command verb', () => {
    const text = 'Analyse this, then analyse that, and analyse again.';
    const { verb } = countHighlights(renderEditorHighlights(text, [], 'ANALYSE'));
    expect(verb).toBe(3);
  });

  it('highlights keywords and the verb together without dropping either', () => {
    const text = 'Explain the cell. Explain the enzyme. Explain the cell again.';
    const { keyword, verb } = countHighlights(
      renderEditorHighlights(text, ['cell', 'enzyme'], 'EXPLAIN')
    );
    expect(verb).toBe(3);
    expect(keyword).toBe(3); // two "cell" + one "enzyme"
  });

  it('is case-insensitive and matches simple plural variants', () => {
    const text = 'One Cell, two cells, three CELLS.';
    const { keyword } = countHighlights(renderEditorHighlights(text, ['cell']));
    expect(keyword).toBe(3);
  });

  it('preserves the full text content when highlighting', () => {
    const text = 'The cell divides and the cell grows.';
    const { container } = render(<>{renderEditorHighlights(text, ['cell'])}</>);
    expect(container.textContent).toBe(text);
  });
});

describe('renderFormattedText', () => {
  const keywordCount = (text: string, keywords: string[]) => {
    const { container } = render(<>{renderFormattedText(text, keywords)}</>);
    return container.querySelectorAll('span.text-emerald-400').length;
  };

  it('bolds every occurrence of a repeated keyword in the prompt', () => {
    const { container } = render(
      <>
        {renderFormattedText('Define the mitochondria; the mitochondria matter.', ['mitochondria'])}
      </>
    );
    expect(container.querySelectorAll('span.text-emerald-400').length).toBe(2);
    expect(container.textContent).toBe('Define the mitochondria; the mitochondria matter.');
  });

  it('matches verb forms in both directions (test → testing/tested)', () => {
    expect(keywordCount('We are testing now; we tested before.', ['test'])).toBe(2);
    expect(keywordCount('Run a test first.', ['testing'])).toBe(1);
  });

  it('treats hyphenated and spaced forms as the same term', () => {
    expect(keywordCount('Validation runs client side here.', ['client-side'])).toBe(1);
    expect(keywordCount('Validation is client-side here.', ['client side'])).toBe(1);
  });

  it('matches British and American spellings of the same term', () => {
    expect(keywordCount('Code optimization matters.', ['optimisation'])).toBe(1);
    expect(keywordCount('They are analyzing the data.', ['analyse'])).toBe(1);
  });

  it('highlights a multi-word phrase as one continuous span, including plurals', () => {
    const { container } = render(
      <>{renderFormattedText('Draw two data flow diagrams.', ['data flow diagram'])}</>
    );
    const spans = container.querySelectorAll('span.text-emerald-400');
    expect(spans.length).toBe(1);
    expect(spans[0].textContent).toBe('data flow diagrams');
  });

  it('matches terms with symbol edges where \\b alone fails (C++)', () => {
    expect(keywordCount('Programs written in C++ run fast.', ['C++'])).toBe(1);
  });
});

describe('coordination ellipsis (shared head nouns)', () => {
  const highlightTexts = (text: string, keywords: string[]) => {
    const { container } = render(<>{renderFormattedText(text, keywords)}</>);
    return Array.from(container.querySelectorAll('span.text-emerald-400')).map(
      (s) => s.textContent
    );
  };

  it('highlights the elided first conjunct: "supervised and unsupervised learning"', () => {
    const spans = highlightTexts('Compare supervised and unsupervised learning.', [
      'supervised learning',
      'unsupervised learning',
    ]);
    expect(spans).toEqual(['supervised', 'unsupervised learning']);
  });

  it('handles comma-separated conjunct lists', () => {
    const spans = highlightTexts(
      'Investigate supervised, semi-supervised and unsupervised learning.',
      ['supervised learning', 'unsupervised learning']
    );
    expect(spans).toContain('supervised');
    expect(spans).toContain('unsupervised learning');
  });

  it('matches a pluralised shared head ("local and wide area networks")', () => {
    const spans = highlightTexts('Compare local and wide area networks.', ['local area network']);
    expect(spans).toEqual(['local']);
  });

  it('still prefers the full contiguous phrase when present', () => {
    const spans = highlightTexts('Supervised learning uses labelled data.', [
      'supervised learning',
    ]);
    expect(spans).toEqual(['Supervised learning']);
  });

  it('does not fire without a coordinated shared head', () => {
    expect(
      highlightTexts('Supervised practice supports learning.', ['supervised learning'])
    ).toEqual([]);
    expect(
      highlightTexts('Supervised or self-directed approaches to learning.', ['supervised learning'])
    ).toEqual([]);
  });

  it('keeps textContainsKeyword in agreement with the highlighter', () => {
    expect(
      textContainsKeyword('Compare supervised and unsupervised learning.', 'supervised learning')
    ).toBe(true);
    expect(
      textContainsKeyword('Supervised practice supports learning.', 'supervised learning')
    ).toBe(false);
  });
});

describe('textContainsKeyword (shared matcher for coverage meters)', () => {
  // A term written just as it is listed is found without building the matcher. That answer has to
  // be the matcher's own, above all at a word's edges.
  it.each([
    ['The art of the poem', 'art', true],
    ['A part of the poem', 'art', false],
    ['An artful poem, then a part of it', 'art', false],
    ['A part, and the ART itself', 'art', true],
    ['Written in C++.', 'C++', true],
    ['Written in C++20', 'C++', true],
    ['The snake_case name', 'case', false],
    ['  ', 'art', false],
  ])('agrees with the matcher: %s / %s', (text, keyword, expected) => {
    expect(textContainsKeyword(text, keyword)).toBe(expected);
    expect(createKeywordRegex([keyword])!.test(text)).toBe(expected);
  });

  it('agrees with the highlighter for every variant form', () => {
    const cases: [string, string][] = [
      ['We are testing the module.', 'test'],
      ['Validation runs client side.', 'client-side'],
      ['Code optimization matters.', 'optimisation'],
      ['Draw two data flow diagrams.', 'data flow diagram'],
      ['Programs in C++ run fast.', 'C++'],
    ];
    cases.forEach(([text, kw]) => {
      const { container } = render(<>{renderFormattedText(text, [kw])}</>);
      const highlighted = container.querySelectorAll('span.text-emerald-400').length > 0;
      expect(textContainsKeyword(text, kw)).toBe(highlighted);
      expect(highlighted).toBe(true);
    });
  });

  it('matches both possessive spellings of a name ending in s', () => {
    expect(textContainsKeyword('In Keats’s poetry the urn endures.', 'Keats’ poetry')).toBe(true);
    expect(textContainsKeyword("In Keats' poetry the urn endures.", 'Keats’s poetry')).toBe(true);
    expect(textContainsKeyword('Malouf’s poetry shows', "Malouf's poetry")).toBe(true);
    // Only the possessive: a plain plural is still not the possessive phrase.
    expect(textContainsKeyword('Keats poetry', 'Keats’ poetry')).toBe(false);
  });

  it('does not report a keyword the highlighter would not mark', () => {
    expect(textContainsKeyword('The cellar door.', 'cell')).toBe(false);
    expect(textContainsKeyword('', 'cell')).toBe(false);
    expect(textContainsKeyword('anything', '')).toBe(false);
  });
});

describe('acronyms are not treated as plurals', () => {
  it('does not strip the capital S off an initialism', () => {
    // "DoS" (Denial of Service) was singularised to "Do", so every "do" a
    // student wrote lit up as the syllabus keyword and earned coverage credit.
    expect(getKeywordVariants('DoS')).not.toContain('Do');
    expect(getKeywordVariants('Denial of Service (DoS)')).not.toContain('Do');
    expect(getKeywordVariants('SaaS')).not.toContain('Saa');

    const prose = 'Students do not always know what to do when the system fails.';
    expect(textContainsKeyword(prose, 'DoS')).toBe(false);
    expect(textContainsKeyword(prose, 'Denial of Service (DoS)')).toBe(false);
  });

  it('still singularises a genuine lowercase plural, including acronym plurals', () => {
    expect(getKeywordVariants('APIs')).toContain('API');
    expect(getKeywordVariants('CPUs')).toContain('CPU');
    expect(textContainsKeyword('The cell divides.', 'cells')).toBe(true);
    expect(textContainsKeyword('Many mRNAs are produced.', 'mRNA')).toBe(true);
  });

  it('never derives a one- or two-letter variant', () => {
    for (const kw of ['DoS', 'red', 'gas', 'bias', 'SaaS', 'IoT', 'axis']) {
      const derived = getKeywordVariants(kw).filter((v) => v !== kw);
      derived.forEach((v) =>
        expect(v.replace(/[^A-Za-z0-9]/g, '').length).toBeGreaterThanOrEqual(3)
      );
    }
  });
});

describe('spelling and separator equivalence', () => {
  it('credits either side of a British/American pair', () => {
    const pairs: [string, string][] = [
      ['behaviour', 'Observed behavior changed over time.'],
      ['behavior', 'Observed behaviour changed over time.'],
      ['modelling', 'We used modeling techniques.'],
      ['modeling', 'We used modelling techniques.'],
      ['analyse', 'The data was analyzed carefully.'],
      ['organisation', 'The organization grew.'],
      ['programme', 'The program compiles.'],
      ['catalogue', 'The catalog lists every part.'],
    ];
    pairs.forEach(([kw, text]) =>
      expect(textContainsKeyword(text, kw), `${kw} in "${text}"`).toBe(true)
    );
  });

  it('treats hyphenated, spaced and closed compounds as the same term', () => {
    const forms = [
      'Replication is semi-conservative.',
      'Replication is semi conservative.',
      'Replication is semiconservative.',
    ];
    forms.forEach((text) =>
      expect(textContainsKeyword(text, 'semi-conservative'), text).toBe(true)
    );
  });

  it('keeps the -our swap off ordinary words that merely end in "our"', () => {
    // A blanket our -> or rule would make these match "for", "hor" and "tor".
    const prose = 'There are four of them and an hour is a long tour.';
    ['four', 'hour', 'tour', 'flour'].forEach((kw) =>
      expect(getKeywordVariants(kw), kw).not.toContain(kw.replace(/our$/, 'or'))
    );
    expect(prose).toBeTruthy();
  });

  it('keeps the double-l swap off short words where it changes meaning', () => {
    // "filing" must not become "filling", nor "ruling" become "rulling".
    expect(getKeywordVariants('filing')).not.toContain('filling');
    expect(getKeywordVariants('ruling')).not.toContain('rulling');
    expect(textContainsKeyword('The filling was sweet.', 'filing')).toBe(false);
  });
});

describe('classical plurals', () => {
  it('matches the -es plural of an -is singular', () => {
    // The -is rule sat behind the sibilant rule, which every word ending in
    // "s" hits first, so it was unreachable: "hypothesis" produced
    // "hypothesises" and never matched the "hypotheses" a student writes.
    expect(getKeywordVariants('hypothesis')).toContain('hypotheses');
    expect(getKeywordVariants('analysis')).toContain('analyses');
    expect(textContainsKeyword('Both hypotheses were tested.', 'hypothesis')).toBe(true);
    expect(textContainsKeyword('The analyses agree.', 'analysis')).toBe(true);
  });
});

/**
 * Formula & scientific/humanities notation — `renderFormattedText` now shares
 * `utils/mathNotation.ts` with `pdf/text.ts`'s `toText()`, so a teacher who
 * types `\pi r^2` or `\frac{PV}{nR}` sees the same beautified form on screen
 * as in the printed report. See `projectDocs/Plan-FormulaNotationRendering.md`.
 */
describe('renderFormattedText — maths/science notation', () => {
  it('renders \\pi r^2 with a real superscript, symbol expanded', () => {
    const { container } = render(<>{renderFormattedText('\\pi r^2')}</>);
    const sup = container.querySelector('sup');
    expect(sup).not.toBeNull();
    expect(sup?.textContent).toBe('2');
    expect(container.textContent).toBe('\u03c0 r2');
  });

  it('renders \\frac{a}{b} as a stacked-fraction structure (two nested spans)', () => {
    const { container } = render(<>{renderFormattedText('\\frac{a}{b}')}</>);
    const fractionSpan = container.querySelector('span.inline-flex.flex-col');
    expect(fractionSpan).not.toBeNull();
    const inner = fractionSpan?.querySelectorAll(':scope > span') ?? [];
    expect(inner.length).toBe(2);
    expect(inner[0].textContent).toBe('a');
    expect(inner[0].className).toContain('border-b');
    expect(inner[1].textContent).toBe('b');
    expect(container.textContent).toBe('ab');
  });

  it('renders Ca^{2+} (brace-form superscript) as a real <sup>', () => {
    const { container } = render(<>{renderFormattedText('Ca^{2+}')}</>);
    const sup = container.querySelector('sup');
    expect(sup).not.toBeNull();
    expect(sup?.textContent).toBe('2+');
    expect(container.textContent).toBe('Ca2+');
  });

  it('renders log_{10} (brace-form subscript) as a real <sub>', () => {
    const { container } = render(<>{renderFormattedText('log_{10}')}</>);
    const sub = container.querySelector('sub');
    expect(sub).not.toBeNull();
    expect(sub?.textContent).toBe('10');
  });

  it('renders \\rightleftharpoons as \u21cc inline text', () => {
    const { container } = render(<>{renderFormattedText('H_2O \\rightleftharpoons H^+ + OH^-')}</>);
    expect(container.textContent).toContain('\u21cc');
  });

  it('renders \\vec{F} with a combining arrow-above', () => {
    const { container } = render(<>{renderFormattedText('\\vec{F} = m\\vec{a}')}</>);
    expect(container.textContent).toBe('F\u20d7 = ma\u20d7');
  });

  it('still highlights keywords inside a fraction (nested recursion)', () => {
    const { container } = render(
      <>{renderFormattedText('The rate is \\frac{cell}{time}.', ['cell'])}</>
    );
    expect(container.querySelectorAll('span.text-emerald-400').length).toBe(1);
  });

  // Gemini reaches for standard LaTeX $...$ delimiters out of habit even
  // though this app's shorthand never uses them, and nothing in the
  // pipeline stripped a bare `$` — a sample answer showed the delimiters
  // themselves to the teacher reading it, verbatim.
  it('strips $...$ delimiters a sample answer came back wrapped in', () => {
    const { container } = render(
      <>{renderFormattedText('the constant horizontal acceleration ($ax$) is 0 m/s²')}</>
    );
    expect(container.textContent).toBe('the constant horizontal acceleration (ax) is 0 m/s²');
    expect(container.textContent).not.toContain('$');
  });

  it('leaves a currency figure in an Economics/Business sample answer alone', () => {
    const { container } = render(
      <>{renderFormattedText('revenue rose from $50,000 to $80,000 that quarter')}</>
    );
    expect(container.textContent).toBe('revenue rose from $50,000 to $80,000 that quarter');
  });
});

/**
 * The matcher is memoised; these pin the three ways a cache can lie.
 *
 * Measured before it existed: expanding one three-word term's variants cost
 * ~470µs and building a ten-term regex ~6.5ms — paid on every render of the
 * writing overlay, so a student typing into a ten-term question paid it per
 * keystroke. The cache is worth having; what it must never do is hand two
 * callers the same mutable object, collide two different term lists onto one
 * key, or leak regex state between calls.
 */
describe('the keyword matcher’s memo', () => {
  it('hands out a copy, so one caller cannot corrupt another', () => {
    const first = getKeywordVariants('data integrity');
    const second = getKeywordVariants('data integrity');

    expect(second).toEqual(first);
    expect(second).not.toBe(first);

    first.push('NONSENSE');
    expect(getKeywordVariants('data integrity')).not.toContain('NONSENSE');
  });

  it('keeps a phrase and its words apart', () => {
    // A key joined on spaces would make these one entry, and the second list
    // would silently inherit the first's regex.
    const phrase = createKeywordRegex(['data integrity'])!;
    const words = createKeywordRegex(['data', 'integrity'])!;

    expect(phrase.test('integrity matters here')).toBe(false);
    expect(words.test('integrity matters here')).toBe(true);
  });

  it('returns a fresh regex, so one caller’s lastIndex is not another’s', () => {
    const text = 'unit testing, then more unit testing';
    const first = createKeywordRegex(['unit testing'])!;
    expect(first.test(text)).toBe(true);
    // A shared global regex would resume from the previous match and report
    // differently on the same text.
    expect(createKeywordRegex(['unit testing'])!.test(text)).toBe(true);
    expect(createKeywordRegex(['unit testing'])).not.toBe(first);
  });
});

/**
 * List markers. The marker stays inline with its words, so a copied list reads
 * "•first point" as it always has. A wrapped line hangs from the words: the
 * gutter is set once in renderUtils, and the marker's box and the hang are both
 * drawn from that one value.
 */
describe('list markers in prose', () => {
  const markup = (text: string, options?: FormattedTextOptions) =>
    renderToStaticMarkup(
      <div>{renderFormattedText(text, undefined, undefined, undefined, options)}</div>
    );

  it('keeps the default gutter for a question’s list', () => {
    expect(markup('- first point')).toContain('min-width:1.5rem;margin-right:0.25rem');
  });

  it('sets the briefing’s bullets in the tight gutter', () => {
    const html = markup('- first point\n- second', { listGutter: 'tight' });

    expect(html.match(/min-width:1em;margin-right:0\.375rem/g)?.length).toBe(2);
    expect(html).not.toContain('min-width:1.5rem');
  });

  it('hangs a wrapped line by the gutter, from the same value the marker uses', () => {
    expect(markup('- a long point')).toContain(
      'padding-left:calc(1.5rem + 0.25rem);text-indent:calc(calc(1.5rem + 0.25rem) * -1)'
    );
    expect(markup('- a long point', { listGutter: 'tight' })).toContain(
      'padding-left:calc(1em + 0.375rem);text-indent:calc(calc(1em + 0.375rem) * -1)'
    );
  });

  it('keeps the marker inline with the words, with no flex wrapper', () => {
    const { container } = render(<div>{renderFormattedText('- first point')}</div>);

    expect(container.querySelector('.flex')).toBeNull();
    // Copying or reading the list gives the marker and the words with no break
    // between them, as the old inline markup did.
    expect(container.textContent).toBe('•first point');
  });

  it('keeps a numbered marker inline with its words', () => {
    const { container } = render(<div>{renderFormattedText('1. Name the claim')}</div>);

    expect(container.textContent).toBe('1.Name the claim');
  });

  it('indents a nested item by its level, outside the hang', () => {
    expect(markup('  - nested point')).toContain(
      '<div style="padding-left:20px"><span class="block'
    );
  });

  it('renders a NESA • bullet as a list item, with the same marker and hang', () => {
    const html = markup('• first point');

    expect(html).toContain('min-width:1.5rem;margin-right:0.25rem');
    expect(html).toContain('padding-left:calc(1.5rem + 0.25rem)');
    const { container } = render(<div>{renderFormattedText('• first point')}</div>);
    expect(container.textContent).toBe('•first point');
  });

  it('renders an en dash bullet (–) as a list item, with the same marker and hang', () => {
    const html = markup('– the correct sum of offsets.');

    expect(html).toContain('min-width:1.5rem;margin-right:0.25rem');
    expect(html).toContain('padding-left:calc(1.5rem + 0.25rem)');
    const { container } = render(
      <div>{renderFormattedText('– the correct sum of offsets.')}</div>
    );
    expect(container.textContent).toBe('•the correct sum of offsets.');
  });

  it('indents a ◊ sub-bullet one nesting level deeper than the bullets around it', () => {
    const html = markup('• parent point\n◊ sub point\n• next point');
    // Each list item's row is the div with the padding for its level.
    const levels = [...html.matchAll(/<div style="padding-left:(\d+)px">/g)].map((m) => m[1]);

    expect(levels).toEqual(['0', '20', '0']);
    expect(html).toContain('min-width:1.5rem;margin-right:0.25rem');
  });

  it('keeps a ◊ sub-bullet under an indented bullet one level deeper than that bullet', () => {
    const levels = [
      ...markup('  • parent\n  ◊ sub').matchAll(/<div style="padding-left:(\d+)px">/g),
    ].map((m) => m[1]);

    expect(levels).toEqual(['20', '40']);
  });

  it('does not treat an en dash minus, a unicode minus or an em dash as a list item', () => {
    for (const text of ['–5 degrees', '−4 + 1', '— an aside', 'Inputs – the sum']) {
      expect(markup(text), text).not.toContain('min-width');
    }
  });

  it('leaves a line that is not a list item as a plain block', () => {
    const html = markup('A sentence, not a list.');

    expect(html).toBe(
      '<div><span class="block min-h-[1.5em]">A sentence, not a list.</span></div>'
    );
  });

  it('resets the hang inside the words, so a fraction in an item is not pulled back', () => {
    // Fractions are inline-flex, and the text-indent they would inherit would start
    // their first line a gutter to the left.
    expect(markup('- Work out \\frac{3}{4} of it')).toContain('<span style="text-indent:0">');
  });

  it('keeps the same words and the same list in both', () => {
    const text = '1. Name the claim\n2. Give one example';
    const { container: a } = render(<div>{renderFormattedText(text)}</div>);
    const { container: b } = render(<div>{renderBriefingText(text)}</div>);

    expect(b.textContent).toBe(a.textContent);
  });
});

describe('renderFormattedText — fenced code', () => {
  it('draws a fenced block exactly as written, with no inline formatting', () => {
    const code = "pw_check = input('Password: ')\nif pw_check == password:\n    print('Welcome!')";
    const { container } = render(
      <>{renderFormattedText(`My program:\n\`\`\`\n${code}\n\`\`\`\nIt checks it.`)}</>
    );
    const pre = container.querySelector('pre');
    expect(pre?.textContent).toBe(code);
    expect(container.querySelector('sub')).toBeNull();
    expect(container.textContent).toContain('My program:');
    expect(container.textContent).toContain('It checks it.');
  });

  it('keeps asterisks and dollar signs in spreadsheet formulas', () => {
    const formula = '=IF(F3=20, D3*E3*0.8, D3*E3)\n=VLOOKUP(C3,A$10:B$12,2)';
    const { container } = render(<>{renderFormattedText('```\n' + formula + '\n```')}</>);
    expect(container.querySelector('pre')?.textContent).toBe(formula);
    expect(container.querySelector('em')).toBeNull();
  });

  it('leaves an unclosed fence as prose', () => {
    const { container } = render(<>{renderFormattedText('```\nnot closed')}</>);
    expect(container.querySelector('pre')).toBeNull();
    expect(container.textContent).toContain('not closed');
  });
});

/**
 * Software Engineering puts code in front of students to trace, fix or extend. The code must read as code: upright
 * monospace in a labelled panel, never the italic serif of the scenario around it, and never touched by the keyword,
 * verb or maths passes. Inline `code` in prose gets the same protection.
 */
describe('renderFormattedText — code questions', () => {
  const draw = (text: string, keywords?: string[]) =>
    render(<div>{renderFormattedText(text, keywords, 'ANALYSE')}</div>).container;

  it('labels a block from its fence, or from its shape when the fence names nothing', () => {
    const c = draw(
      '```python\nx = 1\n```\n\n```\nBEGIN\n  Display "Hi"\nEND\n```\n\n```\nSELECT name FROM Student;\n```'
    );
    const labels = [...c.querySelectorAll('[data-code-block]')].map((b) =>
      b.getAttribute('aria-label')
    );
    expect(labels).toEqual(['Python code', 'Pseudocode code', 'SQL code']);
    expect(codeBlockLabel('=SUM(A1:A3)')).toBe('Code');
    expect(codeBlockLabel(' 1  BEGIN MAIN\n 2     Display x\n 3  END MAIN')).toBe('Pseudocode');
    expect(codeBlockLabel('What is your name: Sam', 'output')).toBe('Output');
  });

  it('sets the block upright and keyboard-scrollable, apart from the italic prose', () => {
    const c = draw('Hypothetical: A shop totals its sales.\n```python\ntotal = 0\n```');
    const block = c.querySelector('[data-code-block]')!;
    expect(block.className).toContain('not-italic');
    expect(block.className).toContain('border');
    expect(block.querySelector('pre')?.getAttribute('tabindex')).toBe('0');
    expect(block.querySelector('pre code')?.textContent).toBe('total = 0');
  });

  it('keeps keyword and verb highlighting out of the code', () => {
    const c = draw('Analyse the loop below.\n```\nfor item in loop_list:\n    analyse(item)\n```', [
      'loop',
    ]);
    const block = c.querySelector('[data-code-block]')!;
    // Nothing inside the pre but its one <code>: no highlight spans, no verb button.
    expect([...block.querySelectorAll('pre *')].map((n) => n.tagName)).toEqual(['CODE']);
    expect(block.querySelector('pre')?.textContent).toBe(
      'for item in loop_list:\n    analyse(item)'
    );
  });

  it('draws inline code as code, so an underscore is not a subscript', () => {
    const c = draw('The variable `pw_check` holds the input and `x^2` is not maths.');
    const codes = [...c.querySelectorAll('code')].map((n) => n.textContent);
    expect(codes).toEqual(['pw_check', 'x^2']);
    expect(c.querySelector('sub, sup')).toBeNull();
  });

  it('draws inline code inside a table cell', () => {
    const c = draw('| Field | Type |\n| --- | --- |\n| `student_id` | Integer |');
    expect(c.querySelector('td code')?.textContent).toBe('student_id');
    expect(c.querySelector('sub')).toBeNull();
  });
});
