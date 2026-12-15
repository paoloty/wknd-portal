// Your intro in the app (/app/me/intro; mockup claude.ai/artifact/B1DA87kbwrubqHZifnUiZH, 1b):
// the "About" on your profile. Saving posts to the site's own POST /me/writeup (500 characters,
// the same cap and the same save), so the site profile's inline edit and this are one thing.
// Starter chips put the start of a sentence in the box for the player to finish.
import { esc, backChev } from './layout.js';

export const INTRO_MAX = 500;
const STARTERS = [['My role', 'My role on the court: '], ['Go-to move', 'My go-to move is '], ['Hooping since', 'I’ve been hooping since '], ['I play like', 'I play like ']];

// back: { href, label } · text: the intro as it is now ('' for none yet)
export function appIntroPage({ back, text = '' }) {
  return `<div class="navbar"><a class="navbar__back" href="${esc(back.href)}" data-hist-back>${backChev}${esc(back.label)}</a><span class="navbar__title">Your intro</span><span></span></div>
  <form class="it" data-it-form data-it-back="${esc(back.href)}" novalidate>
    <p class="it__hint">A few lines about your game. It shows as “About” on your profile, here and on the site.</p>
    <label class="it__box"><span class="sr-only">Your intro</span>
      <textarea name="writeup" rows="7" maxlength="${INTRO_MAX}" placeholder="What you bring, how you play, how long you’ve been hooping." data-it-text>${esc(text)}</textarea>
      <span class="it__count num" data-it-count aria-live="polite">${text.length}/${INTRO_MAX}</span>
    </label>
    <div class="it__sec">Need a start?</div>
    <div class="it__chips">${STARTERS.map(([label, start]) => `<button type="button" class="it__chip" data-it-start="${esc(start)}">${esc(label)}</button>`).join('')}</div>
    <p class="msg msg--err it__msg" data-it-msg role="alert" hidden></p>
    <div class="it__actions"><button class="btn" type="submit" data-it-save>Save intro</button></div>
    ${text ? '<p class="it__fine">To take it off your profile, clear the box and save.</p>' : ''}
  </form>`;
}
