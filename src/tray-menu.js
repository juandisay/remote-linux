const { Menu, Tray, BrowserWindow, ipcMain, Notification } = require('electron');
const path = require('node:path');

class TrayMenu {
  constructor(app, sshManager, configManager) {
    this.app = app;
    this.sshManager = sshManager;
    this.configManager = configManager;
    this.tray = null;
    this.settingsWindow = null;
    this.controlPanelWindow = null;
    this.updateInterval = null;
    this.currentState = {
      volume: 0,
      isMuted: false,
      isConnected: false,
      devices: [],
      currentDevice: null,
      lastError: null,
    };
  }

  createTray() {
    const { nativeImage } = require('electron');
    
    const createDefaultIcon = () => {
      const img = nativeImage.createEmpty();
      return img;
    };
    
    try {
      const fs = require('fs');
      const iconPath = path.join(__dirname, '..', 'assets', 'icon.png');
      
      if (fs.existsSync(iconPath)) {
        this.tray = new Tray(iconPath);
      } else {
        this.tray = new Tray(createDefaultIcon());
        console.warn('Icon file not found, using default empty icon');
      }
    } catch (error) {
      console.warn('Failed to load icon, using default:', error.message);
      this.tray = new Tray(createDefaultIcon());
    }
    
    this.tray.setToolTip('Remote Fedora Audio Control');

    this.updateTrayMenu();
    this.startStateUpdater();

    this.tray.on('click', () => {
      this.toggleControlPanel();
    });

    return this.tray;
  }

  startStateUpdater() {
    if (this.updateInterval) {
      clearInterval(this.updateInterval);
    }

    this.refreshState().catch(error => {
      console.error('[Tray] Initial refreshState error:', error.message);
    });

    this.updateInterval = setInterval(() => {
      this.refreshState().catch(error => {
        console.error('[Tray] Periodic refreshState error:', error.message);
      });
    }, 2000);
  }

  async refreshState() {
    try {
      if (!this.sshManager) {
        console.log('[Tray] SSH Manager not initialized');
        this.currentState = {
          ...this.currentState,
          isConnected: false,
          lastError: 'SSH Manager not initialized',
        };
        this.updateTrayMenu();
        return;
      }

      const isConnected = this.sshManager.isConnected;
      console.log('[Tray] SSH isConnected:', isConnected);

      if (!isConnected) {
        console.log('[Tray] SSH not connected, updating state');
        this.currentState = {
          ...this.currentState,
          isConnected: false,
          lastError: null,
        };
        this.updateTrayMenu();
        return;
      }

      console.log('[Tray] Fetching state (volume, devices, mute)...');
      const stateTimeout = new Promise((_, reject) => 
        setTimeout(() => reject(new Error('State refresh timeout')), 8000)
      );

      const statePromise = Promise.all([
        this.sshManager.getCurrentVolume(),
        this.sshManager.getDevices(),
        this.sshManager.getMuteStatus(),
      ]);

      const [volume, devices, isMuted] = await Promise.race([statePromise, stateTimeout]);
      console.log('[Tray] State fetched successfully:', { volume, deviceCount: devices.length, isMuted });

      const defaultDevice = devices.find(d => d.isDefault && d.type === 'sink');

      this.currentState = {
        volume,
        isMuted,
        isConnected: true,
        devices,
        currentDevice: defaultDevice?.id || null,
        lastError: null,
      };

      console.log('[Tray] State updated, isConnected=true');
      this.updateTrayMenu();
    } catch (error) {
      const errorMsg = error.message || String(error);
      console.error('[Tray] State refresh error:', errorMsg);
      
      if (errorMsg.includes('wpctl not found')) {
        console.error('[Tray] wpctl missing on remote system');
      } else if (errorMsg.includes('timeout')) {
        console.error('[Tray] State refresh timeout - SSH connection may be stalled');
        await this.sshManager?.disconnect?.();
      }
      
      this.currentState = {
        ...this.currentState,
        isConnected: false,
        lastError: errorMsg,
      };
      this.updateTrayMenu();
    }
  }

  updateTrayMenu() {
    if (!this.tray) return;

    const template = this.buildMenuTemplate();
    const contextMenu = Menu.buildFromTemplate(template);
    this.tray.setContextMenu(contextMenu);
    this.updateTrayLabel();
  }

