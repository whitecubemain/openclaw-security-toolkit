#!/usr/bin/env node
/**
 * Config Sentinel v2 - Enhanced Resilience
 *
 * Purpose (now): enforce an allowlist for model refs so nothing can re-inject
 * Gemini/xAI or alias-only strings into /data/.openclaw/openclaw.json.
 */

const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

const CONFIG_PATH = path.join(process.env.HOME || '/data/.openclaw', '.openclaw', 'openclaw.json');
const BACKUP_DIR = path.join(path.dirname(CONFIG_PATH), 'backups');
const KNOWN_GOOD_PATH = `${CONFIG_PATH}.known-good`;

// Montgomery-approved allowlist
const ALLOWED_PRIMARY = 'anthropic/claude-sonnet-4-5-20250929';
const ALLOWED_FALLBACKS = [
  'anthropic/claude-opus-4-6',
  'openai/gpt-5.2',
  'openai/gpt-4o'
];
const ALLOWED_MODELS = {
  'anthropic/claude-sonnet-4-5-20250929': { alias: 'Claude Sonnet 4.5' },
  'anthropic/claude-opus-4-6': { alias: 'Claude Opus 4.6' },
  'openai/gpt-5.2': { alias: 'ChatGPT 5.2' },
  'openai/gpt-4o': { alias: 'ChatGPT 4o' }
};

// Ensure backup directory exists
if (!fs.existsSync(BACKUP_DIR)) {
  fs.mkdirSync(BACKUP_DIR, { recursive: true, mode: 0o700 });
}

class ConfigSentinel {
  constructor() {
    this.logPath = path.join(BACKUP_DIR, 'sentinel.log');
  }

  log(message, level = 'INFO') {
    const timestamp = new Date().toISOString();
    const entry = `${timestamp} [${level}] ${message}\n`;

    console.log(`[sentinel/${level.toLowerCase()}] ${message}`);
    fs.appendFileSync(this.logPath, entry);
  }

  createBackup(config, reason = 'periodic') {
    const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
    const backupPath = path.join(BACKUP_DIR, `openclaw-${timestamp}.json`);

    fs.writeFileSync(backupPath, JSON.stringify(config, null, 2));
    this.log(`Backup created: ${backupPath} (${reason})`);

    this.rotateBackups();

    return backupPath;
  }

  rotateBackups() {
    const backups = fs
      .readdirSync(BACKUP_DIR)
      .filter((f) => f.startsWith('openclaw-') && f.endsWith('.json'))
      .map((f) => ({
        name: f,
        path: path.join(BACKUP_DIR, f),
        mtime: fs.statSync(path.join(BACKUP_DIR, f)).mtime
      }))
      .sort((a, b) => b.mtime - a.mtime);

    if (backups.length > 50) {
      backups.slice(50).forEach((backup) => {
        fs.unlinkSync(backup.path);
        this.log(`Rotated old backup: ${backup.name}`, 'DEBUG');
      });
    }
  }

  verifyStructure(config) {
    const required = ['agents', 'agents.defaults', 'agents.defaults.model'];

    for (const p of required) {
      const parts = p.split('.');
      let obj = config;
      for (const part of parts) {
        if (!obj || typeof obj !== 'object' || !(part in obj)) {
          return { valid: false, missing: p };
        }
        obj = obj[part];
      }
    }

    return { valid: true };
  }

  enforceAllowlist(config) {
    let modified = false;
    const changes = [];

    // Ensure required containers exist
    config.agents = config.agents || {};
    config.agents.defaults = config.agents.defaults || {};
    config.agents.defaults.model = config.agents.defaults.model || {};

    const curPrimary = config.agents.defaults.model.primary;
    if (curPrimary !== ALLOWED_PRIMARY) {
      changes.push(`primary: ${JSON.stringify(curPrimary)} -> ${ALLOWED_PRIMARY}`);
      config.agents.defaults.model.primary = ALLOWED_PRIMARY;
      modified = true;
    }

    const curFallbacks = Array.isArray(config.agents.defaults.model.fallbacks)
      ? config.agents.defaults.model.fallbacks
      : [];

    // Enforce exact fallback list
    const sameFallbacks =
      curFallbacks.length === ALLOWED_FALLBACKS.length &&
      curFallbacks.every((m, i) => m === ALLOWED_FALLBACKS[i]);

    if (!sameFallbacks) {
      changes.push(`fallbacks: ${JSON.stringify(curFallbacks)} -> ${JSON.stringify(ALLOWED_FALLBACKS)}`);
      config.agents.defaults.model.fallbacks = [...ALLOWED_FALLBACKS];
      modified = true;
    }

    // Enforce models catalog to allowed only
    const curModels = config.agents.defaults.models && typeof config.agents.defaults.models === 'object'
      ? config.agents.defaults.models
      : {};

    const curKeys = Object.keys(curModels).sort();
    const allowedKeys = Object.keys(ALLOWED_MODELS).sort();

    const sameKeys =
      curKeys.length === allowedKeys.length &&
      curKeys.every((k, i) => k === allowedKeys[i]);

    if (!sameKeys) {
      changes.push(`models catalog reset to allowlist (removed ${curKeys.filter(k => !allowedKeys.includes(k)).length} entries)`);
      config.agents.defaults.models = { ...ALLOWED_MODELS };
      modified = true;
    } else {
      // Even if keys match, ensure values are sane-ish
      let valueDiff = false;
      for (const k of allowedKeys) {
        const a = JSON.stringify(curModels[k] || {});
        const b = JSON.stringify(ALLOWED_MODELS[k]);
        if (a !== b) valueDiff = true;
      }
      if (valueDiff) {
        changes.push('models catalog normalized (aliases)');
        config.agents.defaults.models = { ...ALLOWED_MODELS };
        modified = true;
      }
    }

    return { modified, changes };
  }

