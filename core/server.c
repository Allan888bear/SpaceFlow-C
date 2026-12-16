/* B 組員：從 main 往下追蹤一條連線。每條連線只處理一筆命令。 */
#include "booking.h"
#include <arpa/inet.h>
#include <errno.h>
#include <pthread.h>
#include <signal.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/socket.h>
#include <sys/time.h>
#include <unistd.h>

enum { WORKERS = 8 };
static int listener;
static const char *database, *secret;

/* 回覆有兩種格式：單一狀態，或狀態加一個值（保留碼或替代座位）。 */
static void respond(int fd, sqlite3 *db, const Request *q) {
    Reply result;
    const char *success;

    int find_only = strcmp(q->action, "FIND") == 0;
    if (find_only || strcmp(q->action, "HOLD") == 0) {
        if (q->count < 1 || q->count > 2 || q->budget < 0) {
            dprintf(fd, "INVALID\n");
            return;
        }
        if (find_only) {
            result = suggest(db, q);
            success = "FOUND";
        } else {
            result = reserve(db, q);
            success = "HELD";
            if (result.code == BUSY_SEAT) {
                result = suggest(db, q);  // 只建議，不替使用者下訂
                success = "ALTERNATIVE";
            }
        }
    } else if (strcmp(q->action, "CONFIRM") == 0) {
        result = confirm(db, q);
        success = "CONFIRMED";
    } else if (strcmp(q->action, "CANCEL") == 0) {
        result = cancel(db, q);
        success = "CANCELLED";
    } else {
        dprintf(fd, "INVALID\n");
        return;
    }

    switch (result.code) {
        case OK:
            if (result.value[0]) dprintf(fd, "%s %s\n", success, result.value);
            else dprintf(fd, "%s\n", success);
            break;
        case STALE:  dprintf(fd, "STALE\n"); break;
        case CLOSED: dprintf(fd, "CLOSED\n"); break;
        case LIMIT:  dprintf(fd, "LIMIT\n"); break;
        case NONE:   dprintf(fd, "NONE\n"); break;
        default:
            fprintf(stderr, "%s\n", sqlite3_errmsg(db));
            dprintf(fd, "ERROR\n");
    }
}

static int read_request(FILE *input, Request *q) {
    char line[200], key[33], extra;
    if (!fgets(line, sizeof(line), input)) return 0;
    if (!strchr(line, '\n')) return 0;

    // 例：金鑰 HOLD 1 201 A2 1 4000。若讀到第八欄，代表多了資料。
    int fields = sscanf(line, "%32s %11s %9d %9d %39s %9d %9d %c",
                        key, q->action, &q->session, &q->user,
                        q->key, &q->count, &q->budget, &extra);
    if (fields != 7 || strcmp(key, secret) != 0) return 0;
    return q->session > 0 && q->user > 0;
}

static void *serve(void *unused) {
    (void)unused;
    // 每個執行緒有自己的連線，大家共用同一個 SQLite 檔案。
    sqlite3 *db = NULL;
    if (sqlite3_open_v2(database, &db, SQLITE_OPEN_READWRITE, NULL) != SQLITE_OK)
        exit(2);
    sqlite3_busy_timeout(db, 5000);

    for (;;) {
        int fd = accept(listener, NULL, NULL);
        if (fd < 0) {
            if (errno == EINTR) continue;
            perror("accept");
            exit(2);
        }
        struct timeval timeout = {5, 0};
        setsockopt(fd, SOL_SOCKET, SO_RCVTIMEO, &timeout, sizeof(timeout));
        FILE *input = fdopen(fd, "r");
        if (!input) {
            close(fd);
            continue;
        }
        Request request = {0};
        if (read_request(input, &request)) respond(fd, db, &request);
        else dprintf(fd, "INVALID\n");
        fclose(input);  // 同時關閉 fd
    }
    return NULL;
}

static int open_listener(void) {
    struct sockaddr_in addr = {0};
    addr.sin_family = AF_INET;
    addr.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
    addr.sin_port = 0;  // 由作業系統選一個空閒埠
    socklen_t len = sizeof(addr);

    listener = socket(AF_INET, SOCK_STREAM, 0);
    if (listener < 0) return -1;
    if (bind(listener, (struct sockaddr *)&addr, len) < 0) return -1;
    if (listen(listener, 128) < 0) return -1;
    if (getsockname(listener, (struct sockaddr *)&addr, &len) < 0) return -1;
    return ntohs(addr.sin_port);
}

int main(int argc, char **argv) {
    if (argc != 2) return 2;
    database = argv[1];
    secret = getenv("SPACEFLOW_CORE_KEY");
    if (!secret || strlen(secret) != 32) return 2;

    signal(SIGINT, SIG_IGN);  // Ctrl+C 交給 C 父行程，統一由它發送 SIGTERM
    signal(SIGPIPE, SIG_IGN); // 用戶端提前斷線時，不結束整個服務
    int port = open_listener();
    if (port < 0) {
        perror("open_listener");
        return 2;
    }
    pthread_t pool[WORKERS];
    for (int i = 0; i < WORKERS; i++) {
        if (pthread_create(&pool[i], NULL, serve, NULL) != 0) return 2;
    }
    printf("%d\n", port);  // main.c 從管線讀取這一行
    fflush(stdout);
    pthread_join(pool[0], NULL); // 主執行緒等待，直到父行程送來 SIGTERM
    return 0;
}
