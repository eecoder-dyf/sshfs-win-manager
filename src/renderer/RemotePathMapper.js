/*
 * Bidirectional mapping between mounted Windows drive paths and remote SSH paths,
 * plus safe POSIX shell helpers for opening an interactive SSH session at a path.
 */
import path from 'path'

export function getActiveDrive (conn) {
  if (!conn || conn.status !== 'connected') {
    return null
  }

  const raw = conn.mountPoint === 'auto' ? conn.preferredMountPoint : conn.mountPoint

  if (!raw || typeof raw !== 'string') {
    return null
  }

  const match = raw.trim().match(/^([A-Za-z]):?\\?$/)

  return match ? `${match[1].toUpperCase()}:` : null
}

export function getActiveDrives (connections) {
  const drives = new Set()

  ;(connections || []).forEach(conn => {
    const drive = getActiveDrive(conn)

    if (drive) {
      drives.add(drive)
    }
  })

  return Array.from(drives).sort()
}

export function normalizePosixPath (p) {
  if (!p) {
    return ''
  }

  let normalized = String(p).replace(/\\/g, '/').trim()

  if (normalized === '~' || normalized === '~/') {
    return '~'
  }

  // Collapse repeated slashes without stripping a single leading slash
  normalized = normalized.replace(/\/+/g, '/')

  if (normalized.length > 1 && normalized.endsWith('/')) {
    normalized = normalized.slice(0, -1)
  }

  return normalized
}

function joinPosix (base, rel) {
  const cleanRel = String(rel || '').replace(/\\/g, '/').replace(/^\/+/, '')

  if (!cleanRel || cleanRel === '.') {
    return normalizePosixPath(base) || '~'
  }

  const cleanBase = normalizePosixPath(base)

  if (!cleanBase || cleanBase === '~') {
    return `~/${cleanRel}`
  }

  if (cleanBase === '/') {
    return `/${cleanRel}`
  }

  return `${cleanBase}/${cleanRel}`
}

function getEffectiveMountRoot (conn) {
  const folder = normalizePosixPath(conn.folder || '~')
  const home = conn.resolvedHome ? normalizePosixPath(conn.resolvedHome) : ''

  if (!folder || folder === '~') {
    return home || '~'
  }

  if (folder.startsWith('~/')) {
    return home ? joinPosix(home, folder.slice(2)) : folder
  }

  return folder
}

/*
 * Returns all known POSIX root prefixes for a connection so both "~/..." and
 * "<resolvedHome>/..." match the same mapped drive.
 */
function getMatchRoots (conn) {
  const folder = normalizePosixPath(conn.folder || '~')
  const home = conn.resolvedHome ? normalizePosixPath(conn.resolvedHome) : ''
  const roots = []

  if (!folder || folder === '~') {
    if (home) {
      roots.push(home)
    }
    roots.push('~')
  } else if (folder.startsWith('~/')) {
    const sub = folder.slice(2)

    if (home) {
      roots.push(joinPosix(home, sub))
    }
    roots.push(folder)
  } else {
    roots.push(folder)

    // If the user explicitly set an absolute path under the known home dir, also allow "~/"
    if (home && (folder === home || folder.startsWith(`${home}/`))) {
      const rel = folder === home ? '' : folder.slice(home.length + 1)
      roots.push(rel ? `~/${rel}` : '~')
    }
  }

  return Array.from(new Set(roots))
}

function normalizeLocalInput (localPath) {
  if (!localPath || typeof localPath !== 'string') {
    return ''
  }

  let cleaned = localPath.trim().replace(/^"(.*)"$/, '$1')

  // Guard against trailing "\." added in Explorer registry commands for drive roots
  if (/^[A-Za-z]:\\\.?$/.test(cleaned)) {
    return `${cleaned[0].toUpperCase()}:\\`
  }

  cleaned = path.win32.normalize(cleaned)

  if (cleaned.length > 3 && cleaned.endsWith('\\')) {
    cleaned = cleaned.slice(0, -1)
  }

  return cleaned
}

export function localToRemote (localPath, connections) {
  const normalized = normalizeLocalInput(localPath)
  const driveMatch = normalized.match(/^([A-Za-z]:)(?:\\(.*))?$/)

  if (!driveMatch) {
    return null
  }

  const drive = driveMatch[1].toUpperCase()
  const relWin = driveMatch[2] || ''
  const conn = (connections || []).find(c => getActiveDrive(c) === drive)

  if (!conn) {
    return null
  }

  const relativePath = relWin === '.' ? '' : relWin.replace(/\\/g, '/')
  const root = getEffectiveMountRoot(conn)
  const remotePath = joinPosix(root, relativePath)

  return {
    conn,
    drive,
    localPath: normalized,
    relativePath,
    remotePath,
    fullRemotePath: `${conn.user}@${conn.host}:${remotePath}`
  }
}

