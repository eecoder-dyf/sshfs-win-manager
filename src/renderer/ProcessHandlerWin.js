import { exec, spawn } from 'child_process'
import net from 'net'

import { dirname, join } from 'path'
import { existsSync as fileExistsSync } from 'fs'

function normalizeRemoteFolder (folder) {
  const trimmed = (folder || '').trim()

  if (trimmed === '' || trimmed === '~' || trimmed === '~/') {
    return ''
  }

  if (trimmed.startsWith('~/')) {
    return trimmed.substr(2)
  }

  return trimmed
}

function formatForwardHost (host) {
  return host.includes(':') && !host.startsWith('[') ? `[${host}]` : host
}

function getFreePort () {
  return new Promise((resolve, reject) => {
    const server = net.createServer()

    server.unref()
    server.on('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      const port = address && address.port

      server.close(err => {
        if (err) {
          reject(err)
        } else {
          resolve(port)
        }
      })
    })
  })
}

class ProcessHandlerWin {
  constructor (settings) {
    this.settings = settings
    this.tunnelPidsByProcess = new Map()
  }

  buildChildEnv () {
    const env = {
      PATH: dirname(this.settings.sshfsBinary)
    }

    if (process.env.SSH_AUTH_SOCK) {
      env.SSH_AUTH_SOCK = process.env.SSH_AUTH_SOCK
    }

    return env
  }

  createJumpTunnel (sshBinary, hop, connectHost, connectPort, forwardHost, forwardPort, connUuid, retry = true) {
    return getFreePort().then(localPort => new Promise((resolve, reject) => {
      const label = hop.name || hop.host
      const connectTimeout = Math.max(5, Math.min(15, parseInt(this.settings.processTrackTimeout, 10) || 15))
      const args = [
        '-F', '/dev/null',
        '-N',
        '-T',
        '-v',
        '-oExitOnForwardFailure=yes',
        '-oBatchMode=yes',
        '-oStrictHostKeyChecking=no',
        '-oUserKnownHostsFile=/dev/null',
        '-oServerAliveInterval=30',
        '-oServerAliveCountMax=3',
        `-oConnectTimeout=${connectTimeout}`,
        `-p${connectPort}`
      ]

      if (hop.keyFile) {
        args.push('-i', hop.keyFile.replace(/\\/g, '/'))
      }

      const destination = hop.user ? `${hop.user}@${connectHost}` : connectHost

      args.push(
        '-L',
        `127.0.0.1:${localPort}:${formatForwardHost(forwardHost)}:${forwardPort}`,
        destination
      )

      console.log(`{${connUuid}} tunnel (${label}):`, `"${sshBinary}" ${args.join(' ')}`)

      const tunnelProc = spawn(sshBinary, args, {
        env: this.buildChildEnv()
      })

      let settled = false
      let debugOutput = ''
      let lastDebugMessage = ''

      const settleResolve = value => {
        if (!settled) {
          settled = true
          resolve(value)
        }
      }

      const settleReject = err => {
        if (!settled) {
          settled = true
          reject(err)
        }
      }

      tunnelProc.on('error', err => {
        settleReject(new Error(`Jump host "${label}" failed to start: ${err.message}`))
      })

      tunnelProc.stderr.on('data', data => {
        const text = data.toString().trim()

        console.log(`{${connUuid}} tunnel (${label}) stderr:`, text)

        debugOutput += '\n' + text
        debugOutput = debugOutput.substr(-1024)
        lastDebugMessage = text

        if (text.includes('Local forwarding listening on')) {
          settleResolve({ proc: tunnelProc, localPort })
        }
      })

      tunnelProc.on('close', exitCode => {
        console.log(`{${connUuid}} tunnel (${label}) exit:`, exitCode)

        if (settled) {
          return
        }

        if (retry && /Address already in use|Could not request local forwarding/i.test(debugOutput)) {
          this.createJumpTunnel(sshBinary, hop, connectHost, connectPort, forwardHost, forwardPort, connUuid, false)
            .then(settleResolve)
            .catch(settleReject)
          return
        }

        if (debugOutput.includes('Permission denied')) {
          settleReject(new Error(`Jump host "${label}": Permission denied (check user and key file)`))
          return
        }

        if (debugOutput.includes('Could not resolve hostname')) {
          settleReject(new Error(`Jump host "${label}": Could not resolve hostname "${connectHost}"`))
          return
        }

        settleReject(new Error(`Jump host "${label}" failed: ${lastDebugMessage || `exit code ${exitCode}`}`))
      })
    }))
  }

