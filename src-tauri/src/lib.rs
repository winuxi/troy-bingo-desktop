mod voucher;

use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::path::PathBuf;
use std::sync::Mutex;
use tauri::{AppHandle, Manager, State, WebviewUrl, WebviewWindowBuilder};

struct DbState {
    conn: Mutex<Connection>,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct CardPayload {
    pub card_number: i64,
    pub numbers: Value,
}

#[derive(Debug, Deserialize)]
pub struct BootstrapInput {
    pub server_url: String,
    pub token: String,
    pub user: Value,
    pub client: Value,
    pub settings: Value,
    pub profit_configs: Value,
    pub balance: f64,
    pub next_round: i64,
    pub lease_signature: String,
    pub server_time: String,
    pub cards: Vec<CardPayload>,
}

#[derive(Debug, Deserialize)]
pub struct RoundInput {
    pub client_round_uuid: String,
    pub round_number: i64,
    pub price: f64,
    pub selected_cards: Vec<i64>,
    pub called_numbers: Vec<i64>,
    pub pattern: String,
    pub player_count: i64,
    pub winner_price: f64,
    pub income: f64,
    pub commission_charge: f64,
    pub winner_card: Option<i64>,
    pub played_at: String,
}

#[derive(Debug, Serialize)]
pub struct StoredRound {
    pub client_round_uuid: String,
    pub round_number: i64,
    pub price: f64,
    pub selected_cards: Value,
    pub called_numbers: Value,
    pub pattern: String,
    pub player_count: i64,
    pub winner_price: f64,
    pub income: f64,
    pub commission_charge: f64,
    pub winner_card: Option<i64>,
    pub synced: bool,
    pub played_at: String,
    pub synced_at: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct StoredVoucher {
    pub serial: i64,
    pub code_masked: String,
    pub raw_code: String,
    pub amount: f64,
    pub synced: bool,
    pub sync_status: String,
    pub redeemed_at: String,
    pub synced_at: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct VoucherRedeemResult {
    pub serial: i64,
    pub amount: f64,
    pub code_masked: String,
    pub balance: f64,
}

#[derive(Debug, Serialize)]
pub struct AppStateResponse {
    pub has_session: bool,
    pub server_url: String,
    pub token: String,
    pub user: Value,
    pub client: Value,
    pub settings: Value,
    pub profit_configs: Value,
    pub balance: f64,
    pub next_round: i64,
    pub lease_signature: String,
    pub last_synced_at: String,
    pub cards: Vec<CardPayload>,
    pub rounds: Vec<StoredRound>,
    pub vouchers: Vec<StoredVoucher>,
    pub pending_count: i64,
}

fn init_database(path: PathBuf) -> Result<Connection, String> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|e| format!("Failed creating db dir: {}", e))?;
    }
    let conn = Connection::open(path).map_err(|e| format!("Failed opening SQLite: {}", e))?;

