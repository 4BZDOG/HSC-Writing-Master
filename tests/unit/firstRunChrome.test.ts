import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * The first five minutes are one welcome: the agreement, the subject picker and the quick
 * start come in that order, and a new student meets them back to back. Three things about
 * them are pinned here, because each regressed once and no render test would notice.
 */

const ROOT = join(__dirname, '../..');
const read = (path: string) => readFileSync(join(ROOT, path), 'utf8');

describe('subject picker title', () => {
  // The agreement and the quick start that follow use sentence case. The picker was
  // the only first-run window in caps (creator chrome), so the three read as two styles.
  it('is sentence case, not the caps creator title', () => {
    const source = read('components/StudentSubjectsModal.tsx');
    expect(source).not.toMatch(/CREATOR_TITLE/);
    const heading = source.slice(source.indexOf('id="student-subjects-title"'));
    expect(heading.slice(0, heading.indexOf('</h2>'))).not.toMatch(/uppercase|italic/);
  });
});

describe('quick start footer', () => {
  // Beside the buttons, the "Re-open any time" hint wrapped to three lines at 390px and
  // "More below" to two. The hint now takes its own line on a phone.
  it('stacks the hint above the buttons on a phone, and keeps "More below" on one line', () => {
    const source = read('components/QuickStartModal.tsx');
    const hint = source.indexOf('Re-open any time from your profile');
    const footerStart = source.lastIndexOf('<div className="', hint);
    expect(source.slice(footerStart, hint)).toMatch(/flex-col/);
    expect(source.slice(footerStart, hint)).toMatch(/sm:flex-row/);

    // The label itself, not the same words in the comment above it.
    const cue = source.indexOf('/> More below');
    const cueStart = source.lastIndexOf('<span', cue);
    expect(source.slice(cueStart, cue)).toMatch(/whitespace-nowrap/);
  });
});

describe('theme on the root element', () => {
  // The agreement gate renders with no workspace mounted, and the workspace used to be the
  // only place the theme was applied. A light-theme student saw the agreement in the dark
  // theme on a first sign-in. The effect now lives in App, above the gate.
  it('is applied in App, not inside the workspace', () => {
    const source = read('App.tsx');
    const workspaceStart = source.indexOf('const AuthenticatedApp');
    const appStart = source.indexOf('const App: React.FC');
    expect(workspaceStart).toBeGreaterThan(-1);
    expect(appStart).toBeGreaterThan(workspaceStart);
    const workspace = source.slice(workspaceStart, appStart);
    expect(workspace).not.toMatch(/classList\.(remove|add)\('dark'\)/);
    expect(workspace).not.toMatch(/data-contrast/);
    const app = source.slice(appStart);
    expect(app).toMatch(/classList\.(remove|add)\('dark'\)/);
    expect(app).toMatch(/data-contrast/);
  });
});
