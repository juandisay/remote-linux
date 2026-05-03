const { Client } = require('ssh2');
const fs = require('node:fs');

class SSHManager {
  constructor(config = {}) {
    this.config = {
      host: config.host || process.env.FEDORA_HOST,
      port: config.port || parseInt(process.env.FEDORA_PORT || '22', 10),
      username: config.username || process.env.FEDORA_USER,
      privateKeyPath: config.privateKeyPath || process.env.FEDORA_KEY_PATH,
      readyTimeout: config.readyTimeout || 30000,
      ...config,
    };

    this.connection = null;
    this.isConnected = false;
    this.connectionPromise = null;
    this.lastActivity = null;
    this.idleTimeout = config.idleTimeout || 300000;
    this.idleTimer = null;

    this.validateConfig();
  }

  validateConfig() {
    const required = ['host', 'username', 'privateKeyPath'];
    const missing = required.filter(key => !this.config[key]);

    if (missing.length > 0) {
      throw new Error(
        `SSHManager config missing required fields: ${missing.join(', ')}. ` +
        `Set via constructor or environment variables: FEDORA_HOST, FEDORA_USER, FEDORA_KEY_PATH`
      );
    }

    if (!fs.existsSync(this.config.privateKeyPath)) {
      throw new Error(`SSH private key not found at: ${this.config.privateKeyPath}`);
    }
  }

  async connect() {
    if (this.isConnected) {
      this.resetIdleTimer();
      return this.connection;
    }

    if (this.connectionPromise) {
      return this.connectionPromise;
    }

    this.connectionPromise = this._establishConnection();
    return this.connectionPromise;
  }

  async verifyWpctlAvailable() {
    try {
      await this.executeCommand('which wpctl');
      return true;
    } catch {
      return false;
    }
  }

  async _establishConnection() {
    return new Promise((resolve, reject) => {
      const client = new Client();

      const privateKey = fs.readFileSync(this.config.privateKeyPath);

      client.on('ready', () => {
        this.connection = client;
        this.isConnected = true;
        this.lastActivity = Date.now();
        this.resetIdleTimer();
        this.connectionPromise = null;
        this.logStateChange('connected');
        resolve(client);
      });

      client.on('error', (err) => {
        this.isConnected = false;
        this.connection = null;
        this.connectionPromise = null;
        this.logStateChange('error', err.message);
        reject(new Error(`SSH connection failed: ${err.message}`));
      });

      client.on('close', () => {
        this.isConnected = false;
        this.connection = null;
        this.connectionPromise = null;
        this.clearIdleTimer();
        this.logStateChange('disconnected');
      });

      try {
        client.connect({
          host: this.config.host,
          port: this.config.port,
          username: this.config.username,
          privateKey,
          readyTimeout: this.config.readyTimeout,
          keepaliveInterval: 5000,
          keepaliveCountMax: 3,
          algorithms: {
            serverHostKey: ['ssh-rsa', 'ssh-dss', 'ecdsa-sha2-nistp256', 'ssh-ed25519'],
          },
        });
      } catch (err) {
        this.isConnected = false;
        this.connection = null;
        this.connectionPromise = null;
        this.logStateChange('error', err.message);
        reject(new Error(`SSH connection setup failed: ${err.message}`));
      }
    });
  }

  async disconnect() {
    this.clearIdleTimer();
    this.connectionPromise = null;

    if (this.connection) {
      const conn = this.connection;
      this.connection = null;
      this.isConnected = false;

      return new Promise((resolve) => {
        let resolved = false;

        const cleanup = () => {
          if (!resolved) {
            resolved = true;
            this.logStateChange('disconnected');
            resolve();
          }
        };

        conn.on('close', cleanup);

        setTimeout(cleanup, 2000);

        try {
          conn.end();
        } catch (err) {
          cleanup();
        }
      });
    }

    this.isConnected = false;
    this.connection = null;
  }

