// Sets `scenarioImage` on each app-written prompt listed in scripts/figures/manifest/.
//
//   node scripts/attachFigures.mjs          # write the course files
//   node scripts/attachFigures.mjs --check  # exit 1 if any manifest entry is not attached
//
// Run scripts/figures/build.py first. Only prompts that are not past HSC questions
// get a figure here: a past paper's own stimulus is attached by its own pipeline.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dir = path.join(root, 'public', 'courseData');
const manifestDir = path.join(root, 'scripts', 'figures', 'manifest');
const manifest = {};
for (const f of fs.readdirSync(manifestDir).filter((f) => f.endsWith('.json'))) {
  Object.assign(manifest, JSON.parse(fs.readFileSync(path.join(manifestDir, f), 'utf8')));
}
const checkOnly = process.argv.includes('--check');

const pending = new Map(Object.entries(manifest));
const problems = [];
let changed = 0;

for (const name of fs.readdirSync(dir).filter((f) => /^HSC.*\.json$/.test(f))) {
  const file = path.join(dir, name);
  const raw = fs.readFileSync(file, 'utf8');
  const courses = JSON.parse(raw);
  let touched = false;
  for (const course of courses) {
    for (const topic of course.topics ?? []) {
      for (const sub of topic.subTopics ?? []) {
        for (const dp of sub.dotPoints ?? []) {
          for (const prompt of dp.prompts ?? []) {
            const entry = pending.get(prompt.id);
            if (!entry) continue;
            pending.delete(prompt.id);
            if (prompt.isPastHSC) {
              problems.push(`${prompt.id}: is a past HSC question; not given a figure here`);
              continue;
            }
            const src = `courseData/images/${entry.file}`;
            const next = { id: prompt.id, alt: entry.alt, updatedAt: 0, src };
            const same =
              prompt.scenarioImage &&
              prompt.scenarioImage.src === next.src &&
              prompt.scenarioImage.alt === next.alt;
            if (!same) {
              if (checkOnly) problems.push(`${prompt.id}: figure not attached (${entry.file})`);
              else {
                prompt.scenarioImage = next;
                touched = true;
                changed++;
              }
            }
          }
        }
      }
    }
  }
  if (touched && !checkOnly) fs.writeFileSync(file, JSON.stringify(courses, null, 2) + '\n');
}

for (const id of pending.keys()) problems.push(`${id}: no such prompt in public/courseData`);

if (problems.length) {
  console.error(problems.join('\n'));
  if (checkOnly) process.exit(1);
}
console.log(checkOnly ? `${problems.length ? 'Problems found' : 'All manifest figures attached'}` : `Attached ${changed} figure(s).`);
if (!checkOnly && problems.length) process.exit(1);
