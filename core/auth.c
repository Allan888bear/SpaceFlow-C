#include "site.h"
#include <ctype.h>
#include <openssl/crypto.h>
#include <openssl/evp.h>
#include <openssl/rand.h>
#include <openssl/sha.h>
#include <stdio.h>
#include <string.h>
#include <time.h>

/* 密碼只保存加鹽後的雜湊值。salt 與登入憑證都以小寫十六進位表示。 */
static void hex_string(const unsigned char *bytes, int count, char *out) {
    const char digits[] = "0123456789abcdef";
    for (int i = 0; i < count; i++) {
        out[2*i] = digits[bytes[i] >> 4];
        out[2*i+1] = digits[bytes[i] & 15];
    }
    out[2*count] = '\0';
}

static int password_hash(const char *password, const char *hex, unsigned char digest[32]) {
    unsigned char salt[16];
    if (!hex || strlen(hex) != 32 || strspn(hex, "0123456789abcdef") != 32) return 0;
    for (int i = 0; i < 16; i++)
        if (sscanf(hex + 2*i, "%2hhx", &salt[i]) != 1) return 0;
    return PKCS5_PBKDF2_HMAC(password, -1, salt, 16, 300000, EVP_sha256(), 32, digest);
}

/* 訪客沒有帳號和密碼。新增成功回傳使用者編號，重複帳號回傳 -1。 */
static int add_user(sqlite3 *db, const char *login, const char *name,
                    const char *role, const char *password) {
    unsigned char random_bytes[16], digest[32];
    char salt[33];
    if (RAND_bytes(random_bytes, 16) != 1) return 0;
    hex_string(random_bytes, 16, salt);
    if (password && !password_hash(password, salt, digest)) return 0;

    sqlite3_stmt *stmt;
    const char *sql = "INSERT INTO users(login,name,role,salt,digest) VALUES(?,?,?,?,?)";
    if (sqlite3_prepare_v2(db, sql, -1, &stmt, NULL) != SQLITE_OK) return 0;
    sqlite3_bind_text(stmt, 1, login, -1, SQLITE_STATIC);
    sqlite3_bind_text(stmt, 2, name, -1, SQLITE_STATIC);
    sqlite3_bind_text(stmt, 3, role, -1, SQLITE_STATIC);
    sqlite3_bind_text(stmt, 4, salt, -1, SQLITE_STATIC);
    if (password) sqlite3_bind_blob(stmt, 5, digest, 32, SQLITE_STATIC);
    int rc = sqlite3_step(stmt);
    int duplicate = sqlite3_extended_errcode(db) == SQLITE_CONSTRAINT_UNIQUE;
    sqlite3_finalize(stmt);
    if (duplicate) return -1;
    return rc == SQLITE_DONE ? (int)sqlite3_last_insert_rowid(db) : 0;
}

int seed_organizer(sqlite3 *db) {
    sqlite3_stmt *stmt;
    const char *sql = "SELECT 1 FROM users WHERE role='organizer' LIMIT 1";
    if (sqlite3_prepare_v2(db, sql, -1, &stmt, NULL) != SQLITE_OK) return 0;
    int rc = sqlite3_step(stmt);
    sqlite3_finalize(stmt);
    if (rc == SQLITE_ROW) return 1;
    if (rc != SQLITE_DONE) return 0;

    char login[33] = "organizer";
    for (int n = 1; n <= 100; n++) {
        int uid = add_user(db, login, "Lumen Events", "organizer", "Show-2027");
        if (uid > 0) return 1;
        if (uid == 0) return 0;
        snprintf(login, sizeof(login), "organizer.admin%d", n);
    }
    return 0;
}

/* 先核對密碼，再確認這個帳號能否使用指定入口。 */
static int verify_user(sqlite3 *db, const char *login, const char *password, int admin) {
    sqlite3_stmt *stmt;
    const char *sql = "SELECT id,role,salt,digest FROM users WHERE login=? "
                      "AND role IN ('member','organizer')";
    if (sqlite3_prepare_v2(db, sql, -1, &stmt, NULL) != SQLITE_OK) return 0;
    sqlite3_bind_text(stmt, 1, login, -1, SQLITE_STATIC);
    int uid = 0;
    if (sqlite3_step(stmt) == SQLITE_ROW) {
        const char *role = (const char *)sqlite3_column_text(stmt, 1);
        const char *salt = (const char *)sqlite3_column_text(stmt, 2);
        const void *saved = sqlite3_column_blob(stmt, 3);
        unsigned char digest[32];
        if (saved && sqlite3_column_bytes(stmt, 3) == 32 &&
            password_hash(password, salt, digest) && CRYPTO_memcmp(saved, digest, 32) == 0) {
            int organizer = strcmp(role, "organizer") == 0;
            uid = organizer == !!admin ? sqlite3_column_int(stmt, 0) : -1;
        }
    }
    sqlite3_finalize(stmt);
    return uid;
}

/* 前後台的登入憑證分開。資料庫只保存雜湊值，瀏覽器保存原始憑證。 */
static int session_key(const char *token, int admin, char key[65]) {
    if (!token || strlen(token) != 64) return 0;
    char input[71];
    unsigned char hash[32];
    snprintf(input, sizeof(input), "%s%s", admin ? "staff:" : "", token);
    if (!SHA256((const unsigned char *)input, strlen(input), hash)) return 0;
    hex_string(hash, 32, key);
    return 1;
}

