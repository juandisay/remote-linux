const { app, ipcMain } = require('electron');
const ConfigManagerClass = require('./config-manager');
const SSHManager = require('./ssh-manager');
const TrayMenu = require('./tray-menu');

// Global unhandled rejection handler
process.on('unhandledRejection', (reason, promise) => {
  console.error('[Process] Unhandled Rejection at:', promise, 'reason:', reason);
});

let trayMenu = null;
let sshManager = null;
let configManager = null;

async function initializeApp() {
  try {
    app.dock.hide();
    
    configManager = new ConfigManagerClass();
    const config = await configManager.loadConfig();
    
    if (config.ssh_key_path) {
      try {
        sshManager = new SSHManager({
          host: config.host,
          port: config.port,
          username: config.username,
          privateKeyPath: config.ssh_key_path,
        });
      } catch (error) {
        console.warn('Failed to initialize SSH manager:', error.message);
        sshManager = null;
      }
    } else {
      console.log('SSH key path not configured, skipping SSH initialization');
      sshManager = null;
    }

    trayMenu = new TrayMenu(app, sshManager, configManager);
    trayMenu.createTray();
    trayMenu.setupIPC();

    if (sshManager) {
      try {
        await sshManager.connect();
        console.log('SSH connection established');
        trayMenu.startStateUpdater();
      } catch (error) {
        console.warn('Initial SSH connection failed:', error.message);
        trayMenu.startStateUpdater();
      }
    } else {
      trayMenu.startStateUpdater();
    }

    trayMenu.updateTrayMenu();
  } catch (error) {
    console.error('Failed to initialize app:', error);
    app.quit();
  }
}

app.on('ready', () => {
  initializeApp().catch(error => {
    console.error('[Main] Failed to initialize app:', error.message);
    app.quit();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

app.on('before-quit', async () => {
  if (trayMenu) {
    trayMenu.destroy();
  }
  if (sshManager?.isConnected) {
    try {
      await sshManager.disconnect();
    } catch (error) {
      console.error('Error disconnecting SSH:', error);
    }
  }
});

app.on('activate', () => {
  if (trayMenu?.settingsWindow === null) {
    trayMenu.showSettingsWindow();
  }
});

ipcMain.handle('app-quit', async () => {
  app.quit();
});
