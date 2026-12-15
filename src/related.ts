import type Database from 'better-sqlite3';
import type { Capture, RelatedCapture } from './shared';

const MAX_MATCHES = 3;
const MAX_DOCUMENTS_PER_TERM = 64;
const COMMON_FRACTION = 0.2;

// Small libraries don't have enough examples to filter ordinary prose by frequency alone.
const stopWords = new Set(
  `about after again also always another because been before being between both could
  does doing down each even every first from have here https into just know like made
  make many more most much must need never only other over same should some such than
  that their them then there these they thing things think this those through time
  very want were what when where which while will with without would your`.split(/\s+/),
);

type Term = { label: string; weight: number };
type Candidate = { key: string; label: string; count: number };
const normalize = (text: string) => text.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '');

function candidates(text: string, limit: number) {
  const words = new Map<string, Candidate>();
  const phrases = new Map<string, Candidate>();
  function count(group: Map<string, Candidate>, label: string, key: string) {
    const term = group.get(key);
    if (term) term.count++;
    else group.set(key, { key, label, count: 1 });
  }
  let previous: Candidate | undefined;
  let end = 0;
  for (const match of text.matchAll(/[\p{L}\p{M}\p{N}]+/gu)) {
    const label = match[0];
    const key = normalize(label);
    if (key.length < 4 || label.length > 40 || !/\p{L}/u.test(key) || stopWords.has(key)) {
      previous = undefined;
      continue;
    }
    count(words, label, key);
    if (previous && previous.key !== key && /^[ \t-]+$/.test(text.slice(end, match.index))) {
      count(phrases, `${previous.label} ${label}`, `${previous.key} ${key}`);
    }
    previous = words.get(key);
    end = match.index + label.length;
  }
  const top = (group: Map<string, Candidate>, size: number) =>
    [...group.values()]
      .sort((a, b) => b.count - a.count || b.label.length - a.label.length)
      .slice(0, size);
  return top(words, limit).concat(top(phrases, limit / 2));
}

function keywords(capture: Capture) {
  const terms = new Map<string, Term>();
  // Separate limits keep long excerpts from crowding out the user's own words.
  function add(text: string, weight: number, limit: number) {
    for (const { key, label } of candidates(text, limit)) {
      const term = terms.get(key);
      const boost = key.includes(' ') ? 2 : 1;
      if (term) term.weight += weight * boost;
      else terms.set(key, { label, weight: weight * boost });
    }
  }
  add(capture.title, 2, 10);
  add(capture.note, 2, 12);
  add(capture.excerpt, 1, 24);
  return terms;
}

function explanation(terms: Term[]) {
  const used = new Set<string>();
  const labels = [];
  for (const term of terms.sort((a, b) => b.weight - a.weight)) {
    const words = normalize(term.label).split(' ');
    if (words.some((word) => used.has(word))) continue;
    for (const word of words) used.add(word);
    labels.push(term.label);
    if (labels.length === 3) break;
  }
  return labels;
}

export function relatedCaptures(db: Database.Database, capture: Capture): RelatedCapture[] {
  // Above this size the frequency cutoff is fixed. Counting any further would
  // turn each selection into a scan of the library.
  const size = db
    .prepare('SELECT count(*) FROM (SELECT 1 FROM captures LIMIT ?)')
    .pluck()
    .get(MAX_DOCUMENTS_PER_TERM / COMMON_FRACTION) as number;
  if (size < 2) return [];
  const cutoff = Math.max(6, Math.floor(size * COMMON_FRACTION));
  const lookup = db
    .prepare('SELECT rowid FROM captures_fts WHERE captures_fts MATCH ? LIMIT ?')
    .pluck();
  const matches = new Map<number, Term[]>();
  const terms = keywords(capture);
  const selective = new Set<string>();

  function score(key: string, term: Term) {
    const rows = lookup.all(`{title excerpt note} : "${term.label}"`, cutoff + 1) as number[];
    if (rows.length < 2 || rows.length > cutoff) return;
    selective.add(key);
    const weight = term.weight * Math.log1p(size / rows.length);
    for (const row of rows) {
      const shared = matches.get(row) ?? [];
      shared.push({ label: term.label, weight });
      matches.set(row, shared);
    }
  }
  // An uncommon phrase made of two ubiquitous words can require scanning both
  // posting lists. Only check phrases with at least one selective word.
  for (const [key, term] of terms) if (!key.includes(' ')) score(key, term);
  for (const [key, term] of terms) {
    if (key.includes(' ') && key.split(' ').some((word) => selective.has(word))) score(key, term);
  }

  const scores: Record<number, number> = {};
  for (const [row, shared] of matches) {
    if (shared.length === 1 && shared[0].label.length < 6) continue;
    scores[row] = shared.reduce((sum, term) => sum + term.weight, 0);
  }
  // Drive the join from the bounded set of row IDs. Break ties with the same
  // stable order as the capture list, including after a portable restore.
  type Hit = Omit<RelatedCapture, 'terms'> & { rowid: number };
  const results = db
    .prepare(`SELECT c.rowid,c.id,c.title,c.domain,c.createdAt
    FROM json_each(?) AS score CROSS JOIN captures c ON c.rowid=CAST(score.key AS INTEGER)
    WHERE c.archived=0 AND c.id<>?
    ORDER BY score.value DESC,c.createdAt DESC,c.id DESC LIMIT ?`)
    .all(JSON.stringify(scores), capture.id, MAX_MATCHES) as Hit[];
  return results.map(({ rowid, ...summary }) => ({
    ...summary,
    terms: explanation(matches.get(rowid) ?? []),
  }));
}
