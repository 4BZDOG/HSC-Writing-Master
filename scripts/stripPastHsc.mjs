// Takes past HSC questions out of a BUILT copy of courseData, so the public files do
// not carry NESA's papers while they are hidden (VITE_SHOW_PAST_HSC). The source files
// under public/courseData keep them: the database seed and the tests read those.
import { existsSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const jsonFiles = (dir) =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return jsonFiles(path);
    return name.endsWith('.json') ? [path] : [];
  });

const withoutPast = (node) => {
  if (Array.isArray(node)) return node.filter((item) => !item?.isPastHSC).map(withoutPast);
  if (!node || typeof node !== 'object') return node;
  return Object.fromEntries(Object.entries(node).map(([key, value]) => [key, withoutPast(value)]));
};

/**
 * Figures that carry someone else's photograph, artwork, map or data (data/thirdPartyFigures.json).
 * NESA's permission would not cover them, so they stay out of the published files even when past
 * questions are shown. The source files keep them; take a name off the list once it is cleared.
 */
export const removeThirdPartyFigures = (courseDataDir, names) => {
  for (const name of names) rmSync(join(courseDataDir, 'images', name), { force: true });
};

export const stripPastHsc = (courseDataDir) => {
  if (!existsSync(courseDataDir)) return;
  const kept = [];
  for (const path of jsonFiles(courseDataDir)) {
    const text = JSON.stringify(withoutPast(JSON.parse(readFileSync(path, 'utf8'))));
    writeFileSync(path, text);
    kept.push(text);
  }
  // Figures belong to questions: one that no remaining file names came off a past paper.
  const images = join(courseDataDir, 'images');
  if (!existsSync(images)) return;
  const referenced = kept.join('\n');
  for (const name of readdirSync(images)) {
    if (!referenced.includes(`images/${name}`)) rmSync(join(images, name), { recursive: true });
  }
};
