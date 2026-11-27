# Troy Bingo Offline Desktop (Tauri v2 + SQLite)

Offline-capable Shop Cashier & Customer TV Display desktop terminal wired to **Troy Games** (`/api/shop/offline/*`).

## Setup & Commands

```bash
# 1. Install JS dependencies
npm install

# 2. Bundle Shop Bingo voice packs from troy-games
npm run sync:sounds

# 3. Run desktop app in development mode (Vite + Tauri Rust SQLite)
npm run tauri dev

# 4. Build native installer (.dmg / .exe / .AppImage)
npm run tauri build
```

## Architecture
- **Rust SQLite (`src-tauri/src/lib.rs`)**: Stores cached shop credentials, commission rate, all cartela 5x5 grids, cached balance, and local un-synced rounds in `troy_bingo_offline.sqlite`.
- **Laravel Sync API (`../troy-games/app/Http/Controllers/Api/OfflineShopBingoController.php`)**:
  - `GET /api/shop/offline/ping`
  - `POST /api/shop/offline/login`
  - `GET /api/shop/offline/bootstrap`
  - `POST /api/shop/offline/sync` (idempotent by `client_round_uuid` so network retries never double-deduct commission).
- **Customer TV Display**: Opens a native second Tauri window (`index.html?view=tv`) synced live over `BroadcastChannel`.
