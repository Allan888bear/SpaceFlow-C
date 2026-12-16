CFLAGS ?= -O2 -g
CFLAGS += -std=gnu11 -Wall -Wextra -Wpedantic -pthread
SITE = core/main.c core/http.c core/api.c core/auth.c core/store.c core/demo.c

.PHONY: all run test demo clean
all: spaceflow seat-server

spaceflow: $(SITE) core/site.h
	$(CC) $(CPPFLAGS) $(CFLAGS) $(SITE) $(LDFLAGS) -lmicrohttpd -ljson-c -lcrypto -lsqlite3 -o $@

libbooking.so: core/booking.c core/booking.h
	$(CC) $(CPPFLAGS) $(CFLAGS) -fPIC -shared core/booking.c $(LDFLAGS) -lsqlite3 -o $@

seat-server: core/server.c libbooking.so
	$(CC) $(CPPFLAGS) $(CFLAGS) core/server.c $(LDFLAGS) -L. -Wl,-rpath,'$$ORIGIN' -lbooking -lsqlite3 -o $@

run: all
	./spaceflow

demo: all
	@dir=$$(mktemp -d) || exit 1; trap 'rm -rf "$$dir"' EXIT; SPACEFLOW_DATA="$$dir" ./spaceflow --demo

test: all
	@dir=$$(mktemp -d) || exit 1; trap 'rm -rf "$$dir"' EXIT; SPACEFLOW_DATA="$$dir" ./spaceflow --race
	bash tests/api.sh

clean:
	rm -f spaceflow seat-server libbooking.so
