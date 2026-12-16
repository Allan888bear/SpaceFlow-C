#include "site.h"
#include <arpa/inet.h>
#include <fcntl.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/stat.h>
#include <unistd.h>

// libmicrohttpd 負責解析 HTTP。每筆請求各有獨立的 JSON 緩衝區。
typedef struct {
    char text[8192];
    size_t used;
} Body;

static int http_port;

static enum MHD_Result send_response(struct MHD_Connection *c, int code,
                                     const char *type, struct MHD_Response *response) {
    if (!response) return MHD_NO;
    MHD_add_response_header(response, "Content-Type", type);
    MHD_add_response_header(response, "Cache-Control", "no-store");
    MHD_add_response_header(response, "X-Content-Type-Options", "nosniff");
    MHD_add_response_header(response, "Content-Security-Policy",
        "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; "
        "frame-ancestors 'none'; object-src 'none'");
    enum MHD_Result ok = MHD_queue_response(c, code, response);
    MHD_destroy_response(response);
    return ok;
}

static enum MHD_Result json_reply(struct MHD_Connection *c, int code, const char *s) {
    return send_response(c, code, "application/json; charset=utf-8",
        MHD_create_response_from_buffer(strlen(s), (void *)s, MHD_RESPMEM_MUST_COPY));
}

static enum MHD_Result asset(struct MHD_Connection *c, const char *url) {
    const char *name = url+1;
    if (!strcmp(url,"/")) name = "index.html";
    if (!strcmp(url,"/admin") || !strcmp(url,"/admin/")) name = "admin.html";
    const char *ext = strrchr(name, '.');
    if (!ext || *name == '.' || strchr(name,'/') || strlen(name)>100)
        return json_reply(c,404,"{}");
    const char *type = "text/plain";
    if (!strcmp(ext,".html")) type = "text/html; charset=utf-8";
    if (!strcmp(ext,".js")) type = "text/javascript; charset=utf-8";
    if (!strcmp(ext,".css")) type = "text/css; charset=utf-8";
    if (!strcmp(ext,".svg")) type = "image/svg+xml";
    char path[128];
    snprintf(path, sizeof path, "web/%s", name);
    int fd = open(path, O_RDONLY | O_NOFOLLOW);
    if (fd < 0) return json_reply(c,404,"{}");
    struct stat info;
    if (fstat(fd,&info) || !S_ISREG(info.st_mode)) {
        close(fd);
        return json_reply(c,404,"{}");
    }
    struct MHD_Response *response = MHD_create_response_from_fd64(info.st_size,fd);
    if (!response) close(fd);
    return send_response(c,200,type,response);
}

static const char *header(struct MHD_Connection *c, const char *key) {
    const char *value = MHD_lookup_connection_value(c,MHD_HEADER_KIND,key);
    return value ? value : "";
}

static enum MHD_Result handle(void *unused, struct MHD_Connection *c, const char *url,
        const char *method, const char *version, const char *data, size_t *size, void **ctx) {
    (void)unused;
    (void)version;
    char local[40], loop[40], origin[64];
    snprintf(local,sizeof local,"localhost:%d",http_port);
    snprintf(loop,sizeof loop,"127.0.0.1:%d",http_port);
    const char *host = header(c,"Host");
    if ((strcmp(host,local) && strcmp(host,loop)) || url[0] != '/')
        return json_reply(c,403,"{}");
    if (!strcmp(method,"GET")) return asset(c,url);

    int admin = !strcmp(url,"/api/admin");
    snprintf(origin,sizeof origin,"http://%s",host);
    const char *type = header(c,"Content-Type");
    if (strcmp(method,"POST") || (!admin && strcmp(url,"/api")) ||
        strcmp(header(c,"Origin"),origin) || strncasecmp(type,"application/json",16) ||
        (type[16] && type[16]!=';'))
        return json_reply(c,403,"{\"error\":\"Please use the local website.\"}");

    if (!*ctx) {
        *ctx = calloc(1,sizeof(Body));
        return *ctx ? MHD_YES : MHD_NO;
    }
    Body *b = *ctx;
    if (*size) {
        if (*size >= sizeof b->text - b->used) return json_reply(c,413,"{}");
        memcpy(b->text + b->used, data, *size);
        b->used += *size;
        *size = 0;
        return MHD_YES;
    }
    struct json_tokener *parser = json_tokener_new();
    if (!parser) return MHD_NO;
    json_tokener_set_flags(parser, JSON_TOKENER_STRICT | JSON_TOKENER_VALIDATE_UTF8);
    Json *body = json_tokener_parse_ex(parser,b->text,(int)b->used);
    json_tokener_free(parser);
    if (!json_object_is_type(body,json_type_object)) {
        json_object_put(body);
        return json_reply(c,400,"{\"error\":\"Invalid JSON body.\"}");
    }
    int status = 200;
    Json *reply = route(body,header(c,"X-Session"),admin,&status);
    enum MHD_Result ok = json_reply(c,status,json_object_to_json_string(reply));
    json_object_put(reply);
    json_object_put(body);
    return ok;
}

static void cleanup(void *unused, struct MHD_Connection *c, void **ctx,
                    enum MHD_RequestTerminationCode reason) {
    (void)unused; (void)c; (void)reason;
    free(*ctx);
    *ctx = NULL;
}

struct MHD_Daemon *start_http(int port) {
    http_port = port;
    struct sockaddr_in address = {.sin_family=AF_INET, .sin_port=htons(port),
                                   .sin_addr.s_addr=htonl(INADDR_LOOPBACK)};
    return MHD_start_daemon(MHD_USE_INTERNAL_POLLING_THREAD | MHD_USE_ERROR_LOG,
        port, NULL,NULL, handle,NULL, MHD_OPTION_SOCK_ADDR,&address,
        MHD_OPTION_THREAD_POOL_SIZE,8u, MHD_OPTION_CONNECTION_TIMEOUT,15u,
        MHD_OPTION_NOTIFY_COMPLETED,cleanup,NULL, MHD_OPTION_END);
}
