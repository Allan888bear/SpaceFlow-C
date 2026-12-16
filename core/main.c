#include "site.h"
#include <openssl/rand.h>
#include <errno.h>
#include <signal.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/stat.h>
#include <sys/wait.h>
#include <sys/prctl.h>
#include <unistd.h>

Json *catalog;
int ttl = 90;
int seat_port;
char database[4096];

static int prepare_database(const char *dir) {
    if (mkdir(dir, 0700) && errno != EEXIST) return 0;
    if (snprintf(database, sizeof database, "%s/bookings.sqlite3", dir) >= (int)sizeof database)
        return 0;
    catalog = json_object_from_file("catalog.json");
    if (!catalog) return 0;
    sqlite3 *db = NULL;
    int ok = sqlite3_open(database, &db) == SQLITE_OK && init_store(db) && seed_organizer(db);
    if (!ok) fprintf(stderr, "Database error: %s\n", sqlite3_errmsg(db));
    sqlite3_close(db);
    return ok;
}

// A 組員：子行程執行 seat-server。管線只傳一次 TCP 埠號。
static pid_t start_child(void) {
    int channel[2];
    pid_t parent = getpid();
    if (pipe(channel) < 0) return -1;
    pid_t pid = fork();
    if (pid == 0) {
        // Linux 在父行程意外消失時也會通知子行程結束。
        if (prctl(PR_SET_PDEATHSIG, SIGTERM) || getppid() != parent) _exit(1);
        signal(SIGINT, SIG_IGN);
        sigset_t empty;
        sigemptyset(&empty);
        sigprocmask(SIG_SETMASK, &empty, NULL);
        close(channel[0]);
        if (dup2(channel[1], STDOUT_FILENO) < 0) _exit(1);
        close(channel[1]);
        execl("./seat-server", "seat-server", database, (char *)NULL);
        perror("exec seat-server");
        _exit(127);
    }
    close(channel[1]);
    FILE *input = fdopen(channel[0], "r");
    int ready = pid > 0 && input && fscanf(input, "%d", &seat_port) == 1;
    if (input) fclose(input);
    else close(channel[0]);
    if (ready) return pid;
    if (pid > 0) {
        kill(pid, SIGTERM);
        waitpid(pid, NULL, 0);
    }
    return -1;
}

// 主執行緒集中等待訊號，讓 HTTP 工作執行緒先完成清理。
static int serve(int port, sigset_t *signals) {
    struct MHD_Daemon *web = start_http(port);
    if (!web) {
        fprintf(stderr, "Cannot listen on port %d. Set SPACEFLOW_PORT.\n", port);
        return 1;
    }
    printf("SpaceFlow http://127.0.0.1:%d/   http://127.0.0.1:%d/admin\n", port, port);
    int received = 0;
    int error = sigwait(signals, &received);
    MHD_stop_daemon(web);
    if (received == SIGCHLD) fprintf(stderr, "Seat server stopped unexpectedly.\n");
    return error || received == SIGCHLD;
}

int main(int argc, char **argv) {
    setbuf(stdout, NULL);
    umask(0077);
    int port = getenv("SPACEFLOW_PORT") ? atoi(getenv("SPACEFLOW_PORT")) : 8787;
    if (getenv("SPACEFLOW_TTL")) ttl = atoi(getenv("SPACEFLOW_TTL"));
    if (port < 1 || port > 65535 || ttl < 1 || ttl > 86400) return 2;
    int is_demo = argc == 2 && !strcmp(argv[1], "--demo");
    int race = argc == 2 && !strcmp(argv[1], "--race");
    if (argc > 1 && !(is_demo || race)) return 2;
    const char *dir = getenv("SPACEFLOW_DATA");
    if ((race || is_demo) && (!dir || !*dir)) {
        fprintf(stderr, "Use make demo or make test for an isolated database.\n");
        return 2;
    }
    if (race || is_demo) {
        char path[4096];
        if (snprintf(path, sizeof path, "%s/bookings.sqlite3", dir) >= (int)sizeof path ||
            access(path, F_OK) == 0) {
            fprintf(stderr, "Demo requires a fresh database. Use make demo.\n");
            return 2;
        }
    }
    if (!prepare_database(dir ? dir : "data")) return 1;
    char key[33];
    unsigned char bytes[16];
    if (RAND_bytes(bytes, sizeof bytes) != 1) return 1;
    for (int i = 0; i < 16; i++) sprintf(key + 2*i, "%02x", bytes[i]);
    if (setenv("SPACEFLOW_CORE_KEY", key, 1)) return 1;

    sigset_t signals;
    sigemptyset(&signals);
    sigaddset(&signals, SIGINT);
    sigaddset(&signals, SIGTERM);
    sigaddset(&signals, SIGCHLD);
    signal(SIGPIPE, SIG_IGN);
    struct sigaction action = {.sa_handler = SIG_DFL, .sa_flags = SA_NOCLDSTOP};
    sigaction(SIGCHLD, &action, NULL);
    sigprocmask(SIG_BLOCK, &signals, NULL);

    pid_t child = start_child();
    if (child < 0) {
        fprintf(stderr, "Could not start seat-server. Run make first.\n");
        return 1;
    }
    printf("[start] C parent PID=%d  C child PID=%d  TCP port=%d\n", getpid(), child, seat_port);
    int result = (is_demo || race) ? demo(race) : serve(port, &signals);
    kill(child, SIGTERM);
    if (waitpid(child, NULL, 0) != child) return 1;
    printf("[stop] Reaped child PID=%d\n", child);
    json_object_put(catalog);
    return result;
}