int current_user(sqlite3 *db, const char *token, int admin) {
    char key[65];
    if (!session_key(token, admin, key)) return 0;
    const char *sql = "SELECT u.id FROM auth a JOIN users u ON a.uid=u.id "
                      "WHERE a.key=? AND a.expires>? AND "
                      "((?3=1 AND role='organizer') OR (?3=0 AND role IN ('guest','member')))";
    sqlite3_stmt *stmt;
    if (sqlite3_prepare_v2(db, sql, -1, &stmt, NULL) != SQLITE_OK) return 0;
    sqlite3_bind_text(stmt, 1, key, -1, SQLITE_STATIC);
    sqlite3_bind_int64(stmt, 2, time(NULL));
    sqlite3_bind_int(stmt, 3, !!admin);
    int uid = sqlite3_step(stmt) == SQLITE_ROW ? sqlite3_column_int(stmt, 0) : 0;
    sqlite3_finalize(stmt);
    return uid;
}

static int issue_token(sqlite3 *db, int uid, int admin, char token[65]) {
    unsigned char bytes[32];
    char key[65];
    if (RAND_bytes(bytes, 32) != 1) return 0;
    hex_string(bytes, 32, token);
    if (!session_key(token, admin, key)) return 0;
    sqlite3_stmt *stmt;
    const char *sql = "INSERT INTO auth(key,uid,expires) VALUES(?,?,?)";
    if (sqlite3_prepare_v2(db, sql, -1, &stmt, NULL) != SQLITE_OK) return 0;
    sqlite3_bind_text(stmt, 1, key, -1, SQLITE_STATIC);
    sqlite3_bind_int(stmt, 2, uid);
    sqlite3_bind_int64(stmt, 3, time(NULL) + 7 * 86400);
    int ok = sqlite3_step(stmt) == SQLITE_DONE;
    sqlite3_finalize(stmt);
    return ok;
}

/* UTF-8 的一個字可能有多個位元組。只計算每個字的首位元組。 */
static int characters(const char *text) {
    int n = 0;
    for (; *text; text++) if ((*text & 0xc0) != 0x80) n++;
    return n;
}

static int trimmed(const char *src, char *dst, size_t size) {
    while (isspace((unsigned char)*src)) src++;
    size_t n = strlen(src);
    while (n && isspace((unsigned char)src[n-1])) n--;
    if (!n || n >= size) return 0;
    memcpy(dst, src, n);
    dst[n] = '\0';
    return 1;
}

Json *authenticate(sqlite3 *db, Json *body, const char *token, int admin, int *status) {
    const char *action = str_field(body, "action");
    const char *busy = "Account service unavailable. Please try again.";
    if (!strcmp(action, "logout")) {
        char key[65];
        sqlite3_stmt *stmt;
        if (!session_key(token, admin, key)) return json_object_new_object();
        if (sqlite3_prepare_v2(db, "DELETE FROM auth WHERE key=?", -1, &stmt, NULL) != SQLITE_OK)
            return failure(status, 503, busy);
        sqlite3_bind_text(stmt, 1, key, -1, SQLITE_STATIC);
        int ok = sqlite3_step(stmt) == SQLITE_DONE;
        sqlite3_finalize(stmt);
        if (!ok) return failure(status, 503, busy);
        return json_object_new_object();
    }
    if (admin && strcmp(action, "login"))
        return failure(status, 403, "Only organizers can sign in here.");

    int uid;
    if (!strcmp(action, "guest")) {
        uid = add_user(db, NULL, "Guest", "guest", NULL);
    } else {
        char login[33];
        const char *password = str_field(body, "password");
        if (!trimmed(str_field(body, "login"), login, sizeof(login)) || strlen(login) < 3 ||
            strspn(login, "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_.-") != strlen(login) ||
            characters(password) < 8 || characters(password) > 128)
            return failure(status, 400, "Use a 3–32 character username and an 8–128 character password.");
        for (int i = 0; login[i]; i++) login[i] = (char)tolower((unsigned char)login[i]);

        if (!strcmp(action, "register")) {
            char name[81];
            if (!trimmed(str_field(body, "name"), name, sizeof(name)) || characters(name) > 20)
                return failure(status, 400, "Enter a name between 1 and 20 characters.");
            uid = add_user(db, login, name, "member", password);
            if (uid == -1) return failure(status, 400, "That username is taken.");
        } else if (!strcmp(action, "login")) {
            uid = verify_user(db, login, password, admin);
            if (uid == 0) return failure(status, 400, "Incorrect username or password.");
            if (uid == -1) return failure(status, 403, admin ? "Use the booking site to sign in with this account."
                                                            : "Use the admin portal to sign in with this account.");
        } else {
            return failure(status, 400, "Unsupported action.");
        }
    }

    char fresh[65];
    if (uid <= 0 || !issue_token(db, uid, admin, fresh)) return failure(status, 503, busy);
    Json *reply = json_object_new_object();
    json_object_object_add(reply, "token", json_object_new_string(fresh));
    return reply;
}
