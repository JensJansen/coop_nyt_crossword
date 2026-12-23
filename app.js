import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { buildModel, clueAt, flip, pick, turn, move, enter, nextOpen, type, back, scope, checkEdits, revealEdits, solved, isFull } from './grid.js';

const SUPABASE_URL = 'https://yqabutnbhngladtbqnhy.supabase.co';
const SUPABASE_KEY = 'sb_publishable_DaykH_OOi1sbGl1VcSmQ5g_c06zJbgS'; // publishable: safe in the page
const PUZZLE_API = location.hostname === 'localhost' ? '/api/puzzle' : `${SUPABASE_URL}/functions/v1/puzzle`;
const IDLE_CAP = 300000; // timer counts gaps between edits up to 5 min; must match put_cells in schema.sql
const sb = createClient(SUPABASE_URL, SUPABASE_KEY);

const $ = id => document.getElementById(id);
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
const etDate = (days = 0) => new Date(Date.now() + days * 864e5).toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
// Room = group + date. ponytail: one shared group for everyone; per-group codes when more than one crew uses it.
const group = 'main';
const params = new URLSearchParams(location.search);
const date = /^\d{4}-\d{2}-\d{2}$/.test(params.get('date')) ? params.get('date') : etDate();
let name = localStorage.name;
while (!name) name = (prompt('Your name (shown to the other players):') || '').trim().slice(0, 12) || null;
localStorage.name = name;
const TAB = crypto.randomUUID(); // tags our own writes so we can skip their echo

let m, letters, marks, authors, sel, cellEls, clueEls, autocheck = false, pencil = false;
let notes = {}, noteEls; // notes[clue k] = {author: text}: one note per player per clue
let players = {}, online = {}, activeMs = 0, lastEdit = 0, ch, subscribed = false, tracked = '', trackTimer;
let queue = Promise.resolve(), changes = 0, stamp = []; // stamp[i] = value of `changes` when cell i last changed here
const RESYNC = 10000;

let toastTimer;
function toast(text, ms = 2500) {
  $('msg').textContent = text; $('msg').hidden = false;
  clearTimeout(toastTimer); if (ms) toastTimer = setTimeout(() => ($('msg').hidden = true), ms);
}

// Time since the last edit, capped; clamped at 0 because lastEdit can come from the server's clock.
const gap = now => Math.max(0, Math.min(now - lastEdit, IDLE_CAP));

// Apply letter/mark changes from anyone, mirroring the server's timer bookkeeping.
function apply(list, by) {
  changes++;
  for (const e of list) { letters[e.i] = e.l; marks[e.i] = e.m || ''; authors[e.i] = by; stamp[e.i] = changes; }
  const now = Date.now();
  if (lastEdit) activeMs += gap(now);
  lastEdit = now;
}

// Our own changes: apply locally, then save in order (serialised so fast typing can't reorder).
function edit(list) {
  if (!list.length) return;
  apply(list, name);
  const cells = list.map(e => ({ i: e.i, l: e.l, m: e.m || '', t: TAB }));
  queue = queue
    .then(() => sb.rpc('put_cells', { p_code: group, p_date: date, p_name: name, p_cells: cells }))
    .then(({ error }) => error && toast(`Not saved: ${error.message}`));
}

// Notes: set/delete locally, redraw that clue's notes in the list.
function setNote(k, by, text) {
  if (!m.clues[k]) return;
  const n = (notes[k] ??= {});
  if (text) n[by] = text; else delete n[by];
  renderNotes(k);
}
function renderNotes(k) {
  noteEls[k].replaceChildren(...Object.entries(notes[k] ?? {}).map(([n, t]) => {
    const d = el('div'), b = el('b', '', `${n}: `); b.style.color = `var(--p${players[n] ?? 0})`;
    d.append(b, t); return d;
  }));
}
function saveNote(k, text) {
  setNote(k, name, text); render();
  queue = queue
    .then(() => sb.rpc('put_note', { p_code: group, p_date: date, p_name: name, p_clue: k, p_text: text }))
    .then(({ error }) => error && toast(`Note not saved: ${error.message}`));
}

