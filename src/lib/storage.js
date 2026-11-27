const FALLBACK_KEY = 'troy_bingo_desktop_fallback_v1';

function isTauri() {
  return typeof window !== 'undefined' && Boolean(window.__TAURI_INTERNALS__);
}

async function tauriInvoke(cmd, args = {}) {
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke(cmd, args);
}

function readFallback() {
  try {
    const raw = localStorage.getItem(FALLBACK_KEY);
    if (raw) return JSON.parse(raw);
  } catch {}
  return {
    has_session: false,
    server_url: 'http://127.0.0.1:8000',
    token: '',
    user: null,
    client: null,
    settings: { voice: 'modern arada', range: 5 },
    profit_configs: [],
    balance: 0,
    next_round: 1,
    lease_signature: '',
    last_synced_at: '',
    cards: [],
    rounds: [],
    vouchers: [],
    pending_count: 0,
  };
}

function writeFallback(state) {
  localStorage.setItem(FALLBACK_KEY, JSON.stringify(state));
}

export async function dbGetState() {
  if (isTauri()) {
    return tauriInvoke('db_get_state');
  }
  return readFallback();
}

export async function dbSaveBootstrap(payload) {
  if (isTauri()) {
    return tauriInvoke('db_save_bootstrap', { payload });
  }
  const cur = readFallback();
  const pendingCharge = (cur.rounds || [])
    .filter((r) => !r.synced)
    .reduce((acc, r) => acc + Number(r.commission_charge || 0), 0);
  writeFallback({
    ...cur,
    has_session: Boolean(payload.token),
    server_url: payload.server_url,
    token: payload.token,
    user: payload.user,
    client: payload.client,
    settings: payload.settings,
    profit_configs: payload.profit_configs,
    balance: Math.max(0, Number(payload.balance || 0) - pendingCharge),
    next_round: payload.next_round,
    lease_signature: payload.lease_signature,
    last_synced_at: payload.server_time,
    cards: payload.cards,
  });
  return true;
}

export async function dbRecordRound(round) {
  if (isTauri()) {
    return tauriInvoke('db_record_round', { round });
  }
  const cur = readFallback();
  if (round.commission_charge > cur.balance) {
    throw new Error('Insufficient cached shop balance for this round.');
  }
  const newBalance = Math.round((cur.balance - round.commission_charge) * 100) / 100;
  const newRound = { ...round, synced: false, synced_at: null };
  const rounds = [newRound, ...(cur.rounds || [])].slice(0, 150);
  writeFallback({
    ...cur,
    balance: newBalance,
    next_round: round.round_number + 1,
    rounds,
    pending_count: rounds.filter((r) => !r.synced).length,
  });
  return newBalance;
}

export async function dbUpdateRoundProgress(uuid, calledNumbers, winnerCard = null) {
  if (!uuid) return false;
  if (isTauri()) {
    return tauriInvoke('db_update_round_progress', {
      uuid,
      calledNumbers,
      winnerCard,
    });
  }
  const cur = readFallback();
  const rounds = (cur.rounds || []).map((r) =>
    r.client_round_uuid === uuid
      ? {
          ...r,
          called_numbers: calledNumbers,
          winner_card: winnerCard ?? r.winner_card,
        }
      : r
  );
  writeFallback({ ...cur, rounds });
  return true;
}

export async function dbRedeemOfflineVoucher(code) {
  const redeemedAt = new Date().toISOString();
  if (isTauri()) {
    return tauriInvoke('db_redeem_offline_voucher', { code, redeemedAt });
  }
  throw new Error('Offline scratch card cryptographic verification requires the Tauri desktop app.');
}

export async function dbMarkSynced(uuids, syncedVouchers, rejectedVouchers, serverBalance, nextRound, serverTime) {
  if (isTauri()) {
    return tauriInvoke('db_mark_synced', {
      uuids,
      syncedVouchers,
      rejectedVouchers,
      serverBalance,
      nextRound,
      serverTime,
    });
  }
  const cur = readFallback();
  const set = new Set(uuids);
  const vSet = new Set(syncedVouchers || []);
  const rSet = new Set(rejectedVouchers || []);
  const rounds = (cur.rounds || []).map((r) =>
    set.has(r.client_round_uuid) ? { ...r, synced: true, synced_at: serverTime } : r
  );
  const vouchers = (cur.vouchers || []).map((v) =>
    vSet.has(v.serial)
      ? { ...v, synced: true, sync_status: 'synced', synced_at: serverTime }
      : rSet.has(v.serial)
        ? { ...v, synced: true, sync_status: 'rejected', synced_at: serverTime }
        : v
  );
  writeFallback({
    ...cur,
    balance: serverBalance,
    next_round: nextRound,
    last_synced_at: serverTime,
    rounds,
    vouchers,
    pending_count: rounds.filter((r) => !r.synced).length + vouchers.filter((v) => !v.synced).length,
  });
  return true;
}

export async function dbClearSession() {
  if (isTauri()) {
    return tauriInvoke('db_clear_session');
  }
  const cur = readFallback();
  writeFallback({
    ...cur,
    has_session: false,
    token: '',
    user: null,
    cards: [],
  });
  return true;
}

export async function openTvDisplayWindow() {
  if (isTauri()) {
    return tauriInvoke('open_tv_window');
  }
  window.open(`${window.location.origin}/?view=tv`, 'troy-bingo-tv', 'width=1280,height=760');
}