  buildMenuTemplate() {
    const { volume, isMuted, isConnected, devices, lastError } = this.currentState;

    const template = [];

    template.push({
      label: this.getStatusLabel(),
      enabled: false,
    });

    template.push({ type: 'separator' });

    if (isConnected) {
      template.push({
        label: `🔊 Volume: ${volume}%`,
        enabled: false,
      });

      template.push({
        label: '⬆️ Increase Volume',
        click: () => this.handleVolumeIncrease(),
        accelerator: 'CmdOrCtrl+Up',
      });

      template.push({
        label: '⬇️ Decrease Volume',
        click: () => this.handleVolumeDecrease(),
        accelerator: 'CmdOrCtrl+Down',
      });

      template.push({
        label: isMuted ? '🔇 Unmute' : '🔊 Mute',
        click: () => this.handleToggleMute(),
        accelerator: 'CmdOrCtrl+M',
      });

      template.push({ type: 'separator' });

      if (devices.length > 0) {
        template.push({
          label: '🎧 Audio Device',
          submenu: this.buildDeviceSubmenu(devices),
        });

        template.push({ type: 'separator' });
      }

      template.push({
        label: '⚡ Quick Presets',
        submenu: [
          {
            label: '🔇 Mute (0%)',
            click: () => this.handleSetVolume(0),
          },
          {
            label: '🔉 Quiet (25%)',
            click: () => this.handleSetVolume(25),
          },
          {
            label: '🔊 Normal (50%)',
            click: () => this.handleSetVolume(50),
          },
          {
            label: '📢 Loud (75%)',
            click: () => this.handleSetVolume(75),
          },
          {
            label: '🔊 Max (100%)',
            click: () => this.handleSetVolume(100),
          },
        ],
      });
    } else {
      template.push({
        label: '⚠️ Not Connected',
        enabled: false,
      });

      if (lastError) {
        template.push({
          label: `Error: ${lastError}`,
          enabled: false,
        });
      }

      template.push({
        label: 'Retry Connection',
        click: () => this.handleRetryConnection(),
      });
    }

    template.push({ type: 'separator' });

    template.push({
      label: '🎛️ Control Panel',
      click: () => this.showControlPanel(),
    });

    template.push({
      label: '⚙️ Settings',
      click: () => this.showSettingsWindow(),
    });

    template.push({
      label: '❌ Quit',
      click: () => {
        this.app.quit();
      },
      accelerator: 'CmdOrCtrl+Q',
    });

    return template;
  }

  buildDeviceSubmenu(devices) {
    return devices
      .filter(d => d.type === 'sink')
      .map(device => ({
        label: device.name,
        type: 'radio',
        checked: device.isDefault,
        click: () => this.handleSetDevice(device.id),
      }));
  }

  getStatusLabel() {
    const { isConnected } = this.currentState;
    if (isConnected) {
      return '✅ Connected to Fedora';
    }
    return '❌ Disconnected';
  }

  updateTrayLabel() {
    if (!this.tray) return;

    const { volume, isConnected, isMuted } = this.currentState;

    let label = '';
    if (isConnected) {
      if (isMuted) {
        label = '🔇';
      } else if (volume === 0) {
        label = '🔇';
      } else if (volume < 33) {
        label = '🔉';
      } else if (volume < 66) {
        label = '🔊';
      } else {
        label = '🔊';
      }
      label += ` ${volume}%`;
    } else {
      label = '⚠️ SSH';
    }

    this.tray.setTitle(label);
  }

  async handleVolumeIncrease() {
    try {
      if (!this.sshManager) throw new Error('SSH Manager not available');
      await this.sshManager.adjustVolume(5);
      await this.refreshState();
      this.showNotification('Volume Increased', `Volume: ${this.currentState.volume}%`);
    } catch (error) {
      this.showErrorNotification('Volume Control Failed', error.message);
    }
  }

  async handleVolumeDecrease() {
    try {
      if (!this.sshManager) throw new Error('SSH Manager not available');
      await this.sshManager.adjustVolume(-5);
      await this.refreshState();
      this.showNotification('Volume Decreased', `Volume: ${this.currentState.volume}%`);
    } catch (error) {
      this.showErrorNotification('Volume Control Failed', error.message);
    }
  }