  async createTunnelChain (conn, jumpHosts) {
    const sshBinary = join(dirname(this.settings.sshfsBinary), 'ssh.exe')

    if (!fileExistsSync(sshBinary)) {
      throw new Error(`SSH binary not found at "${sshBinary}". Check your settings`)
    }

    const tunnelPids = []
    let viaHost = jumpHosts[0].host
    let viaPort = parseInt(jumpHosts[0].port, 10) || 22

    try {
      for (let i = 0; i < jumpHosts.length; i++) {
        const hop = jumpHosts[i]
        const next = i < jumpHosts.length - 1
          ? jumpHosts[i + 1]
          : { host: conn.host, port: conn.port }

        const { proc, localPort } = await this.createJumpTunnel(
          sshBinary,
          hop,
          viaHost,
          viaPort,
          next.host,
          parseInt(next.port, 10) || 22,
          conn.uuid
        )

        tunnelPids.push(proc.pid)
        viaHost = '127.0.0.1'
        viaPort = localPort
      }

      return { targetHost: viaHost, targetPort: viaPort, tunnelPids }
    } catch (error) {
      await this.terminatePids(tunnelPids)
      throw error
    }
  }

  terminatePids (pids) {
    if (!pids || pids.length === 0) {
      return Promise.resolve()
    }

    return Promise.all(
      pids.map(pid => new Promise(resolve => {
        exec(`taskkill /PID ${pid} /T /F`, () => {
          resolve()
        })
      }))
    )
  }

  probeRemoteHome (conn, targetHost, targetPort) {
    return new Promise(resolve => {
      const folder = (conn.folder || '').trim()

      if (conn.authType !== 'key-file' || (folder !== '' && folder !== '~' && !folder.startsWith('~/'))) {
        resolve(null)
        return
      }

      const sshBinary = join(dirname(this.settings.sshfsBinary), 'ssh.exe')

      if (!fileExistsSync(sshBinary)) {
        resolve(null)
        return
      }

      const args = [
        '-F', '/dev/null',
        '-T',
        '-oBatchMode=yes',
        '-oStrictHostKeyChecking=no',
        '-oUserKnownHostsFile=/dev/null',
        '-oConnectTimeout=5',
        `-p${parseInt(targetPort, 10) || 22}`
      ]

      if (conn.keyFile) {
        args.push('-i', conn.keyFile.replace(/\\/g, '/'))
      }

      const destination = conn.user ? `${conn.user}@${targetHost}` : targetHost
      args.push(destination, 'pwd')

      const probeProc = spawn(sshBinary, args, {
        env: this.buildChildEnv()
      })

      let stdout = ''
      let settled = false

      const finish = value => {
        if (!settled) {
          settled = true
          resolve(value)
        }
      }

      const timer = setTimeout(() => {
        probeProc.kill()
        finish(null)
      }, 6000)

      probeProc.stdout.on('data', data => {
        stdout += data.toString()
      })

      probeProc.on('error', () => {
        clearTimeout(timer)
        finish(null)
      })

      probeProc.on('close', exitCode => {
        clearTimeout(timer)

        if (exitCode !== 0) {
          finish(null)
          return
        }

        const lines = stdout.split(/\r?\n/).map(l => l.trim()).filter(Boolean)
        const home = lines[lines.length - 1] || ''

        finish(home.startsWith('/') ? home : null)
      })
    })
  }

