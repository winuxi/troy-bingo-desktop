import './styles.css';
import {
  VOICE_PACKS,
  ballLetter,
  calculateRoundEconomics,
  checkRegisteredCard,
  playBallAudio,
  playCardCheckAudio,
  playShuffleAudio,
  playStartGameAudio,
  shuffleBalls,
} from './lib/bingo-engine.js';
import {
  dbClearSession,
  dbGetState,
  dbMarkSynced,
  dbRecordRound,
  dbRedeemOfflineVoucher,
  dbSaveBootstrap,
  dbUpdateRoundProgress,
  openTvDisplayWindow,
} from './lib/storage.js';
import { fetchBootstrap, loginOfflineShop, pingServer, redeemVoucherOnline, syncOfflineRounds } from './lib/api.js';

const tvChannel = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('troy-bingo-tv') : null;
const isTvMode = new URLSearchParams(window.location.search).get('view') === 'tv';

const appState = {
  db: null,
  online: false,
  syncing: false,
  selectedCards: new Set(),
  stake: 10,
  pattern: '1line',
  voice: 'modern arada',
  speedSec: 4,
  pool: shuffleBalls(),
  called: [],
  roundActive: false,
  activeRoundUuid: null,
  autoTimer: null,
  checkCardNo: '',
  checkResult: null,
  checkModalOpen: false,
  voucherModalOpen: false,
};

function showToast(type, text, durationMs = 3500) {
  const root = document.querySelector('#toastRoot');
  if (!root || !text) return;

  const toast = document.createElement('div');
  const typeClass = type === 'ok' ? 'toast-ok' : type === 'warn' ? 'toast-warn' : 'toast-err';
  toast.className = `toast-item ${typeClass}`;

  const msg = document.createElement('span');
  msg.textContent = text;

  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'toast-close';
  closeBtn.setAttribute('aria-label', 'Close');
  closeBtn.textContent = '×';

  const dismiss = () => {
    if (toast.classList.contains('toast-hiding')) return;
    toast.classList.add('toast-hiding');
    setTimeout(() => toast.remove(), 220);
  };

  closeBtn.addEventListener('click', dismiss);
  toast.append(msg, closeBtn);
  root.prepend(toast);

  while (root.children.length > 4) {
    root.lastElementChild?.remove();
  }

  if (durationMs > 0) {
    setTimeout(dismiss, durationMs);
  }
}

function generateUuid() {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  return 'r-' + Date.now() + '-' + Math.random().toString(16).slice(2);
}

function formatErr(err) {
  if (typeof err === 'string' && err.trim() !== '') return err;
  if (err && typeof err.message === 'string' && err.message.trim() !== '') return err.message;
  return 'Unexpected error occurred.';
}

function broadcastTvSnapshot() {
  const econ = calculateRoundEconomics(appState.selectedCards.size, appState.stake, appState.db?.client);
  const snapshot = {
    round: appState.db?.next_round || 1,
    called: appState.called,
    latest: appState.called[appState.called.length - 1] || null,
    playerCount: appState.selectedCards.size,
    stake: appState.stake,
    winnerPrice: econ.winnerPrice,
    roundActive: appState.roundActive,
    winnerCheck: appState.checkResult?.won ? { cardNo: appState.checkCardNo, reasons: appState.checkResult.reasons } : null,
  };
  try {
    localStorage.setItem('troy_tv_snapshot', JSON.stringify(snapshot));
    tvChannel?.postMessage(snapshot);
  } catch { }
}