  async handleSetVolume(percentage) {
    try {
      if (!this.sshManager) throw new Error('SSH Manager not available');
      await this.sshManager.setVolume(percentage);
      await this.refreshState();
      this.showNotification('Volume Set', `Volume: ${percentage}%`);
    } catch (error) {
      this.showErrorNotification('Volume Control Failed', error.message);
    }
  }

  async handleToggleMute() {
    try {
      if (!this.sshManager) throw new Error('SSH Manager not available');
      await this.sshManager.executeCommand('wpctl set-mute @DEFAULT_AUDIO_SINK@ toggle');
      await this.refreshState();
      const status = this.currentState.isMuted ? 'Muted' : 'Unmuted';
      this.showNotification('Audio', status);
    } catch (error) {
      this.showErrorNotification('Mute Control Failed', error.message);
    }
  }

  async handleSetDevice(deviceId) {
    try {
      if (!this.sshManager) throw new Error('SSH Manager not available');
      await this.sshManager.executeCommand(`wpctl set-default ${deviceId}`);
      await this.refreshState();
      const device = this.currentState.devices.find(d => d.id === deviceId);
      this.showNotification('Device Changed', device?.name || `Device ${deviceId}`);
    } catch (error) {
      this.showErrorNotification('Device Selection Failed', error.message);
    }
  }

  async handleRetryConnection() {
    try {
      if (!this.sshManager) throw new Error('SSH Manager not available');
      await this.sshManager.connect();
      await this.refreshState();
      this.showNotification('Connected', 'SSH connection established');
    } catch (error) {
      this.showErrorNotification('Connection Failed', error.message);
    }
  }

  showNotification(title, message) {
    new Notification({
      title,
      body: message,
      icon: path.join(__dirname, '..', 'assets', 'icon.png'),
    }).show();
  }

  showErrorNotification(title, message) {
    new Notification({
      title,
      body: message,
      icon: path.join(__dirname, '..', 'assets', 'icon.png'),
    }).show();
  }

  createSettingsWindow() {
    if (this.settingsWindow) {
      this.settingsWindow.focus();
      return this.settingsWindow;
    }

    const settingsWindow = new BrowserWindow({
      width: 500,
      height: 600,
      webPreferences: {
        preload: path.join(__dirname, 'preload.js'),
        nodeIntegration: false,
        contextIsolation: true,
        enableRemoteModule: false,
      },
      show: false,
      resizable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      alwaysOnTop: true,
    });

    const settingsPath = path.join(__dirname, '..', 'src', 'settings.html');
    settingsWindow.loadFile(settingsPath);

    settingsWindow.on('closed', () => {
      this.settingsWindow = null;
    });

    this.settingsWindow = settingsWindow;
    return settingsWindow;
  }

  showSettingsWindow() {
    const window = this.createSettingsWindow();
    window.show();
  }

  toggleSettingsWindow() {
    if (this.settingsWindow?.isVisible()) {
      this.settingsWindow.hide();
    } else {
      this.showSettingsWindow();
    }
  }

  closeSettingsWindow() {
    if (this.settingsWindow) {
      this.settingsWindow.close();
      this.settingsWindow = null;
    }
  }

   createControlPanelWindow() {
    if (this.controlPanelWindow) {
      this.controlPanelWindow.focus();
      return this.controlPanelWindow;
    }

    const controlPanelWindow = new BrowserWindow({
      width: 420,
      height: 800,
      webPreferences: {
        preload: path.join(__dirname, 'preload.js'),
        nodeIntegration: false,
        contextIsolation: true,
        enableRemoteModule: false,
        devTools: true,
      },
      show: false,
      resizable: true,
      minimizable: true,
      maximizable: false,
      fullscreenable: false,
      alwaysOnTop: true,
      icon: path.join(__dirname, '..', 'assets', 'icon.png'),
    });

    const controlPanelPath = path.join(__dirname, '..', 'src', 'control-panel.html');
    controlPanelWindow.loadFile(controlPanelPath);
    
    controlPanelWindow.webContents.on('did-finish-load', () => {
      console.log('[ControlPanel] Window loaded, ready for interaction');
    });

    controlPanelWindow.on('closed', () => {
      this.controlPanelWindow = null;
    });

    this.controlPanelWindow = controlPanelWindow;
    return controlPanelWindow;
  }

