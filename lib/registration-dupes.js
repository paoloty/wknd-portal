// Spotting the same person registering twice (Paolo, 2026-12-13). The exact-email check in
// POST /register missed every real case: people mistype their email (gmail.con, gmai.com,
// yahoo.vom), forget they applied and use a second address, or drop a digit of their phone.
// One set of rules, shared by POST /register (blocks), the admin registrations flag (warns)
// and scripts/dedupe-registrations.js (cleans up what got through before).

const KNOWN_DOMAINS = [
  'gmail.com', 'yahoo.com', 'yahoo.com.ph', 'ymail.com', 'outlook.com', 'hotmail.com',
  'live.com', 'icloud.com', 'me.com', 'msn.com', 'aol.com', 'gmx.com', 'mail.com',
  'protonmail.com', 'proton.me',
];

export function editDistance(a, b) {
  if (a === b) return 0;
  const prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let diag = prev[0];
    prev[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = prev[j];
      prev[j] = Math.min(prev[j] + 1, prev[j - 1] + 1, diag + (a[i - 1] === b[j - 1] ? 0 : 1));
      diag = tmp;
    }
  }
  return prev[b.length];
}

// "x@gmail.con" → "x@gmail.com"; null when the domain is fine or nothing close is known.
export function suggestEmailFix(email) {
  const [local, domain] = String(email || '').trim().toLowerCase().split('@');
  if (!local || !domain || KNOWN_DOMAINS.includes(domain)) return null;
  let best = null, bestD = Infinity;
  for (const d of KNOWN_DOMAINS) {
    const dist = editDistance(domain, d);
    if (dist < bestD) { best = d; bestD = dist; }
  }
  const limit = domain.length >= 9 ? 2 : 1;
  return bestD <= limit ? `${local}@${best}` : null;
}

// Last 10 digits: +639171234567, 09171234567 and 9171234567 are the same number.
export const phoneKey = p => {
  const d = String(p || '').replace(/\D/g, '');
  return d.length >= 10 ? d.slice(-10) : '';
};
export const nameKey = n => String(n || '').toUpperCase().replace(/[^A-Z]/g, '');
const emailParts = e => {
  const [local = '', domain = ''] = String(e || '').trim().toLowerCase().split('@');
  return { local, domain };
};

// Why `a` and `b` look like the same person, or '' when they don't.
export function duplicateReason(a, b) {
  const ea = emailParts(a.email), eb = emailParts(b.email);
  const sameName = nameKey(a.full_name) && nameKey(a.full_name) === nameKey(b.full_name);
  if (phoneKey(a.phone) && phoneKey(a.phone) === phoneKey(b.phone)) return 'same phone';
  if (sameName && a.birthday && a.birthday === b.birthday) return 'same name and birthday';
  if (ea.local && ea.local === eb.local && (sameName || editDistance(ea.domain, eb.domain) <= 2)) return 'same email, typo in the domain';
  if (ea.local.length >= 8 && ea.domain === eb.domain && editDistance(ea.local, eb.local) === 1) return 'email one letter off';
  if (sameName && ea.local && eb.local && editDistance(ea.local, eb.local) <= 2) return 'same name, near-identical email';
  return '';
}

// Every registration in `allRegs` that looks like `reg` (skipping `reg` itself by id).
// → [{ reg, reason }]
export function findDuplicates(reg, allRegs) {
  const out = [];
  for (const other of allRegs) {
    if (other.id && other.id === reg.id) continue;
    const reason = duplicateReason(reg, other);
    if (reason) out.push({ reg: other, reason });
  }
  return out;
}
