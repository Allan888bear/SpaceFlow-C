#pragma once
#include <json-c/json.h>
#include <sqlite3.h>
#include <microhttpd.h>

typedef struct json_object Json;
extern Json *catalog;
extern int ttl;
extern char database[4096];

Json *failure(int *status, int code, const char *message);
const char *str_field(Json *obj, const char *key);
int init_store(sqlite3 *db);
int seed_organizer(sqlite3 *db);
Json *authenticate(sqlite3 *db, Json *body, const char *token, int admin, int *status);
int current_user(sqlite3 *db, const char *token, int admin);
Json *show_state(sqlite3 *db, int uid, int admin, int sid, int *status);
Json *manage(sqlite3 *db, Json *body, int *status);
Json *route(Json *body, const char *token, int admin, int *status);
struct MHD_Daemon *start_http(int port);
int command(const char *action, int sid, int uid, const char *key, int count,
            int budget, char reply[96]);
int demo(int race);
