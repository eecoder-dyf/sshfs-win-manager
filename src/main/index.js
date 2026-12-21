import { app, Menu, Tray, ipcMain } from 'electron'

import * as remoteMain from '@electron/remote/main'
import windowManager from 'electron-window-manager'

// Creates the main process store (persistence + sync with renderer windows)
import '../renderer/store'

const isSecondInstance = !app.requestSingleInstanceLock()

let mainWindow = null
let tray = null

if (process.env.NODE_ENV !== 'development') {
  global.__static = require('path').join(__dirname, '/static').replace(/\\/g, '\\\\')
}

app.setAppUserModelId('SSHFS-Win Manager')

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

if (isSecondInstance) {
  app.quit()
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      mainWindow.object.show()
      mainWindow.object.focus()
    }
  })

  app.on('ready', () => {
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

    tray = new Tray(__static + '/tray-icon.ico')

    const trayMenu = Menu.buildFromTemplate([
      {
        label: 'Quit',
        click () {
          ipcMain.once('child-processes-terminated', () => {
            app.quit()
          })

          mainWindow.object.webContents.send('terminate-child-processes')
        }
      },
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
      }
    ])

    tray.setToolTip('SSHFS-Win Manager')
    tray.setContextMenu(trayMenu)

    tray.on('click', () => {
      mainWindow.object.show()
    })
  })
}
