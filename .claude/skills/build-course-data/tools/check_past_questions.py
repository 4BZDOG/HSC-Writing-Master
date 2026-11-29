"""Check a course's past HSC questions against NESA's papers and marking guidelines.

    python3 .claude/skills/build-course-data/tools/check_past_questions.py <nesa_dir> <CourseFile>.json <subject-slug>

<nesa_dir> holds the year's PDFs as NESA names them (download them from the year's page on
nsw.gov.au/education-and-training/nesa/curriculum/hsc-exam-papers/<subject>/<year>) and, beside each,
the `pdftotext -layout` .txt of the paper. <subject-slug> is the slug in those names:
"business-studies", "english-standard", "history-extension", "earth-and-environmental-science".
NESA's shortened names are found too: the ones in ALIASES ("english-std", "history-ext",
"earth-and-enviro-sci"), and any other whose words abbreviate the slug's, so the PDFs never need
renaming.

For every past question it reports:
- STEM: a sentence of the stem that is not word for word in the paper (expected only where a question
  was deliberately adapted, such as parts consolidated across prescribed texts);
- LADDER: a marking-guide row whose bullets differ from the row NESA prints, read from the criteria
  table cell by cell with pdfplumber, so a bullet that drifts into the next band is caught;
- NO-TABLE: no criteria table found for the question.

History papers print one table for a range of questions ("Questions 5–12", narrowed by "Part (b)"), and a
question is matched to its own table first, then its part's, then the range's.
English papers share one criteria table per module, so a Module A or B question, or Paper 1
Section II, is matched to its module's 20-mark table. Exit code 1 when anything is reported.
"""
import glob, json, os, re, sys
import pdfplumber

# A table's heading: "Question 21", "Question 21 (a)", "Question 21 (a) (i)", or a range "Questions 5–12" that one
# shared table covers (History papers print one per section). "Part (b)" narrows the questions in scope to one part.
QRE = re.compile(r'^Questions?\s+(\d+)(?:\s*[–−-]\s*(\d+))?\s*(\([a-z]\))?\s*(\([iv]+\))?\s*$', re.I)
PRE = re.compile(r'^Part\s+\(([a-z])\)\s*$', re.I)


def tables(path):
    """Every criteria table in a marking-guidelines PDF, as (scope, [(marks, [bullets])]). A scope is
    (first question, last question, part letter or None, sub-part or None): (21, 21, 'a', None) for a table under
    "Question 21 (a)"; (5, 12, None, None) for one under "Questions 5–12"; (5, 12, 'b', None) after "Part (b)"."""
    out, cur = [], None
    for pg in pdfplumber.open(path).pages:
        events = []
        for line in pg.extract_text_lines():
            text = line['text'].strip()
            m, part = QRE.match(text), PRE.match(text)
            if m:
                lo = int(m.group(1))
                hi = int(m.group(2)) if m.group(2) else lo
                events.append((line['top'], 'h', (lo, hi, (m.group(3) or '')[1:-1] or None, (m.group(4) or '')[1:-1] or None)))
            elif part:
                events.append((line['top'], 'p', part.group(1).lower()))
        events += [(t.bbox[1], 't', t) for t in pg.find_tables()]
        for _, kind, obj in sorted(events, key=lambda e: e[0]):
            if kind == 'h':
                cur = obj
                continue
            if kind == 'p':
                if cur:
                    cur = (cur[0], cur[1], obj, None)
                continue
            rows = obj.extract()
            if not rows or not rows[0] or 'Criteria' not in (rows[0][0] or ''):
                continue
            body = []
            for r in rows[1:]:
                crit, mk = (r[0] or '').strip(), (r[-1] or '').strip()
                body.append((mk, [re.sub(r'\s+', ' ', b).strip() for b in crit.split('•') if b.strip()]))
            out.append((cur, body))
    return out


def tables_for(tabs, q):
    """The criteria tables that mark question q ("21", "21(a)", "21(a)(i)"): its own table if NESA prints one, else
    the table for its part across a range of questions, else the range's shared table. Narrowest range first."""
    m = re.match(r'(\d+)(?:\(([a-z])\))?(?:\(([iv]+)\))?', q.replace(' ', ''))
    n, part, sub = int(m.group(1)), m.group(2), m.group(3)
    scoped = [(sc, b) for sc, b in tabs if sc and sc[0] <= n <= sc[1]]
    for want in ((part, sub), (part, None), (None, None)):
        hits = [(sc, b) for sc, b in scoped if (sc[2], sc[3]) == want]
        if hits:
            width = min(sc[1] - sc[0] for sc, _ in hits)
            return [b for sc, b in hits if sc[1] - sc[0] == width]
    return []


def norm(s):
    s = (s.replace('’', "'").replace('‘', "'").replace('“', '"').replace('”', '"')
         .replace('–', '-').replace('—', '-').replace(' ', ' '))
    s = re.sub(r'[•●·◊|]', ' ', s)
    s = re.sub(r'\.{3,}', ' ', s)
    s = re.sub(r'(?<![\w$%.,])\d{1,2}\s*-\s*\d{1,2}(?![\w%.,])', ' ', s)
    s = re.sub(r'(?<![\w$%.,])\d{1,2}(?![\w%.,])', ' ', s)
    s = re.sub(r'\s+', ' ', s)
    return re.sub(r'(\w)- (\w)', r'\1-\2', s).strip().lower()


def words(s):
    return re.sub(r'[^a-z0-9]+', ' ', norm(s)).strip()