    conn.execute_batch(
        "
        PRAGMA journal_mode = WAL;
        CREATE TABLE IF NOT EXISTS shop_state (
            id INTEGER PRIMARY KEY CHECK (id = 1),
            server_url TEXT NOT NULL,
            token TEXT NOT NULL,
            user_json TEXT NOT NULL,
            client_json TEXT NOT NULL,
            settings_json TEXT NOT NULL,
            profit_configs_json TEXT NOT NULL,
            balance REAL NOT NULL DEFAULT 0,
            next_round INTEGER NOT NULL DEFAULT 1,
            lease_signature TEXT NOT NULL DEFAULT '',
            last_synced_at TEXT NOT NULL DEFAULT ''
        );
        CREATE TABLE IF NOT EXISTS bingo_cards (
            card_number INTEGER PRIMARY KEY,
            numbers_json TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS offline_rounds (
            client_round_uuid TEXT PRIMARY KEY,
            round_number INTEGER NOT NULL,
            price REAL NOT NULL,
            selected_cards_json TEXT NOT NULL,
            called_numbers_json TEXT NOT NULL,
            pattern TEXT NOT NULL,
            player_count INTEGER NOT NULL,
            winner_price REAL NOT NULL,
            income REAL NOT NULL,
            commission_charge REAL NOT NULL,
            winner_card INTEGER,
            synced INTEGER NOT NULL DEFAULT 0,
            played_at TEXT NOT NULL,
            synced_at TEXT
        );
        CREATE TABLE IF NOT EXISTS redeemed_vouchers (
            serial INTEGER PRIMARY KEY,
            code_masked TEXT NOT NULL,
            raw_code TEXT NOT NULL,
            amount REAL NOT NULL,
            redeemed_at TEXT NOT NULL,
            synced INTEGER NOT NULL DEFAULT 0,
            sync_status TEXT NOT NULL DEFAULT 'pending',
            synced_at TEXT
        );
        ",
    )
    .map_err(|e| format!("Failed initializing schema: {}", e))?;

    Ok(conn)
}

#[tauri::command]
fn db_get_state(state: State<DbState>) -> Result<AppStateResponse, String> {
    let conn = state.conn.lock().map_err(|_| "DB mutex poisoned".to_string())?;

    let mut stmt = conn
        .prepare("SELECT server_url, token, user_json, client_json, settings_json, profit_configs_json, balance, next_round, lease_signature, last_synced_at FROM shop_state WHERE id = 1")
        .map_err(|e| e.to_string())?;

    let shop_row = stmt
        .query_row([], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, String>(2)?,
                row.get::<_, String>(3)?,
                row.get::<_, String>(4)?,
                row.get::<_, String>(5)?,
                row.get::<_, f64>(6)?,
                row.get::<_, i64>(7)?,
                row.get::<_, String>(8)?,
                row.get::<_, String>(9)?,
            ))
        })
        .ok();

    let mut cards = Vec::new();
    let mut card_stmt = conn
        .prepare("SELECT card_number, numbers_json FROM bingo_cards ORDER BY card_number ASC")
        .map_err(|e| e.to_string())?;
    let card_rows = card_stmt
        .query_map([], |row| {
            let num: i64 = row.get(0)?;
            let raw: String = row.get(1)?;
            Ok((num, raw))
        })
        .map_err(|e| e.to_string())?;
    for c in card_rows.flatten() {
        let numbers: Value = serde_json::from_str(&c.1).unwrap_or(Value::Array(vec![]));
        cards.push(CardPayload {
            card_number: c.0,
            numbers,
        });
    }

    let mut rounds = Vec::new();
    let mut pending_count = 0i64;
    let mut round_stmt = conn
        .prepare("SELECT client_round_uuid, round_number, price, selected_cards_json, called_numbers_json, pattern, player_count, winner_price, income, commission_charge, winner_card, synced, played_at, synced_at FROM offline_rounds ORDER BY rowid DESC LIMIT 150")
        .map_err(|e| e.to_string())?;
    let round_rows = round_stmt
        .query_map([], |row| {
            let synced_int: i64 = row.get(11)?;
            if synced_int == 0 {
                pending_count += 1;
            }
            let cards_raw: String = row.get(3)?;
            let called_raw: String = row.get(4)?;
            Ok(StoredRound {
                client_round_uuid: row.get(0)?,
                round_number: row.get(1)?,
                price: row.get(2)?,
                selected_cards: serde_json::from_str(&cards_raw).unwrap_or(Value::Array(vec![])),
                called_numbers: serde_json::from_str(&called_raw).unwrap_or(Value::Array(vec![])),
                pattern: row.get(5)?,
                player_count: row.get(6)?,
                winner_price: row.get(7)?,
                income: row.get(8)?,
                commission_charge: row.get(9)?,
                winner_card: row.get(10)?,
                synced: synced_int == 1,
                played_at: row.get(12)?,
                synced_at: row.get(13)?,
            })
        })
        .map_err(|e| e.to_string())?;
    for r in round_rows.flatten() {
        rounds.push(r);
    }

    let mut vouchers = Vec::new();
    let mut voucher_stmt = conn
        .prepare("SELECT serial, code_masked, raw_code, amount, synced, sync_status, redeemed_at, synced_at FROM redeemed_vouchers ORDER BY rowid DESC LIMIT 100")
        .map_err(|e| e.to_string())?;
    let voucher_rows = voucher_stmt
        .query_map([], |row| {
            let synced_int: i64 = row.get(4)?;
            if synced_int == 0 {
                pending_count += 1;
            }
            Ok(StoredVoucher {
                serial: row.get(0)?,
                code_masked: row.get(1)?,
                raw_code: row.get(2)?,
                amount: row.get(3)?,
                synced: synced_int == 1,
                sync_status: row.get(5)?,
                redeemed_at: row.get(6)?,
                synced_at: row.get(7)?,
            })
        })
        .map_err(|e| e.to_string())?;
    for v in voucher_rows.flatten() {
        vouchers.push(v);
    }

    if let Some((
        server_url,
        token,
        user_json,
        client_json,
        settings_json,
        profit_configs_json,
        balance,
        next_round,
        lease_signature,
        last_synced_at,
    )) = shop_row
    {
        Ok(AppStateResponse {
            has_session: !token.is_empty(),
            server_url,
            token,
            user: serde_json::from_str(&user_json).unwrap_or(Value::Null),
            client: serde_json::from_str(&client_json).unwrap_or(Value::Null),
            settings: serde_json::from_str(&settings_json).unwrap_or(Value::Null),
            profit_configs: serde_json::from_str(&profit_configs_json).unwrap_or(Value::Array(vec![])),
            balance,
            next_round,
            lease_signature,
            last_synced_at,
            cards,
            rounds,
            vouchers,
            pending_count,
        })
    } else {
        Ok(AppStateResponse {
            has_session: false,
            server_url: "http://127.0.0.1:8000".to_string(),
            token: String::new(),
            user: Value::Null,
            client: Value::Null,
            settings: Value::Null,
            profit_configs: Value::Array(vec![]),
            balance: 0.0,
            next_round: 1,
            lease_signature: String::new(),
            last_synced_at: String::new(),
            cards,
            rounds,
            vouchers,
            pending_count,
        })
    }
}

