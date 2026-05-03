# Remote Fedora - macOS Audio Control App

Control your remote Fedora Linux audio volume directly from your macOS M1 menu bar via SSH.

## Features

- **Tray Menu Integration**: Always-accessible menu bar control
- **Full Audio Control**: Volume slider, device selection, mute toggle
- **SSH Key Authentication**: Secure key-based SSH connection (no passwords)
- **Persistent Configuration**: Encrypted storage of SSH settings in macOS Keychain
- **Real-time Status**: Live connection status and volume display
- **M1 Native**: Optimized for Apple Silicon Macs

## Prerequisites

- macOS 11+ (M1 or later)
- SSH access to Fedora machine with `wpctl` installed
- SSH key pair (RSA or Ed25519)

### On Fedora (Remote Machine)

Ensure `wpctl` is installed:
```bash
sudo dnf install pipewire-utils
```

Verify it works:
```bash
wpctl status
```

## Installation

### 1. Clone/Download Project
```bash
cd /Users/juandisay/Organizer/remote-fedora
```

### 2. Install Dependencies
```bash
npm install
```

### 3. Configure SSH Key

Generate SSH key if you don't have one:
```bash
ssh-keygen -t ed25519 -f ~/.ssh/id_rsa -N ""
```

Copy public key to Fedora:
```bash
ssh-copy-id -i ~/.ssh/id_rsa user@fedora-host
```

Test SSH connection:
```bash
ssh -i ~/.ssh/id_rsa user@fedora-host "wpctl status"
```

## Running the App

### Development Mode
```bash
npm start
```

The app will:
1. Start minimized to tray
2. Prompt for SSH configuration on first run
3. Attempt to connect to your Fedora machine
4. Display connection status in menu bar

### Configuration

Click the tray icon or select "Settings" from the menu to configure:
- **Host**: IP address or hostname of Fedora machine
- **Port**: SSH port (default: 22)
- **Username**: SSH username
- **SSH Key Path**: Path to private key (e.g., `~/.ssh/id_rsa`)

Settings are stored securely in macOS Keychain.

## Building for Distribution

### Build DMG (macOS installer)
```bash
npm run build:mac
```

Output: `dist/Remote Fedora-*.dmg`

### Build ZIP (portable)
```bash
npm run build
```

Output: `dist/Remote Fedora-*.zip`

## Usage

### Menu Bar Controls

1. **Connection Status**: Shows ✓ Connected or ✗ Disconnected
2. **Volume Slider**: Adjust volume 0-100%
3. **Device Selector**: Switch between audio devices
4. **Mute Toggle**: Quick mute/unmute
5. **Settings**: Open configuration window
6. **Quit**: Close application

### Keyboard Shortcuts

- **Cmd+Q**: Quit application
- **Cmd+,**: Open settings (when window is focused)

## Architecture

```
src/
├── main.js              # Electron main process, app lifecycle
├── tray-menu.js         # Tray menu UI and event handlers
├── ssh-manager.js       # SSH connection and wpctl command execution
├── config-manager.js    # Configuration storage (Keychain + JSON)
├── preload.js           # IPC bridge for secure renderer communication
└── settings.html        # Settings window UI
```

### Key Components

**SSHManager**: Handles SSH connections with connection pooling and timeout management
- `connect()`: Establish SSH connection
- `executeCommand(cmd)`: Run remote command
- `getDevices()`: List audio devices via wpctl
- `setVolume(percentage)`: Adjust volume
- `toggleMute()`: Mute/unmute audio

**ConfigManager**: Secure configuration storage
- SSH key path stored in macOS Keychain
- Config file at `~/.remote-fedora/config.json`
- Automatic defaults if config missing

**TrayMenu**: Menu bar UI and IPC handlers
- Real-time status updates (2-second refresh)
- Responsive menu item clicks
- Settings window management

## Troubleshooting

### "SSH connection failed"
1. Verify SSH key path is correct
2. Test SSH manually: `ssh -i ~/.ssh/id_rsa user@host "wpctl status"`
3. Check firewall/network connectivity
4. Ensure SSH port is correct (default: 22)

### "wpctl: command not found"
Install pipewire-utils on Fedora:
```bash
sudo dnf install pipewire-utils
```

### Settings not saving
1. Check Keychain access: System Preferences → Security & Privacy → Keychain
2. Verify `~/.remote-fedora/` directory exists and is writable
3. Check app permissions in System Preferences

### Volume changes not reflecting
1. Verify SSH connection is active (check tray status)
2. Test wpctl manually on Fedora: `wpctl set-volume @DEFAULT_AUDIO_SINK@ 50%`
3. Check if device ID is correct: `wpctl status`

## Development

### Project Structure
- **Electron**: Main process + renderer (settings window)
- **IPC**: Secure communication via preload bridge
- **SSH2**: Node.js SSH client library
- **Keytar**: macOS Keychain integration
- **Electron-builder**: Native M1 app packaging

### Adding Features

1. **New SSH Commands**: Add methods to `SSHManager` class
2. **New Menu Items**: Update `tray-menu.js` template
3. **New Settings**: Add fields to `settings.html` and `config-manager.js`

### Testing

Manual testing checklist:
- [ ] App starts and connects to SSH
- [ ] Volume slider works (0-100%)
- [ ] Device selector populates correctly
- [ ] Mute toggle works
- [ ] Settings save and persist
- [ ] App quits cleanly (SSH disconnects)
- [ ] Reconnects after network interruption

## Security Notes

- SSH keys are **never** stored in plaintext
- SSH key path stored in macOS Keychain (encrypted)
- Config file permissions: `0o600` (read/write owner only)
- IPC communication uses Electron's secure context bridge
- No credentials logged or exposed

## License

MIT

## Support

For issues or feature requests, check:
1. SSH connectivity: `ssh -i ~/.ssh/id_rsa user@host "wpctl status"`
2. App logs: Check Console.app for "Remote Fedora" entries
3. Keychain: Verify SSH key path is stored correctly
