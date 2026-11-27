export async function pingServer(serverUrl) {
  const base = normalizeBaseUrl(serverUrl);
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 3500);
  try {
    const res = await fetch(`${base}/api/shop/offline/ping`, { signal: ctrl.signal });
    clearTimeout(timer);
    if (!res.ok) return false;
    const data = await res.json();
    return data?.status === 'ok';
  } catch {
    clearTimeout(timer);
    return false;
  }
}

export async function loginOfflineShop(serverUrl, username, password) {
  const base = normalizeBaseUrl(serverUrl);
  const res = await fetch(`${base}/api/shop/offline/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ username, password }),
  });
  const json = await res.json();
  if (!res.ok || json.status !== 'success') {
    throw new Error(json.message || 'Login failed');
  }
  return json.data;
}

export async function fetchBootstrap(serverUrl, token) {
  const base = normalizeBaseUrl(serverUrl);
  const res = await fetch(`${base}/api/shop/offline/bootstrap`, {
    headers: {
      Accept: 'application/json',
      Authorization: `Bearer ${token}`,
    },
  });
  const json = await res.json();
  if (!res.ok || json.status !== 'success') {
    throw new Error(json.message || 'Failed refreshing bootstrap data');
  }
  return json.data;
}

export async function redeemVoucherOnline(serverUrl, token, code) {
  const base = normalizeBaseUrl(serverUrl);
  const res = await fetch(`${base}/api/shop/offline/redeem`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ code }),
  });
  const json = await res.json();
  if (!res.ok || json.status !== 'success') {
    throw new Error(json.message || 'Voucher redemption failed');
  }
  return json.data;
}

export async function syncOfflineRounds(serverUrl, token, pendingRounds, pendingVouchers = []) {
  const base = normalizeBaseUrl(serverUrl);
  const payload = {
    rounds: pendingRounds.map((r) => ({
      client_round_uuid: r.client_round_uuid,
      round: r.round_number,
      price: r.price,
      selected_cards: r.selected_cards,
      called_numbers: r.called_numbers,
      pattern: r.pattern,
      winner_card: r.winner_card,
      played_at: r.played_at,
    })),
    vouchers: pendingVouchers.map((v) => ({
      serial: v.serial,
      code: v.raw_code,
      redeemed_at: v.redeemed_at,
    })),
  };

  const res = await fetch(`${base}/api/shop/offline/sync`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(payload),
  });

  const json = await res.json();
  if (!res.ok || !json.data) {
    throw new Error(json.message || 'Sync failed');
  }
  return json.data;
}

export function normalizeBaseUrl(url) {
  return String(url || 'http://127.0.0.1:8000').trim().replace(/\/+$/, '');
}
