# SpaceFlow 2.0

[繁體中文](README.zh-TW.md) · [Four-person presentation guide](Presentation.md) · [Download source code](https://github.com/Allan888bear/SpaceFlow-C/archive/refs/heads/main.zip)

SpaceFlow is a concert seat booking system written in C for Ubuntu. Fans can preview the view from a seat in 3D, find adjacent seats within a budget, and hold a pair for 90 seconds. Organizers can add shows, pause new holds, and export confirmed bookings to CSV.

**What happens when 32 fans try to hold seat A2 at once?** Run `make test` to see how the server handles competing requests. Each of ten rounds checks that exactly one client gets A2 and the other 31 receive a suggestion for A1.

## Run on Ubuntu 24.04

Download and extract the source code, then open a terminal in the folder containing the Makefile. Install the dependencies once.

```bash
sudo apt update
sudo apt install build-essential libmicrohttpd-dev libjson-c-dev libsqlite3-dev libssl-dev curl jq
make run
```

Open both pages in a browser on the same machine. If Ubuntu runs in a virtual machine, use the browser inside the VM or forward the port to its loopback interface.

| Page | How to sign in |
| --- | --- |
| [Concert seating](http://127.0.0.1:8787/) | Continue as a guest or register a member account. |
| [Organizer dashboard](http://127.0.0.1:8787/admin) | Use the demo username `organizer` and password `Show-2027`. |

Press **Ctrl+C** to stop both processes. If port 8787 is busy, run `SPACEFLOW_PORT=8890 ./spaceflow` after building and use the URLs printed in the terminal.

This local classroom demo uses a shared organizer account. Use sample data only. It does not process payments or issue tickets. The web assets are bundled, so the standard build, demo, and tests need neither Python nor Node.js.

## Try a booking

1. Select the January 16 performance of **ORBIT Interstellar** on both pages.
2. On the booking page, preview A2. Increase the quantity to two and choose A1. Both A1 and A2 should be selected.
3. Click **Hold seats**. The dashboard counts both seats as held. Click **Confirm booking** to move them into the booked count.
4. Cancel the reservation under **My bookings**. Both seats become available again.

## How a request reaches the database

```text
Browser ──HTTP──▶ spaceflow ──TCP──▶ seat-server ──▶ libbooking.so
                      │                                   │
                      └────────────── SQLite ─────────────┘
```

| Component | Responsibility |
| --- | --- |
| [main.c](core/main.c) | Launches the child process with `fork` and `execl`. Reads its TCP port through a pipe and handles shutdown with `sigwait`, `kill`, and `waitpid`. |
| [http.c](core/http.c) and [api.c](core/api.c) | Serve the website with libmicrohttpd, check incoming requests, and send hold, confirm, and cancel commands over TCP. |
| [auth.c](core/auth.c) and [store.c](core/store.c) | Handle password hashing and sessions with OpenSSL, read JSON with json-c, and manage shows and seat data in SQLite. |
| [server.c](core/server.c) and [booking.c](core/booking.c) | Eight POSIX worker threads accept connections. The shared library checks limits and commits a group of seats together or rolls back the entire request. |
| [Web interface](web/) | JavaScript and Three.js render seat previews. The [ranking code](web/seats.js) uses AHP to derive preference weights and TOPSIS to rank eligible seats. |

## Commands and data

| Command | What it does |
| --- | --- |
| `make` | Builds `spaceflow`, `seat-server`, and `libbooking.so`. |
| `make run` | Builds and starts the site with a persistent database. |
| `make demo` | Runs a repeatable sequence in which Alice holds A2, Ben gets an alternative, Alice cancels, and Ben tries again. |
| `make test` | Runs the concurrent booking test and HTTP checks for permissions, seat pairs, expiry, cancellation, and recovery after restart. |
| `make clean` | Removes the two executables and the shared library. Keeps the database. |

The demo and tests use temporary databases. Normal runs store bookings in `data/bookings.sqlite3`. A fresh database starts with two shows from [catalog.json](catalog.json), each with 96 seats and a two-seat limit per user. Set `SPACEFLOW_DATA` to choose another data directory. Set `SPACEFLOW_TTL` in seconds to change the hold duration for newly created shows.

## Optional frontend development

With Node.js and npm installed, run `npm ci --ignore-scripts && npm run build` after editing [scene.js](scene.js). The build produces `web/scene.js`. Run `node tests/rank.mjs` to check the recommendation algorithms.

The browser test requires Chrome and Playwright. It creates real bookings in the selected database, so start a separate instance in one terminal.

```bash
SPACEFLOW_DATA="$(mktemp -d)" SPACEFLOW_PORT=8876 ./spaceflow
```

In another terminal, run `node tests/browser.cjs` from the project directory.