#[tauri::command]
fn db_save_bootstrap(state: State<DbState>, payload: BootstrapInput) -> Result<bool, String> {
    let mut conn = state.conn.lock().map_err(|_| "DB mutex poisoned".to_string())?;
    let tx = conn.transaction().map_err(|e| e.to_string())?;

    // Preserve local deduction of any un-synced offline rounds if re-bootstrapping before sync
    let pending_charge: f64 = tx
        .query_row(
            "SELECT COALESCE(SUM(commission_charge), 0) FROM offline_rounds WHERE synced = 0",
            [],
            |r| r.get(0),
        )
        .unwrap_or(0.0);

    let pending_voucher_credit: f64 = tx
        .query_row(
            "SELECT COALESCE(SUM(amount), 0) FROM redeemed_vouchers WHERE synced = 0",
            [],
            |r| r.get(0),
        )
        .unwrap_or(0.0);

    let effective_balance = (payload.balance + pending_voucher_credit - pending_charge).max(0.0);

    tx.execute(
        "INSERT INTO shop_state (id, server_url, token, user_json, client_json, settings_json, profit_configs_json, balance, next_round, lease_signature, last_synced_at)
         VALUES (1, ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)
         ON CONFLICT(id) DO UPDATE SET
           server_url = excluded.server_url,
           token = excluded.token,
           user_json = excluded.user_json,
           client_json = excluded.client_json,
           settings_json = excluded.settings_json,
           profit_configs_json = excluded.profit_configs_json,
           balance = excluded.balance,
           next_round = excluded.next_round,
           lease_signature = excluded.lease_signature,
           last_synced_at = excluded.last_synced_at",
        params![
            payload.server_url,
            payload.token,
            serde_json::to_string(&payload.user).unwrap_or_else(|_| "{}".into()),
            serde_json::to_string(&payload.client).unwrap_or_else(|_| "{}".into()),
            serde_json::to_string(&payload.settings).unwrap_or_else(|_| "{}".into()),
            serde_json::to_string(&payload.profit_configs).unwrap_or_else(|_| "[]".into()),
            effective_balance,
            payload.next_round,
            payload.lease_signature,
            payload.server_time
        ],
    )
    .map_err(|e| e.to_string())?;

    tx.execute("DELETE FROM bingo_cards", []).map_err(|e| e.to_string())?;
    {
        let mut insert_card = tx
            .prepare("INSERT INTO bingo_cards (card_number, numbers_json) VALUES (?1, ?2)")
            .map_err(|e| e.to_string())?;
        for card in payload.cards {
            let num_str = serde_json::to_string(&card.numbers).unwrap_or_else(|_| "[]".into());
            insert_card
                .execute(params![card.card_number, num_str])
                .map_err(|e| e.to_string())?;
        }
    }

    tx.commit().map_err(|e| e.to_string())?;
    Ok(true)
}

