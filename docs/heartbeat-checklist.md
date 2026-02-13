# Heartbeat Execution Checklist

**MANDATORY FIRST STEP - Run on EVERY heartbeat:**

```bash
bash /data/.openclaw/workspace/stability-monitor.sh
```

**Output handling:**
- `OK` → Continue with rotation checks
- `stale_lock_cleaned` → Log and continue
- `config_invalid_no_backup` → Alert immediately (9-9)
- `gateway_dead` → Alert immediately (11-11)

**If monitor returns non-zero:** Check `/data/.openclaw/workspace/memory/stability-monitor.log` for details

---

**Then proceed with rotation (2-4x daily):**
- System health every heartbeat
- Projects / contractor responses 2x daily  
- Email / calendar / social 1-2x daily
- Moltbook every 30 min
- Weather 1x daily

**Disposition matrix applies to all findings.**
