import fs from 'fs'
import path from 'path'
import { spawn } from 'child_process'
import { app, Menu, Tray, ipcMain, clipboard, globalShortcut, Notification, shell } from 'electron'

import * as remoteMain from '@electron/remote/main'
import windowManager from 'electron-window-manager'

// Creates the main process store (persistence + sync with renderer windows)
import store from '../renderer/store'
import { getActiveDrives, localToRemote } from '../renderer/RemotePathMapper'
import { syncContextMenu, clearContextMenuSync } from './contextMenu'
import { openSshAtRemotePath } from './sshLauncher'

const isSecondInstance = !app.requestSingleInstanceLock()

let mainWindow = null
let tray = null

if (process.env.NODE_ENV !== 'development') {
  global.__static = path.join(__dirname, '/static').replace(/\\/g, '\\\\')
}

app.setAppUserModelId(
  app.isPackaged
    ? 'dev.babum.apps.sshfs-win-manager'
    : 'dev.babum.apps.sshfs-win-manager.dev'
)

/*
 * The renderer code still relies on Node.js APIs (child_process, fs) and on
 * the `remote` module, so every window needs the legacy web preferences.
 */
const WEB_PREFERENCES = {
  nodeIntegration: true,
  contextIsolation: false,
  sandbox: false
}

remoteMain.initialize()

app.on('browser-window-created', (event, window) => {
  remoteMain.enable(window.webContents)

  window.webContents.on('remote-require', (e, moduleName) => {
    if (moduleName === 'electron-window-manager') {
      e.returnValue = windowManager
    }
  })
})

// Make sure every window created through electron-window-manager (including
// the ones created from the renderer through @electron/remote) gets them
const originalCreateNew = windowManager.createNew.bind(windowManager)

windowManager.createNew = (name, title, url, setupTemplate, setup, showDevTools) => {
  const options = Object.assign({}, setup || {})

  options.webPreferences = Object.assign({}, WEB_PREFERENCES, options.webPreferences || {})

  return originalCreateNew(name, title, url, setupTemplate, options, showDevTools)
}

windowManager.init({
  appBase: process.env.NODE_ENV === 'production'
    ? `file://${__dirname}`
    : 'http://localhost:9080'
})

function showNotification (body) {
  if (!Notification.isSupported()) {
    return
  }

  new Notification({
    title: 'SSHFS-Win Manager',
    body,
    icon: path.join(__static, 'app-icon.png')
  }).show()
}

function getFlagValue (argv, flag) {
  const list = argv || []
  const prefix = `${flag}=`

  for (const arg of list) {
    if (arg.startsWith(prefix)) {
      return arg.slice(prefix.length).replace(/^"(.*)"$/, '$1')
    }
  }

  const index = list.indexOf(flag)

  if (index !== -1 && index + 1 < list.length && !list[index + 1].startsWith('--')) {
    return list[index + 1]
  }

  return null
}

function getDevAppEntry () {
  if (app.isPackaged) {
    return ''
  }

  const rawAppPath = app.getAppPath()

  if (fs.existsSync(path.join(rawAppPath, 'package.json'))) {
    return rawAppPath
  }

  const mainEntry = path.join(rawAppPath, 'main.js')

  return fs.existsSync(mainEntry) ? mainEntry : rawAppPath
}

function openRemotePathWindow (initialPath = '') {
  const existing = windowManager.get('open-remote-path-window')

  if (existing && existing.object && !existing.object.isDestroyed()) {
    if (!initialPath) {
      existing.object.show()
      existing.object.focus()
      return
    }

    existing.object.close()
  }

  const query = initialPath ? `?path=${encodeURIComponent(initialPath)}` : ''
  const window = windowManager.createNew('open-remote-path-window', '', `/index.html#open-remote-path${query}`, null, {
    height: 360,
    width: 560,
    useContentSize: true,
    frame: false,
    maximizable: false,
    minimizable: false,
    resizable: false,
    alwaysOnTop: true
  }).create()

  window.object.once('ready-to-show', () => {
    window.object.show()
    window.object.focus()
  })
}

function openLocalInExplorer (localPath) {
  try {
    const stat = fs.statSync(localPath)

    if (stat.isDirectory()) {
      // explorer.exe requires the comma syntax `/n,"<path>"` verbatim; separate ['/n', path] falls back to Documents
      const child = spawn('explorer.exe', [`/n,"${localPath}"`], {
        detached: false,
        stdio: 'ignore',
        windowsVerbatimArguments: true
      })

      child.on('error', () => {
        shell.openPath(localPath)
      })
    } else {
      shell.showItemInFolder(localPath)
    }

    return { ok: true }
  } catch (err) {
    return {
      ok: false,
      error: `Path not found on mounted drive: ${localPath}`
    }
  }
}

