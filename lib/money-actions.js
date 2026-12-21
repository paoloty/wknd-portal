// Confirming and rejecting payments (money plan phase 3). One implementation behind every
// Confirm / Not received / Void button: the site's ledger and run pages, the run deposit box and
// the app's Payments screen all call these through server.js routes.
import {
  getTransactionById, setTransactionCategory, setPendingTransactionAmount, confirmTransaction, voidTransaction, createNotification,
  getPendingPapawisSignupsForPlayer, promotePapawisPendingSignup, getPapawisGame,
} from './portal-db.js';

// A bell for the player when money is added to or confirmed on their account.
export function notifyLedgerEvent({ playerId, type, amount, notes }) {
  const amt = `₱${Number(amount).toLocaleString()}`;
  createNotification({
    playerId,
    type: type === 'charge' ? 'ledger_charge' : 'ledger_payment_confirmed',
    title: type === 'charge' ? `You were charged ${amt}` : `Payment confirmed: ${amt}`,
    body: notes || '',
    link: '/settle-balance',
  });
}

// One confirm behind every Confirm button (money plan phase 3): the ledger's To confirm, a run's
// Money tab (site and app), the deposit box on a run and the app's Payments screen. Applies the
// category if one is given (the season follows it), confirms, tells the player, and promotes any
// Papawis sign-up of theirs held for a deposit. minDeposit: a deposit below it is refused.
// amount: what actually arrived, when the player typed something else (2026-12-21); the row takes
// it before confirming and the player's bell says so.
// Returns { ok, tx, promoted, changedFrom } or { error }.
export function confirmPayment(txId, { category = null, minDeposit = 0, actor = '', amount = null } = {}) {
  const before = getTransactionById(txId);
  if (!before || before.status !== 'pending') return { error: 'That entry is no longer waiting. Refresh and try again.' };
  let changedFrom = null;
  if (amount != null && String(amount).trim() !== '') {
    const n = Math.round(Number(String(amount).replace(/[₱,\s]/g, '')) * 100) / 100;
    if (!Number.isFinite(n) || n <= 0 || n >= 1e6) return { error: 'Enter the amount that arrived, more than ₱0.' };
    if (before.type !== 'payment' && Math.abs(n - before.amount) > 0.005) return { error: 'Only a payment’s amount can be changed here.' };
    if (Math.abs(n - before.amount) > 0.005) {
      if (minDeposit && before.category === 'Papawis Deposit' && n < minDeposit) return { error: `₱${n.toLocaleString()} is below the ₱${minDeposit.toLocaleString()} deposit minimum.` };
      if (!setPendingTransactionAmount(txId, n)) return { error: 'Could not change the amount. Refresh and try again.' };
      changedFrom = before.amount;
    }
  }
  if (category != null) setTransactionCategory(txId, String(category).trim());
  const tx = getTransactionById(txId);
  if (minDeposit && tx.category === 'Papawis Deposit' && tx.amount < minDeposit) {
    return { error: `Their amount (₱${tx.amount.toLocaleString()}) is below the ₱${minDeposit.toLocaleString()} deposit minimum. Ask them to top up, or confirm a different amount by hand.` };
  }
  if (!confirmTransaction(txId)) return { error: 'Could not confirm that payment.' };
  const fixedNote = changedFrom != null ? `You entered ₱${Number(changedFrom).toLocaleString()}; ₱${Number(tx.amount).toLocaleString()} is what arrived. Message an admin if that’s wrong.` : '';
  notifyLedgerEvent({ playerId: tx.player_id, type: tx.type, amount: tx.amount, notes: tx.type === 'charge' ? tx.notes : fixedNote });
  const promoted = [];
  if (tx.category === 'Papawis Deposit' && tx.type === 'payment') {
    for (const signup of getPendingPapawisSignupsForPlayer(tx.player_id)) {
      const result = promotePapawisPendingSignup(signup.id);
      promoted.push({ signupId: signup.id, status: result.status });
      if (result.status !== 'confirmed') continue;
      const game = getPapawisGame(signup.game_id);
      if (game) createNotification({ playerId: signup.player_id, type: 'papawis_promoted', title: `You're confirmed for ${game.title || 'Papawis'}!`, body: 'Your deposit was confirmed and you have a spot.', link: `/papawis#pw-game-${game.id}` });
    }
  }
  console.log(`[money] ${actor || 'admin'} confirmed tx=${tx.id} ${tx.type} ${tx.amount}${changedFrom != null ? ` (sent in as ${changedFrom})` : ''} ${tx.category || 'no category'}`);
  return { ok: true, tx, promoted, changedFrom };
}
// Not received / Void. A confirmed row needs a reason (kept on it). A payment still waiting gets the
// player a bell, so it never vanishes silently. Returns { ok } or { error }.
export function rejectPayment(txId, { reason = '', actor = '' } = {}) {
  const tx = getTransactionById(txId);
  reason = String(reason || '').trim().slice(0, 300);
  if (tx?.status === 'confirmed' && !reason) return { error: 'Say why it’s being voided. It stays in the history.' };
  if (!voidTransaction(txId, { reason, by: actor })) return { error: 'Transaction not found, or already voided.' };
  if (tx.status === 'pending' && tx.type === 'payment') {
    createNotification({
      playerId: tx.player_id, type: 'ledger_payment_rejected',
      title: `We couldn’t find your ₱${Number(tx.amount).toLocaleString()} payment`,
      body: reason || 'Check the amount and the account you sent it to, then send it again or message an admin.',
      link: '/settle-balance',
    });
  }
  return { ok: true };
}
