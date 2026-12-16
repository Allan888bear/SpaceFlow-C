# Who gets seat A2?

[繁體中文講稿](Presentation.zh-TW.md) · [Setup instructions](README.md)

A four-person walkthrough of SpaceFlow on Ubuntu. The timestamps refer to the 2-minute, 43-second C demo video. Allow about 90 seconds per speaker for a live presentation.

## Before class

Follow the [Ubuntu setup instructions](README.md#run-on-ubuntu-2404). Open two terminals in the project folder. In the first, start a fresh database so the seat counts match the examples.

```bash
make
SPACEFLOW_DATA="$(mktemp -d)" ./spaceflow
```

Open the [booking page](http://127.0.0.1:8787/) and the [organizer dashboard](http://127.0.0.1:8787/admin). Sign in to the dashboard with `organizer` and `Show-2027`. Choose the January 16 performance of **ORBIT Interstellar** on both pages. Leave the first terminal running until the closing demonstration.

## Speaker A · Processes and signals

**Video:** 00:10 and 02:28 · **Code:** [start_child and main](core/main.c) · **Course:** [Processes and Signals](https://sites.google.com/mail.ntut.edu.tw/sysprogram/courses/process-and-signal?authuser=0), slides 13–18 and 20–23

> Two fans see A2 marked as available. What stops them from both booking it? To find out, let’s follow one request through the two C processes that run our website.

Run this command in the second terminal.

```bash
ps -C spaceflow,seat-server -o pid,ppid,nlwp,stat,comm
```

> Look at the parent process ID, or PPID, of seat-server. It matches the PID of spaceflow. The parent serves the website. It calls fork to create a child, and the child calls execl to run the booking server. The program changes, but the child keeps its process ID.
>
> The operating system picks an available TCP port. How does the parent find out which one? Before starting the server, the child uses dup2 to redirect standard output into a pipe. It prints the port number, and the parent reads it. Now we can send booking requests.

**Hand off to B.** “We used the pipe once at startup. What happens each time someone clicks Hold seat?”

## Speaker B · From a click to a TCP command

**Video:** 00:45 and 01:00 · **Code:** [reserve](web/app.js) → [book and command](core/api.c) → [serve and respond](core/server.c) · **Course:** [Sockets](https://sites.google.com/mail.ntut.edu.tw/sysprogram/courses/socket-1)

> The browser sends an HTTP request. The parent checks the user’s session and translates the request into a single line for the booking server.

Show the example below. The server also includes an internal key at the start of the actual message.

```text
HOLD 1 201 A2 1 4000
```

> User 201 wants one ticket for show 1, starting at A2, with a budget of four thousand Taiwan dollars per ticket. Eight worker threads share a listening socket. One worker accepts the connection, reads the command, and sends the result back.

Run `make demo` in the second terminal.

> Alice gets A2. Ben asks for the same seat and receives a suggestion for A1. He hasn’t booked anything yet. Once Alice cancels, Ben can try A2 again and get it.

**Hand off to C.** “That example ran in a fixed order. What if everyone asks at once?”

## Speaker C · Concurrent requests and seat pairs

**Video:** 01:13 · **Code:** [run_round](core/demo.c) and [reserve and hold_seats](core/booking.c) · **Course:** [Threads](https://sites.google.com/mail.ntut.edu.tw/sysprogram/courses/thread)

Run `make test`. Point to the line reporting ten rounds with one winner each.

> We use a barrier to make 32 clients wait until everyone is ready. Then they all request A2. In each round, the test checks that one client gets the hold and the other 31 get A1 as an alternative.
>
> The key is the transaction. BEGIN IMMEDIATE gives one writer at a time permission to update the database. The server checks the user’s limit and tries to claim the requested seats. If someone asks for two adjacent seats but only one row changes, we roll back the whole request. The user never ends up with half a pair.
>
> A hold lasts 90 seconds. The database records an expiry time and commits immediately, so other fans can keep booking seats during that countdown.

**Hand off to D.** “Let’s watch what happens to the seat counts when we hold, confirm, and cancel a pair.”

## Speaker D · Booking page and organizer dashboard

**Video:** 00:23–00:45 and 01:27–02:28 · **Code:** [groups](web/seats.js), [refresh and toggleConcert](web/admin.js), [show_state and manage](core/store.c)

| What to do | What to say |
| --- | --- |
| Click A2, increase the quantity to two, then select A1. | “The 3D view changes with the selected seat. A1 and A2 are together, so we can preview them as a pair. Other fans can still select them.” |
| Click **Hold seats** and switch to the dashboard. | “Held goes from zero to two. Available drops from 72 to 70.” |
| Click **Confirm booking** on the booking page. | “Booked rises from 24 to 26. Held returns to zero. Available stays at 70 because the hold already took those seats out of circulation.” |
| Cancel the pair in **My bookings**. | “Both seats share one booking token. Canceling the booking releases both seats, so 72 are available again.” |
| Click **Pause bookings** on the dashboard, then check the booking page. | “The button is disabled for new holds. Fans with an existing hold can still confirm it before it expires.” |

Click **Open bookings** to restore the show.

> The dashboard checks for updates every second and a half. Two people can see the same seat available between updates. Whoever completes the first successful hold transaction gets the seat.

## Closing demonstration · Speaker A

Press **Ctrl+C** in the first terminal. Match the child PID in the final message to the one shown at startup.

> The parent receives SIGINT through sigwait, stops the web service, and sends SIGTERM to the child. Finally, waitpid collects the child’s exit status. That last step prevents a terminated child from lingering as a zombie process.
