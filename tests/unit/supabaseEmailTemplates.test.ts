import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// The two Supabase auth emails live in the repository so they can be reviewed and
// pasted into the dashboard. These checks pin what must survive an edit: the link
// placeholder that carries the confirmation, the subject lines the setup guide
// tells David to type, and no script or remote resource in an email.

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const read = (file: string) =>
  fs.readFileSync(path.join(root, 'supabase/email-templates', file), 'utf8');
const setupGuide = fs.readFileSync(path.join(root, 'projectDocs/SUPABASE_SETUP.md'), 'utf8');

const TEMPLATES = [
  {
    file: 'confirm-signup.html',
    subject: 'Confirm your Band 6 email',
    heading: 'Confirm your email',
    button: 'Confirm email',
  },
  {
    file: 'reset-password.html',
    subject: 'Reset your Band 6 password',
    heading: 'Reset your password',
    button: 'Choose a new password',
  },
];

describe('Supabase auth email templates', () => {
  for (const t of TEMPLATES) {
    describe(t.file, () => {
      const html = read(t.file);

      it('keeps the confirmation link in the button and the fallback text', () => {
        const hrefs = html.match(/href="\{\{ \.ConfirmationURL \}\}"/g) ?? [];
        expect(hrefs).toHaveLength(2);
        expect(html).toContain(t.button);
      });

      it('uses only the placeholders Supabase fills in', () => {
        const tags = html.match(/\{\{[^}]*\}\}/g) ?? [];
        expect(new Set(tags)).toEqual(new Set(['{{ .ConfirmationURL }}', '{{ .Email }}']));
      });

      it('has the heading the app uses for this step', () => {
        expect(html).toContain(`>${t.heading}</h1>`);
      });

      it('loads nothing remote and runs no script', () => {
        expect(html).not.toMatch(/<script/i);
        expect(html).not.toMatch(/<link\b/i);
        expect(html).not.toMatch(/<img\b/i);
        expect(html).not.toMatch(/src="https?:/i);
        expect(html).not.toMatch(/url\(/i);
      });

      it('names its subject line in the file and the setup guide', () => {
        expect(html).toContain(`Subject: ${t.subject}`);
        expect(setupGuide).toContain(`\`${t.subject}\``);
        expect(setupGuide).toContain(t.file);
      });
    });
  }

  it('keeps the mark and the band colours of the app icon', () => {
    const html = read('confirm-signup.html');
    for (const hex of ['#ef4444', '#f97316', '#eab308', '#22c55e', '#3b82f6', '#a855f7']) {
      expect(html).toContain(hex);
    }
  });
});
