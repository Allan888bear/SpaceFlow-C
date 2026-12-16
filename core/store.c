#include "site.h"
#include <ctype.h>
#include <stdio.h>
#include <string.h>
#include <time.h>

/* catalog.json 只在啟動時載入。每個場次有自己的一份座位庫存。 */
static Json *field(Json *obj, const char *key) {
    return json_object_object_get(obj, key);
}

static int run_sql(sqlite3 *db, const char *sql) {
    return sqlite3_exec(db, sql, NULL, NULL, NULL) == SQLITE_OK;
}

static sqlite3_stmt *prepare(sqlite3 *db, const char *sql) {
    sqlite3_stmt *stmt = NULL;
    if (sqlite3_prepare_v2(db, sql, -1, &stmt, NULL) != SQLITE_OK) return NULL;
    return stmt;
}

static int finish_write(sqlite3_stmt *stmt) {
    int ok = sqlite3_step(stmt) == SQLITE_DONE;
    sqlite3_finalize(stmt);
    return ok;
}

static int is_taken(const char *list, const char *seat) {
    /* 比對完整座號，避免把 A10 當作 A1。 */
    size_t n = strlen(seat);
    while (*list) {
        list += strspn(list, " ");
        size_t len = strcspn(list, " ");
        if (len == n && !strncmp(list, seat, n)) return 1;
        list += len;
    }
    return 0;
}

/* 呼叫者負責整筆交易，確保場次和所有座位一起寫入。 */
static int create_show(sqlite3 *db, const char *title, const char *start,
                       Json *event, int sample_id) {
    Json *hall = field(field(catalog, "venues"), "hall");
    Json *prices = field(event, "prices");
    Json *aisles = field(hall, "aisles");
    Json *cols = field(hall, "x");
    if (!json_object_is_type(prices,json_type_array) || !json_object_is_type(aisles,json_type_array) || !json_object_is_type(cols,json_type_array)) return 0;
    int width = (int)json_object_array_length(cols);
    int rows = (int)json_object_array_length(prices);
    if (width < 1 || width > 99 || rows < 1 || rows > 26) return 0;

    sqlite3_stmt *show = prepare(db,
        "INSERT INTO sessions(venue,title,start,max_user,ttl) VALUES('hall',?,?,?,?)");
    if (!show) return 0;
    sqlite3_bind_text(show, 1, title, -1, SQLITE_TRANSIENT);
    sqlite3_bind_text(show, 2, start, -1, SQLITE_TRANSIENT);
    sqlite3_bind_int(show, 3, json_object_get_int(field(hall, "max")));
    sqlite3_bind_int(show, 4, ttl);
    if (!finish_write(show)) return 0;
    int sid = (int)sqlite3_last_insert_rowid(db);

    sqlite3_stmt *seat = prepare(db,
        "INSERT INTO inventory(sid,seat,segment,pos,ord,price,owner,token) "
        "VALUES(?1,?2,?3,?4,?5,?6,?7,CASE WHEN ?7>0 THEN lower(hex(randomblob(16))) END)");
    if (!seat) return 0;
    for (int row = 0; row < rows; row++) {
        int price = json_object_get_int(json_object_array_get_idx(prices, row));
        for (int col = 1; col <= width; col++) {
            /* 每遇到一條走道就換區段，連座不能跨區。 */
            int section = 0;
            for (size_t k = 0; k < json_object_array_length(aisles); k++) {
                if (col > json_object_get_int(json_object_array_get_idx(aisles, k))) section++;
            }
            char id[16], segment[16];
            snprintf(id, sizeof id, "%c%d", 'A'+row, col);
            snprintf(segment, sizeof segment, "%c%d", 'A'+row, section);
            int owner = sample_id && is_taken(str_field(event, "taken"), id) ? sample_id : 0;
            sqlite3_reset(seat);
            sqlite3_bind_int(seat, 1, sid);
            sqlite3_bind_text(seat, 2, id, -1, SQLITE_TRANSIENT);
            sqlite3_bind_text(seat, 3, segment, -1, SQLITE_TRANSIENT);
            sqlite3_bind_int(seat, 4, col);
            sqlite3_bind_int(seat, 5, row*100 + col);
            sqlite3_bind_int(seat, 6, price);
            sqlite3_bind_int(seat, 7, owner);
            if (sqlite3_step(seat) != SQLITE_DONE) {
                sqlite3_finalize(seat);
                return 0;
            }
        }
    }
    sqlite3_finalize(seat);
    return sid;
}

