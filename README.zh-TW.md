# SpaceFlow 2.0 · Ubuntu C 版

[English](README.md) · [繁體中文講稿](Presentation.zh-TW.md)

英文演唱會選位網站。主要程式是 [main.c](core/main.c)，網頁服務與訂位服務都是 C 執行檔。課堂報告請看 [四人上台導讀](Presentation.zh-TW.md)。

## Ubuntu 24.04 快速啟動

解壓縮後，在放有 Makefile 的資料夾開啟終端機。第一次安裝編譯工具、C 函式庫和測試工具。

```bash
sudo apt update
sudo apt install build-essential libmicrohttpd-dev libjson-c-dev libsqlite3-dev libssl-dev curl jq
make
make demo
make test
make run
```

之後只要在專案目錄執行 `make run`。用同一台 Ubuntu 的瀏覽器開啟下列頁面。展示完按 Ctrl+C。若在虛擬機裡執行，優先使用虛擬機內的瀏覽器，或將主機的連接埠轉送至虛擬機的 127.0.0.1 同一埠號。

| 頁面 | 登入方式 |
|---|---|
| [Concert seating](http://127.0.0.1:8787/) | 訪客可直接選位，也能註冊會員 |
| [Organizer dashboard](http://127.0.0.1:8787/admin) | 展示帳號 `organizer`，密碼 `Show-2027` |

本機限定。僅使用示範身分，不處理付款或出票。預設埠被占用時，執行 `SPACEFLOW_PORT=8890 ./spaceflow`，再開終端機印出的網址。網站與測試都不需要 Python。一般展示不需 Node.js 或 npm。

## 檔案與執行流程

```text
Browser  →  HTTP  →  spaceflow  →  TCP  →  seat-server  →  libbooking.so
                        │                                       │
                        └────────────── SQLite ─────────────────┘
```

- [main.c](core/main.c) 用 pipe、fork、dup2、execl 啟動子行程。主執行緒透過 sigwait 等待訊號，結束時送 SIGTERM 並用 waitpid 回收子行程。Linux 的 PR_SET_PDEATHSIG 處理父行程意外結束。
- [http.c](core/http.c) 用 libmicrohttpd 提供靜態檔案和 JSON API。[api.c](core/api.c) 做權限分流並把保留、確認、取消轉為 TCP 命令。
- [auth.c](core/auth.c) 用 OpenSSL 處理密碼雜湊和登入憑證。[store.c](core/store.c) 用 json-c 與 SQLite 初始化場次、查詢座位、管理場次。場次與帳號請求直接由父行程存取資料庫。
- [server.c](core/server.c) 的 8 個 pthread 各自接受連線。[booking.c](core/booking.c) 編成共享函式庫，處理連座交易、限額和衝突。SQLite 的交易控制寫入次序。
- web/ 是英文前後台。瀏覽器用 JavaScript、Three.js 顯示座位和 3D 視角，使用 AHP 與 TOPSIS 排序推薦。預先打包的網頁資源可離線使用。

## 資料與測試

- `make demo` 將兩位觀眾先後要求同一席、取消與再保留的結果印在終端機。
- `make test` 先驗證十輪、每輪 32 個 TCP 用戶端同搶 A2，再用 Bash、curl、jq 測 HTTP 權限、跨走道連座、逾時、取消及重啟復原。兩個指令均建立獨立的暫存資料庫。
- 正常啟動會建立 data/bookings.sqlite3。每場 96 席，每人最多兩席，預設保留 90 秒。環境變數 SPACEFLOW_DATA 可切換資料夾，SPACEFLOW_TTL 只影響新建場次。範例場次只在資料庫空白時由 catalog.json 建立。
- `make clean` 只移除兩個執行檔及共享函式庫。壓縮檔不含舊帳號、預約或預先編譯的二進位檔。
- 選用開發工具：修改根目錄 scene.js 後，執行 `npm ci --ignore-scripts && npm run build` 重建 3D 畫面。額外的 `node tests/rank.mjs` 可檢查推薦算法。瀏覽器驗收需要 Chrome 和 Playwright，以 `SPACEFLOW_DATA="$(mktemp -d)" SPACEFLOW_PORT=8876 ./spaceflow` 在另一個終端機啟動新資料庫，再執行 `node tests/browser.cjs`。這項測試會實際建立場次和預約。