export function parseRemoteInput (input) {
  let raw = String(input || '').trim()

  if ((raw.startsWith('"') && raw.endsWith('"')) || (raw.startsWith('\'') && raw.endsWith('\''))) {
    raw = raw.slice(1, -1).trim()
  }

  if (!raw) {
    return null
  }

  // Bare POSIX or home-relative path
  if (raw.startsWith('/') || raw === '~' || raw.startsWith('~/')) {
    return {
      user: null,
      host: null,
      path: normalizePosixPath(raw)
    }
  }

  // IPv6 host: [user@][::1]:path
  const v6Match = raw.match(/^(?:([^@\s]+)@)?\[([^\]]+)\]:(.*)$/)

  if (v6Match) {
    return {
      user: v6Match[1] || null,
      host: v6Match[2],
      path: normalizePosixPath(v6Match[3] || '~')
    }
  }

  // user@host:path or alias:path (avoid mistaking Windows drive letter like G:\foo)
  const hostMatch = raw.match(/^(?:([^@\s:]+)@)?([^:\s/\\]+):(.*)$/)

  if (hostMatch) {
    const user = hostMatch[1] || null
    const host = hostMatch[2]
    const rest = hostMatch[3]

    if (!user && host.length === 1 && /^[A-Za-z]$/.test(host) && (rest.startsWith('\\') || rest.startsWith('/') || rest === '')) {
      return null
    }

    return {
      user,
      host,
      path: normalizePosixPath(rest || '~')
    }
  }

  return null
}

function matchPathPrefix (targetPath, root) {
  if (targetPath === root) {
    return ''
  }

  if (root === '/') {
    return targetPath.startsWith('/') ? targetPath.slice(1) : null
  }

  if (targetPath.startsWith(`${root}/`)) {
    return targetPath.slice(root.length + 1)
  }

  return null
}

function hostMatchesConnection (parsed, conn) {
  if (!parsed.host) {
    return true
  }

  const wanted = parsed.host.toLowerCase()
  const hostMatches = String(conn.host || '').toLowerCase() === wanted ||
    String(conn.name || '').toLowerCase() === wanted

  if (!hostMatches) {
    return false
  }

  if (parsed.user && conn.user !== parsed.user) {
    return false
  }

  return true
}

export function resolveRemoteToLocal (input, connections) {
  const parsed = parseRemoteInput(input)

  if (!parsed) {
    return { parsed: null, matches: [], disconnectedMatches: [] }
  }

  const matches = []
  const disconnectedMatches = []

  ;(connections || []).forEach(conn => {
    if (!hostMatchesConnection(parsed, conn)) {
      return
    }

    const roots = getMatchRoots(conn)
    let best = null

    roots.forEach(root => {
      const rel = matchPathPrefix(parsed.path, root)

      if (rel !== null && (!best || root.length > best.root.length)) {
        best = { root, rel }
      }
    })

    if (!best) {
      return
    }

    const drive = getActiveDrive(conn)
    const relWin = best.rel ? best.rel.replace(/\//g, '\\') : ''

    if (drive) {
      matches.push({
        conn,
        drive,
        remoteRoot: best.root,
        remotePath: parsed.path,
        localPath: relWin ? `${drive}\\${relWin}` : `${drive}\\`
      })
    } else {
      disconnectedMatches.push({
        conn,
        remoteRoot: best.root,
        remotePath: parsed.path,
        relativePath: relWin
      })
    }
  })

  // Prefer the most specific (longest) remote root match
  matches.sort((a, b) => b.remoteRoot.length - a.remoteRoot.length)
  disconnectedMatches.sort((a, b) => b.remoteRoot.length - a.remoteRoot.length)

  return { parsed, matches, disconnectedMatches }
}

export function escapePosixSingleQuoted (str) {
  return `'${String(str).replace(/'/g, '\'\\\'\'')}'`
}

export function buildRemoteCdCommand (remoteDir) {
  const normalized = normalizePosixPath(remoteDir || '~')
  // eslint-disable-next-line no-template-curly-in-string
  const startShell = 'exec "${SHELL:-/bin/sh}" -l'

  if (!normalized || normalized === '~') {
    return `cd ~ && ${startShell}`
  }

  if (normalized.startsWith('~/')) {
    return `cd ~/${escapePosixSingleQuoted(normalized.slice(2))} && ${startShell}`
  }

  return `cd ${escapePosixSingleQuoted(normalized)} && ${startShell}`
}