function handleCommandLine (argv) {
  const copyLocalPath = getFlagValue(argv, '--copy-remote-path')

  if (copyLocalPath) {
    const mapping = localToRemote(copyLocalPath, store.state.Data.connections)

    if (mapping) {
      const format = store.state.Settings.settings.contextMenuCopyFormat || 'full'
      const text = format === 'path' ? mapping.remotePath : mapping.fullRemotePath

      clipboard.writeText(text)
      showNotification(`Copied: ${text}`)
    }

    return true
  }

  const sshLocalPath = getFlagValue(argv, '--open-ssh-at')

  if (sshLocalPath) {
    const mapping = localToRemote(sshLocalPath, store.state.Data.connections)

    if (mapping) {
      try {
        openSshAtRemotePath(mapping.conn, mapping.localPath, mapping.remotePath, err => {
          showNotification(`Could not open SSH terminal: ${err.message}`)
        })
      } catch (error) {
        showNotification(`Could not open SSH terminal: ${error.message}`)
      }
    }

    return true
  }

  const remotePath = getFlagValue(argv, '--open-remote-path')

  if (remotePath) {
    openRemotePathWindow(remotePath)
    return true
  }

  return false
}

function syncContextMenuFromStore () {
  const enabled = Boolean(store.state.Settings.settings.enableContextMenu)
  const drives = getActiveDrives(store.state.Data.connections)

  syncContextMenu({
    enabled,
    drives,
    execPath: process.execPath,
    appPath: getDevAppEntry(),
    isPackaged: app.isPackaged
  })
}

if (isSecondInstance) {
  app.quit()
} else {
  app.on('second-instance', (event, commandLine) => {
    if (handleCommandLine(commandLine)) {
      return
    }

    if (mainWindow) {
      mainWindow.object.show()
      mainWindow.object.focus()
    }
  })

  app.on('before-quit', () => {
    globalShortcut.unregisterAll()
    clearContextMenuSync()
  })

  app.on('ready', () => {
    // Clear any stale context menu entries left behind by a previous crash
    syncContextMenu({ enabled: false, drives: [] })

    store.subscribe(() => {
      syncContextMenuFromStore()
    })

    mainWindow = windowManager.createNew('main-window', '', '/index.html', null, {
      title: 'SSHFS-Win Manager',
      height: 500,
      width: 900,
      useContentSize: true,
      frame: false,
      maximizable: false,
      minimizable: false,
      resizable: false
    }).create()

    if (!process.argv.includes('--systray')) {
      mainWindow.object.once('ready-to-show', () => {
        mainWindow.object.show()
      })
    }

    ipcMain.on('open-remote-path-window', () => {
      openRemotePathWindow()
    })

    ipcMain.handle('open-local-path', (event, localPath) => {
      return openLocalInExplorer(localPath)
    })

    const shortcutOk = globalShortcut.register('CommandOrControl+Alt+G', () => {
      openRemotePathWindow()
    })

    if (!shortcutOk) {
      console.warn('Could not register global shortcut Ctrl+Alt+G (already in use by another app)')
    }

    tray = new Tray(__static + '/tray-icon.ico')

    const trayMenu = Menu.buildFromTemplate([
      {
        label: 'Open Remote Path... (Ctrl+Alt+G)',
        click () {
          openRemotePathWindow()
        }
      },
      { type: 'separator' },
      {
        label: 'About',
        click () {
          const window = windowManager.createNew('about-window', '', '/index.html#about', null, {
            height: 380,
            width: 550,
            useContentSize: true,
            frame: false,
            maximizable: false,
            minimizable: false,
            resizable: false,
            modal: true,
            parent: windowManager.get('main-window').object
          }).create()

          window.object.once('ready-to-show', () => {
            window.object.show()
          })
        }
      },
      {
        label: 'Quit',
        click () {
          globalShortcut.unregisterAll()
          clearContextMenuSync()

          ipcMain.once('child-processes-terminated', () => {
            app.quit()
          })

          mainWindow.object.webContents.send('terminate-child-processes')
        }
      }
    ])

    tray.setToolTip('SSHFS-Win Manager')
    tray.setContextMenu(trayMenu)

    tray.on('click', () => {
      mainWindow.object.show()
    })
  })
}
