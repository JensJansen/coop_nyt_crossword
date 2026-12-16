import { buildModel, clueAt, flip, pick, turn, move, enter, stepClue, type, back, scope, checkEdits, revealEdits, solved } from './grid.js';

const SUPABASE_URL = 'https://yqabutnbhngladtbqnhy.supabase.co';
const PUZZLE_API = location.hostname === 'localhost' ? '/api/puzzle' : `${SUPABASE_URL}/functions/v1/puzzle`;

const $ = id => document.getElementById(id);
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
const etDate = (days = 0) => new Date(Date.now() + days * 864e5).toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
const date = new URLSearchParams(location.search).get('date') || etDate();

let m, letters, marks, sel, cellEls, clueEls, autocheck = false;

let toastTimer;
function toast(text, ms = 2500) {
  $('msg').textContent = text; $('msg').hidden = false;
  clearTimeout(toastTimer); if (ms) toastTimer = setTimeout(() => ($('msg').hidden = true), ms);
}

// Single entry point for every letter/mark change, so multiplayer sync can hook in here.
function edit(list) {
  for (const e of list) { letters[e.i] = e.l; marks[e.i] = e.m || ''; }
  if (list.length && solved(m, letters) && !marks.includes('r')) toast('Solved! 🎉', 0);
}

function buildDom() {
  const g = $('grid');
  g.style.setProperty('--w', m.w); g.style.setProperty('--h', m.h);
  g.style.gridTemplateColumns = `repeat(${m.w}, var(--cell))`;
  cellEls = m.cells.map((c, i) => {
    const e = el('div', c ? 'c' : 'c k');
    if (c) { e.dataset.i = i; if (c.n) e.append(el('i', '', c.n)); e.append(el('b')); }
    return e;
  });
  g.replaceChildren(...cellEls);
  clueEls = m.clues.map(c => {
    const li = el('li'); li.dataset.k = c.k; li.append(el('i', '', c.n), el('span', '', c.text));
    $(c.dir === 'A' ? 'across' : 'down').append(li);
    return li;
  });
  $('by').textContent = m.by && `by ${m.by}`;
}

function render() {
  const cur = clueAt(m, sel), word = new Set(cur.cells), cross = m.cells[sel.i].clue[flip(cur.dir)];
  m.cells.forEach((c, i) => {
    if (!c) return;
    const l = letters[i], bad = marks[i] === 'x' || (autocheck && l && l !== c.a);
    cellEls[i].className = `c t${c.t}${i === sel.i ? ' sel' : word.has(i) ? ' word' : ''}${bad ? ' x' : ''}${marks[i] === 'r' ? ' r' : ''}${l.length > 1 ? ' long' : ''}`;
    cellEls[i].lastChild.textContent = l;
  });
  clueEls.forEach((li, k) => { li.classList.toggle('cur', k === cur.k); li.classList.toggle('cross', k === cross); });
  $('clue').replaceChildren(el('b', '', cur.n + cur.dir), cur.text);
  cellEls[sel.i].scrollIntoView({ block: 'nearest', inline: 'nearest' });
  if (matchMedia('(min-width: 900px)').matches) clueEls[cur.k].scrollIntoView({ block: 'nearest' });
}

function press(key) {
  const r = key === 'BACK' ? back(m, { sel, letters }) : type(m, { sel, letters }, key);
  edit(r.edits); sel = r.sel; render();
}

function wire() {
  document.addEventListener('keydown', e => {
    if (e.ctrlKey || e.metaKey || e.altKey || e.target.tagName === 'INPUT') return;
    const k = e.key;
    if (/^[a-z]$/i.test(k)) return e.preventDefault(), press(k.toUpperCase());
    if (k === 'Backspace') return e.preventDefault(), press('BACK');
    if (k.startsWith('Arrow')) sel = move(m, sel, { ArrowRight: 1, ArrowLeft: -1 }[k] || 0, { ArrowDown: 1, ArrowUp: -1 }[k] || 0);
    else if (k === 'Tab') sel = stepClue(m, sel, e.shiftKey ? -1 : 1, letters);
    else if (k === ' ' || k === 'Enter') sel = turn(m, sel);
    else return;
    e.preventDefault(); render();
  });

  $('grid').addEventListener('click', e => {
    const c = e.target.closest('[data-i]');
    if (!c) return;
    const i = +c.dataset.i;
    sel = i === sel.i ? turn(m, sel) : pick(m, i, sel.dir);
    render();
  });

  for (const row of ['QWERTYUIOP', 'ASDFGHJKL', 'ZXCVBNM⌫']) {
    const r = el('div');
    for (const ch of row) {
      const b = el('button', ch === '⌫' ? 'wide' : '', ch);
      b.addEventListener('pointerdown', e => { e.preventDefault(); press(ch === '⌫' ? 'BACK' : ch); });
      r.append(b);
    }
    $('kb').append(r);
  }

  $('prev').onclick = () => { sel = stepClue(m, sel, -1, letters); render(); };
  $('next').onclick = () => { sel = stepClue(m, sel, 1, letters); render(); };
  $('clue').onclick = () => { sel = turn(m, sel); render(); };
  $('listBtn').onclick = () => $('clues').classList.toggle('open');
  $('clues').addEventListener('click', e => {
    const li = e.target.closest('li');
    if (!li) return;
    sel = enter(m, +li.dataset.k, letters);
    $('clues').classList.remove('open'); render();
  });

  $('menuBtn').onclick = () => ($('menu').hidden = !$('menu').hidden);
  document.addEventListener('click', e => { if (!e.target.closest('#menu, #menuBtn')) $('menu').hidden = true; });
  $('menu').addEventListener('click', e => {
    const { a, s } = e.target.dataset;
    if (!a) return;
    const idxs = scope(m, sel, s);
    if (a === 'check') {
      const list = checkEdits(m, letters, idxs);
      edit(list);
      if (!list.length) toast('No mistakes found');
    } else if (s !== 'puzzle' || confirm('Reveal the whole puzzle?')) edit(revealEdits(m, letters, idxs));
    $('menu').hidden = true; render();
  });
  $('auto').onclick = () => {
    autocheck = !autocheck;
    $('auto').textContent = `Autocheck: ${autocheck ? 'on' : 'off'}`; $('auto').classList.toggle('on', autocheck);
    render();
  };

}

async function load() {
  $('date').value = date; $('date').max = etDate(1);
  $('date').onchange = e => e.target.value && (location.search = `?date=${e.target.value}`);
  const r = await fetch(`${PUZZLE_API}?date=${date}`);
  if (!r.ok) return toast(r.status === 404 ? `No puzzle for ${date} yet.` : `Couldn't load the puzzle (${r.status}).`, 0);
  m = buildModel(await r.json());
  letters = Array(m.cells.length).fill(''); marks = Array(m.cells.length).fill('');
  sel = enter(m, 0, letters);
  buildDom(); wire(); render();
}

load().catch(err => { console.error(err); toast("Couldn't load the puzzle.", 0); });