  async executeCommand(cmd, retryCount = 0) {
    if (!cmd || typeof cmd !== 'string') {
      throw new Error('Command must be a non-empty string');
    }

    let client = await this.connect();
    this.lastActivity = Date.now();

    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        reject(new Error(`Command execution timeout: ${cmd}`));
      }, this.config.readyTimeout);

       client.exec(cmd, (err, stream) => {
         if (err) {
           clearTimeout(timeout);
           
           if ((err.message.includes('Channel open failure') || err.message.includes('Unable to exec')) && retryCount === 0) {
             this.logStateChange('channel_failure', 'Reconnecting...');
             this.disconnect().then(() => {
               return new Promise(r => setTimeout(r, 500));
             }).then(() => {
               return this.executeCommand(cmd, 1);
             }).then(result => {
               resolve(result);
             }).catch(retryErr => {
               reject(retryErr);
             });
             return;
           }
           
           reject(new Error(`Failed to execute command: ${err.message}`));
           return;
         }

        let stdout = '';
        let stderr = '';
        let streamClosed = false;

        stream.on('close', (code) => {
          clearTimeout(timeout);
          streamClosed = true;

          if (code === null || code === undefined) {
            if (stderr) {
              reject(new Error(`Command failed: ${stderr}`));
            } else if (stdout) {
              resolve(stdout.trim());
            } else {
              reject(new Error(`Command stream closed without output or exit code`));
            }
            return;
          }

          if (code !== 0) {
            reject(new Error(`Command failed with exit code ${code}: ${stderr || cmd}`));
            return;
          }

          resolve(stdout.trim());
        });

        stream.on('data', (data) => {
          stdout += data.toString();
        });

        stream.stderr.on('data', (data) => {
          stderr += data.toString();
        });

        stream.on('error', (err) => {
          clearTimeout(timeout);
          if (!streamClosed) {
            reject(new Error(`Stream error: ${err.message}`));
          }
        });
      });
    });
  }

  async getDevices() {
    try {
      const output = await this.executeCommand('wpctl status');
      const devices = this.parseWpctlStatus(output);
      return devices;
    } catch (err) {
      if (err.message.includes('exit code 127') || err.message.includes('command not found')) {
        throw new Error(
          'wpctl not found on remote system. Install with: sudo dnf install pipewire-utils'
        );
      }
      throw new Error(`Failed to get devices: ${err.message}`);
    }
  }

  parseWpctlStatus(output) {
    const devices = [];
    
    const lines = output.split('\n');
    let inAudioSection = false;
    let inAudioSinks = false;
    let inAudioSources = false;

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const trimmed = line.trim().replace(/^[│├└─\s]+/, '').trim();

      if (trimmed === 'Audio') {
        inAudioSection = true;
        inAudioSinks = false;
        inAudioSources = false;
        continue;
      }

      if (trimmed === 'Video' || trimmed === 'Settings') {
        inAudioSection = false;
        inAudioSinks = false;
        inAudioSources = false;
        continue;
      }

      if (!inAudioSection) {
        continue;
      }

      if (trimmed.includes('Sinks:')) {
        inAudioSinks = true;
        inAudioSources = false;
        continue;
      }

      if (trimmed.includes('Sources:')) {
        inAudioSinks = false;
        inAudioSources = true;
        continue;
      }

      if (trimmed.includes('Filters:') || trimmed.includes('Streams:') || trimmed.includes('Devices:')) {
        inAudioSinks = false;
        inAudioSources = false;
        continue;
      }

      if ((inAudioSinks || inAudioSources) && trimmed && !trimmed.startsWith('-')) {
        const match = trimmed.match(/^(\*)?\s*(\d+)\.\s+(.+?)\s+\[vol:\s+([\d.]+)%?(?:,\s*(muted))?\]/);

        if (match) {
          const [, isDefault, id, name, volumeStr, isMuted] = match;
          let volume = parseFloat(volumeStr);
          
          if (volume <= 1.0) {
            volume = Math.round(volume * 100);
          } else {
            volume = Math.round(volume);
          }

          devices.push({
            id: parseInt(id, 10),
            name: name.trim(),
            volume: Math.min(100, Math.max(0, volume)),
            isDefault: !!isDefault,
            isMuted: !!isMuted,
            type: inAudioSinks ? 'sink' : 'source',
          });
        }
      }
    }

    return devices;
  }

  async getCurrentVolume(deviceId = null) {
    try {
      const devices = await this.getDevices();

      if (deviceId !== null) {
        const device = devices.find(d => d.id === deviceId && d.type === 'sink');
        if (!device) {
          throw new Error(`Sink device with ID ${deviceId} not found`);
        }
        return device.volume;
      }

      const defaultDevice = devices.find(d => d.isDefault && d.type === 'sink');
      if (!defaultDevice) {
        throw new Error('No default audio sink found');
      }

      return defaultDevice.volume;
    } catch (err) {
      throw new Error(`Failed to get current volume: ${err.message}`);
    }
  }

  async getMuteStatus(deviceId = null) {
    try {
      const devices = await this.getDevices();

      if (deviceId !== null) {
        const device = devices.find(d => d.id === deviceId && d.type === 'sink');
        if (!device) {
          throw new Error(`Sink device with ID ${deviceId} not found`);
        }
        return device.isMuted || false;
      }

      const defaultDevice = devices.find(d => d.isDefault && d.type === 'sink');
      if (!defaultDevice) {
        throw new Error('No default audio sink found');
      }

      return defaultDevice.isMuted || false;
    } catch (err) {
      throw new Error(`Failed to get mute status: ${err.message}`);
    }
  }

  async setVolume(percentage, deviceId = null) {
    if (typeof percentage !== 'number' || percentage < 0 || percentage > 100) {
      throw new Error('Volume percentage must be a number between 0 and 100');
    }

    try {
      const target = deviceId !== null ? `@${deviceId}` : '@DEFAULT_AUDIO_SINK@';
      const cmd = `wpctl set-volume ${target} ${percentage}%`;
      await this.executeCommand(cmd);
      return { success: true, volume: percentage };
    } catch (err) {
      throw new Error(`Failed to set volume: ${err.message}`);
    }
  }

  async adjustVolume(delta, deviceId = null) {
    if (typeof delta !== 'number') {
      throw new Error('Delta must be a number');
    }

    try {
      const target = deviceId !== null ? `@${deviceId}` : '@DEFAULT_AUDIO_SINK@';
      const absDelta = Math.abs(delta);
      const cmd = `wpctl set-volume ${target} ${delta > 0 ? `${absDelta}%+` : `${absDelta}%-`}`;
      await this.executeCommand(cmd);
      const newVolume = await this.getCurrentVolume(deviceId);
      return { success: true, volume: newVolume };
    } catch (err) {
      throw new Error(`Failed to adjust volume: ${err.message}`);
    }
  }

  resetIdleTimer() {
    this.clearIdleTimer();
    this.idleTimer = setTimeout(() => {
      this.logStateChange('idle_timeout');
      this.disconnect().catch(error => {
        console.error('[SSH] Error during idle disconnect:', error.message);
      });
    }, this.idleTimeout);
  }

  clearIdleTimer() {
    if (this.idleTimer) {
      clearTimeout(this.idleTimer);
      this.idleTimer = null;
    }
  }

  logStateChange(state, details = '') {
    const timestamp = new Date().toISOString();
    const message = `[${timestamp}] SSH Connection: ${state}${details ? ` - ${details}` : ''}`;
    console.log(message); // eslint-disable-line no-console
  }

  getStatus() {
    return {
      isConnected: this.isConnected,
      host: this.config.host,
      username: this.config.username,
      lastActivity: this.lastActivity ? new Date(this.lastActivity).toISOString() : null,
      uptime: this.lastActivity ? Date.now() - this.lastActivity : null,
    };
  }
}

module.exports = SSHManager;
