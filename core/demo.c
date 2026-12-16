#include "site.h"
#include <stdlib.h>
#include <pthread.h>
#include <stdio.h>
#include <string.h>

enum { CLIENTS = 32 };
typedef struct { int uid; char reply[96]; } Client;
static pthread_barrier_t start;

static void *compete(void *arg) {
    Client *client = arg;
    pthread_barrier_wait(&start);
    command("HOLD", 1, client->uid, "A2", 1, 4000, client->reply);
    return NULL;
}

// 全部準備好才一起送出。每輪只釋放唯一成功的那筆保留。
static int run_round(void) {
    pthread_t group[CLIENTS];
    Client clients[CLIENTS] = {0};
    if (pthread_barrier_init(&start,NULL,CLIENTS)) return 1;
    for (int i=0; i<CLIENTS; i++) {
        clients[i].uid = 201+i;
        if (pthread_create(&group[i],NULL,compete,&clients[i])) _Exit(2);
    }
    int winner = -1, held = 0, alternatives = 0;
    for (int i=0; i<CLIENTS; i++) {
        pthread_join(group[i],NULL);
        if (!strncmp(clients[i].reply,"HELD ",5)) {
            winner = i;
            held++;
        }
        if (!strcmp(clients[i].reply,"ALTERNATIVE A1")) alternatives++;
    }
    pthread_barrier_destroy(&start);
    if (held != 1 || alternatives != CLIENTS-1) return 1;
    char reply[96];
    Client *w = &clients[winner];
    return !command("CANCEL",1,w->uid,w->reply+5,0,0,reply) || strcmp(reply,"CANCELLED");
}

int demo(int race) {
    if (race) {
        for (int i=0; i<10; i++) if (run_round()) return 1;
        puts("PASS TCP 10 rounds x 32 simultaneous holds, exactly 1 winner each round");
        return 0;
    }
    char first[96], reply[96];
    if (!command("HOLD",1,201,"A2",1,4000,first) || strncmp(first,"HELD ",5)) return 1;
    puts("Alice requests A2 -> HELD");
    if (!command("HOLD",1,202,"A2",1,4000,reply) || strcmp(reply,"ALTERNATIVE A1")) return 1;
    printf("Ben requests A2   -> %s (suggestion only)\n", reply);
    if (!command("CANCEL",1,201,first+5,0,0,reply) || strcmp(reply,"CANCELLED")) return 1;
    puts("Alice releases A2 -> CANCELLED");
    if (!command("HOLD",1,202,"A2",1,4000,reply) || strncmp(reply,"HELD ",5)) return 1;
    puts("Ben retries A2    -> HELD");
    return 0;
}
