/* =====================================================================
   log/view.js — the Practice log
   ---------------------------------------------------------------------
   Every "Save" from a practice screen becomes a session:
     item (what), bpm (tempo), rating (Rough … Effortless), minutes, note.

   WHAT "PROGRESS" MEANS HERE
   For each thing you practice, the chart shows every session's tempo.
   Filled dots are sessions you rated Clean or Effortless. The line joins
   the best clean tempo of each day, which is the number you're trying to
   push up. Rough sessions still show (hollow) so slow days stay honest.
   ===================================================================== */

import { store, esc, fmtDay, fmtTime, dayKey } from '../../core/storage.js';

const RATINGS = ['Rough', 'Shaky', 'Okay', 'Clean', 'Effortless'];
let el, ro, sel = '', undo = null, undoTimer;

export default {
  id: 'log', title: 'Practice log',
  mount(root) {
    el = root;
    el.innerHTML = `
      <div class="page">
        <h1>Practice log</h1>
        <div class="stats" id="lStats"></div>
        <section class="chartbox">
          <label class="pick">Progress for <select id="lItem"></select></label>
          <svg id="lChart" role="img" aria-label="Tempo over time"></svg>
          <p class="hint" id="lChartHint"></p>
        </section>
        <section><h2>Sessions</h2><div id="lList"></div></section>
        <div class="toast" id="lToast" role="status" hidden></div>
      </div>`;
    el.querySelector('#lItem').onchange = e => { sel = e.target.value; store.ui('logItem', sel); draw(); };
    el.querySelector('#lList').onclick = e => {
      const b = e.target.closest('button[data-del]'); if (!b) return;
      undo = store.removeSession(b.dataset.del);
      showToast();
      draw();
    };
    el.querySelector('#lToast').onclick = e => {
      if (!e.target.closest('button') || !undo) return;
      store.restoreSession(undo); undo = null; el.querySelector('#lToast').hidden = true; draw();
    };
    sel = store.ui('logItem') || '';
    ro = new ResizeObserver(() => drawChart()); ro.observe(el.querySelector('#lChart'));
    draw();
  },
  unmount() { ro?.disconnect(); clearTimeout(undoTimer); }
};

function showToast() {
  const t = el.querySelector('#lToast');
  t.innerHTML = `Session deleted <button>Undo</button>`; t.hidden = false;
  clearTimeout(undoTimer); undoTimer = setTimeout(() => { t.hidden = true; undo = null; }, 8000);
}

function draw() {
  const all = store.data.sessions;
  // Stats for the last 7 days.
  const week = all.filter(s => Date.now() - s.at < 7 * 864e5);
  const mins = week.reduce((a, s) => a + (s.minutes || 0), 0);
  const days = new Set(week.map(s => dayKey(s.at))).size;
  el.querySelector('#lStats').innerHTML = `
    <div><b>${mins}</b><span>minutes this week</span></div>
    <div><b>${days}</b><span>days practiced this week</span></div>
    <div><b>${all.length}</b><span>sessions logged</span></div>`;

  // Item picker: everything that has sessions.
  const items = [...new Map(all.map(s => [s.item, s.name])).entries()];
  if (!items.some(([k]) => k === sel)) sel = items.at(-1)?.[0] || '';
  el.querySelector('#lItem').innerHTML = items.length
    ? items.map(([k, n]) => `<option value="${esc(k)}" ${k === sel ? 'selected' : ''}>${esc(n)}</option>`).join('')
    : '<option>Nothing logged yet</option>';

  // Session list, newest first, grouped by day.
  const sorted = [...all].sort((a, b) => b.at - a.at);
  let html = '', lastDay = '';
  for (const s of sorted) {
    const d = dayKey(s.at);
    if (d !== lastDay) { html += `<h3>${fmtDay(s.at)}</h3>`; lastDay = d; }
    html += `<div class="sess">
      <div class="what"><b>${esc(s.name)}</b> <span class="tag r${s.rating}">${RATINGS[s.rating - 1] || ''}</span>
        <span class="meta">${esc(s.unit)} = ${esc(s.shown)}${s.minutes ? ` · ${s.minutes} min` : ''} · ${fmtTime(s.at)}</span>
        ${s.note ? `<p>${esc(s.note)}</p>` : ''}</div>
      <button data-del="${esc(s.id)}" aria-label="Delete this session">Delete</button></div>`;
  }
  el.querySelector('#lList').innerHTML = html || `<p class="empty">No sessions yet. Open a rudiment, play it, then use "Log this practice" under it. Your tempos will appear here.</p>`;
  drawChart();
}

function drawChart() {
  const svg = el.querySelector('#lChart');
  const pts = store.data.sessions.filter(s => s.item === sel).sort((a, b) => a.at - b.at);
  const hint = el.querySelector('#lChartHint');
  const W = Math.max(280, svg.clientWidth), H = 220, L = 44, R = 14, T = 14, B = 34;
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`); svg.setAttribute('height', H);
  if (!pts.length) { svg.innerHTML = ''; hint.textContent = 'Log a few sessions of one rudiment to see your tempo climb.'; return; }

  // One column per practice day.
  const days = [...new Set(pts.map(p => dayKey(p.at)))];
  const vals = pts.map(p => +p.shown);
  let lo = Math.min(...vals), hi = Math.max(...vals);
  lo = Math.floor((lo - 5) / 10) * 10; hi = Math.ceil((hi + 5) / 10) * 10;
  const x = d => L + (days.length === 1 ? (W - L - R) / 2 : days.indexOf(d) / (days.length - 1) * (W - L - R));
  const y = v => T + (1 - (v - lo) / (hi - lo)) * (H - T - B);

  let s = '';
  for (let v = lo; v <= hi; v += (hi - lo) > 60 ? 20 : 10) {
    s += `<line x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}" stroke="var(--line)"/><text x="${L - 8}" y="${y(v) + 4}" text-anchor="end" font-size="13" fill="var(--mute)">${v}</text>`;
  }
  // Best clean tempo per day → the progress line.
  const best = days.map(d => {
    const c = pts.filter(p => dayKey(p.at) === d && p.rating >= 4).map(p => +p.shown);
    return c.length ? [d, Math.max(...c)] : null;
  }).filter(Boolean);
  if (best.length > 1) s += `<polyline fill="none" stroke="var(--red)" stroke-width="2.5" points="${best.map(([d, v]) => `${x(d)},${y(v)}`).join(' ')}"/>`;
  for (const p of pts) {
    const cx = x(dayKey(p.at)), cy = y(+p.shown), clean = p.rating >= 4;
    s += `<circle cx="${cx}" cy="${cy}" r="${clean ? 6 : 5}" fill="${clean ? 'var(--red)' : 'var(--bg)'}" stroke="${clean ? 'var(--red)' : 'var(--mute)'}" stroke-width="2"><title>${esc(p.unit)} = ${esc(p.shown)}, ${RATINGS[p.rating - 1]}</title></circle>`;
  }
  const first = pts[0], last = pts.at(-1);
  s += `<text x="${L}" y="${H - 10}" font-size="13" fill="var(--mute)">${fmtDay(first.at)}</text>`;
  if (days.length > 1) s += `<text x="${W - R}" y="${H - 10}" font-size="13" text-anchor="end" fill="var(--mute)">${fmtDay(last.at)}</text>`;
  svg.innerHTML = s;
  const bestNow = best.length ? Math.max(...best.map(b => b[1])) : null;
  hint.textContent = bestNow ? `Best clean tempo so far: ${bestNow}. Filled dots are sessions rated Clean or better.` : 'No clean sessions yet. Filled dots will appear when you rate a session Clean or better.';
}