  showControlPanel() {
    const window = this.createControlPanelWindow();
    window.show();
  }

  toggleControlPanel() {
    if (this.controlPanelWindow?.isVisible()) {
      this.controlPanelWindow.hide();
    } else {
      this.showControlPanel();
    }
  }

  closeControlPanel() {
    if (this.controlPanelWindow) {
      this.controlPanelWindow.close();
      this.controlPanelWindow = null;
    }
  }

  setupIPC() {
    ipcMain.handle('get-config', async () => {
      try {
        const config = await this.configManager.getFullConfig();
        return { success: true, data: config };
      } catch (error) {
        console.error('Error getting config:', error);
        return { success: false, error: error.message };
      }
    });

    ipcMain.handle('save-config', async (_, newConfig) => {
      try {
        await this.configManager.updateConfig(newConfig);

        if (this.sshManager) {
          await this.sshManager.disconnect();
        }
        
        const updatedConfig = await this.configManager.getFullConfig();
        
        if (updatedConfig.ssh_key_path) {
          const SSHManager = require('./ssh-manager');
          try {
            const newSSHManager = new SSHManager({
              host: updatedConfig.host,
              port: updatedConfig.port,
              username: updatedConfig.username,
              privateKeyPath: updatedConfig.ssh_key_path,
            });

            this.sshManager = newSSHManager;

            try {
              await this.sshManager.connect();
            } catch (connectError) {
              console.warn('Connection failed after config update:', connectError.message);
            }
          } catch (error) {
            console.error('Failed to create SSH manager:', error.message);
            this.sshManager = null;
          }
        } else {
          this.sshManager = null;
        }

        this.updateTrayMenu();
        return { success: true };
      } catch (error) {
        console.error('Error saving config:', error);
        return { success: false, error: error.message };
      }
    });

    ipcMain.handle('get-status', () => {
      try {
        const status = this.sshManager?.getStatus?.() || { isConnected: false };
        return { success: true, data: status };
      } catch (error) {
        console.error('Error getting status:', error);
        return { success: false, error: error.message };
      }
    });

    ipcMain.handle('tray:get-state', () => this.currentState);

    ipcMain.handle('tray:set-volume', async (_, percentage) => {
      try {
        await this.handleSetVolume(percentage);
        return this.currentState;
      } catch (error) {
        console.error('[IPC] tray:set-volume error:', error.message);
        throw error;
      }
    });

    ipcMain.handle('tray:increase-volume', async () => {
      try {
        await this.handleVolumeIncrease();
        return this.currentState;
      } catch (error) {
        console.error('[IPC] tray:increase-volume error:', error.message);
        throw error;
      }
    });

    ipcMain.handle('tray:decrease-volume', async () => {
      try {
        await this.handleVolumeDecrease();
        return this.currentState;
      } catch (error) {
        console.error('[IPC] tray:decrease-volume error:', error.message);
        throw error;
      }
    });

    ipcMain.handle('tray:toggle-mute', async () => {
      try {
        await this.handleToggleMute();
        return this.currentState;
      } catch (error) {
        console.error('[IPC] tray:toggle-mute error:', error.message);
        throw error;
      }
    });

    ipcMain.handle('tray:set-device', async (_, deviceId) => {
      try {
        await this.handleSetDevice(deviceId);
        return this.currentState;
      } catch (error) {
        console.error('[IPC] tray:set-device error:', error.message);
        throw error;
      }
    });

    ipcMain.handle('tray:get-devices', async () => {
      return this.currentState.devices;
    });

    ipcMain.handle('control-panel:execute-command', async (_, command) => {
      try {
        if (!this.sshManager) {
          return { error: true, output: 'SSH Manager not available' };
        }

        const output = await this.sshManager.executeCommand(command);
        return { error: false, output };
      } catch (error) {
        return { error: true, output: error.message };
      }
    });
  }

  destroy() {
    if (this.updateInterval) {
      clearInterval(this.updateInterval);
    }
    if (this.tray) {
      this.tray.destroy();
      this.tray = null;
    }
    this.closeSettingsWindow();
    this.closeControlPanel();
  }
}

module.exports = TrayMenu;
