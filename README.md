# OpenClaw Security Toolkit

Practical hardening + health monitoring scripts for OpenClaw gateways.

## What’s inside
- `stability-monitor.sh`: detects stale session locks, validates config, and triggers self-heal.
- `config-sentinel-v2.js`: sanitizes invalid model strings and maintains rotating backups.
- `gateway-health-monitor.sh`: verifies gateway is listening/responding.
- `cleanup-stale-locks.sh`: removes stale locks from dead PIDs.

## Usage
These scripts are designed to be run via cron/heartbeat.

## License
MIT
