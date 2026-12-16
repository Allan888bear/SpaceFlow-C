#!/usr/bin/env bash
# Run after make. Use only a private test database and loopback port.
set -euo pipefail
cd "$(dirname "$0")/.."
command -v curl >/dev/null && command -v jq >/dev/null || {
    echo "Install curl and jq before running this test." >&2
    exit 1
}
SPACEFLOW_DATA=$(mktemp -d)
export SPACEFLOW_DATA
export SPACEFLOW_PORT=$((20000 + RANDOM))
export SPACEFLOW_TTL=4
base="http://127.0.0.1:$SPACEFLOW_PORT"
log="$SPACEFLOW_DATA/server.log"
reply="$SPACEFLOW_DATA/reply.json"
pid=

stop_site() {
    if [[ -n "$pid" ]]; then
        kill -TERM "$pid" 2>/dev/null || true
        wait "$pid" || true
        pid=
    fi
}

cleanup() {
    local result=$?
    stop_site
    if ((result)); then cat "$log" >&2; fi
    rm -rf "$SPACEFLOW_DATA"
}
trap cleanup EXIT

start_site() {
    if curl -s --noproxy '*' --max-time 1 "$base/" >/dev/null; then
        echo "Test port already busy" >&2
        exit 1
    fi
    ./spaceflow >>"$log" 2>&1 &
    pid=$!
    for _ in {1..100}; do
        kill -0 "$pid"
        if curl -fs --noproxy '*' --max-time 1 "$base/" >/dev/null; then return; fi
        sleep 0.1
    done
    echo "Server did not start" >&2
    exit 1
}

# Arguments are endpoint, token, JSON, expected HTTP status and jq check.
request() {
    local status
    status=$(curl -sS --noproxy '*' --max-time 10 -o "$reply" -w '%{http_code}' \
        -H "Origin: $base" -H "X-Session: $2" -H 'Content-Type: application/json' \
        --data "$3" "$base/$1")
    if [[ "$status" != "${4:-200}" ]] || ! jq -e "${5:-true}" "$reply" >/dev/null; then
        echo "Failed at line ${BASH_LINENO[0]}: $1 returned HTTP $status" >&2
        cat "$reply" >&2
        exit 1
    fi
}
field() { jq -er ".$1" "$reply"; }
hold() {
    request api "$1" "{\"action\":\"hold\",\"sid\":$2,\"seat\":\"$3\",\"count\":$4,\"budget\":$5}" \
        200 ".result == \"$6\""
}
order() {
    request api "$1" "{\"action\":\"$2\",\"sid\":$3,\"token\":\"$4\"}" 200 ".result == \"$5\""
}

start_site
request api '' '{"action":"guest"}'
alice=$(field token)
request api '' '{"action":"guest"}'
ben=$(field token)
request api '' '{"action":"state"}' 401
request api "$alice" '{"action":"toggle","sid":1,"opened":false}' 403
request api "$alice" '{"action":"state","sid":999}' 404

# D4 and D5 are on opposite sides of an aisle.
hold "$alice" 1 D4 2 4000 ALTERNATIVE
hold "$alice" 1 D4 1 2400 ALTERNATIVE
request api "$alice" '{"action":"state","sid":1}' 200 '.orders == [] and (.venues|keys) == ["hall"]'
hold "$alice" 1 D6 2 3200 HELD
pair=$(field value)
order "$ben" confirm 1 "$pair" STALE
order "$ben" cancel 1 "$pair" STALE
hold "$ben" 1 D5 2 3200 ALTERNATIVE
hold "$ben" 1 D5 1 3200 HELD
order "$alice" confirm 1 "$pair" CONFIRMED
order "$alice" confirm 1 "$pair" CONFIRMED
request api "$alice" '{"action":"state","sid":1}' 200 '.orders[0].seats == ["D6","D7"]'
order "$alice" cancel 1 "$pair" CANCELLED
request api "$alice" '{"action":"state","sid":1}' 200 '.orders == []'
echo "PASS ownership, aisle, price, pair rollback, repeated confirmation and cancellation"

request api '' '{"action":"register","login":"tester","password":"Demo-123","name":"Test"}'
user=$(field token)
request api/admin '' '{"action":"guest"}' 403
request api/admin "$user" '{"action":"state","sid":1}' 401
request api/admin '' '{"action":"login","login":"organizer","password":"Show-2027"}'
host=$(field token)
request api "$host" '{"action":"state","sid":1}' 401
request api/admin "$host" '{"action":"create","venue":"room","title":"Test","start":"2030-03-01T12:30"}' 403
request api/admin "$host" '{"action":"create","title":"Test","start":"2030-03-01T12:30"}'
show=$(field sid)
request api/admin "$host" "{\"action\":\"state\",\"sid\":$show}" 200 \
    '(.seats|length) == 96 and all(.seats[]; has("token")|not)'
request api/admin "$host" "{\"action\":\"toggle\",\"sid\":$show,\"opened\":false}"
hold "$user" "$show" A1 1 4000 CLOSED
request api/admin "$host" "{\"action\":\"toggle\",\"sid\":$show,\"opened\":true}"
request api/admin "$host" '{"action":"logout"}'
request api/admin "$host" '{"action":"state","sid":1}' 401
echo "PASS member and organizer scopes, concert creation, pause and resume"

hold "$user" "$show" A1 1 4000 HELD
old=$(field value)
sleep "$((SPACEFLOW_TTL + 1))"
order "$user" confirm "$show" "$old" STALE
hold "$user" "$show" A1 1 4000 HELD
replacement=$(field value)
order "$user" confirm "$show" "$old" STALE
order "$user" confirm "$show" "$replacement" CONFIRMED
request api "$user" '{"action":"logout"}'
request api "$user" '{"action":"state","sid":1}' 401
stop_site
start_site
request api '' '{"action":"login","login":"tester","password":"Demo-123"}'
user=$(field token)
request api "$user" '{"action":"state","sid":1}' 200 \
    "any(.orders[]; .sid==$show and .seats==[\"A1\"] and .expiry==0)"
echo "PASS expiry, stale token, logout, server restart and booking recovery"
