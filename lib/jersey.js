// Jersey reconfirm (2026-12-17): the rules every jersey form shares (the app's /app/jersey, the
// site's /jersey-request, the admin edit and a team head's number), so they can't drift.
// Spec and decisions: docs/agents/features/jersey-reconfirm.md.

export const JERSEY_NAME_MAX = 12;
// Days before the deadline when the app stops letting it wait (the full-screen ask).
export const JERSEY_GATE_DAYS = 2;

// A jersey number as it's stored and compared: 0 to 99, leading zeros dropped ("07" is 7),
// except "00", which is its own number. '' when it isn't one.
export function normalizeJerseyNumber(raw) {
  const s = String(raw ?? '').trim();
  if (!/^\d{1,2}$/.test(s)) return '';
  if (s === '00') return '00';
  return String(Number(s));
}
export const sameJerseyNumber = (a, b) => {
  const x = normalizeJerseyNumber(a);
  return !!x && x === normalizeJerseyNumber(b);
};

// The name printed on the back: capitals, letters (Ñ too), spaces, dots, apostrophes and
// hyphens, at most JERSEY_NAME_MAX. No emoji or anything the printer can't do.
export function cleanBackName(raw) {
  return String(raw ?? '').toUpperCase().replace(/[^A-ZÑ .'-]/g, '').replace(/\s+/g, ' ').trim().slice(0, JERSEY_NAME_MAX);
}

// Where a sign-up stands. asked: an admin asked for this season's jersey details. confirmed:
// details sent (by the player, or an admin for them). locked: the order went in, no more edits.
// gate: in the last JERSEY_GATE_DAYS before the deadline (or past it), still not confirmed: the
// app asks before anything else. daysLeft: to the deadline, null without one.
export function jerseyPhase({ signup, deadline = '', locked = false, today }) {
  const asked = !!signup?.jersey_requested_at;
  const confirmed = !!signup?.jersey_submitted_at;
  const daysLeft = deadline ? Math.round((Date.parse(`${deadline}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86400000) : null;
  const open = asked && !locked;
  return {
    asked, confirmed, locked, deadline, daysLeft, open,
    due: open && !confirmed,
    gate: open && !confirmed && daysLeft != null && daysLeft <= JERSEY_GATE_DAYS,
  };
}

// ── Shorts after the jersey lock (2026-12-18) ─────────────────────────────────────────────
// Talpulano's shorts design came after the tops were locked, so shorts are their own order:
// their own switch (on), deadline and lock. Open to anyone with a jersey on the order (jersey
// confirmed, or the tops locked). answered: they picked a size or "no shorts". none: they said
// no shorts. gate: in the last JERSEY_GATE_DAYS before the shorts deadline (or past it) and still
// no answer, so the app asks first ("No shorts for me" is one tap, so nobody is stuck).
export function shortsPhase({ signup, on = false, deadline = '', locked = false, jerseyIn = false, today }) {
  const eligible = signup?.status === 'confirmed' && !!jerseyIn;
  const answered = !!signup?.shorts_submitted_at;
  const none = answered && !signup?.jersey_shorts;
  const daysLeft = deadline ? Math.round((Date.parse(`${deadline}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86400000) : null;
  const open = eligible && on && !locked;
  return {
    eligible, on, locked, deadline, daysLeft, answered, none, open,
    due: open && !answered,
    gate: open && !answered && daysLeft != null && daysLeft <= JERSEY_GATE_DAYS,
  };
}
// The shorts' price for a size: the base price plus the same per-size step past XL as the tops.
// Pockets add the season's "Pockets add-on" price (Paolo, 2026-12-18: +₱100); the number on the leg
// is free. 0 for no shorts.
export function shortsPrice(size, { shortPrice = 0, step = 0, pocketsPrice = 0, pockets = false, sizes = ['XS', 'S', 'M', 'L', 'XL', '2XL', '3XL', '4XL', '5XL'] } = {}) {
  if (!size) return 0;
  const i = sizes.indexOf(size), xl = sizes.indexOf('XL');
  return (Number(shortPrice) || 0) + (i > xl && xl >= 0 ? (i - xl) * (Number(step) || 0) : 0) + (pockets ? Number(pocketsPrice) || 0 : 0);
}
// "L, pockets, #23" / "M, no number": what the shorts charge and the order say.
export function shortsLabel({ size = '', pockets = false, number = true, jerseyNumber = '' } = {}) {
  if (!size) return 'No shorts';
  return [size, pockets ? 'pockets' : '', number ? (jerseyNumber ? `#${jerseyNumber}` : 'number') : 'no number'].filter(Boolean).join(', ');
}