// Full state from the server: on connect, when the tab wakes up, and every RESYNC ms as a safety net
// for broadcasts lost to a dead socket. Merged per square: a square that changed here while the
// request was in flight keeps its newer value, every other square takes the server's.
let syncing = false;
async function snapshot() {
  if (syncing) return;
  syncing = true;
  let seen, data, error;
  try {
    await queue;
    seen = changes;
    ({ data, error } = await sb.rpc('join_room', { p_code: group, p_date: date, p_name: name }));
  } finally { syncing = false; }
  if (error) return toast(/room full/.test(error.message) ? 'This room already has 4 players.' : `Couldn't join: ${error.message}`, 0);
  const srv = new Map(data.cells.map(c => [c[0], c]));
  m.cells.forEach((c, i) => {
    if (!c || stamp[i] > seen) return;
    const [, l = '', mk = '', a = ''] = srv.get(i) ?? [];
    letters[i] = l; marks[i] = mk; authors[i] = a;
  });
  players = data.players;
  // ponytail: notes are replaced wholesale; a note saved mid-request reappears at the next resync
  notes = {}; for (const [k, a, t] of data.notes ?? []) if (m.clues[k]) (notes[k] ??= {})[a] = t;
  m.clues.forEach((_, k) => renderNotes(k));
  if (seen === changes) { activeMs = data.active_ms; lastEdit = data.last_edit ? Date.parse(data.last_edit) : 0; }
  render();
}

// Live channel. On error/timeout/close, throw it away and build a fresh one after a short pause.
function connect() {
  const c = ch = sb.channel(`room:${group}:${date}`, { config: { presence: { key: name } } })
    .on('broadcast', { event: 'cells' }, ({ payload: p }) => { if (p.cells[0]?.t !== TAB) { apply(p.cells, p.by); render(); } })
    .on('broadcast', { event: 'note' }, ({ payload: p }) => {
      setNote(p.clue, p.by, p.text); render();
      const c = m.clues[p.clue];
      if (c && p.text && p.by !== name) toast(`${p.by} on ${c.n}${c.dir}: ${p.text}`, 6000);
    })
    .on('broadcast', { event: 'players' }, ({ payload: p }) => { players = p.players; render(); })
    .on('presence', { event: 'sync' }, () => { online = c.presenceState(); render(); })
    .subscribe(s => {
      if (c !== ch) return; // a channel we already replaced
      subscribed = s === 'SUBSCRIBED';
      $('who').classList.toggle('off', !subscribed);
      if (subscribed) { tracked = ''; snapshot(); }
      else setTimeout(() => { if (c === ch) { ch = null; sb.removeChannel(c); connect(); } }, 3000);
    });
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
    const li = el('li'), body = el('div', '', c.text); li.dataset.k = c.k; body.append(el('div', 'notes'));
    li.append(el('i', '', c.n), body);
    $(c.dir === 'A' ? 'across' : 'down').append(li);
    return li;
  });
  noteEls = clueEls.map(li => li.querySelector('.notes'));
  $('by').textContent = m.by && `by ${m.by}`;
  $('room').textContent = `You are ${name}`;
}

function render() {
  const cur = clueAt(m, sel), word = new Set(cur.cells), cross = m.cells[sel.i].clue[flip(cur.dir)];
  // other players' cursors and words, in their colour
  const ow = {}, oc = {};
  for (const [n, [p]] of Object.entries(online)) {
    if (n === name || !m.cells[p?.i]) continue;
    const c = players[n] ?? 0;
    for (const i of clueAt(m, p).cells) ow[i] = c;
    oc[p.i] = c;
  }
  m.cells.forEach((c, i) => {
    if (!c) return;
    const l = letters[i], bad = marks[i] === 'x' || (autocheck && l && l !== c.a), a = players[authors[i]];
    cellEls[i].className = `c t${c.t}${i === sel.i ? ' sel' : word.has(i) ? ' word' : i in ow ? ` ow${ow[i]}` : ''}${i in oc ? ` oc${oc[i]}` : ''}`
      + `${a !== undefined ? ` a${a}` : ''}${bad ? ' x' : ''}${marks[i] === 'r' ? ' r' : ''}${marks[i] === 'p' ? ' p' : ''}${l.length > 1 ? ' long' : ''}`;
    cellEls[i].lastChild.textContent = l;
  });
  clueEls.forEach((li, k) => { li.classList.toggle('cur', k === cur.k); li.classList.toggle('cross', k === cross); });
  const ct = el('span'); ct.append(el('b', '', cur.n + cur.dir), cur.text);
  $('clue').replaceChildren(ct); $('clue').title = cur.text; fitClue();
  const nc = Object.keys(notes[cur.k] ?? {}).length;
  $('note').classList.toggle('has', nc > 0); $('note').dataset.n = nc;
  $('who').replaceChildren(...Object.keys(online).map(n => {
    const d = el('span', 'dot', n[0].toUpperCase()); d.title = n; d.style.background = `var(--p${players[n] ?? 0})`; return d;
  }));
  cellEls[sel.i].scrollIntoView({ block: 'nearest', inline: 'nearest' });
  if (matchMedia('(min-width: 900px)').matches) clueEls[cur.k].scrollIntoView({ block: 'nearest' });
  // share our cursor; debounced because presence updates are rate-limited and a burst can drop the last one
  if (subscribed && tracked !== sel.i + sel.dir) {
    tracked = sel.i + sel.dir;
    clearTimeout(trackTimer); trackTimer = setTimeout(() => ch.track({ i: sel.i, dir: sel.dir }), 200);
  }
  checkDone();
}

