#!/bin/bash
# cleanup-stale-locks.sh - Run on gateway startup to prevent stale lock deadlocks
# The bug: when gateway restarts, old lock files reference PIDs that may get
# reused as thread IDs in the new gateway process, causing isAlive() to
# false-positive and lock acquisition to timeout across ALL fallback models.

SESSIONS_DIR="/data/.openclaw/agents/main/sessions"
GATEWAY_PID=$(pgrep -f "openclaw-gateway" 2>/dev/null | head -1)

cleaned=0
find "$SESSIONS_DIR" -name "*.lock" -type f 2>/dev/null | while read lockfile; do
    pid=$(jq -r '.pid // empty' "$lockfile" 2>/dev/null)
    
    # If lock PID != current gateway PID, it's from a previous run
    if [ -n "$GATEWAY_PID" ] && [ "$pid" != "$GATEWAY_PID" ]; then
        echo "Removing stale lock (pid=$pid, gateway=$GATEWAY_PID): $lockfile"
        rm -f "$lockfile"
        cleaned=$((cleaned + 1))
    fi
done

echo "Cleaned $cleaned stale lock(s)"