function renderTvDisplay() {
  let snap = {
    round: 1,
    called: [],
    latest: null,
    playerCount: 0,
    stake: 10,
    winnerPrice: 0,
    winnerCheck: null,
  };
  try {
    const raw = localStorage.getItem('troy_tv_snapshot');
    if (raw) snap = JSON.parse(raw);
  } catch { }

  const latestLetter = snap.latest ? ballLetter(snap.latest) : '-';
  const latestBallClass = snap.latest ? `ball-${latestLetter}` : '';
  const calledSet = new Set(snap.called);
  const rows = [
    ['B', 1],
    ['I', 16],
    ['N', 31],
    ['G', 46],
    ['O', 61],
  ];

  document.querySelector('#app').innerHTML = `
    <div class="tv-shell">
      <div class="tv-header">
        <div class="brand">
          <img src="/logo.png" class="brand-logo" style="width:48px;height:48px;" onerror="this.style.display='none'" alt="Troy Bingo" />
          <div>
            <h1 style="margin:0;font-size:26px;">TROY BINGO &mdash; ROUND #${snap.round}</h1>
            <div style="color:#94a3b8;font-size:15px;">Players: <strong>${snap.playerCount}</strong> &nbsp;|&nbsp; Stake: <strong>${snap.stake} ETB</strong></div>
          </div>
        </div>
        <div style="text-align:right;">
          <div style="color:#94a3b8;font-size:12px;letter-spacing:0.08em;">WINNER PRIZE POOL</div>
          <div style="font-size:36px;font-weight:900;color:#fbbf24;">${Number(snap.winnerPrice || 0).toFixed(2)} ETB</div>
        </div>
      </div>

      ${snap.winnerCheck
      ? `<div class="alert-msg alert-ok" style="font-size:22px;font-weight:800;text-align:center;">
              BINGO WINNER VERIFIED — CARD #${snap.winnerCheck.cardNo} (${snap.winnerCheck.reasons.join(', ')})
            </div>`
      : ''
    }

      <div class="spotlight-row" style="padding:18px 26px;">
        <div class="ball-stage-ring">
          <div class="big-ball ${latestBallClass}" style="width:118px;height:118px;">
            <div class="ball-face" style="width:78px;height:78px;">
              <span class="letter" style="font-size:18px;">${latestLetter}</span>
              <span class="num" style="font-size:40px;">${snap.latest ?? '--'}</span>
            </div>
          </div>
        </div>
        <div style="flex:1;">
          <div style="color:#94a3b8;margin-bottom:8px;font-size:13px;font-weight:700;letter-spacing:0.06em;">CALLED NUMBERS (${snap.called.length} / 75)</div>
          <div class="recent-chips">
            ${snap.called.slice(-14).reverse().map((n) => {
      const ltr = ballLetter(n);
      return `<span class="chip chip-${ltr}" style="font-size:17px;padding:7px 14px;">${ltr}-${n}</span>`;
    }).join('') || '<span style="color:#64748b">Waiting for first ball...</span>'}
          </div>
        </div>
      </div>

      <div class="card tv-board">
        <div class="board-rows">
          ${rows
      .map(
        ([letter, start]) => `
            <div class="board-row">
              <div class="board-letter letter-${letter}">${letter}</div>
              ${Array.from({ length: 15 }, (_, idx) => {
          const n = start + idx;
          const cls = n === snap.latest ? 'called latest' : calledSet.has(n) ? 'called' : '';
          return `<div class="board-cell ${cls}">${n}</div>`;
        }).join('')}
            </div>`
      )
      .join('')}
        </div>
      </div>
    </div>
  `;
}

if (isTvMode) {
  renderTvDisplay();
  tvChannel?.addEventListener('message', renderTvDisplay);
  window.addEventListener('storage', (e) => {
    if (e.key === 'troy_tv_snapshot') renderTvDisplay();
  });
} else {
  bootCashier();
}

async function bootCashier() {
  appState.db = await dbGetState();
  if (appState.db?.settings?.voice) {
    appState.voice = appState.db.settings.voice;
  }
  renderApp();
  await checkHealthAndAutoSync();
  setInterval(checkHealthAndAutoSync, 15000);
}

async function checkHealthAndAutoSync() {
  const url = appState.db?.server_url || 'http://127.0.0.1:8000';
  const reachable = await pingServer(url);
  const changed = appState.online !== reachable;
  appState.online = reachable;

  if (reachable && appState.db?.has_session && appState.db.pending_count > 0 && !appState.syncing) {
    await runSync(true);
    return;
  }

  if (changed) {
    renderApp();
  }
}

async function runSync(silent = false) {
  if (!appState.db?.has_session || !appState.db?.token) return;
  const pending = (appState.db.rounds || []).filter((r) => !r.synced);
  const pendingVouchers = (appState.db.vouchers || []).filter((v) => !v.synced);
  if (pending.length === 0 && pendingVouchers.length === 0) {
    if (!silent) {
      showToast('ok', 'All offline rounds & scratch cards are already synced with server.');
    }
    return;
  }

  appState.syncing = true;
  if (!silent) renderApp();

  try {
    const res = await syncOfflineRounds(appState.db.server_url, appState.db.token, pending, pendingVouchers);
    const doneUuids = [...(res.synced_uuids || []), ...(res.skipped_uuids || [])];
    const doneVouchers = [...(res.synced_vouchers || []), ...(res.skipped_vouchers || [])];
    const rejectedVouchers = (res.rejected_vouchers || []).map((rv) => Number(rv.serial)).filter(Boolean);
    await dbMarkSynced(doneUuids, doneVouchers, rejectedVouchers, res.balance, res.next_round, res.server_time);
    appState.db = await dbGetState();
    if (rejectedVouchers.length > 0) {
      showToast('warn', `Synced (${rejectedVouchers.length} voucher(s) rejected on server). Balance adjusted to ${Number(res.balance).toFixed(2)} ETB`, 5000);
    } else {
      showToast('ok', `Synced ${doneUuids.length} round(s) & ${doneVouchers.length} card(s). Balance: ${Number(res.balance).toFixed(2)} ETB`);
    }
  } catch (err) {
    if (!silent) {
      showToast('err', `Sync failed: ${formatErr(err)}`);
    }
  } finally {
    appState.syncing = false;
    renderApp();
  }
}

