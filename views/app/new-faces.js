// New faces: Home's stories bar and its full-screen viewer (mockup claude.ai/artifact/FTHLgWh45251xVPWDLNWhM,
// option A). Everything comes in Home's HTML (one request); the viewer's big photos load only
// when it opens (data-src). Seen faces are remembered on the phone (public/app.js initNewFaces);
// the inline script greys and moves them to the end before the first paint.
// faces: server.js newFacesData(); welcomed: Set of pids this viewer already welcomed.
import { esc, icons } from './layout.js';

const SEEN_SCRIPT = `<script>(function(){try{var s=JSON.parse(localStorage.getItem('wknd-nwf-seen')||'[]'),r=document.currentScript.previousElementSibling,b=[].slice.call(r.querySelectorAll('[data-nwf-pid]'));b.forEach(function(x){if(s.indexOf(x.getAttribute('data-nwf-pid'))>=0){x.classList.add('is-seen');r.appendChild(x);}});}catch(e){}})();</script>`;

export function newFacesBar({ faces = [], meId = '', welcomed = new Set(), addPhoto = false, season = '' }) {
  const add = addPhoto && meId ? `<a class="nwf__b nwf__b--add" href="/app/players/${encodeURIComponent(meId)}" aria-label="Add a photo to show up in New faces">
      <span class="nwf__ring">${icons.camera}<span class="nwf__plus">${icons.plus}</span></span><span class="nwf__name">Add photo</span></a>` : '';
  const bubbles = faces.map((f, i) => `<button type="button" class="nwf__b" data-nwf-open="${i}" data-nwf-pid="${esc(f.pid)}" aria-label="${esc(`${f.first} ${f.last}, ${f.team}`)}">
      <span class="nwf__ring"><img src="${esc(f.thumb)}" alt="" width="58" height="58" decoding="async"${i > 5 ? ' loading="lazy"' : ''}><span class="nwf__dot" style="--c:${esc(f.ring)}"></span></span><span class="nwf__name">${esc(f.first)}</span></button>`).join('');
  const bars = faces.map(() => '<span><i></i></span>').join('');
  const slides = faces.map((f, i) => {
    const self = f.pid === meId, done = welcomed.has(f.pid);
    const action = self ? '<span class="btn btn--ghost nwf-s__you">This is you</span>'
      : `<button type="button" class="btn${done ? ' btn--ghost is-done' : ''}" data-nwf-welcome="${esc(f.pid)}"${done ? ' disabled' : ''}>${done ? `${icons.check}<span>Welcomed</span>` : '<span>Welcome</span>'}</button>`;
    return `<article class="nwf-s" data-nwf-slide="${i}" data-nwf-pid="${esc(f.pid)}" hidden>
      <img class="nwf-s__photo" data-src="${esc(f.photo)}" alt="">
      <div class="nwf-s__card">
        <div class="nwf-s__pills"><span class="nwf-s__new">First season</span><span class="nwf-s__team"><span class="dot" style="--c:${esc(f.ring)}"></span>${esc(f.team)}</span></div>
        <h2 class="nwf-s__name">${esc(f.first)} ${esc(f.last)}</h2>
        ${f.positions ? `<p class="nwf-s__pos">${esc(f.positions)}</p>` : ''}
        ${f.intro ? `<p class="nwf-s__intro">${esc(f.intro)}</p>` : ''}
        <div class="nwf-s__btns">${action}<a class="btn btn--ghost" href="/app/players/${encodeURIComponent(f.pid)}">View profile</a></div>
      </div>
    </article>`;
  }).join('');
  const viewer = faces.length ? `<div class="nwf-view" data-nwf-view role="dialog" aria-modal="true" aria-label="New faces" hidden>
      <div class="nwf-view__top">
        <div class="nwf-view__bars" style="--n:${faces.length}">${bars}</div>
        <div class="nwf-view__head"><span class="nwf-view__t">New faces</span><span class="nwf-view__n" data-nwf-count></span>
          <button type="button" class="sc-x nwf-view__x" data-nwf-close aria-label="Close">${icons.close}</button></div>
      </div>
      ${slides}
      <button type="button" class="nwf-view__tap nwf-view__tap--prev" data-nwf-prev aria-label="Previous"></button>
      <button type="button" class="nwf-view__tap nwf-view__tap--next" data-nwf-next aria-label="Next"></button>
    </div>` : '';
  return `<section class="nwf" data-nwf aria-label="New faces">
    <div class="nwf__head"><span class="sec nwf__title">New faces${season ? ` · Season ${esc(season)}` : ''}</span>${faces.length ? '<button type="button" class="nwf__all" data-nwf-all>Play all</button>' : ''}</div>
    <div class="nwf__row">${add}${bubbles}</div>${SEEN_SCRIPT}
    ${viewer}
  </section>`;
}