def rows_of(guide):
    out = []
    for line in guide.split('\n'):
        m = re.match(r'\s*(\d+(?:\s*[-–]\s*\d+)?)\s*marks?:\s*(.*)', line)
        if m:
            out.append((m.group(1).replace(' ', '').replace('–', '-'), [b.strip() for b in m.group(2).split('; ') if b.strip()]))
    return out


# NESA shortens some subject names in some years' file names: 2022 and 2023 History Extension guidelines are
# "history-ext-mg", the 2022 Earth and Environmental Science guidelines "earth-and-enviro-sci-mg", and the 2025 ones
# "earth-and-environment-science-mg". `abbreviates` catches the shortenings not listed here.
ALIASES = {
    'english-standard': ['english-std'],
    'english-advanced': ['english-adv'],
    'history-extension': ['history-ext'],
    'earth-and-environmental-science': ['earth-and-enviro-sci', 'earth-and-environment-science'],
}
# Words NESA appends to a file name after the subject: the guidelines, a copyright-cleared or unredacted reissue,
# a paper number, a date stamp.
SUFFIX_WORDS = re.compile(r'^(?:mg|cc|unredacted|paper|p\d+|\d+)$')


def abbreviates(name, slug):
    """Is this file's subject part, word by word, a shortening of the slug's ("enviro-sci" of
    "environmental-science")? The file name is `<year>-hsc-<subject>[-mg|-cc|_<date>_unredacted…].pdf`."""
    words = re.split(r'[-_]', name)
    while words and SUFFIX_WORDS.match(words[-1]):
        words.pop()
    target = slug.split('-')
    return len(words) == len(target) and all(t.startswith(w) and len(w) >= min(3, len(t)) for w, t in zip(words, target))


def files_for(nesa, slug, p):
    """(paper stem, guidelines pdf) for a question, by NESA's file naming."""
    year = p['hscYear']
    pats = [slug] + ALIASES.get(slug, [])
    cands = sorted({f for pat in pats for f in glob.glob(os.path.join(nesa, f'{year}-hsc-{pat}*.pdf'))})
    # Any other file of the year whose subject part abbreviates the slug: a shortening no one has listed yet.
    prefix = f'{year}-hsc-'
    cands = sorted(set(cands) | {
        f for f in glob.glob(os.path.join(nesa, f'{prefix}*.pdf'))
        if abbreviates(os.path.basename(f)[len(prefix):-4], slug)
    })
    paper_no = None
    if (p.get('hscSection') or '').startswith('Paper'):
        paper_no = p['hscSection'][6]
    def is_paper(f, n):
        b = os.path.basename(f)
        return n is None or re.search(rf'(p|paper-|-){n}(\b|-|\.)', b.replace(f'{year}-hsc-', '')) is not None
    mg = [f for f in cands if f.endswith('-mg.pdf') and is_paper(f, paper_no)]
    paper = [f for f in cands if not f.endswith('-mg.pdf') and is_paper(f, paper_no)]
    if not mg or not paper:
        return None, None
    return paper[0][:-4], mg[0]


def main():
    nesa, course_file, slug = sys.argv[1:4]
    data = json.load(open(course_file))[0]
    past = [p for t in data['topics'] for s in t['subTopics'] for dp in s['dotPoints'] for p in dp['prompts'] if p.get('isPastHSC')]
    cache, problems = {}, []
    for p in sorted(past, key=lambda p: (p['hscYear'], p['id'])):
        q = p['hscQuestionNumber']
        paper, mg = files_for(nesa, slug, p)
        if not paper:
            problems.append((p['id'], q, 'NO-FILES', ''))
            continue
        text = norm(open(paper + '.txt').read())
        for sent in re.split(r'(?<=[.?!])\s+', p['question']):
            if len(sent) > 12 and norm(sent) not in text:
                problems.append((p['id'], q, 'STEM', sent[:120]))
                break
        if mg not in cache:
            cache[mg] = tables(mg)
        tabs = cache[mg]
        hits = tables_for(tabs, q)
        sec = p.get('hscSection') or ''
        if slug.startswith('english') and ('Module A' in sec or 'Module B' in sec or sec.startswith('Paper 1')):
            twenty = [b for _, b in tabs if b and b[0][0].startswith('17')]
            hits = twenty[-1:] if sec.startswith('Paper 1') else twenty[:1] if 'Module A' in sec else twenty[1:2]
        if not hits:
            problems.append((p['id'], q, 'NO-TABLE', ''))
            continue
        mine, best = rows_of(p['markingCriteria']), None
        for h in hits:
            theirs = [(m.replace('–', '-'), b) for m, b in h]
            diffs = []
            if [m for m, _ in mine] != [m for m, _ in theirs]:
                diffs.append(f'marks {[m for m, _ in mine]} vs NESA {[m for m, _ in theirs]}')
            else:
                for (m, a), (_, b) in zip(mine, theirs):
                    A, B = [words(x) for x in a], [words(x) for x in b]
                    if A != B and ' '.join(A) != ' '.join(B):
                        ours = next((x for x in a if words(x) not in B), '')
                        nesa_b = next((x for x in b if words(x) not in A), '')
                        diffs.append(f'row {m}: ours {len(a)} bullets, NESA {len(b)}; ours={ours[:90]!r} NESA={nesa_b[:90]!r}')
            if best is None or len(diffs) < len(best):
                best = diffs
        problems += [(p['id'], q, 'LADDER', d) for d in best]
    for x in problems:
        print(' | '.join(x))
    print(f'{len(past)} past questions, {len(problems)} reported')
    sys.exit(1 if problems else 0)


if __name__ == '__main__':
    main()