async function refreshBootstrap() {
  if (!appState.db?.token) return;
  try {
    const boot = await fetchBootstrap(appState.db.server_url, appState.db.token);
    await dbSaveBootstrap({
      server_url: appState.db.server_url,
      token: appState.db.token,
      ...boot,
      balance: boot.user.balance,
    });
    appState.db = await dbGetState();
    showToast('ok', `Refreshed ${boot.cards.length} cartela card(s) and shop config from server.`);
  } catch (err) {
    showToast('err', `Refresh failed: ${formatErr(err)}`);
  }
  renderApp();
}

function stopAutoCaller() {
  if (appState.autoTimer) {
    clearInterval(appState.autoTimer);
    appState.autoTimer = null;
  }
}

function callNextBall() {
  if (!appState.roundActive) return;
  if (appState.called.length >= 75) {
    stopAutoCaller();
    appState.roundActive = false;
    renderApp();
    return;
  }
  const next = appState.pool[appState.called.length];
  appState.called.push(next);
  playBallAudio(appState.voice, next);
  broadcastTvSnapshot();
  renderApp();
}

function renderApp() {
  const root = document.querySelector('#app');
  if (!appState.db?.has_session) {
    renderLoginView(root);
    return;
  }
  renderCashierView(root);
}

function renderLoginView(root) {
  root.innerHTML = `
    <div class="login-wrap">
      <div class="login-card">
        <div class="brand">
          <img src="/logo.png" class="brand-logo" style="width:46px;height:46px;" onerror="this.style.display='none'" alt="Troy Bingo" />
          <div>
            <h1>Troy Bingo Desktop</h1>
            <small>Offline-First Shop Cashier Terminal (Tauri + SQLite)</small>
          </div>
        </div>

        <form id="loginForm" style="display:flex;flex-direction:column;gap:12px;">
          <div>
            <label class="field-label">Troy Games Server URL</label>
            <input class="input" id="serverUrlInput" value="${appState.db?.server_url || 'http://127.0.0.1:8000'}" required />
          </div>
          <div>
            <label class="field-label">Shop Username or Email</label>
            <input class="input" id="usernameInput" placeholder="Enter shop username" required />
          </div>
          <div>
            <label class="field-label">Password</label>
            <input class="input" id="passwordInput" type="password" placeholder="Enter password" required />
          </div>
          <button type="submit" class="btn btn-primary" style="padding:11px;">Sign In & Download Shop Cards for Offline</button>
        </form>

        <small style="color:var(--muted);line-height:1.4;">
          First sign-in requires internet so your shop's cartelas, profit tiers, and credit balance are cached into local SQLite. Once cached, you can open and run rounds anytime completely offline.
        </small>
      </div>
    </div>
  `;

  document.querySelector('#loginForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const serverUrl = document.querySelector('#serverUrlInput').value.trim();
    const username = document.querySelector('#usernameInput').value.trim();
    const password = document.querySelector('#passwordInput').value;

    try {
      const data = await loginOfflineShop(serverUrl, username, password);
      await dbSaveBootstrap({
        server_url: serverUrl,
        token: data.access_token,
        ...data.bootstrap,
        balance: data.bootstrap.user.balance,
      });
      appState.db = await dbGetState();
      appState.voice = appState.db?.settings?.voice || 'modern arada';
      showToast('ok', `Loaded ${appState.db.cards.length} cartelas for offline play.`);
      appState.online = true;
    } catch (err) {
      showToast('err', formatErr(err));
    }
    renderApp();
  });
}