int init_store(sqlite3 *db) {
    if (!run_sql(db,
        "PRAGMA journal_mode=WAL;"
        "CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY, login TEXT UNIQUE,"
        " name TEXT, role TEXT, salt TEXT, digest BLOB);"
        "CREATE TABLE IF NOT EXISTS auth(key TEXT PRIMARY KEY, uid INT, expires INT);"
        "CREATE TABLE IF NOT EXISTS sessions(sid INTEGER PRIMARY KEY, venue TEXT, title TEXT,"
        " start TEXT, max_user INT, ttl INT, opened INT DEFAULT 1);"
        "CREATE TABLE IF NOT EXISTS inventory(sid INT,seat TEXT,segment TEXT,pos INT,ord INT,"
        " price INT,owner INT DEFAULT 0,token TEXT,expiry INT DEFAULT 0,"
        " PRIMARY KEY(sid,seat), UNIQUE(sid,segment,pos));"
        "CREATE INDEX IF NOT EXISTS user_inventory ON inventory(owner,sid);"
        "DELETE FROM auth WHERE expires<=CAST(strftime('%s','now') AS INTEGER);"
        "BEGIN IMMEDIATE;")) return 0;

    /* 只在空資料庫建立範例場次，重新啟動時保留原訂單。 */
    if (!run_sql(db, "INSERT INTO users(login,name,role) SELECT 'sample','Sample booking','sample' "
                     "WHERE NOT EXISTS(SELECT 1 FROM sessions)")) goto error;
    if (sqlite3_changes(db)) {
        int sample = (int)sqlite3_last_insert_rowid(db);
        Json *events = field(catalog, "events");
        if (!json_object_is_type(events,json_type_array) || !json_object_array_length(events)) goto error;
        for (size_t i = 0; i < json_object_array_length(events); i++) {
            Json *e = json_object_array_get_idx(events, i);
            if (!create_show(db, str_field(e, "title"), str_field(e, "time"), e, sample)) goto error;
        }
    }
    if (run_sql(db, "COMMIT")) return 1;
error:
    run_sql(db, "ROLLBACK");
    return 0;
}

/* 只接受日期選擇器送出的 YYYY-MM-DDTHH:MM，並檢查閏年。 */
static int valid_start(const char *s) {
    int year, month, day, hour, minute;
    if (strlen(s) != 16 || sscanf(s,"%4d-%2d-%2dT%2d:%2d",
        &year,&month,&day,&hour,&minute) != 5) return 0;
    int days[] = {0,31,28,31,30,31,30,31,31,30,31,30,31};
    if (year%400 == 0 || (year%4 == 0 && year%100 != 0)) days[2]++;
    char canonical[32];
    snprintf(canonical, sizeof canonical, "%04d-%02d-%02dT%02d:%02d",year,month,day,hour,minute);
    return !strcmp(s, canonical) && year>0 && month>=1 && month<=12 &&
           day>=1 && day<=days[month] && hour>=0 && hour<24 && minute>=0 && minute<60;
}

