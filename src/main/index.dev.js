/* eslint-disable */

const { app } = require('electron')

process.env.ELECTRON_DISABLE_SECURITY_WARNINGS = 'true'

// F12 / Ctrl+Shift+I toggles the dev tools of the focused window
app.on('browser-window-created', (event, window) => {
  window.webContents.on('before-input-event', (e, input) => {
    if (input.type !== 'keyDown') return

    const key = input.key.toLowerCase()

    if (key === 'f12' || (input.control && input.shift && key === 'i')) {
      window.webContents.toggleDevTools()
    }
  })
})

require('./index')