#[tauri::command]
fn db_record_round(state: State<DbState>, round: RoundInput) -> Result<f64, String> {
    let mut conn = state.conn.lock().map_err(|_| "DB mutex poisoned".to_string())?;
    let tx = conn.transaction().map_err(|e| e.to_string())?;

    let current_balance: f64 = tx
        .query_row("SELECT balance FROM shop_state WHERE id = 1", [], |r| r.get(0))
        .map_err(|_| "Shop state not initialized".to_string())?;

    if round.commission_charge > current_balance {
        return Err("Insufficient cached shop balance for this round.".to_string());
    }

    tx.execute(
        "INSERT INTO offline_rounds (client_round_uuid, round_number, price, selected_cards_json, called_numbers_json, pattern, player_count, winner_price, income, commission_charge, winner_card, synced, played_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, 0, ?12)",
        params![
            round.client_round_uuid,
            round.round_number,
            round.price,
            serde_json::to_string(&round.selected_cards).unwrap_or_else(|_| "[]".into()),
            serde_json::to_string(&round.called_numbers).unwrap_or_else(|_| "[]".into()),
            round.pattern,
            round.player_count,
            round.winner_price,
            round.income,
            round.commission_charge,
            round.winner_card,
            round.played_at,
        ],
    )
    .map_err(|e| e.to_string())?;

    let new_balance = ((current_balance - round.commission_charge) * 100.0).round() / 100.0;
    tx.execute(
        "UPDATE shop_state SET balance = ?1, next_round = ?2 WHERE id = 1",
        params![new_balance, round.round_number + 1],
    )
    .map_err(|e| e.to_string())?;

    tx.commit().map_err(|e| e.to_string())?;
    Ok(new_balance)
}

#[tauri::command]
fn db_update_round_progress(
    state: State<DbState>,
    uuid: String,
    called_numbers: Vec<i64>,
    winner_card: Option<i64>,
) -> Result<bool, String> {
    let conn = state.conn.lock().map_err(|_| "DB mutex poisoned".to_string())?;
    conn.execute(
        "UPDATE offline_rounds SET called_numbers_json = ?1, winner_card = COALESCE(?2, winner_card) WHERE client_round_uuid = ?3",
        params![
            serde_json::to_string(&called_numbers).unwrap_or_else(|_| "[]".into()),
            winner_card,
            uuid
        ],
    )
    .map_err(|e| e.to_string())?;
    Ok(true)
}

#[tauri::command]
fn db_redeem_offline_voucher(
    state: State<DbState>,
    code: String,
    redeemed_at: String,
) -> Result<VoucherRedeemResult, String> {
    let decoded = voucher::verify_and_decode(&code)?;
    let serial = decoded.serial as i64;
    let amount = decoded.amount as f64;
    let masked = voucher::mask_formatted(&decoded.formatted);

    let mut conn = state.conn.lock().map_err(|_| "DB mutex poisoned".to_string())?;
    let tx = conn.transaction().map_err(|e| e.to_string())?;

    let exists: i64 = tx
        .query_row(
            "SELECT COUNT(*) FROM redeemed_vouchers WHERE serial = ?1",
            params![serial],
            |r| r.get(0),
        )
        .unwrap_or(0);
    if exists > 0 {
        return Err(format!("Scratch card #{} has already been redeemed on this device.", serial));
    }

    let current_balance: f64 = tx
        .query_row("SELECT balance FROM shop_state WHERE id = 1", [], |r| r.get(0))
        .map_err(|_| "Shop session not initialized.".to_string())?;

    let new_balance = ((current_balance + amount) * 100.0).round() / 100.0;

    tx.execute(
        "INSERT INTO redeemed_vouchers (serial, code_masked, raw_code, amount, redeemed_at, synced, sync_status)
         VALUES (?1, ?2, ?3, ?4, ?5, 0, 'pending')",
        params![serial, masked, decoded.formatted, amount, redeemed_at],
    )
    .map_err(|e| e.to_string())?;

    tx.execute(
        "UPDATE shop_state SET balance = ?1 WHERE id = 1",
        params![new_balance],
    )
    .map_err(|e| e.to_string())?;

    tx.commit().map_err(|e| e.to_string())?;

    Ok(VoucherRedeemResult {
        serial,
        amount,
        code_masked: masked,
        balance: new_balance,
    })
}