// One line in the clue bar: shrink the font until the clue fits (clipped below 9px). Measures the
// inline-block span's own width, not the bar's scrollWidth, which iOS Safari appeared to misreport with text-overflow.
function fitClue() {
  const c = $('clue'), t = c.firstChild, cw = c.clientWidth;
  c.style.fontSize = '';
  const w = t.offsetWidth;
  if (w <= cw) return;
  let f = Math.max(9, 15 * (cw - 6) / (w - 6)); // 6px: the clue number's margin, which doesn't scale
  for (;;) {
    c.style.fontSize = `${f}px`;
    if (f <= 9 || t.offsetWidth <= cw) break;
    f = Math.max(9, f - 0.5);
  }
}

// When the grid becomes full (by anyone, or already full on load): success with everyone who has a
// letter in the grid and the time, or a heads-up that something is wrong.
let wasFull = false;
function checkDone() {
  const full = isFull(m, letters);
  if (full && !wasFull) {
    const ok = solved(m, letters);
    $('doneTitle').textContent = ok ? 'Solved! 🎉' : 'Almost…';
    if (ok) {
      const who = [...new Set(m.cells.flatMap((c, i) => (c && authors[i] ? [authors[i]] : [])))];
      const names = who.flatMap((n, k) => {
        const b = el('b', '', n); b.style.color = `var(--p${players[n] ?? 0})`;
        return [k ? (k === who.length - 1 ? ' and ' : ', ') : '', b];
      });
      const helped = marks.filter(x => x === 'r').length;
      $('doneText').replaceChildren('Congratulations ', ...names, `! Finished in ${fmt(activeMs)}.`,
        helped ? ` (${helped} square${helped > 1 ? 's' : ''} revealed)` : '');
    } else $('doneText').replaceChildren('Every square is filled, but something is wrong somewhere. Try ⋯ → Check.');
    $('done').showModal();
  }
  wasFull = full;
}

const fmt = ms => {
  const s = Math.floor(ms / 1000), h = Math.floor(s / 3600);
  return `${h ? h + ':' : ''}${String(Math.floor(s / 60) % 60).padStart(h ? 2 : 1, '0')}:${String(s % 60).padStart(2, '0')}`;
};
function showTime() {
  $('time').textContent = fmt(activeMs + (lastEdit && !solved(m, letters) ? gap(Date.now()) : 0));
}

// Reload when the site is updated, so no one keeps playing on old code. Pre-fetching with
// cache: 'reload' refreshes the browser cache first, else the reload could serve the old files.
// The first check compares against the browser's cached copies, which is what this page loaded:
// a fresh index.html over a stale cached app.js (10 min max-age) would otherwise never reload.
const FILES = ['index.html', 'app.js', 'grid.js', 'style.css'];
const etags = (method, cache) => Promise.all(FILES.map(f => fetch(f, { method, cache }).then(r => r.headers.get('etag')))).catch(() => null);
let version;
async function checkUpdate() {
  const tags = await etags('HEAD', 'no-store');
  if (!tags || tags.includes(null)) return; // offline, or a server without ETags (local dev)
  const v = tags.join();
  version ??= (await etags('GET', 'force-cache'))?.join() ?? v;
  if (v !== version && sessionStorage.reloadedFor !== v) { // once per version, in case a browser ignores cache: 'reload'
    sessionStorage.reloadedFor = v;
    await queue;
    await Promise.all(FILES.map(f => fetch(f, { cache: 'reload' }))).catch(() => {});
    return location.reload();
  }
  version = v;
}