  async create (conn, onHomeResolved = null) {
    if (this.settings.sshfsBinary.endsWith('sshfs-win.exe')) {
      this.settings.sshfsBinary = this.settings.sshfsBinary.replace(/sshfs-win\.exe$/, 'sshfs.exe')
    }

    if (!fileExistsSync(this.settings.sshfsBinary)) {
      throw new Error(`SSHFS binary not found at "${this.settings.sshfsBinary}". Check your settings`)
    }

    let mountPoint = conn.mountPoint

    if (mountPoint === 'auto') {
      mountPoint = await this.getFirstAvailableDriveLetter(conn.preferredMountPoint)

      conn.preferredMountPoint = mountPoint
    }

    const jumpHosts = Array.isArray(conn.jumpHosts)
      ? conn.jumpHosts.filter(h => h && h.host)
      : []

    let targetHost = conn.host
    let targetPort = conn.port
    let tunnelPids = []

    if (jumpHosts.length > 0) {
      const tunnel = await this.createTunnelChain(conn, jumpHosts)

      targetHost = tunnel.targetHost
      targetPort = tunnel.targetPort
      tunnelPids = tunnel.tunnelPids
    }

    const remoteFolder = normalizeRemoteFolder(conn.folder)

    return new Promise((resolve, reject) => {
      let cmdArgs = [
        `${conn.user}@${targetHost}:${remoteFolder}`,
        mountPoint,
        `-p${targetPort}`,
        `-ovolname=${conn.name.substr(0, 32)}`,
        '-odebug',
        '-ologlevel=debug1',
        '-oStrictHostKeyChecking=no',
        '-oUserKnownHostsFile=/dev/null'
      ]

      if (tunnelPids.length > 0) {
        cmdArgs.push('-F', '/dev/null')
      }

      if (conn.advanced.customCmdlOptionsEnabled) {
        const optionalArgs = []

        conn.advanced.customCmdlOptions.forEach(arg => {
          cmdArgs = cmdArgs.filter(a => a.substr(2, arg.name.length) !== arg.name)

          if (arg.value !== '') {
            optionalArgs.push(`-o${arg.name}=${arg.value}`)
          } else {
            optionalArgs.push(`-o${arg.name}`)
          }
        })

        cmdArgs = [
          ...cmdArgs,
          ...optionalArgs
        ]
      } else {
        cmdArgs = [
          ...cmdArgs,
          ...[
            '-oidmap=user',
            '-ouid=-1',
            '-ogid=-1',
            '-oumask=000',
            '-ocreate_umask=000',
            '-omax_readahead=1GB',
            '-oallow_other',
            '-olarge_read',
            '-okernel_cache',
            '-ofollow_symlinks'
          ]
        ]
      }

      if (conn.advanced.reconnect && (!conn.advanced.customCmdlOptionsEnabled && !conn.advanced.customCmdlOptions.includes('-oreconnect'))) {
        cmdArgs.push('-oreconnect')
      }

      if (conn.authType === 'password' || conn.authType === 'password-ask') {
        cmdArgs.push('-oPreferredAuthentications=password')
        cmdArgs.push('-opassword_stdin')
      }

      if (conn.authType === 'key-file') {
        cmdArgs.push('-oPreferredAuthentications=publickey')
        cmdArgs.push(`-oIdentityFile="${conn.keyFile.replace(/\\/g, '/')}"`)
      }

      console.log('-'.repeat(80))
      console.log('date:', new Date().toISOString())
      console.log('conn:', `{${conn.uuid}}`, `(${conn.name})`)
      console.log('conntype:', conn.authType)
      console.log('cmd:', `"${this.settings.sshfsBinary}" ${cmdArgs.join(' ')}`)

      const sshfsProcess = spawn(this.settings.sshfsBinary, cmdArgs, {
        env: this.buildChildEnv()
      })

      if (tunnelPids.length > 0 && sshfsProcess.pid) {
        this.tunnelPidsByProcess.set(sshfsProcess.pid, tunnelPids)
      }

      if (conn.authType === 'password' || conn.authType === 'password-ask') {
        sshfsProcess.stdin.write(conn.password + '\n')
      }

      sshfsProcess.stdout.on('data', data => {
        console.log(`{${conn.uuid}} stdout:`, data.toString())
      })

      let debugOutput = ''
      let lastDebugMessage = ''
      let started = false

      sshfsProcess.stderr.on('data', data => {
        data = data.toString().trim()

        console.log(`{${conn.uuid}} stderr:`, data)

        debugOutput += data
        debugOutput = debugOutput.substr(-512)
        lastDebugMessage = data

        if (!started && data.includes('service sshfs has been started')) {
          started = true

          if (typeof onHomeResolved === 'function') {
            this.probeRemoteHome(conn, targetHost, targetPort).then(home => {
              if (home) {
                onHomeResolved(home)
              }
            })
          }

          resolve(sshfsProcess)
        }
      })

      sshfsProcess.on('error', err => {
        if (sshfsProcess.pid) {
          this.tunnelPidsByProcess.delete(sshfsProcess.pid)
        }

        this.terminatePids(tunnelPids)
        reject(err)
      })

      sshfsProcess.on('close', exitCode => {
        console.log(`{${conn.uuid}}`, 'exit:', exitCode)

        if (sshfsProcess.pid) {
          this.tunnelPidsByProcess.delete(sshfsProcess.pid)
        }

        this.terminatePids(tunnelPids)

        if (debugOutput.includes('no such identity')) {
          reject(new Error('Private key not found: ' + conn.keyFile))
        }

        if (debugOutput.includes('mount point in use')) {
          reject(new Error('Mount point in use'))
        }

        if (debugOutput.includes('Permission denied')) {
          if (conn.authType === 'key-file') {
            reject(new Error('Invalid user name'))
          } else {
            reject(new Error('Invalid user name or password'))
          }
        }

        if (debugOutput.includes('Permission denied')) {
          reject(new Error('Invalid user name or password'))
        }

        reject(new Error(lastDebugMessage))
      })
    })
  }

