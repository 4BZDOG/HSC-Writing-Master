import React from 'react';
import { CheckCircle2, Info } from 'lucide-react';
import type { PromptVerb, ScenarioImageRef } from '../types';
import type { PastHscScenarioParts } from '../utils/pastHscScenario';
import { renderFormattedText } from '../utils/renderUtils';
import { useScenarioImage } from '../hooks/useScenarioImage';
import BandSpinner from './BandSpinner';

/**
 * A past HSC question's scenario, drawn as the paper sets it out: instructions
 * as plain lines, the extract or stimulus as a quotation with its line breaks,
 * and NESA's criteria as the short list they are. See `splitPastHscScenario`.
 *
 * A stimulus the paper prints as a table, chart or slideshow comes with its
 * screenshot (`image`): the screenshot is drawn where the stimulus is, and the
 * text it was held as (which is what the marker reads) folds away under "Read
 * as text", with the figure's bracketed descriptions (`imageDescriptions`). With
 * no screenshot, those descriptions are the figure, so they show in place.
 */
const PastHscScenario: React.FC<{
  parts: PastHscScenarioParts;
  image?: ScenarioImageRef;
  keywords?: string[];
  verb?: PromptVerb;
  fontSize: number;
  /**
   * The student is answering on a text they studied (utils/ownTextAnswer): the
   * paper's extract, screenshots and their context fold away under one summary,
   * still there for a student who studied the printed text. Instructions and
   * NESA's criteria stay in view.
   */
  extractFolded?: boolean;
}> = ({ parts, image, keywords, verb, fontSize, extractFolded = false }) => {
  const { url, loading, onError } = useScenarioImage(image);
  const stimulusText = parts.stimulus ? (
    <blockquote
      className="font-serif leading-relaxed text-[rgb(var(--color-text-primary))] light:text-slate-800 border-l-2 border-white/20 light:border-slate-300 pl-4 break-words"
      style={{ fontSize: `${fontSize}px` }}
    >
      {/* One line of the paper per block: the renderer draws each newline as one. */}
      {renderFormattedText(parts.stimulus.lines.join('\n'), keywords, verb)}
    </blockquote>
  ) : null;
  const descriptions = parts.imageDescriptions?.length ? (
    <div className="space-y-2 leading-relaxed break-words">
      {parts.imageDescriptions.map((line, i) => (
        <p key={i}>{line}</p>
      ))}
    </div>
  ) : null;

  // What the paper printed for the student to read: its context, the extract or
  // stimulus, and any screenshot.
  const paperMaterial = (
    <>
      {/* The paper's own words, set upright as the paper prints them. The italic
            quote is the app's mark for a scenario it wrote; on a past paper it made
            the stimulus read as commentary. A div, not a p: a bulleted list in the
            scenario renders as block lines. */}
      {parts.context && (
        <div
          className="text-[rgb(var(--color-text-primary))] light:text-slate-800 leading-relaxed font-serif break-words"
          style={{ fontSize: `${fontSize}px` }}
        >
          {renderFormattedText(parts.context, keywords, verb)}
        </div>
      )}

      {!image && descriptions && (
        <div
          className="text-[rgb(var(--color-text-primary))] light:text-slate-800 font-serif"
          style={{ fontSize: `${fontSize}px` }}
        >
          {descriptions}
        </div>
      )}

      {image ? (
        <figure data-testid="past-hsc-figure" className="space-y-2">
          {loading ? (
            <div className="flex items-center justify-center gap-2 py-6 text-muted">
              <BandSpinner size="md" />
              <span className="t-label">Loading stimulus…</span>
            </div>
          ) : url ? (
            <a href={url} target="_blank" rel="noopener noreferrer" title="Open full size">
              <img
                src={url}
                onError={onError}
                alt={image.alt || 'Stimulus from the paper'}
                className="max-w-full h-auto rounded-lg border border-white/10 light:border-slate-300 bg-white"
              />
            </a>
          ) : (
            <p className="text-xs text-muted py-2">Image unavailable.</p>
          )}
          {(stimulusText || descriptions) && (
            <details className="text-sm">
              <summary className="cursor-pointer t-label text-slate-400 light:text-slate-600">
                Read as text
              </summary>
              <div className="mt-2 space-y-3">
                {stimulusText}
                {descriptions}
              </div>
            </details>
          )}
        </figure>
      ) : (
        parts.stimulus && (
          <figure>
            <figcaption className="t-label text-slate-400 light:text-slate-600 mb-2">
              {parts.stimulus.label}
            </figcaption>
            {stimulusText}
          </figure>
        )
      )}
    </>
  );

  return (
    <div data-testid="past-hsc-scenario" className="space-y-5">
      {parts.instructions.length > 0 && (
        <div className="space-y-1.5">
          {parts.instructions.map((line) => (
            <p
              key={line}
              className="flex items-start gap-2 text-sm font-medium text-slate-200 light:text-slate-800"
            >
              <Info
                className="w-4 h-4 mt-0.5 shrink-0 text-slate-400 light:text-slate-500"
                aria-hidden="true"
              />
              <span>{line}</span>
            </p>
          ))}
        </div>
      )}

      {extractFolded ? (
        <details data-testid="past-hsc-folded-extract" className="text-sm">
          <summary className="cursor-pointer t-label text-slate-400 light:text-slate-600">
            Show the paper’s extract
          </summary>
          <div className="mt-3 space-y-5">{paperMaterial}</div>
        </details>
      ) : (
        paperMaterial
      )}

      {parts.sampleNote && (
        <p className="text-xs leading-relaxed text-slate-400 light:text-slate-600">
          <span className="font-semibold">About the sample answers:</span>{' '}
          {parts.sampleNote.replace(/^The sample answers below /, 'they ')}
        </p>
      )}

      {parts.assessedOn.length > 0 && (
        <div>
          <p className="text-xs font-semibold text-slate-400 light:text-slate-600">
            Your answer will be assessed on how well you:
          </p>
          <ul className="mt-2 space-y-1.5">
            {parts.assessedOn.map((item) => (
              <li
                key={item}
                className="flex items-start gap-2 text-sm leading-snug text-slate-200 light:text-slate-800"
              >
                <CheckCircle2
                  className="w-4 h-4 mt-0.5 shrink-0 text-emerald-400/80 light:text-emerald-600"
                  aria-hidden="true"
                />
                <span>{item}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
};

export default PastHscScenario;
