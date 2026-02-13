#!/bin/bash
# Stability Monitor - Proactive Health Checks
# Run during heartbeat to catch issues before they cascade

WORKSPACE="/data/.openclaw/workspace"
CONFIG_PATH="/data/.openclaw/openclaw.json"
SESSIONS_DIR="/data/.openclaw/agents/main/sessions"
LOG_FILE="$WORKSPACE/memory/stability-monitor.log"

log() {
    echo "[$(date -Iseconds)] $1" >> "$LOG_FILE"
}

check_stale_locks() {
    # Get current gateway PID (the actual process, not threads)
    gateway_pid=$(pgrep -f "openclaw-gateway" 2>/dev/null | head -1)
    
    find "$SESSIONS_DIR" -name "*.lock" -type f 2>/dev/null | while read lockfile; do
        age_seconds=$(( $(date +%s) - $(stat -c %Y "$lockfile") ))
        pid=$(jq -r '.pid // empty' "$lockfile" 2>/dev/null)
        
        if [ -z "$pid" ]; then
            # No PID in lock file - stale
            log "WARN: Lock with no PID: $lockfile"
            rm -f "$lockfile"
            log "INFO: Cleaned orphan lock: $lockfile"
            echo "stale_lock_cleaned"
            continue
        fi
        
        # Check if lock PID matches current gateway or is a thread of current gateway
        # /proc/PID/status Tgid field shows the thread group leader (real process PID)
        lock_tgid=$(awk '/^Tgid:/ {print $2}' /proc/$pid/status 2>/dev/null)
        
        if [ -z "$lock_tgid" ]; then
            # PID doesn't exist at all - definitely stale
            if [ $age_seconds -gt 5 ]; then
                log "WARN: Stale lock (PID $pid dead, ${age_seconds}s old): $lockfile"
                rm -f "$lockfile"
                log "INFO: Cleaned stale lock: $lockfile"
                echo "stale_lock_cleaned"
            fi
        elif [ -n "$gateway_pid" ] && [ "$lock_tgid" != "$gateway_pid" ] && [ "$pid" != "$gateway_pid" ]; then
            # PID exists but belongs to a different process than current gateway
            # This is the thread-PID-reuse bug: old lock has PID N which is now a thread of new gateway
            if [ $age_seconds -gt 30 ]; then
                log "WARN: Stale lock (PID $pid is thread of $lock_tgid, not gateway $gateway_pid, ${age_seconds}s old): $lockfile"
                rm -f "$lockfile"
                log "INFO: Cleaned mismatched lock: $lockfile"
                echo "stale_lock_cleaned"
            fi
        elif [ -n "$gateway_pid" ] && [ "$lock_tgid" = "$gateway_pid" ] && [ "$pid" != "$gateway_pid" ]; then
            # Lock PID is a thread of the CURRENT gateway - this is the exact bug
            # The old gateway's PID got reused as a thread ID in the new gateway
            if [ $age_seconds -gt 10 ]; then
                log "WARN: Stale lock (PID $pid is thread of current gateway $gateway_pid, ${age_seconds}s old): $lockfile"
                rm -f "$lockfile"
                log "INFO: Cleaned thread-reuse lock: $lockfile"
                echo "stale_lock_cleaned"
            fi
        elif [ $age_seconds -gt 60 ]; then
            # Fallback: ANY lock >60s old from CURRENT gateway is suspect
            log "WARN: Very old lock (PID $pid, ${age_seconds}s old): $lockfile"
            rm -f "$lockfile"
            log "INFO: Cleaned aged lock: $lockfile"
            echo "stale_lock_cleaned"
        fi
    done
    
    return 0
}

validate_config_json() {
    # Quick JSON syntax check
    if ! jq empty "$CONFIG_PATH" 2>/dev/null; then
        log "ERROR: Config JSON is invalid!"
        
        # Attempt auto-recovery from backup
        if [ -f "${CONFIG_PATH}.bak" ]; then
            if jq empty "${CONFIG_PATH}.bak" 2>/dev/null; then
                log "INFO: Restoring from backup"
                cp "${CONFIG_PATH}.bak" "$CONFIG_PATH"
                echo "config_restored_from_backup"
                return 1
            fi
        fi
        
        echo "config_invalid_no_backup"
        return 2
    fi
    
    return 0
}

check_config_modification() {
    # Track unexpected config changes
    HASH_FILE="$WORKSPACE/memory/config-hash.txt"
    current_hash=$(sha256sum "$CONFIG_PATH" | cut -d' ' -f1)
    
    if [ -f "$HASH_FILE" ]; then
        last_hash=$(cat "$HASH_FILE")
        
        if [ "$current_hash" != "$last_hash" ]; then
            log "INFO: Config changed (hash: $current_hash)"
            validate_config_json
            validation_result=$?
            
            if [ $validation_result -eq 0 ]; then
                echo "$current_hash" > "$HASH_FILE"
                return 0
            else
                return $validation_result
            fi
        fi
    else
        echo "$current_hash" > "$HASH_FILE"
    fi
    
    return 0
}

check_gateway_health() {
    # Verify gateway process
    if ! pgrep -f "openclaw-gateway" > /dev/null 2>&1; then
        log "ERROR: Gateway process not running!"
        echo "gateway_dead"
        return 1
    fi
    
    return 0
}

# Run all checks
issues=0

check_gateway_health || ((issues++))
check_stale_locks || ((issues++))
validate_config_json || ((issues++))
check_config_modification || ((issues++))

if [ $issues -eq 0 ]; then
    echo "OK"
    exit 0
else
    log "WARN: Detected $issues issue(s)"
    exit $issues
fi