  restoreFromKnownGood() {
    if (!fs.existsSync(KNOWN_GOOD_PATH)) {
      this.log('No known-good backup found!', 'ERROR');
      return false;
    }

    try {
      const knownGood = JSON.parse(fs.readFileSync(KNOWN_GOOD_PATH, 'utf-8'));
      fs.writeFileSync(CONFIG_PATH, JSON.stringify(knownGood, null, 2));
      this.log('Restored from known-good backup', 'WARN');
      return true;
    } catch (error) {
      this.log(`Failed to restore: ${error.message}`, 'ERROR');
      return false;
    }
  }

  restartGateway() {
    try {
      execSync('pgrep -f openclaw-gateway > /dev/null 2>&1');
      this.log('Gateway running - restarting...', 'INFO');
      execSync('openclaw gateway restart', { stdio: 'inherit' });
      return true;
    } catch (error) {
      this.log('Gateway not running - no restart needed', 'DEBUG');
      return false;
    }
  }

  run() {
    this.log('=== Config Sentinel v2 (allowlist) ===', 'INFO');

    if (!fs.existsSync(CONFIG_PATH)) {
      this.log('Config not found - nothing to protect', 'WARN');
      return { status: 'skip', reason: 'no-config' };
    }

    try {
      const rawConfig = fs.readFileSync(CONFIG_PATH, 'utf-8');
      let config = JSON.parse(rawConfig);

      const structureCheck = this.verifyStructure(config);
      if (!structureCheck.valid) {
        this.log(`Corrupted config structure: missing ${structureCheck.missing}`, 'ERROR');
        try {
          this.createBackup(config, 'corrupted');
        } catch {}

        if (this.restoreFromKnownGood()) {
          this.restartGateway();
          return { status: 'restored', reason: 'corrupted-structure' };
        }

        return { status: 'error', reason: 'restore-failed' };
      }

      const { modified, changes } = this.enforceAllowlist(config);

      if (modified) {
        // Backup before modifying
        this.createBackup(JSON.parse(rawConfig), 'pre-enforce');

        // Write enforced config
        fs.writeFileSync(CONFIG_PATH, JSON.stringify(config, null, 2));
        fs.writeFileSync(KNOWN_GOOD_PATH, JSON.stringify(config, null, 2));

        this.log(`ENFORCED allowlist (${changes.length} change(s))`, 'WARN');
        changes.forEach((c) => this.log(c, 'WARN'));

        this.restartGateway();

        return { status: 'enforced', changes, timestamp: new Date().toISOString() };
      }

      // Config already compliant
      this.createBackup(config, 'clean-periodic');
      fs.writeFileSync(KNOWN_GOOD_PATH, rawConfig);
      this.log('Config compliant - updated known-good', 'INFO');

      return { status: 'clean', timestamp: new Date().toISOString() };
    } catch (error) {
      this.log(`ERROR: ${error.message}`, 'ERROR');

      if (this.restoreFromKnownGood()) {
        this.restartGateway();
        return { status: 'restored', reason: error.message };
      }

      return { status: 'error', error: error.message };
    }
  }
}

if (require.main === module) {
  const sentinel = new ConfigSentinel();
  const result = sentinel.run();
  console.log('\n' + JSON.stringify(result, null, 2));
  process.exit(result.status === 'error' ? 1 : 0);
}

module.exports = { ConfigSentinel };
