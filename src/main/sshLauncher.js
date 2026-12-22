/*
 * Launches an interactive local SSH terminal at the remote directory corresponding
 * to a file or folder inside a mounted SSHFS drive.
 */
import fs from 'fs'
import path from 'path'
import { spawn, execFileSync } from 'child_process'

import { parseSshConfig } from '../renderer/SshConfigParser'
import { buildRemoteCdCommand } from '../renderer/RemotePathMapper'

function fileOrLinkExists (filePath) {
  if (!filePath) {
    return false
  }

  if (fs.existsSync(filePath)) {
    return true
  }

  // Windows App Execution Aliases (eg. wt.exe) are reparse points where existsSync returns false
  try {
    fs.lstatSync(filePath)
    return true
  } catch (e) {
    return false
  }
}

function findOnPath (binary) {
  try {
    const output = execFileSync('where.exe', [binary], {
      encoding: 'utf8',
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'ignore']
    })

    const first = output.split(/\r?\n/).map(line => line.trim()).find(Boolean)

    return first && fileOrLinkExists(first) ? first : null
  } catch (e) {
    return null
  }
}

export function findLocalSshBinary () {
  const candidates = [
    'C:\\Program Files\\OpenSSH\\ssh.exe',
    'C:\\Windows\\System32\\OpenSSH\\ssh.exe'
  ]

  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return candidate
    }
  }

  return findOnPath('ssh.exe') || 'ssh.exe'
}

function findWindowsTerminal () {
  const localAppData = process.env.LOCALAPPDATA

  if (localAppData) {
    const candidate = path.join(localAppData, 'Microsoft', 'WindowsApps', 'wt.exe')

    if (fileOrLinkExists(candidate)) {
      return candidate
    }
  }

  return findOnPath('wt.exe')
}

function findMatchingConfigAlias (conn) {
  try {
    const hosts = parseSshConfig()
    const port = parseInt(conn.port, 10) || 22

    return hosts.find(h =>
      h.alias === conn.name &&
      String(h.hostName).toLowerCase() === String(conn.host).toLowerCase() &&
      h.user === conn.user &&
      parseInt(h.port, 10) === port
    ) || null
  } catch (e) {
    return null
  }
}

function formatJumpArg (jumpHosts) {
  return jumpHosts
    .filter(h => h && h.host)
    .map(h => {
      const hostPart = h.host.includes(':') && !h.host.startsWith('[') ? `[${h.host}]` : h.host
      const userPart = h.user ? `${h.user}@` : ''
      const portPart = h.port && parseInt(h.port, 10) !== 22 ? `:${h.port}` : ''

      return `${userPart}${hostPart}${portPart}`
    })
    .join(',')
}

function buildSshArgs (conn, remoteDir) {
  const remoteCmd = buildRemoteCdCommand(remoteDir)
  const aliasMatch = findMatchingConfigAlias(conn)

  if (aliasMatch) {
    return ['-t', aliasMatch.alias, remoteCmd]
  }

  const args = ['-t']
  const port = parseInt(conn.port, 10) || 22

  if (port !== 22) {
    args.push('-p', String(port))
  }

  if (conn.authType === 'key-file' && conn.keyFile) {
    args.push('-i', conn.keyFile)
  }

  if (Array.isArray(conn.jumpHosts) && conn.jumpHosts.length > 0) {
    const jumpSpec = formatJumpArg(conn.jumpHosts)

    if (jumpSpec) {
      args.push('-J', jumpSpec)
    }
  }

  const destination = conn.user ? `${conn.user}@${conn.host}` : conn.host
  args.push(destination, remoteCmd)

  return args
}

