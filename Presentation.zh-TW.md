# 四人上台導讀｜誰能訂到 A2？

[English](Presentation.md) · [繁體中文說明](README.zh-TW.md)

先編譯 `make`。若希望網頁每次重回範例狀態，用 `SPACEFLOW_DATA="$(mktemp -d)" ./spaceflow` 啟動。開前台及後台，選同一場 ORBIT Interstellar。後台帳號是 organizer，密碼是 Show-2027。另開一個終端機，準備執行 `make demo` 和 `make test`。

## A — 行程控制與訊號

影片 00:10、02:28。打開 [core/main.c](core/main.c)，從 start_child 讀到 main。對照老師的 [Process and Signal](https://sites.google.com/mail.ntut.edu.tw/sysprogram/courses/process-and-signal?authuser=0) 講義第 13–18、20–23 頁。

「我們用 C 建立兩個行程。父行程 spaceflow 接收瀏覽器請求。fork 回傳零的那一支會呼叫 execl，變成 seat-server。子行程用 dup2 把標準輸出接到管線，寫回系統分配的 TCP 埠號。父行程知道埠號之後，才開始服務網站。」

在第二個終端機看 PID 和 PPID。用下面的指令找出兩個行程，指出 seat-server 的 PPID 就是 spaceflow 的 PID。

```bash
ps -C spaceflow,seat-server -o pid,ppid,nlwp,stat,comm
```

「按 Ctrl+C 會送出 SIGINT。父行程的 sigwait 收到訊號後停止網站，再用 kill 送出 SIGTERM，最後 waitpid 回收子行程。若讓已結束的子行程一直等著被回收，就會形成殭屍行程。」請等其他組員展示完才按 Ctrl+C。

## B — 從按鈕到 Socket

影片 00:45、01:00。依序看 [web/app.js](web/app.js) 的 reserve、[core/api.c](core/api.c) 的 book 與 command、[core/server.c](core/server.c) 的 serve 與 respond。

「瀏覽器按 Hold seat 後送 HTTP。C 父行程驗證登入，轉成一行 TCP 指令。舉例來說，HOLD 1 201 A2 1 4000 代表場次 1、使用者 201、A2、一張、單張預算四千。實際訊息前面還有服務金鑰。八個工作執行緒共用監聽端，每個執行緒用 accept 接下一條連線。」

現場執行 `make demo`。說明 Alice 取得 HELD，Ben 只收到 ALTERNATIVE A1。Alice 取消後，Ben 再次送出請求才取得 A2。這個示範依固定順序執行。

## C — 多人搶票與連座

影片 01:13。看 [core/demo.c](core/demo.c) 的 run_round 和 [core/booking.c](core/booking.c) 的 reserve、hold_seats。

「我們用 pthread_barrier_wait 讓 32 個用戶端一起送出請求。伺服器收到後，BEGIN IMMEDIATE 先取得寫入權，再檢查限額和空位。當兩張連座只成功更新一席，sqlite3_changes 會和要求的張數不同，整筆就會 ROLLBACK。」

現場執行 `make test`。每輪檢查一人拿到 A2、其餘 31 人收到替代建議。保留期限是座位資料裡的 expiry，交易寫完當下就已經結束，不會鎖住資料庫 90 秒。

## D — 英文前台與後台

影片 00:23–00:45、01:27–02:28。看 [web/seats.js](web/seats.js) 的 groups、[web/admin.js](web/admin.js) 的 refresh 和 toggleConcert，以及 [core/store.c](core/store.c) 的 show_state 和 manage。

1. 點 A2 讓 3D 視角改變，再按加號選兩張、點 A1，確認顯示 A1, A2。此時只在預覽。
2. 按 Hold seats。後台 Held 變成 2。回前台按 Confirm booking，後台 Booked 增加 2，Available 維持不變。
3. 從 My bookings 取消，原本兩個座位一起釋出。後台按 Pause bookings，前台更新後無法新增保留。結束前恢復 Open bookings。
4. 後台每 1.5 秒讀取一次狀態。畫面可能比實際庫存慢，所以訂位結果要以伺服器交易為準。

## 課程與延伸工具

Socket 與多執行緒可對照老師的 [Socket](https://sites.google.com/mail.ntut.edu.tw/sysprogram/courses/socket-1) 及 [Thread](https://sites.google.com/mail.ntut.edu.tw/sysprogram/courses/thread) 單元。HTTP 函式庫、SQLite、Three.js 和推薦演算法是專題的延伸功能。
