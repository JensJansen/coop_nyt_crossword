// Run: node test.js. Synthetic 3x3 puzzle in NYT v6 shape (no real NYT content in this repo):
//   A B C        across: row0 (cells 0,1,2), row2 (6,7,8)
//   D # E        down:   col0 (0,3,6), col2 (2,5,8)
//   F G H        cells 1 and 7 are across-only, 3 and 5 are down-only
import assert from 'node:assert/strict';
import { buildModel, usableDir, move, stepClue, enter, type, back, scope, wrong, checkEdits, revealEdits, solved, turn, nextOpen, isFull } from './grid.js';

const cell = (answer, clues, label) => ({ answer, clues, ...(label && { label }) });
const raw = { publicationDate: '2000-01-01', constructors: ['T'], body: [{
  dimensions: { width: 3, height: 3 },
  cells: [cell('A', [0, 2], '1'), cell('B', [0]), cell('C', [0, 3], '2'), cell('D', [2], '3'), {}, cell('E', [3]), cell('F', [1, 2], '4'), cell('G', [1]), cell('H', [1, 3])],
  clues: [
    { direction: 'Across', label: '1', cells: [0, 1, 2], text: [{ plain: 'abc' }] },
    { direction: 'Across', label: '4', cells: [6, 7, 8], text: [{ plain: 'fgh' }] },
    { direction: 'Down', label: '1', cells: [0, 3, 6], text: [{ plain: 'adf' }] },
    { direction: 'Down', label: '2', cells: [2, 5, 8], text: [{ plain: 'ceh' }] },
  ] }] };
const m = buildModel(raw);
const empty = Array(9).fill('');

assert.equal(m.cells[4], null);
assert.deepEqual(m.cells[1].clue, { A: 0 });
assert.equal(usableDir(m, 1, 'D'), 'A');
assert.equal(usableDir(m, 3, 'A'), 'D');

// typing advances inside the word
let r = type(m, { sel: { i: 0, dir: 'A' }, letters: empty }, 'X');
assert.deepEqual(r.edits, [{ i: 0, l: 'X' }]); assert.equal(r.sel.i, 1);
// last square typed but word not full: stay put
assert.equal(type(m, { sel: { i: 2, dir: 'A' }, letters: empty }, 'X').sel.i, 2);
// completing the word jumps to the next clue (4-Across, first empty square)
const two = ['A', 'B', '', '', '', '', '', '', ''];
assert.deepEqual(type(m, { sel: { i: 2, dir: 'A' }, letters: two }, 'C').sel, { i: 6, dir: 'A' });
// filling a middle gap that completes the word also jumps
assert.equal(type(m, { sel: { i: 1, dir: 'A' }, letters: ['A', '', 'C', ...empty.slice(3)] }, 'B').sel.i, 6);
// a full next clue is skipped: 4-Across full -> lands on 1-Down's first empty square (3)
assert.deepEqual(type(m, { sel: { i: 2, dir: 'A' }, letters: ['A', 'B', '', '', '', '', 'F', 'G', 'H'] }, 'C').sel, { i: 3, dir: 'D' });
// whole grid full: falls back to the plain next clue
assert.equal(type(m, { sel: { i: 2, dir: 'A' }, letters: ['A', 'B', '', 'D', '', 'E', 'F', 'G', 'H'] }, 'C').sel.i, 6);
// next/prev buttons skip finished clues in both directions
const partial = ['A', 'B', 'C', '', '', '', 'F', 'G', 'H']; // both acrosses full
assert.deepEqual(nextOpen(m, { i: 0, dir: 'A' }, partial, 1), { i: 3, dir: 'D' });
assert.deepEqual(nextOpen(m, { i: 0, dir: 'A' }, partial, -1), { i: 5, dir: 'D' });
assert.equal(isFull(m, partial), false);
// filled squares are skipped: _B_ + typing at 0 lands on 2, then completing jumps on
const mid = ['', 'B', '', ...empty.slice(3)];
assert.equal(type(m, { sel: { i: 0, dir: 'A' }, letters: mid }, 'A').sel.i, 2);
// no empty square ahead (only behind): plain next square
assert.equal(type(m, { sel: { i: 1, dir: 'A' }, letters: ['', '', 'C', ...empty.slice(3)] }, 'B').sel.i, 2);
// overwriting a middle letter of a full word does not jump
assert.equal(type(m, { sel: { i: 1, dir: 'A' }, letters: ['A', 'B', 'C', ...empty.slice(3)] }, 'Q').sel.i, 2);

// backspace: clears current if filled, else steps back and clears
assert.deepEqual(back(m, { sel: { i: 1, dir: 'A' }, letters: ['', 'Q', ...empty.slice(2)] }).edits, [{ i: 1, l: '' }]);
r = back(m, { sel: { i: 1, dir: 'A' }, letters: empty });
assert.deepEqual(r.edits, [{ i: 0, l: '' }]); assert.equal(r.sel.i, 0);

// arrows: turn first, then move, skipping the black centre
assert.deepEqual(move(m, { i: 0, dir: 'A' }, 0, 1), { i: 0, dir: 'D' });
assert.equal(move(m, { i: 0, dir: 'D' }, 0, 1).i, 3);
assert.equal(move(m, { i: 3, dir: 'D' }, 1, 0).i, 5);
assert.deepEqual(move(m, { i: 0, dir: 'A' }, -1, 0), { i: 0, dir: 'A' }); // edge: stay
assert.deepEqual(turn(m, { i: 1, dir: 'A' }), { i: 1, dir: 'A' });         // no down clue here

// clue stepping wraps and lands on the first empty cell
assert.equal(stepClue(m, { i: 0, dir: 'A' }, 1, empty).i, 6);
assert.deepEqual(stepClue(m, { i: 0, dir: 'A' }, -1, empty), { i: 2, dir: 'D' });
assert.equal(enter(m, 0, ['A', '', '', '', '', '', '', '', '']).i, 1);

// check / reveal / solved
const L = ['A', 'Z', '', '', '', '', '', '', ''];
assert.deepEqual(wrong(m, L, scope(m, { i: 0, dir: 'A' }, 'puzzle')), [1]);
assert.deepEqual(checkEdits(m, L, [0, 1]), [{ i: 1, l: 'Z', m: 'x' }]);
assert.deepEqual(revealEdits(m, L, [0, 1]), [{ i: 1, l: 'B', m: 'r' }]);
assert.equal(solved(m, L), false);
assert.equal(solved(m, ['A', 'B', 'C', 'D', '', 'E', 'F', 'G', 'H']), true);
console.log('ok');
