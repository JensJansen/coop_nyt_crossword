// Pure puzzle logic, no DOM, so test.js can run it in node.
// sel = {i: cell index, dir: 'A'|'D'}; letters = array of strings ('' = empty).
// An "edit" is {i, l, m}: cell i gets letter l and mark m ('' | 'x' wrong | 'r' revealed | 'p' pencilled guess).

export const flip = d => (d === 'A' ? 'D' : 'A');

// NYT v6 puzzle JSON -> model. m.cells[i] is null for black squares.
export function buildModel(raw) {
  const b = raw.body[0];
  const cells = b.cells.map((c, i) => (c.answer ? { i, a: c.answer.toUpperCase(), n: c.label || '', t: c.type || 1, clue: {} } : null));
  const clues = b.clues.map((c, k) => {
    const dir = c.direction === 'Across' ? 'A' : 'D';
    for (const i of c.cells) cells[i].clue[dir] = k;
    return { k, dir, n: c.label, cells: c.cells, text: c.text.map(t => t.plain || '').join('') };
  });
  return { w: b.dimensions.width, h: b.dimensions.height, cells, clues, date: raw.publicationDate, by: (raw.constructors || []).join(', ') };
}

// A cell may belong to only one clue; fall back to the direction it has.
export const usableDir = (m, i, dir) => (m.cells[i].clue[dir] === undefined ? flip(dir) : dir);
export const clueAt = (m, sel) => m.clues[m.cells[sel.i].clue[usableDir(m, sel.i, sel.dir)]];
export const pick = (m, i, dir) => ({ i, dir: usableDir(m, i, dir) });
export const turn = (m, sel) => pick(m, sel.i, flip(sel.dir));

// Arrow key: first press across the current direction only turns; then it moves, skipping black squares.
export function move(m, sel, dx, dy) {
  const want = dx ? 'A' : 'D';
  if (sel.dir !== want && usableDir(m, sel.i, want) === want) return { i: sel.i, dir: want };
  let x = sel.i % m.w, y = Math.floor(sel.i / m.w);
  for (;;) {
    x += dx; y += dy;
    if (x < 0 || y < 0 || x >= m.w || y >= m.h) return sel;
    if (m.cells[y * m.w + x]) return pick(m, y * m.w + x, want);
  }
}

// Jump to clue k, landing on its first empty cell.
export const enter = (m, k, letters) => ({ i: m.clues[k].cells.find(i => !letters[i]) ?? m.clues[k].cells[0], dir: m.clues[k].dir });
export const stepClue = (m, sel, delta, letters) => enter(m, (clueAt(m, sel).k + delta + m.clues.length) % m.clues.length, letters);
// Next (delta 1) or previous (-1) clue, wrapping, that still has an empty square; if the grid is full, just the adjacent clue.
export function nextOpen(m, sel, letters, delta = 1) {
  const k0 = clueAt(m, sel).k, n = m.clues.length;
  for (let d = 1; d < n; d++) {
    const k = (k0 + d * delta + n * n) % n;
    if (m.clues[k].cells.some(i => !letters[i])) return enter(m, k, letters);
  }
  return stepClue(m, sel, delta, letters);
}
export const isFull = (m, letters) => m.cells.every((c, i) => !c || letters[i]);

// Typing and backspace return {edits, sel}.
// Typing that completes the word (filling its last empty square, or typing in its last square) jumps to the next unfinished clue.
// Otherwise it moves to the next empty square of the word, skipping filled ones; with none ahead, just the next square.
export function type(m, { sel, letters }, ch) {
  const w = clueAt(m, sel).cells, p = w.indexOf(sel.i), edits = [{ i: sel.i, l: ch }];
  const after = letters.map((l, i) => (i === sel.i ? ch : l));
  if (w.every(i => after[i]) && (!letters[sel.i] || p === w.length - 1)) return { edits, sel: nextOpen(m, sel, after) };
  const i = w.slice(p + 1).find(j => !after[j]) ?? w[Math.min(p + 1, w.length - 1)];
  return { edits, sel: { i, dir: usableDir(m, sel.i, sel.dir) } };
}
export function back(m, { sel, letters }) {
  if (letters[sel.i]) return { edits: [{ i: sel.i, l: '' }], sel };
  const w = clueAt(m, sel).cells, j = w[Math.max(w.indexOf(sel.i) - 1, 0)];
  return { edits: [{ i: j, l: '' }], sel: { i: j, dir: usableDir(m, sel.i, sel.dir) } };
}

// Check / reveal helpers. kind = 'letter' | 'word' | 'puzzle'.
export function scope(m, sel, kind) {
  if (kind === 'letter') return [sel.i];
  if (kind === 'word') return clueAt(m, sel).cells;
  return m.cells.flatMap((c, i) => (c ? [i] : []));
}
export const wrong = (m, letters, idxs) => idxs.filter(i => letters[i] && letters[i] !== m.cells[i].a);
export const checkEdits = (m, letters, idxs) => wrong(m, letters, idxs).map(i => ({ i, l: letters[i], m: 'x' }));
export const revealEdits = (m, letters, idxs) => idxs.filter(i => letters[i] !== m.cells[i].a).map(i => ({ i, l: m.cells[i].a, m: 'r' }));
export const solved = (m, letters) => m.cells.every((c, i) => !c || letters[i] === c.a);