#[tauri::command]
fn db_mark_synced(
    state: State<DbState>,
    uuids: Vec<String>,
    synced_vouchers: Vec<i64>,
    rejected_vouchers: Vec<i64>,
    server_balance: f64,
    next_round: i64,
    server_time: String,
) -> Result<bool, String> {
    let mut conn = state.conn.lock().map_err(|_| "DB mutex poisoned".to_string())?;
    let tx = conn.transaction().map_err(|e| e.to_string())?;

    {
        let mut stmt = tx
            .prepare("UPDATE offline_rounds SET synced = 1, synced_at = ?1 WHERE client_round_uuid = ?2")
            .map_err(|e| e.to_string())?;
        for u in uuids {
            stmt.execute(params![&server_time, &u]).map_err(|e| e.to_string())?;
        }
    }

    {
        let mut stmt = tx
            .prepare("UPDATE redeemed_vouchers SET synced = 1, sync_status = 'synced', synced_at = ?1 WHERE serial = ?2")
            .map_err(|e| e.to_string())?;
        for s in synced_vouchers {
            stmt.execute(params![&server_time, s]).map_err(|e| e.to_string())?;
        }
    }

    {
        let mut stmt = tx
            .prepare("UPDATE redeemed_vouchers SET synced = 1, sync_status = 'rejected', synced_at = ?1 WHERE serial = ?2")
            .map_err(|e| e.to_string())?;
        for s in rejected_vouchers {
            stmt.execute(params![&server_time, s]).map_err(|e| e.to_string())?;
        }
    }

    tx.execute(
        "UPDATE shop_state SET balance = ?1, next_round = ?2, last_synced_at = ?3 WHERE id = 1",
        params![server_balance, next_round, server_time],
    )
    .map_err(|e| e.to_string())?;

    tx.commit().map_err(|e| e.to_string())?;
    Ok(true)
}

#[tauri::command]
fn db_clear_session(state: State<DbState>) -> Result<bool, String> {
    let mut conn = state.conn.lock().map_err(|_| "DB mutex poisoned".to_string())?;
    let tx = conn.transaction().map_err(|e| e.to_string())?;
    tx.execute("DELETE FROM shop_state", []).map_err(|e| e.to_string())?;
    tx.execute("DELETE FROM bingo_cards", []).map_err(|e| e.to_string())?;
    tx.commit().map_err(|e| e.to_string())?;
    Ok(true)
}

#[tauri::command]
fn open_tv_window(app: AppHandle) -> Result<(), String> {
    if let Some(win) = app.get_webview_window("tv-display") {
        let _ = win.show();
        let _ = win.set_focus();
        return Ok(());
    }

    WebviewWindowBuilder::new(&app, "tv-display", WebviewUrl::App("index.html?view=tv".into()))
        .title("Troy Bingo - Customer TV Display")
        .inner_size(1280.0, 760.0)
        .min_inner_size(800.0, 600.0)
        .build()
        .map_err(|e| e.to_string())?;

    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .setup(|app| {
            let mut db_path = app
                .path()
                .app_data_dir()
                .map_err(|e| format!("Failed resolving app data dir: {}", e))?;
            db_path.push("troy_bingo_offline.sqlite");
            let conn = init_database(db_path)?;
            app.manage(DbState {
                conn: Mutex::new(conn),
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            db_get_state,
            db_save_bootstrap,
            db_record_round,
            db_update_round_progress,
            db_redeem_offline_voucher,
            db_mark_synced,
            db_clear_session,
            open_tv_window
        ])
        .run(tauri::generate_context!())
        .expect("error while running troy-bingo-desktop");
}
