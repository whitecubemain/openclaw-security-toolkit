#!/bin/bash
# Gateway Health Monitor - Self-Healing Layer
# Monitors gateway process and auto-restarts if dead/unresponsive

PIDFILE="/tmp/openclaw-gateway.pid"
LOGFILE="$HOME/.openclaw/gateway-health.log"

log() {
  echo "[$(date -Iseconds)] $1" | tee -a "$LOGFILE"
}

check_process() {
  if pgrep -f "openclaw-gateway" > /dev/null; then
    return 0
  else
    return 1
  fi
}

check_port() {
  # Check if port 63362 is listening (local gateway)
  if ss -tlnp 2>/dev/null | grep -q ":63362"; then
    return 0
  else
    return 1
  fi
}

restart_gateway() {
  log "RESTART: Gateway dead - attempting restart..."
  
  # Kill any zombie processes
  pkill -9 -f "openclaw-gateway" 2>/dev/null
  sleep 2
  
  # Attempt restart
  openclaw gateway restart 2>&1 | tee -a "$LOGFILE"
  
  # Wait for startup
  sleep 5
  
  if check_process && check_port; then
    log "RESTART: ✓ Gateway restored"
    return 0
  else
    log "RESTART: ✗ Gateway failed to restart"
    return 1
  fi
}

# Main health check
log "=== Health Check ==="

if check_process; then
  log "STATUS: ✓ Process running (PID: $(pgrep -f openclaw-gateway))"
  
  if check_port; then
    log "STATUS: ✓ Port 63362 listening"
    log "RESULT: HEALTHY"
    exit 0
  else
    log "STATUS: ✗ Port 63362 not listening"
    restart_gateway
    exit $?
  fi
else
  log "STATUS: ✗ Process not running"
  restart_gateway
  exit $?
fi