function press(key) {
  const r = key === 'BACK' ? back(m, { sel, letters }) : type(m, { sel, letters }, key);
  if (pencil && key !== 'BACK') r.edits.forEach(e => (e.m = 'p')); // a guess: same letter, just drawn faded
  edit(r.edits); sel = r.sel; render();
}

function togglePencil() { pencil = !pencil; document.body.classList.toggle('pencil', pencil); }

function wire() {
  document.addEventListener('keydown', e => {
    if (e.ctrlKey || e.metaKey || e.altKey || e.target.tagName === 'INPUT') return;
    const k = e.key;
    if (/^[a-z]$/i.test(k)) return e.preventDefault(), press(k.toUpperCase());
    if (k === 'Backspace') return e.preventDefault(), press('BACK');
    if (k.startsWith('Arrow')) sel = move(m, sel, { ArrowRight: 1, ArrowLeft: -1 }[k] || 0, { ArrowDown: 1, ArrowUp: -1 }[k] || 0);
    else if (k === 'Tab') sel = nextOpen(m, sel, letters, e.shiftKey ? -1 : 1);
    else if (k === ' ' || k === 'Enter') sel = turn(m, sel);
    else if (k === '.') return e.preventDefault(), togglePencil();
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

  $('pencil').onclick = togglePencil;
  addEventListener('resize', fitClue);
  // Native prompt: shows the others' notes on this clue, edits ours (blank deletes it).
  $('note').onclick = () => {
    const c = clueAt(m, sel), mine = notes[c.k]?.[name] ?? '';
    const others = Object.entries(notes[c.k] ?? {}).filter(([n]) => n !== name).map(([n, t]) => `${n}: ${t}`);
    const t = prompt([`${c.n}${c.dir}: ${c.text}`, ...(others.length ? ['', ...others] : []), '', 'Your note (blank removes it):'].join('\n'), mine);
    if (t !== null && t.trim().slice(0, 140) !== mine) saveNote(c.k, t.trim().slice(0, 140));
  };
  $('prev').onclick = () => { sel = nextOpen(m, sel, letters, -1); render(); };
  $('next').onclick = () => { sel = nextOpen(m, sel, letters, 1); render(); };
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
    } else if (s !== 'puzzle' || confirm('Reveal the whole puzzle for everyone?')) edit(revealEdits(m, letters, idxs));
    $('menu').hidden = true; render();
  });
  $('auto').onclick = () => {
    autocheck = !autocheck;
    $('auto').textContent = `Autocheck: ${autocheck ? 'on' : 'off'}`; $('auto').classList.toggle('on', autocheck);
    render();
  };
  $('invite').onclick = () => {
    $('menu').hidden = true;
    if (navigator.share) navigator.share({ title: 'Coop Crossword', url: location.href }).catch(() => {});
    else navigator.clipboard.writeText(location.href).then(() => toast('Invite link copied'));
  };
}

async function load() {
  $('date').value = date; $('date').max = etDate(1);
  $('date').onchange = e => e.target.value && (location.search = `?date=${e.target.value}`);
  const r = await fetch(`${PUZZLE_API}?date=${date}`, { headers: { authorization: `Bearer ${SUPABASE_KEY}`, apikey: SUPABASE_KEY } });
  if (!r.ok) return toast(r.status === 404 ? `No puzzle for ${date} yet.` : `Couldn't load the puzzle (${r.status}).`, 0);
  m = buildModel(await r.json());
  letters = Array(m.cells.length).fill(''); marks = [...letters]; authors = [...letters]; stamp = letters.map(() => 0);
  sel = enter(m, 0, letters);
  buildDom(); wire(); render(); connect();
  document.addEventListener('visibilitychange', () => !document.hidden && snapshot());
  setInterval(() => !document.hidden && snapshot(), RESYNC);
  checkUpdate(); setInterval(checkUpdate, 60000);
  setInterval(showTime, 1000); showTime();
}

load().catch(err => { console.error(err); toast("Couldn't load the puzzle.", 0); });
