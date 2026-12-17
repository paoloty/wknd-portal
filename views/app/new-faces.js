// New faces: Home's stories bar (first-season players and players who moved team) and its full-screen viewer (mockup claude.ai/artifact/FTHLgWh45251xVPWDLNWhM,
// option A). Everything comes in Home's HTML (one request); the viewer's big photos load only
// when it opens (data-src). Seen faces are remembered on the phone (public/app.js initNewFaces);
// the inline script greys and moves them to the end before the first paint.
// faces: server.js newFacesData(); welcomed: Set of pids this viewer already welcomed.
import { esc, icons } from './layout.js';

// A team's colour that works in both themes: the app's own token for the four teams (White
// reads darker in light mode), else the team's stored colour.
const TEAM_TOKENS = new Set(['white', 'blue', 'maroon', 'black']);
const teamVar = (name, color) => { const k = String(name || '').trim().toLowerCase(); return TEAM_TOKENS.has(k) ? `var(--team-${k}, ${color})` : color; };
const ARROW = '<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6"/></svg>';

const SEEN_SCRIPT = `<script>(function(){try{var s=JSON.parse(localStorage.getItem('wknd-nwf-seen')||'[]'),r=document.currentScript.previousElementSibling,b=[].slice.call(r.querySelectorAll('[data-nwf-pid]'));b.forEach(function(x){if(s.indexOf(x.getAttribute('data-nwf-pid'))>=0){x.classList.add('is-seen');r.appendChild(x);}});}catch(e){}})();</script>`;

export function newFacesBar({ faces = [], meId = '', welcomed = new Set(), addPhoto = false, season = '' }) {
  const add = addPhoto && meId ? `<a class="nwf__b nwf__b--add" href="/app/players/${encodeURIComponent(meId)}" aria-label="Add a photo to show up in Who&#39;s new">
      <span class="nwf__ring">${icons.camera}<span class="nwf__plus">${icons.plus}</span></span><span class="nwf__name">Add photo</span></a>` : '';
  const bubbles = faces.map((f, i) => `<button type="button" class="nwf__b" data-nwf-open="${i}" data-nwf-pid="${esc(f.pid)}" aria-label="${esc(`${f.first} ${f.last}, ${f.kind === 'moved' ? `new on ${f.team}` : `first season, ${f.team}`}`)}">
      <span class="nwf__ring${f.from ? ' nwf__ring--moved' : ''}" style="--c1:${esc(teamVar(f.team, f.ring))};--c0:${esc(f.from ? teamVar(f.from.team, f.from.ring) : teamVar(f.team, f.ring))}"><img src="${esc(f.thumb)}" alt="" width="58" height="58" decoding="async"${i > 5 ? ' loading="lazy"' : ''}></span><span class="nwf__name">${esc(f.first)}</span></button>`).join('');
  const bars = faces.map(() => '<span><i></i></span>').join('');
  const slides = faces.map((f, i) => {
    const self = f.pid === meId, done = welcomed.has(f.pid);
    const action = self ? '<span class="btn btn--ghost nwf-s__you">This is you</span>'
      : `<button type="button" class="btn${done ? ' btn--ghost is-done' : ''}" data-nwf-welcome="${esc(f.pid)}"${done ? ' disabled' : ''}>${done ? `${icons.check}<span>Welcomed</span>` : '<span>Welcome</span>'}</button>`;
    return `<article class="nwf-s" data-nwf-slide="${i}" data-nwf-pid="${esc(f.pid)}" hidden>
      <img class="nwf-s__photo" data-src="${esc(f.photo)}" alt="">
      <div class="nwf-s__card">
        <div class="nwf-s__pills"><span class="nwf-s__new">${f.kind === 'moved' ? 'New team' : 'First season'}</span><span class="nwf-s__team">${f.from ? `<span class="dot" style="--c:${esc(teamVar(f.from.team, f.from.ring))}"></span>${esc(f.from.team)}<span class="nwf-s__to">${ARROW}<span class="sr-only">to</span></span>` : ''}<span class="dot" style="--c:${esc(teamVar(f.team, f.ring))}"></span>${esc(f.team)}</span></div>
        <h2 class="nwf-s__name">${esc(f.first)} ${esc(f.last)}</h2>
        ${f.positions ? `<p class="nwf-s__pos">${esc(f.positions)}</p>` : ''}
        ${f.intro ? `<p class="nwf-s__intro">${esc(f.intro)}</p>` : ''}
        <div class="nwf-s__btns">${action}<a class="btn btn--ghost" href="/app/players/${encodeURIComponent(f.pid)}">View profile</a></div>
      </div>
    </article>`;
  }).join('');
  const viewer = faces.length ? `<div class="nwf-view" data-nwf-view role="dialog" aria-modal="true" aria-label="Who&#39;s new" hidden>
      <div class="nwf-view__top">
        <div class="nwf-view__bars" style="--n:${faces.length}">${bars}</div>
        <div class="nwf-view__head"><span class="nwf-view__t">Who&#39;s new</span><span class="nwf-view__n" data-nwf-count></span>
          <button type="button" class="sc-x nwf-view__x" data-nwf-close aria-label="Close">${icons.close}</button></div>
      </div>
      ${slides}
      <button type="button" class="nwf-view__tap nwf-view__tap--prev" data-nwf-prev aria-label="Previous"></button>
      <button type="button" class="nwf-view__tap nwf-view__tap--next" data-nwf-next aria-label="Next"></button>
    </div>` : '';
  return `<section class="nwf" data-nwf aria-label="Who&#39;s new">
    <div class="nwf__head"><span class="sec nwf__title">Who&#39;s new${season ? ` · Season ${esc(season)}` : ''}</span>${faces.length ? '<button type="button" class="nwf__all" data-nwf-all>Play all</button>' : ''}</div>
    <div class="nwf__row">${add}${bubbles}</div>${SEEN_SCRIPT}
    ${viewer}
  </section>`;
}