  terminate (pid) {
    const tunnelPids = this.tunnelPidsByProcess.get(pid) || []
    this.tunnelPidsByProcess.delete(pid)

    return this.terminatePids([pid, ...tunnelPids])
  }

  exists (pid) {
    return new Promise(resolve => {
      exec(`tasklist /FI "PID eq ${pid}"`, (err, stdout) => {
        if (!err) {
          if (stdout.toString().includes(pid)) {
            resolve(true)
          } else {
            resolve(false)
          }
        } else {
          resolve(false)
        }
      })
    })
  }

  getChildProcessPid (parentPid) {
    return new Promise((resolve, reject) => {
      const cmd = `powershell -NoProfile -NonInteractive -Command "Get-CimInstance Win32_Process -Filter \\"Name='sshfs.exe' AND ParentProcessId=${parentPid}\\" | Select-Object -First 1 -ExpandProperty ProcessId"`

      exec(cmd, (err, stdout) => {
        const pid = parseInt(stdout.toString().trim(), 10)

        if (!err && !isNaN(pid)) {
          resolve(pid)
        } else {
          reject(new Error('Process not found'))
        }
      })
    })
  }

  getLastSpawnedProcess () {
    return new Promise((resolve, reject) => {
      const cmd = 'powershell -NoProfile -NonInteractive -Command "Get-CimInstance Win32_Process -Filter \\"Name=\'sshfs.exe\'\\" | Sort-Object CreationDate -Descending | Select-Object -First 1 | ForEach-Object { \'{0}|{1}\' -f $_.ProcessId, $_.CreationDate.ToString(\'o\') }"'

      exec(cmd, (err, stdout) => {
        if (!err) {
          const output = stdout.toString().trim()

          if (!output) {
            return reject(new Error('Process not found'))
          }

          const [pidStr, dateStr] = output.split('|')
          const pid = parseInt(pidStr, 10)
          const creationDate = dateStr ? new Date(dateStr) : null

          resolve({ pid, creationDate })
        } else {
          reject(new Error('Process not found'))
        }
      })
    })
  }

  getFirstAvailableDriveLetter (preferredMountPoint = null) {
    return new Promise((resolve, reject) => {
      const cmd = 'powershell -NoProfile -NonInteractive -Command "(Get-CimInstance Win32_LogicalDisk).DeviceID"'

      exec(cmd, (err, stdout) => {
        const driveLetters = 'DEFGHIJKLMNOPQRSTUVWXYZ'.split('')

        if (!err) {
          const drivers = stdout.toString().trim().split(/\r?\n/)
            .map(i => i.trim().substr(0, 1).toUpperCase())
            .filter(Boolean)
          const availableDriveLetters = driveLetters.filter(i => !drivers.includes(i))

          if (preferredMountPoint && availableDriveLetters.includes(preferredMountPoint.substr(0, 1).toUpperCase())) {
            resolve(preferredMountPoint)
          } else if (availableDriveLetters.length > 0) {
            resolve(availableDriveLetters[0] + ':')
          } else {
            reject(new Error('No available drive letter found'))
          }
        } else {
          reject(new Error('Could not query logical disks'))
        }
      })
    })
  }
}

export default ProcessHandlerWin
