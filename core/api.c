#include "site.h"
#include <arpa/inet.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/time.h>
#include <unistd.h>

extern int seat_port;

Json *failure(int *status, int code, const char *message) {
    *status = code;
    Json *out = json_object_new_object();
    json_object_object_add(out, "error", json_object_new_string(message));
    return out;
}

const char *str_field(Json *obj, const char *key) {
    Json *value = json_object_object_get(obj, key);
    if (!json_object_is_type(value, json_type_string)) return "";
    const char *s = json_object_get_string(value);
    if (strlen(s) != (size_t)json_object_get_string_len(value)) return "";
    return s;
}

// 每次請求只建立一次連線，收到一行回覆就關閉。
int command(const char *action, int sid, int uid, const char *key, int count,
            int budget, char reply[96]) {
    struct sockaddr_in server = {.sin_family = AF_INET, .sin_port = htons(seat_port),
                                 .sin_addr.s_addr = htonl(INADDR_LOOPBACK)};
    int fd = socket(AF_INET, SOCK_STREAM, 0);
    if (fd < 0) return 0;
    struct timeval timeout = {8, 0};
    setsockopt(fd, SOL_SOCKET, SO_RCVTIMEO, &timeout, sizeof timeout);
    if (connect(fd, (struct sockaddr *)&server, sizeof server) < 0 ||
        dprintf(fd, "%s %s %d %d %s %d %d\n", getenv("SPACEFLOW_CORE_KEY"),
                action, sid, uid, key, count, budget) < 0) {
        close(fd);
        return 0;
    }
    FILE *in = fdopen(fd, "r");
    if (!in) { close(fd); return 0; }
    int ok = fgets(reply, 96, in) && strchr(reply, '\n');
    fclose(in);
    if (!ok) return 0;
    reply[strcspn(reply, "\n")] = 0;
    return strcmp(reply, "ERROR") && strcmp(reply, "INVALID");
}

static int number(Json *body, const char *name, int fallback) {
    Json *v;
    if (!json_object_object_get_ex(body, name, &v)) return fallback;
    if (!json_object_is_type(v, json_type_int)) return -1;
    int64_t n = json_object_get_int64(v);
    return (n >= 0 && n <= 999999999) ? (int)n : -1;
}

static Json *book(Json *body, int uid, int sid, int *status) {
    const char *act = str_field(body, "action");
    const char *key, *verb;
    int count = 0, budget = 0;
    if (!strcmp(act, "hold")) {
        verb = "HOLD";
        key = str_field(body, "seat");
        count = number(body, "count", -1);
        budget = number(body, "budget", -1);
        if (count < 1 || count > 2 || budget < 0 || budget > 99999 ||
            key[0] < 'A' || key[0] > 'Z' || key[1] < '1' || key[1] > '9' ||
            strlen(key) > 3 || strspn(key+1, "0123456789") != strlen(key+1))
            return failure(status, 400, "Invalid seat or ticket quantity.");
    } else if (!strcmp(act, "confirm") || !strcmp(act, "cancel")) {
        verb = !strcmp(act, "confirm") ? "CONFIRM" : "CANCEL";
        key = str_field(body, "token");
        if (strlen(key) != 32 || strspn(key, "0123456789abcdef") != 32)
            return failure(status, 400, "Invalid booking reference.");
    } else return failure(status, 400, "Unsupported action.");

    char reply[96];
    if (!command(verb, sid, uid, key, count, budget, reply))
        return failure(status, 503, "Booking service unavailable.");
    char *value = strchr(reply, ' ');
    if (value) *value++ = 0;
    Json *out = json_object_new_object();
    json_object_object_add(out, "result", json_object_new_string(reply));
    json_object_object_add(out, "value", value ? json_object_new_string(value) : NULL);
    return out;
}

static Json *dispatch(sqlite3 *db, Json *body, const char *token, int admin, int *status) {
    const char *act = str_field(body, "action");
    if (!strcmp(act, "guest") || !strcmp(act, "login") ||
        !strcmp(act, "register") || !strcmp(act, "logout")) {
        if (sqlite3_exec(db, "BEGIN IMMEDIATE", NULL, NULL, NULL) != SQLITE_OK) return NULL;
        Json *out = authenticate(db, body, token, admin, status);
        if (*status == 200 && sqlite3_exec(db, "COMMIT", NULL, NULL, NULL) != SQLITE_OK) {
            json_object_put(out);
            return NULL;
        }
        return out;
    }
    // 身分由伺服器驗證，忽略瀏覽器自行送來的使用者編號。
    int uid = current_user(db, token, admin);
    if (!uid) return failure(status, 401, "Your session expired. Please sign in again.");
    int sid = number(body, "sid", admin ? 0 : 1);
    if (!strcmp(act, "state")) return show_state(db, uid, admin, sid, status);
    if (admin) {
        if (!strcmp(act, "create") || !strcmp(act, "toggle")) return manage(db, body, status);
        return failure(status, 403, "Unavailable in the admin portal.");
    }
    if (!strcmp(act, "create") || !strcmp(act, "toggle"))
        return failure(status, 403, "Sign in to the admin portal.");

    sqlite3_stmt *st = NULL;
    if (sqlite3_prepare_v2(db, "SELECT 1 FROM sessions WHERE sid=? AND venue='hall'",
                           -1, &st, NULL) != SQLITE_OK) return NULL;
    sqlite3_bind_int(st, 1, sid);
    int found = sqlite3_step(st);
    sqlite3_finalize(st);
    if (found != SQLITE_ROW) return failure(status, 404, "Show not found.");
    return book(body, uid, sid, status);
}

Json *route(Json *body, const char *token, int admin, int *status) {
    sqlite3 *db = NULL;
    Json *out = NULL;
    if (sqlite3_open_v2(database, &db, SQLITE_OPEN_READWRITE, NULL) == SQLITE_OK) {
        sqlite3_busy_timeout(db, 6000);
        out = dispatch(db, body, token, admin, status);
    }
    sqlite3_close(db);  // 錯誤時自動回滾尚未提交的交易
    if (!out) return failure(status, 503, "Service temporarily unavailable.");
    return out;
}
