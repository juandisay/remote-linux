const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const keytar = require('keytar');

const CONFIG_DIR = path.join(os.homedir(), '.remote-fedora');
const CONFIG_FILE = path.join(CONFIG_DIR, 'config.json');
const KEYCHAIN_SERVICE = 'remote-fedora';
const KEYCHAIN_ACCOUNT = 'ssh-key-path';

const DEFAULT_CONFIG = {
  host: 'localhost',
  port: 22,
  username: 'user',
  ssh_key_path: null
};

class ConfigManager {
  constructor() {
    this.config = null;
    this.initialized = false;
  }

  /**
   * Validate config object has required fields
   * @param {Object} config - Config object to validate
   * @returns {boolean} - True if valid
   * @throws {Error} - If validation fails
   */
  _validateConfig(config) {
    const required = ['host', 'port', 'username'];
    for (const field of required) {
      if (!(field in config)) {
        throw new Error(`Missing required config field: ${field}`);
      }
    }
    if (typeof config.port !== 'number' || config.port < 1 || config.port > 65535) {
      throw new Error('Invalid port number (must be 1-65535)');
    }
    return true;
  }

  /**
   * Ensure config directory exists
   * @private
   */
  _ensureConfigDir() {
    if (!fs.existsSync(CONFIG_DIR)) {
      fs.mkdirSync(CONFIG_DIR, { recursive: true, mode: 0o700 });
    }
  }

  /**
   * Load config from file with defaults
   * @returns {Promise<Object>} - Config object
   */
  async loadConfig() {
    try {
      this._ensureConfigDir();

      if (!fs.existsSync(CONFIG_FILE)) {
        this.config = { ...DEFAULT_CONFIG };
        this.initialized = true;
        return this.config;
      }

      const data = fs.readFileSync(CONFIG_FILE, 'utf8');
      const parsed = JSON.parse(data);
      
      this._validateConfig(parsed);
      
      this.config = parsed;
      this.initialized = true;
      return this.config;
    } catch (error) {
      if (error instanceof SyntaxError) {
        console.error(`Config file corrupted: ${CONFIG_FILE}. Using defaults.`);
      } else if (error.message.startsWith('Missing required') || error.message.startsWith('Invalid')) {
        console.error(`Config validation failed: ${error.message}. Using defaults.`);
      } else {
        console.error(`Error loading config: ${error.message}`);
      }
      
      this.config = { ...DEFAULT_CONFIG };
      this.initialized = true;
      return this.config;
    }
  }

  /**
   * Save config to file
   * @param {Object} data - Config data to save
   * @returns {Promise<void>}
   */
  async saveConfig(data) {
    try {
      this._ensureConfigDir();
      
      const merged = { ...this.config, ...data };
      this._validateConfig(merged);
      
      fs.writeFileSync(CONFIG_FILE, JSON.stringify(merged, null, 2), {
        mode: 0o600,
        encoding: 'utf8'
      });
      
      this.config = merged;
    } catch (error) {
      throw new Error(`Failed to save config: ${error.message}`);
    }
  }

  /**
   * Get SSH key path from system keychain
   * @returns {Promise<string|null>} - SSH key path or null if not set
   */
  async getSSHKey() {
    try {
      const keyPath = await keytar.getPassword(KEYCHAIN_SERVICE, KEYCHAIN_ACCOUNT);
      return keyPath || null;
    } catch (error) {
      console.error(`Error retrieving SSH key from keychain: ${error.message}`);
      return null;
    }
  }

  /**
   * Store SSH key path in system keychain
   * @param {string} keyPath - Path to SSH key
   * @returns {Promise<void>}
   */
  async setSSHKey(keyPath) {
    try {
      if (!keyPath) {
        await keytar.deletePassword(KEYCHAIN_SERVICE, KEYCHAIN_ACCOUNT);
        return;
      }

      await keytar.setPassword(KEYCHAIN_SERVICE, KEYCHAIN_ACCOUNT, keyPath);
    } catch (error) {
      throw new Error(`Failed to store SSH key in keychain: ${error.message}`);
    }
  }

  /**
   * Get complete config with SSH key path from keychain
   * @returns {Promise<Object>} - Full config including SSH key path
   */
  async getFullConfig() {
    if (!this.initialized) {
      await this.loadConfig();
    }
    
    const sshKeyPath = await this.getSSHKey();
    return {
      ...this.config,
      ssh_key_path: sshKeyPath
    };
  }

  /**
   * Update config with new values and store SSH key securely
   * @param {Object} data - Config data (host, port, username, ssh_key_path)
   * @returns {Promise<void>}
   */
  async updateConfig(data) {
    const { ssh_key_path, ...configData } = data;
    
    if (configData && Object.keys(configData).length > 0) {
      await this.saveConfig(configData);
    }
    
    if (ssh_key_path !== undefined) {
      await this.setSSHKey(ssh_key_path);
    }
  }
}

module.exports = ConfigManager;