Json *manage(sqlite3 *db, Json *body, int *status) {
    int sid;
    const char *action = str_field(body, "action");
    if (field(body,"venue") && strcmp(str_field(body,"venue"),"hall"))
        return failure(status,403,"This venue is unavailable.");
    if (!strcmp(action,"toggle")) {
        Json *opened = field(body,"opened");
        sid = json_object_get_int(field(body,"sid"));
        if (!json_object_is_type(opened, json_type_boolean))
            return failure(status,400,"Choose whether bookings are open.");
        sqlite3_stmt *s = prepare(db,"UPDATE sessions SET opened=? WHERE sid=? AND venue='hall'");
        if (!s) goto error;
        sqlite3_bind_int(s,1,json_object_get_boolean(opened));
        sqlite3_bind_int(s,2,sid);
        if (!finish_write(s)) goto error;
        if (!sqlite3_changes(db)) return failure(status,403,"Show unavailable.");
    } else if (!strcmp(action,"create")) {
        const char *start = str_field(body,"start");
        const char *title = str_field(body,"title");
        while (isspace((unsigned char)*title)) title++;
        if (!*title) return failure(status,400,"Enter a show title.");
        int count = 0;
        for (const unsigned char *p=(const unsigned char *)title; *p; p++)
            if ((*p & 0xc0) != 0x80) count++;
        if (count > 36) return failure(status,400,"Enter a title between 1 and 36 characters.");
        if (!valid_start(start)) return failure(status,400,"Enter a valid date and time.");

        if (!run_sql(db,"BEGIN IMMEDIATE")) goto error;
        sqlite3_stmt *s = prepare(db,"SELECT 1 FROM sessions WHERE venue='hall' AND start=?");
        if (!s) goto error;
        sqlite3_bind_text(s,1,start,-1,SQLITE_TRANSIENT);
        int rc = sqlite3_step(s);
        sqlite3_finalize(s);
        if (rc == SQLITE_ROW) {
            run_sql(db,"ROLLBACK");
            return failure(status,400,"Another show is scheduled at this time.");
        }
        if (rc != SQLITE_DONE) goto error;
        Json *model = json_object_array_get_idx(field(catalog,"events"),0);
        sid = create_show(db,title,start,model,0);
        if (!sid || !run_sql(db,"COMMIT")) goto error;
    } else return failure(status,403,"Unsupported admin action.");
    Json *out = json_object_new_object();
    json_object_object_add(out,"sid",json_object_new_int(sid));
    return out;
error:
    run_sql(db,"ROLLBACK");
    return failure(status,503,"Cannot update the show.");
}

/* 將查詢的欄位名稱直接用作 JSON 欄位，SQL 只選可公開的資料。 */
static Json *read_row(sqlite3_stmt *stmt) {
    Json *obj = json_object_new_object();
    for (int i = 0; i < sqlite3_column_count(stmt); i++) {
        Json *value = NULL;
        if (sqlite3_column_type(stmt,i) == SQLITE_INTEGER)
            value = json_object_new_int64(sqlite3_column_int64(stmt,i));
        else if (sqlite3_column_type(stmt,i) == SQLITE_TEXT)
            value = json_object_new_string((const char *)sqlite3_column_text(stmt,i));
        json_object_object_add(obj,sqlite3_column_name(stmt,i),value);
    }
    return obj;
}

/* 同組連座共用一個 token，合併成一筆訂單。 */
static int read_orders(sqlite3 *db, Json *orders, int uid, time_t now) {
    sqlite3_stmt *s = prepare(db,
        "SELECT token,i.sid,expiry,seat,price FROM inventory i JOIN sessions s ON i.sid=s.sid "
        "WHERE s.venue='hall' AND owner=? AND (expiry=0 OR expiry>?) ORDER BY i.sid,ord");
    if (!s) return 0;
    sqlite3_bind_int(s,1,uid);
    sqlite3_bind_int64(s,2,now);
    Json *order = NULL;
    int total = 0;
    int rc;
    while ((rc=sqlite3_step(s)) == SQLITE_ROW) {
        const char *token = (const char *)sqlite3_column_text(s,0);
        if (!token) break;
        if (!order || strcmp(token,str_field(order,"token"))) {
            total = 0;
            order = json_object_new_object();
            json_object_object_add(order,"token",json_object_new_string(token));
            json_object_object_add(order,"sid",json_object_new_int(sqlite3_column_int(s,1)));
            json_object_object_add(order,"expiry",json_object_new_int64(sqlite3_column_int64(s,2)));
            json_object_object_add(order,"seats",json_object_new_array());
            json_object_array_add(orders,order);
        }
        total += sqlite3_column_int(s,4);
        json_object_object_add(order,"price",json_object_new_int(total));
        const char *seat = (const char *)sqlite3_column_text(s,3);
        json_object_array_add(field(order,"seats"),json_object_new_string(seat));
    }
    sqlite3_finalize(s);
    return rc == SQLITE_DONE;
}

