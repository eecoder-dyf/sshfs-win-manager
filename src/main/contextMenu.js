/*
 * Manages HKCU static Windows Explorer context menu entries for SSHFS-Win Manager.
 *
 * - Writes only under HKCU\Software\Classes (no admin rights, no COM DLL, no Explorer restart).
 * - Uses AppliesTo prefix matching against currently mounted drive letters so local disks
 *   never display the entries.
 * - Deletes all registry keys whenever no drives are mounted, the setting is disabled,
 *   or the app quits cleanly.
 */
import { execFile, execFileSync } from 'child_process'

const COPY_KEY_NAME = 'SSHFSWinManagerCopyPath'
const OPEN_SSH_KEY_NAME = 'SSHFSWinManagerOpenSSH'

const TARGETS = [
  { root: 'HKCU\\Software\\Classes\\*\\shell', placeholder: '%1', properties: ['System.ItemPathDisplay'] },
  { root: 'HKCU\\Software\\Classes\\Directory\\shell', placeholder: '%1\\.', properties: ['System.ItemPathDisplay'] },
  // Windows Explorer evaluates AppliesTo against an empty selection for Directory\Background,
  // so setting AppliesTo there hides the item unconditionally. It is still only registered
  // while at least one SSHFS drive is mounted and is removed on disconnect/exit.
  { root: 'HKCU\\Software\\Classes\\Directory\\Background\\shell', placeholder: '%V\\.', properties: null },
  { root: 'HKCU\\Software\\Classes\\Drive\\shell', placeholder: '%1\\.', properties: ['System.ParsingPath', 'System.ItemPathDisplay'] }
]

let lastSignature = null
let isShuttingDown = false
let syncQueue = Promise.resolve()

function runReg (args) {
  return new Promise(resolve => {
    execFile('reg.exe', args, { windowsHide: true }, () => {
      resolve()
    })
  })
}

function runRegSync (args) {
  try {
    execFileSync('reg.exe', args, { windowsHide: true, stdio: 'ignore' })
  } catch (e) {
    // Key may not exist yet
  }
}

function buildAppliesTo (drives, properties = ['System.ItemPathDisplay']) {
  const clauses = []

  properties.forEach(prop => {
    drives.forEach(d => {
      const letter = String(d).replace(/[:\\]/g, '').toUpperCase()
      clauses.push(`${prop}:~< "${letter}:\\"`)
    })
  })

  if (clauses.length === 1) {
    return clauses[0]
  }

  return `(${clauses.join(' OR ')})`
}

function buildCommand ({ execPath, appPath, isPackaged, flag, placeholder }) {
  const base = isPackaged
    ? `"${execPath}"`
    : `"${execPath}" "${appPath}"`

  // Use --flag=value so Chromium cannot reorder internal flags between the flag and its value
  return `${base} ${flag}="${placeholder}"`
}

function getAllKeyPaths () {
  const paths = []

  TARGETS.forEach(target => {
    paths.push(`${target.root}\\${COPY_KEY_NAME}`)
    paths.push(`${target.root}\\${OPEN_SSH_KEY_NAME}`)
  })

  return paths
}

export function clearContextMenuSync () {
  isShuttingDown = true

  getAllKeyPaths().forEach(keyPath => {
    runRegSync(['delete', keyPath, '/f'])
  })

  lastSignature = 'cleared'
}

export async function clearContextMenu () {
  for (const keyPath of getAllKeyPaths()) {
    await runReg(['delete', keyPath, '/f'])
  }

  lastSignature = 'cleared'
}

export function syncContextMenu (options) {
  syncQueue = syncQueue.then(() => doSyncContextMenu(options)).catch(() => {})
  return syncQueue
}

async function doSyncContextMenu ({ enabled, drives, execPath, appPath, isPackaged }) {
  if (isShuttingDown) {
    return
  }

  const cleanDrives = Array.from(new Set(
    (drives || [])
      .map(d => String(d).trim().toUpperCase().replace(/\\+$/, ''))
      .filter(d => /^[A-Z]:$/.test(d))
  )).sort()

  if (!enabled || cleanDrives.length === 0) {
    if (lastSignature === 'cleared') {
      return
    }

    await clearContextMenu()
    return
  }

  const signature = JSON.stringify({ cleanDrives, execPath, appPath, isPackaged })

  if (signature === lastSignature) {
    return
  }

  const items = [
    {
      keyName: COPY_KEY_NAME,
      label: 'Copy Remote Path (SSHFS)',
      flag: '--copy-remote-path'
    },
    {
      keyName: OPEN_SSH_KEY_NAME,
      label: 'Open Remote Path in SSH',
      flag: '--open-ssh-at'
    }
  ]

  for (const target of TARGETS) {
    const appliesTo = target.properties ? buildAppliesTo(cleanDrives, target.properties) : null

    for (const item of items) {
      if (isShuttingDown) {
        return
      }

      const keyPath = `${target.root}\\${item.keyName}`
      const command = buildCommand({
        execPath,
        appPath,
        isPackaged,
        flag: item.flag,
        placeholder: target.placeholder
      })

      await runReg(['add', keyPath, '/ve', '/d', item.label, '/f'])

      if (appliesTo) {
        await runReg(['add', keyPath, '/v', 'AppliesTo', '/d', appliesTo, '/f'])
      } else {
        await runReg(['delete', keyPath, '/v', 'AppliesTo', '/f'])
      }

      await runReg(['add', keyPath, '/v', 'Icon', '/d', `${execPath},0`, '/f'])
      await runReg(['add', `${keyPath}\\command`, '/ve', '/d', command, '/f'])
    }
  }

  if (!isShuttingDown) {
    lastSignature = signature
  }
}
