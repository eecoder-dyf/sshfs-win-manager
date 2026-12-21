/*
 * Vuex <-> Electron synchronisation, replacing the unmaintained `vuex-electron`
 * package (which relied on the removed `remote` module).
 *
 * - The main process owns the "source of truth" store and persists it to
 *   `<userData>/vuex.json` (same file and format used by vuex-electron, so
 *   existing user data is kept).
 * - Renderer processes receive the current state on startup, forward every
 *   `dispatch` to the main process and apply the mutations broadcast by it.
 */
import fs from 'fs'
import path from 'path'
import { app, ipcMain, ipcRenderer } from 'electron'

const STORAGE_FILE = 'vuex.json'
const STORAGE_KEY = 'state'

const IPC_GET_STATE = 'vuex-sync:get-state'
const IPC_DISPATCH = 'vuex-sync:dispatch'
const IPC_MUTATION = 'vuex-sync:mutation'

const isMainProcess = process.type === 'browser'

function clone (value) {
  return value === undefined ? undefined : JSON.parse(JSON.stringify(value))
}

function isPlainObject (value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function deepMerge (target, source) {
  const result = { ...target }

  Object.keys(source || {}).forEach(key => {
    result[key] = isPlainObject(target[key]) && isPlainObject(source[key])
      ? deepMerge(target[key], source[key])
      : source[key]
  })

  return result
}

function storagePath () {
  return path.join(app.getPath('userData'), STORAGE_FILE)
}

function loadPersistedState () {
  try {
    const data = JSON.parse(fs.readFileSync(storagePath(), 'utf8'))

    return isPlainObject(data) && isPlainObject(data[STORAGE_KEY]) ? data[STORAGE_KEY] : null
  } catch (e) {
    return null
  }
}

function savePersistedState (state) {
  const file = storagePath()
  const tmpFile = `${file}.tmp`

  try {
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(tmpFile, JSON.stringify({ [STORAGE_KEY]: state }, null, '\t'))
    fs.renameSync(tmpFile, file)
  } catch (error) {
    console.error('[vuex-sync] Could not save state:', error)
  }
}

function mainProcessLogic (store) {
  const persisted = loadPersistedState()

  if (persisted) {
    store.replaceState(deepMerge(store.state, persisted))
  }

  const renderers = new Map()

  ipcMain.on(IPC_GET_STATE, event => {
    const contents = event.sender

    if (!renderers.has(contents.id)) {
      renderers.set(contents.id, contents)
      contents.once('destroyed', () => renderers.delete(contents.id))
    }

    event.returnValue = clone(store.state)
  })

  ipcMain.on(IPC_DISPATCH, (event, { type, payload }) => {
    store.dispatch(type, payload)
  })

  store.subscribe((mutation, state) => {
    savePersistedState(clone(state))

    const message = {
      type: mutation.type,
      payload: clone(mutation.payload)
    }

    renderers.forEach(contents => {
      if (!contents.isDestroyed()) {
        contents.send(IPC_MUTATION, message)
      }
    })
  })
}

function rendererProcessLogic (store) {
  const state = ipcRenderer.sendSync(IPC_GET_STATE)

  if (state) {
    store.replaceState(state)
  }

  const originalCommit = store.commit

  store.commit = () => {
    throw new Error('[vuex-sync] Direct commits are not allowed in renderer processes, use dispatch instead')
  }

  store.dispatch = (type, payload) => {
    ipcRenderer.send(IPC_DISPATCH, { type, payload: clone(payload) })

    return Promise.resolve()
  }

  ipcRenderer.on(IPC_MUTATION, (event, { type, payload }) => {
    originalCommit(type, payload)
  })
}

export function createElectronSync () {
  return store => {
    if (isMainProcess) {
      mainProcessLogic(store)
    } else {
      rendererProcessLogic(store)
    }
  }
}

export default createElectronSync