function renderCashierView(root) {
  const db = appState.db;
  const econ = calculateRoundEconomics(appState.selectedCards.size, appState.stake, db.client);
  const latestBall = appState.called[appState.called.length - 1] || null;
  const calledSet = new Set(appState.called);
  const cardsList = db.cards.length > 0 ? db.cards : Array.from({ length: 100 }, (_, i) => ({ card_number: i + 1, numbers: [] }));

  const boardRows = [
    ['B', 1],
    ['I', 16],
    ['N', 31],
    ['G', 46],
    ['O', 61],
  ];

  root.innerHTML = `
    <div class="app-shell">
      <header class="topbar">
        <div class="brand">
          <img src="/logo.png" class="brand-logo" onerror="this.style.display='none'" alt="Troy Bingo" />
          <div>
            <h1>${db.user?.username || 'shop'}</h1>
            <small>Sync: ${db.last_synced_at ? db.last_synced_at.slice(0, 16).replace('T', ' ') : 'Never'}</small>
          </div>
        </div>

        <div class="status-strip">
          <span class="pill ${appState.online ? 'online' : 'offline'}"><span class="status-dot"></span>${appState.online ? 'ONLINE' : 'OFFLINE'}</span>
          <span class="pill balance">Balance: ${Number(db.balance).toFixed(2)} ETB</span>
          <span class="pill pending">Pending Sync: ${db.pending_count}</span>
          <button class="btn btn-info" id="openTvBtn">Customer TV</button>
          <button class="btn btn-success" id="syncNowBtn" ${!appState.online || appState.syncing ? 'disabled' : ''}>${appState.syncing ? 'Syncing...' : 'Sync Now'}</button>
          <button class="btn" id="refreshBtn" ${!appState.online ? 'disabled' : ''}>Refresh Cards</button>
          <button class="btn btn-danger" id="logoutBtn">Logout</button>
          <button class="btn btn-primary" id="openVoucherModalBtn">+ Top Up</button>
        </div>
      </header>

      <div class="main-grid">
        <!-- Left Panel: Cartelas, Stake, Start Controls -->
        <section class="card">
          <h2 class="card-title">
            <span>1. Cartela Selection (${appState.selectedCards.size})</span>
            <button class="btn" id="clearCardsBtn" style="padding:3px 8px;font-size:11px;" ${appState.roundActive ? 'disabled' : ''}>Clear</button>
          </h2>

          <div class="cartela-grid">
            ${cardsList
      .map(
        (c) => `
              <button class="cartela-btn ${appState.selectedCards.has(c.card_number) ? 'selected' : ''}" data-card="${c.card_number}" ${appState.roundActive ? 'disabled' : ''}>
                ${c.card_number}
              </button>`
      )
      .join('')}
          </div>

          <div class="field-row">
            <div>
              <label class="field-label">Stake (ETB)</label>
              <input class="input" type="number" min="1" id="stakeInput" value="${appState.stake}" ${appState.roundActive ? 'disabled' : ''} />
            </div>
            <div>
              <label class="field-label">Pattern</label>
              <select class="input" id="patternSelect" ${appState.roundActive ? 'disabled' : ''}>
                <option value="1line" ${appState.pattern === '1line' ? 'selected' : ''}>1 Line / Corner / Diag</option>
                <option value="2lines" ${appState.pattern === '2lines' ? 'selected' : ''}>2 Lines</option>
                <option value="fullhouse" ${appState.pattern === 'fullhouse' ? 'selected' : ''}>Full House</option>
              </select>
            </div>
          </div>

          <div class="field-row">
            <div>
              <label class="field-label">Voice Pack</label>
              <select class="input" id="voiceSelect">
                ${VOICE_PACKS.map((v) => `<option value="${v.key}" ${appState.voice === v.key ? 'selected' : ''}>${v.label}</option>`).join('')}
              </select>
            </div>
            <div>
              <label class="field-label">Auto Speed (${appState.speedSec}s)</label>
              <input class="input" type="range" min="1.5" max="8" step="0.5" id="speedInput" value="${appState.speedSec}" />
            </div>
          </div>

          <div class="economics-box">
            <div>Total Pool <span class="econ-val text-sky">${econ.reward.toFixed(0)} ETB</span></div>
            <div>Winner Prize <span class="econ-val text-gold">${econ.winnerPrice.toFixed(0)} ETB</span></div>
            <div>Shop Income <span class="econ-val text-green">${econ.profit.toFixed(0)} ETB</span></div>
            <div>Server Fee <span class="econ-val" style="${econ.commissionCharge > Number(db.balance || 0) ? 'color:#f87171;' : ''}">${econ.commissionCharge.toFixed(2)} ETB</span></div>
          </div>

          ${!appState.roundActive
      ? `<button class="btn btn-primary" id="startRoundBtn" style="padding:12px;font-size:15px;" ${appState.selectedCards.size === 0 ? 'disabled' : ''}>Start Offline Round #${db.next_round}</button>`
      : `<div class="field-row">
                   <button class="btn ${appState.autoTimer ? 'btn-danger' : 'btn-success'}" id="toggleAutoBtn">${appState.autoTimer ? 'Pause Caller' : 'Auto Call'}</button>
                   <button class="btn btn-primary" id="nextBallBtn">Next Ball</button>
                 </div>
                 <button class="btn" id="finishRoundBtn">Finish / New Round</button>`
    }
        </section>

        <!-- Center Panel: Live Draw Board -->
        <section class="card">
          <h2 class="card-title">
            <span>2. Live B-I-N-G-O Board (${appState.called.length} / 75 Called)</span>
            <button class="btn" id="shuffleBtn" style="padding:3px 10px;font-size:12px;" ${appState.roundActive ? 'disabled' : ''}>Shuffle</button>
          </h2>

          <div class="progress-track">
            <div class="progress-fill" style="width:${Math.round((appState.called.length / 75) * 100)}%"></div>
          </div>

          <div class="spotlight-row">
            <div class="ball-stage-ring">
              <div class="big-ball ${latestBall ? `ball-${ballLetter(latestBall)}` : ''}">
                <div class="ball-face">
                  <span class="letter">${latestBall ? ballLetter(latestBall) : '-'}</span>
                  <span class="num">${latestBall ?? '--'}</span>
                </div>
              </div>
            </div>
            <div style="flex:1;">
              <div style="font-size:11px;font-weight:700;letter-spacing:0.06em;color:var(--muted);margin-bottom:6px;">RECENT BALLS</div>
              <div class="recent-chips">
                ${appState.called.slice(-10).reverse().map((n) => {
      const ltr = ballLetter(n);
      return `<span class="chip chip-${ltr}">${ltr}-${n}</span>`;
    }).join('') || '<span style="color:var(--muted);font-size:13px;">Select cartelas and click Start Offline Round.</span>'}
              </div>
            </div>
          </div>

          <div class="board-rows">
            ${boardRows
      .map(
        ([letter, start]) => `
              <div class="board-row">
                <div class="board-letter letter-${letter}">${letter}</div>
                ${Array.from({ length: 15 }, (_, idx) => {
          const n = start + idx;
          const cls = n === latestBall ? 'called latest' : calledSet.has(n) ? 'called' : '';
          return `<div class="board-cell ${cls}">${n}</div>`;
        }).join('')}
              </div>`
      )
      .join('')}
          </div>
        </section>

        <!-- Right Panel: Offline Card Checker & Sync Ledger -->
        <section class="card">
          <h2 class="card-title">3. Registered Card Checker</h2>
          <form id="checkCardForm" style="display:flex;gap:8px;">
            <input class="input" type="number" min="1" id="checkCardInput" placeholder="Registered Card #" value="${appState.checkCardNo}" required />
            <button class="btn btn-primary" type="submit" ${!appState.roundActive ? 'disabled' : ''}>Check</button>
          </form>

          ${renderCheckerResult()}

          <h2 class="card-title" style="margin-top:4px;">Local SQLite Ledger</h2>
          <div class="ledger-scroll">
            <table class="ledger-table">
              <thead>
                <tr>
                  <th>Rd</th>
                  <th>Pl</th>
                  <th>Fee</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                ${(db.rounds || []).length === 0
      ? '<tr><td colspan="4" style="color:var(--muted);text-align:center;">No offline rounds recorded yet.</td></tr>'
      : db.rounds
        .slice(0, 20)
        .map(
          (r) => `
                        <tr>
                          <td>#${r.round_number}</td>
                          <td>${r.player_count} x ${r.price}</td>
                          <td>${Number(r.commission_charge).toFixed(2)}</td>
                          <td><span class="badge-sync ${r.synced ? 'ok' : 'wait'}">${r.synced ? 'Synced' : 'Pending'}</span></td>
                        </tr>`
        )
        .join('')
    }
              </tbody>
            </table>
          </div>
        </section>
      </div>
      ${renderCheckModal()}
      ${renderVoucherModal()}
    </div>
  `;

  bindCashierEvents();
}

function renderVoucherModal() {
  if (!appState.voucherModalOpen) return '';
  const vouchers = appState.db?.vouchers || [];
  return `
    <div class="modal-backdrop" id="voucherModal">
      <div class="modal-box">
        <div style="display:flex;justify-content:space-between;align-items:center;">
          <h3 style="margin:0;font-size:18px;">Offline Scratch Card Top-Up</h3>
          <button class="btn" id="closeVoucherModalBtn" style="padding:4px 10px;">Close</button>
        </div>

        <small style="color:var(--muted);line-height:1.4;">
          Enter the 18-digit Scratch Card PIN purchased from your Admin or Agent. Balance credits immediately offline and syncs automatically when internet returns.
        </small>

        <form id="redeemVoucherForm" style="display:flex;flex-direction:column;gap:10px;">
          <div>
            <label class="field-label">18-Digit Scratch PIN</label>
            <input class="input" id="voucherPinInput" placeholder="000000-000000-000000" maxlength="20" style="font-family:monospace;font-size:18px;letter-spacing:1px;text-align:center;" required />
          </div>
          <button type="submit" class="btn btn-primary" style="padding:11px;">Redeem Scratch Card Now</button>
        </form>

        <div>
          <label class="field-label">Recent Scratch Cards on This Device</label>
          <div style="max-height:170px;overflow-y:auto;">
            <table class="ledger-table">
              <thead>
                <tr>
                  <th>Serial</th>
                  <th>PIN</th>
                  <th>Amount</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                ${
                  vouchers.length === 0
                    ? '<tr><td colspan="4" style="color:var(--muted);text-align:center;">No scratch cards redeemed yet.</td></tr>'
                    : vouchers
                        .slice(0, 15)
                        .map(
                          (v) => `
                        <tr>
                          <td>#${v.serial}</td>
                          <td style="font-family:monospace;">${v.code_masked}</td>
                          <td class="text-green">+${Number(v.amount).toFixed(0)} ETB</td>
                          <td><span class="badge-sync ${v.sync_status === 'synced' ? 'ok' : 'wait'}">${v.sync_status}</span></td>
                        </tr>`
                        )
                        .join('')
                }
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  `;
}

function renderCheckModal() {
  const res = appState.checkResult;
  if (!appState.checkModalOpen || !res || !res.valid) return '';
  return `
    <div class="modal-backdrop" id="cardCheckModal">
      <div class="modal-box">
        <div style="display:flex;justify-content:space-between;align-items:center;">
          <h3 style="margin:0;font-size:18px;">
            ${res.won ? '<span class="text-green">BINGO! WINNER CARD</span>' : '<span style="color:#f87171;">NOT A WINNER YET</span>'}
            #${res.cardNumber}
          </h3>
          <button class="btn" id="closeCheckModalBtn" style="padding:4px 10px;">Close</button>
        </div>

        <div class="alert-msg ${res.won ? 'alert-ok' : ''}" style="font-weight:700;">
          ${res.message}
        </div>

        <table class="check-grid">
          <thead><tr><th>B</th><th>I</th><th>N</th><th>G</th><th>O</th></tr></thead>
          <tbody>
            ${res.cellStates
      .map(
        (row) => `
              <tr>
                ${row.map((c) => `<td class="${c.winning ? 'cell-win' : c.matched ? 'cell-matched' : ''}">${c.label}</td>`).join('')}
              </tr>`
      )
      .join('')}
          </tbody>
        </table>

        <div class="field-row">
          <button class="btn" id="resumeCallFromModalBtn">${res.won ? 'Continue Calling' : 'Resume Auto-Call'}</button>
          ${res.won ? '<button class="btn btn-primary" id="confirmWinFinishBtn">Confirm Winner & Finish Round</button>' : ''}
        </div>
      </div>
    </div>
  `;
}

function renderCheckerResult() {
  const res = appState.checkResult;
  if (!res || res.status === 'unregistered' || !res.valid) {
    return `<div style="color:var(--muted);font-size:12px;">Checks only cartelas registered in the active round. Plays unregistered, not-win, and win sounds automatically.</div>`;
  }
  return `
    <div class="alert-msg ${res.won ? 'alert-ok' : ''}" style="font-weight:700;">
      Card #${res.cardNumber}: ${res.won ? `BINGO! (${res.reasons.join(', ')})` : 'Registered — Not Winner Yet'}
    </div>
    <table class="check-grid">
      <thead><tr><th>B</th><th>I</th><th>N</th><th>G</th><th>O</th></tr></thead>
      <tbody>
        ${res.cellStates
      .map(
        (row) => `
          <tr>
            ${row.map((c) => `<td class="${c.winning ? 'cell-win' : c.matched ? 'cell-matched' : ''}">${c.label}</td>`).join('')}
          </tr>`
      )
      .join('')}
      </tbody>
    </table>
  `;
}

function bindCashierEvents() {
  document.querySelectorAll('.cartela-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const num = Number(btn.dataset.card);
      if (appState.selectedCards.has(num)) appState.selectedCards.delete(num);
      else appState.selectedCards.add(num);
      broadcastTvSnapshot();
      renderApp();
    });
  });

  document.querySelector('#clearCardsBtn')?.addEventListener('click', () => {
    appState.selectedCards.clear();
    broadcastTvSnapshot();
    renderApp();
  });

  document.querySelector('#stakeInput')?.addEventListener('change', (e) => {
    appState.stake = Math.max(1, Number(e.target.value) || 10);
    broadcastTvSnapshot();
    renderApp();
  });

  document.querySelector('#patternSelect')?.addEventListener('change', (e) => {
    appState.pattern = e.target.value;
  });

  document.querySelector('#voiceSelect')?.addEventListener('change', (e) => {
    appState.voice = e.target.value;
  });

  document.querySelector('#speedInput')?.addEventListener('input', (e) => {
    appState.speedSec = Number(e.target.value) || 4;
    if (appState.autoTimer) {
      stopAutoCaller();
      appState.autoTimer = setInterval(callNextBall, appState.speedSec * 1000);
    }
    renderApp();
  });

  document.querySelector('#shuffleBtn')?.addEventListener('click', () => {
    appState.pool = shuffleBalls();
    playShuffleAudio();
    showToast('ok', 'Shuffled 75 balls cleanly.');
    renderApp();
  });

  document.querySelector('#startRoundBtn')?.addEventListener('click', async () => {
    const cards = Array.from(appState.selectedCards).sort((a, b) => a - b);
    if (cards.length === 0) return;

    const econ = calculateRoundEconomics(cards.length, appState.stake, appState.db.client);
    const cachedBal = Number(appState.db.balance || 0);
    if (econ.commissionCharge > cachedBal) {
      showToast(
        'err',
        `Low offline balance (${cachedBal.toFixed(2)} ETB left, needs ${econ.commissionCharge.toFixed(2)} ETB fee). Click + Top Up to redeem a scratch card!`,
        5000
      );
      return;
    }

    const pool = shuffleBalls();
    const uuid = generateUuid();

    try {
      await dbRecordRound({
        client_round_uuid: uuid,
        round_number: appState.db.next_round,
        price: appState.stake,
        selected_cards: cards,
        called_numbers: [],
        pattern: appState.pattern,
        player_count: cards.length,
        winner_price: econ.winnerPrice,
        income: econ.profit,
        commission_charge: econ.commissionCharge,
        winner_card: null,
        played_at: new Date().toISOString(),
      });
      appState.db = await dbGetState();
      appState.pool = pool;
      appState.called = [];
      appState.roundActive = true;
      appState.activeRoundUuid = uuid;
      appState.checkResult = null;
      appState.checkModalOpen = false;
      showToast('ok', `Round started offline! Cached balance updated.`);
      playStartGameAudio();
      broadcastTvSnapshot();
      renderApp();
    } catch (err) {
      showToast('err', formatErr(err), 4500);
      renderApp();
    }
  });

  document.querySelector('#nextBallBtn')?.addEventListener('click', callNextBall);

  document.querySelector('#toggleAutoBtn')?.addEventListener('click', () => {
    if (appState.autoTimer) {
      stopAutoCaller();
    } else {
      callNextBall();
      appState.autoTimer = setInterval(callNextBall, appState.speedSec * 1000);
    }
    renderApp();
  });

  document.querySelector('#finishRoundBtn')?.addEventListener('click', async () => {
    stopAutoCaller();
    if (appState.activeRoundUuid) {
      const winnerCard = appState.checkResult?.won ? Number(appState.checkCardNo) || null : null;
      await dbUpdateRoundProgress(appState.activeRoundUuid, appState.called, winnerCard);
      appState.db = await dbGetState();
    }
    appState.roundActive = false;
    appState.activeRoundUuid = null;
    broadcastTvSnapshot();
    if (appState.online) {
      await runSync(true);
    }
    renderApp();
  });

  document.querySelector('#checkCardForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    stopAutoCaller();
    const cardNo = Number(document.querySelector('#checkCardInput').value);
    appState.checkCardNo = String(cardNo);

    const res = checkRegisteredCard({
      cardNumber: cardNo,
      roundActive: appState.roundActive,
      selectedCards: appState.selectedCards,
      allCards: appState.db.cards,
      calledNumbers: appState.called,
      pattern: appState.pattern,
    });

    appState.checkResult = res;
    playCardCheckAudio(res.status);

    if (res.status === 'unregistered') {
      appState.checkModalOpen = false;
      showToast('warn', res.message, 4000);
    } else if (res.status === 'missing') {
      appState.checkModalOpen = false;
      showToast('err', res.message, 4000);
    } else if (res.valid) {
      appState.checkModalOpen = true;
      if (res.won) {
        showToast('ok', res.message, 4500);
        if (appState.activeRoundUuid) {
          await dbUpdateRoundProgress(appState.activeRoundUuid, appState.called, cardNo);
          appState.db = await dbGetState();
        }
      } else {
        showToast('warn', res.message, 3500);
      }
    }

    broadcastTvSnapshot();
    renderApp();
  });

  document.querySelector('#closeCheckModalBtn')?.addEventListener('click', () => {
    appState.checkModalOpen = false;
    renderApp();
  });

  document.querySelector('#resumeCallFromModalBtn')?.addEventListener('click', () => {
    appState.checkModalOpen = false;
    if (appState.roundActive && !appState.autoTimer) {
      callNextBall();
      appState.autoTimer = setInterval(callNextBall, appState.speedSec * 1000);
    }
    renderApp();
  });

  document.querySelector('#confirmWinFinishBtn')?.addEventListener('click', async () => {
    appState.checkModalOpen = false;
    stopAutoCaller();
    if (appState.activeRoundUuid) {
      const winnerCard = appState.checkResult?.won ? Number(appState.checkCardNo) || null : null;
      await dbUpdateRoundProgress(appState.activeRoundUuid, appState.called, winnerCard);
      appState.db = await dbGetState();
    }
    appState.roundActive = false;
    appState.activeRoundUuid = null;
    broadcastTvSnapshot();
    if (appState.online) {
      await runSync(true);
    }
    renderApp();
  });

  document.querySelector('#openVoucherModalBtn')?.addEventListener('click', () => {
    appState.voucherModalOpen = true;
    renderApp();
    setTimeout(() => document.querySelector('#voucherPinInput')?.focus(), 30);
  });

  document.querySelector('#closeVoucherModalBtn')?.addEventListener('click', () => {
    appState.voucherModalOpen = false;
    renderApp();
  });

  document.querySelector('#voucherPinInput')?.addEventListener('input', (e) => {
    const digits = e.target.value.replace(/\D+/g, '').slice(0, 18);
    const parts = digits.match(/.{1,6}/g) || [];
    e.target.value = parts.join('-');
  });

  document.querySelector('#redeemVoucherForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const pin = document.querySelector('#voucherPinInput')?.value?.trim() || '';
    try {
      if (window.__TAURI_INTERNALS__) {
        const res = await dbRedeemOfflineVoucher(pin);
        appState.db = await dbGetState();
        appState.voucherModalOpen = false;
        showToast('ok', `Credited +${Number(res.amount).toFixed(0)} ETB from Card #${res.serial}! Balance: ${Number(res.balance).toFixed(2)} ETB`, 4500);
        renderApp();
        if (appState.online) {
          await runSync(true);
        }
      } else if (appState.online) {
        const res = await redeemVoucherOnline(appState.db.server_url, appState.db.token, pin);
        await refreshBootstrap();
        appState.voucherModalOpen = false;
        showToast('ok', `Credited +${Number(res.amount).toFixed(0)} ETB from Card #${res.serial}! Balance: ${Number(res.balance).toFixed(2)} ETB`, 4500);
        renderApp();
      } else {
        throw new Error('Offline scratch card cryptographic verification requires running the desktop app.');
      }
    } catch (err) {
      showToast('err', err.message || String(err), 4500);
    }
  });

  document.querySelector('#syncNowBtn')?.addEventListener('click', () => runSync(false));
  document.querySelector('#refreshBtn')?.addEventListener('click', refreshBootstrap);
  document.querySelector('#openTvBtn')?.addEventListener('click', () => openTvDisplayWindow());

  document.querySelector('#logoutBtn')?.addEventListener('click', async () => {
    if (appState.db.pending_count > 0) {
      const ok = confirm(`You still have ${appState.db.pending_count} unsynced round(s) stored in SQLite. Logout anyway?`);
      if (!ok) return;
    }
    stopAutoCaller();
    await dbClearSession();
    appState.db = await dbGetState();
    appState.selectedCards.clear();
    appState.called = [];
    appState.roundActive = false;
    showToast('ok', 'Logged out cleanly.');
    renderApp();
  });
}