function resolveRemoteDirectory (localPath, remotePath) {
  let isFile = false

  try {
    isFile = fs.statSync(localPath).isFile()
  } catch (e) {
    isFile = false
  }

  if (!isFile) {
    return remotePath
  }

  if (!remotePath || remotePath === '~') {
    return '~'
  }

  if (remotePath.startsWith('~/')) {
    const subDir = path.posix.dirname(remotePath.slice(2))
    return !subDir || subDir === '.' ? '~' : `~/${subDir}`
  }

  const dir = path.posix.dirname(remotePath)
  return !dir || dir === '.' ? '/' : dir
}

function findPowerShellBinary () {
  const candidate = 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe'

  return fs.existsSync(candidate) ? candidate : 'powershell.exe'
}

function escapePwshSingleQuoted (str) {
  return `'${String(str).replace(/'/g, '\'\'')}'`
}

function quoteWinArg (str) {
  return `"${String(str).replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/;/g, '\\;')}"`
}

function encodePwshCommand (script) {
  return Buffer.from(script, 'utf16le').toString('base64')
}

function escapePwshNativeArg (str) {
  // PowerShell 5.1 strips unescaped double quotes when forwarding args to native EXEs
  return escapePwshSingleQuoted(String(str).replace(/"/g, '\\"'))
}

export function openSshAtRemotePath (conn, localPath, remotePath, onError = null) {
  const remoteDir = resolveRemoteDirectory(localPath, remotePath)
  const sshBinary = findLocalSshBinary()
  const sshArgs = buildSshArgs(conn, remoteDir)
  const wtBinary = findWindowsTerminal()
  const pwshBinary = findPowerShellBinary()
  const title = conn.name || conn.host

  // Run ssh via -EncodedCommand so spaces, quotes, $, &, ;, and Unicode paths never break.
  // Pause on non-zero exit so connection/path errors stay visible instead of closing instantly.
  const innerScript = [
    `& ${escapePwshSingleQuoted(sshBinary)} ${sshArgs.map(escapePwshNativeArg).join(' ')}`,
    'if ($LASTEXITCODE -ne 0) {',
    '  Write-Host ""',
    '  Read-Host "SSH exited with code $LASTEXITCODE. Press Enter to close"',
    '}'
  ].join('\n')
  const innerEncoded = encodePwshCommand(innerScript)
  const pwshArgsLiteral = `'-NoProfile', '-EncodedCommand', '${innerEncoded}'`

  // Launch through PowerShell Start-Process (ShellExecuteExW) so Windows App Execution Aliases
  // like wt.exe never fail with EACCES under CreateProcessW, with automatic fallback to PowerShell.
  // IMPORTANT: keep detached: false — detached: true + windowsHide: true causes PowerShell 5.1 to
  // exit silently with code 0 before executing -EncodedCommand.
  let launcherScript = `Start-Process -FilePath ${escapePwshSingleQuoted(pwshBinary)} -ArgumentList @(${pwshArgsLiteral})`

  if (wtBinary) {
    const wtTitle = escapePwshSingleQuoted(quoteWinArg(title))
    const wtPwsh = escapePwshSingleQuoted(pwshBinary)
    launcherScript = [
      'try {',
      `  Start-Process -FilePath ${escapePwshSingleQuoted(wtBinary)} -ArgumentList @('new-tab', '--title', ${wtTitle}, '--', ${wtPwsh}, ${pwshArgsLiteral}) -ErrorAction Stop`,
      '} catch {',
      `  Start-Process -FilePath ${escapePwshSingleQuoted(pwshBinary)} -ArgumentList @(${pwshArgsLiteral})`,
      '}'
    ].join('\n')
  }

  const child = spawn(
    pwshBinary,
    ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-EncodedCommand', encodePwshCommand(launcherScript)],
    {
      detached: false,
      stdio: 'ignore',
      windowsHide: true
    }
  )

  child.on('error', err => {
    if (typeof onError === 'function') {
      onError(err)
    } else {
      console.error('Could not launch SSH terminal:', err)
    }
  })

  return { terminal: wtBinary ? 'wt' : 'powershell', remoteDir, sshBinary }
}