/* 一次讀取同一個時間點的座位和訂單，避免更新時兩邊數字不同。 */
Json *show_state(sqlite3 *db, int uid, int admin, int sid, int *status) {
    const char *public_events =
        "SELECT sid,venue,title,start,opened,ttl FROM sessions WHERE venue='hall' ORDER BY start,sid";
    const char *admin_events =
        "SELECT s.sid,title,start,opened,count(*) AS total,"
        "sum(owner!=0 AND expiry=0) AS booked,sum(owner!=0 AND expiry>?) AS held "
        "FROM sessions s JOIN inventory i ON s.sid=i.sid "
        "WHERE s.venue='hall' GROUP BY s.sid ORDER BY start,s.sid";
    const char *public_seats =
        "SELECT seat AS id,price,segment,(owner=?3 AND (expiry=0 OR expiry>?2)) AS mine,"
        "CASE WHEN owner!=0 AND expiry=0 THEN 'booked' WHEN expiry>?2 THEN 'held' "
        "ELSE 'free' END AS status FROM inventory WHERE sid=?1 ORDER BY ord";
    const char *admin_seats =
        "SELECT seat AS id,price,name,login,"
        "CASE WHEN owner!=0 AND expiry=0 THEN 'booked' WHEN expiry>?2 THEN 'held' "
        "ELSE 'free' END AS status FROM inventory i "
        "LEFT JOIN users u ON u.id=i.owner AND i.expiry=0 WHERE sid=?1 ORDER BY ord";

    Json *out = json_object_new_object();
    Json *events = json_object_new_array();
    Json *seats = json_object_new_array();
    json_object_object_add(out,"events",events);
    json_object_object_add(out,"seats",seats);
    sqlite3_stmt *s = NULL;
    if (!run_sql(db,"BEGIN")) goto error;
    time_t now = time(NULL);
    s = prepare(db,"SELECT name,role,login FROM users WHERE id=?");
    if (!s) goto error;
    sqlite3_bind_int(s,1,uid);
    if (sqlite3_step(s) != SQLITE_ROW) goto error;
    json_object_object_add(out,"user",read_row(s));
    sqlite3_finalize(s);

    s = prepare(db,admin ? admin_events : public_events);
    if (!s) goto error;
    if (admin) sqlite3_bind_int64(s,1,now);
    int found = 0, rc;
    while ((rc=sqlite3_step(s)) == SQLITE_ROW) {
        int id = sqlite3_column_int(s,0);
        if (!sid && admin) sid = id;
        if (sid == id) found = 1;
        json_object_array_add(events,read_row(s));
    }
    if (rc != SQLITE_DONE) goto error;
    sqlite3_finalize(s);
    if (!found) {
        run_sql(db,"ROLLBACK");
        json_object_put(out);
        return failure(status,admin ? 403 : 404,"Show not found.");
    }
    json_object_object_add(out,"sid",json_object_new_int(sid));

    s = prepare(db,admin ? admin_seats : public_seats);
    if (!s) goto error;
    sqlite3_bind_int(s,1,sid);
    sqlite3_bind_int64(s,2,now);
    if (!admin) sqlite3_bind_int(s,3,uid);
    while ((rc=sqlite3_step(s)) == SQLITE_ROW) {
        Json *seat = read_row(s);
        if (!admin) {
            int mine = sqlite3_column_int(s,3);
            json_object_object_add(seat,"mine",json_object_new_boolean(mine));
        } else if (strcmp(str_field(seat,"status"),"booked")) {
            json_object_object_del(seat,"name");
            json_object_object_del(seat,"login");
        }
        json_object_array_add(seats,seat);
    }
    if (rc != SQLITE_DONE) goto error;
    sqlite3_finalize(s);
    s = NULL;
    if (!admin) {
        Json *orders = json_object_new_array();
        json_object_object_add(out,"orders",orders);
        json_object_object_add(out,"now",json_object_new_int64(now));
        if (!read_orders(db,orders,uid,now)) goto error;
    }
    if (!run_sql(db,"COMMIT")) goto error;

    /* 每個工作執行緒使用獨立副本，避免更改共用物件的引用計數。 */
    Json *venues = field(catalog,"venues");
    Json *copy = NULL;
    if (json_object_deep_copy(admin ? field(venues,"hall") : venues,&copy,NULL)) goto error;
    json_object_object_add(out,admin ? "venue" : "venues",copy);
    return out;
error:
    sqlite3_finalize(s);
    run_sql(db,"ROLLBACK");
    json_object_put(out);
    return failure(status,503,"Cannot load the seating plan.");
}
