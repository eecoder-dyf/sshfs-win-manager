/*
 * Minimal OpenSSH client config (~/.ssh/config) parser.
 *
 * Supports:
 *  - "Key Value", "Key=Value" and quoted values
 *  - Host blocks with multiple patterns, wildcards (* ?) and negation (!)
 *  - "Match all" blocks (other Match criteria cannot be evaluated and are skipped)
 *  - Include directives (relative paths, ~ and wildcards in the file name)
 *  - First-obtained-value-wins semantics, like ssh itself
 *  - Tokens %h %r %u %d %p %% and ~ in HostName / IdentityFile / ProxyJump
 *  - ProxyJump (single alias, user@host:port, IPv6, comma-separated multi-hop, chained hops)
 */
import fs from 'fs'
import os from 'os'
import path from 'path'

const MAX_INCLUDE_DEPTH = 16
const MAX_JUMP_DEPTH = 10

const DEFAULT_IDENTITY_FILES = ['id_ed25519', 'id_ecdsa', 'id_rsa', 'id_dsa']

export function defaultSshConfigPath () {
  return path.join(os.homedir(), '.ssh', 'config')
}

function localUserName () {
  try {
    return os.userInfo().username
  } catch (e) {
    return process.env.USERNAME || process.env.USER || ''
  }
}

function splitArgs (str) {
  const args = []
  let current = ''
  let inQuotes = false
  let hasToken = false

  for (const ch of str) {
    if (ch === '"') {
      inQuotes = !inQuotes
      hasToken = true
    } else if (!inQuotes && /\s/.test(ch)) {
      if (hasToken) {
        args.push(current)
        current = ''
        hasToken = false
      }
    } else {
      current += ch
      hasToken = true
    }
  }

  if (hasToken) {
    args.push(current)
  }

  return args
}

function parseLine (raw) {
  const line = raw.trim()

  if (line === '' || line.startsWith('#')) {
    return null
  }

  const match = line.match(/^([A-Za-z][A-Za-z0-9]*)\s*(?:=\s*|\s+)(.*)$/)

  if (!match) {
    return null
  }

  return {
    key: match[1].toLowerCase(),
    args: splitArgs(match[2])
  }
}

function globToRegExp (glob) {
  const escaped = glob
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*/g, '.*')
    .replace(/\?/g, '.')

  return new RegExp(`^${escaped}$`, 'i')
}

function expandTilde (p) {
  if (p === '~') {
    return os.homedir()
  }

  if (p.startsWith('~/') || p.startsWith('~\\')) {
    return path.join(os.homedir(), p.substr(2))
  }

  return p
}

function expandIncludePaths (pattern, baseDir) {
  let p = expandTilde(pattern)

  if (!path.isAbsolute(p)) {
    p = path.join(baseDir, p)
  }

  const dir = path.dirname(p)
  const base = path.basename(p)

  if (!/[*?]/.test(base)) {
    return [p]
  }

  try {
    const re = globToRegExp(base)

    return fs.readdirSync(dir)
      .filter(f => re.test(f))
      .sort()
      .map(f => path.join(dir, f))
  } catch (e) {
    return []
  }
}

/*
 * Reads a config file into a tree of entries:
 *   { type: 'host', patterns: [] }
 *   { type: 'match', args: [] }
 *   { type: 'option', key, args: [] }
 *   { type: 'include', entries: [] }
 */
function readEntries (file, baseDir, depth) {
  const content = fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')
  const entries = []

  content.split(/\r?\n/).forEach(raw => {
    const parsed = parseLine(raw)

    if (!parsed) {
      return
    }

    switch (parsed.key) {
      case 'host':
        entries.push({ type: 'host', patterns: parsed.args })
        break

      case 'match':
        entries.push({ type: 'match', args: parsed.args.map(a => a.toLowerCase()) })
        break

      case 'include':
        if (depth >= MAX_INCLUDE_DEPTH) {
          break
        }

        parsed.args.forEach(pattern => {
          expandIncludePaths(pattern, baseDir).forEach(includedFile => {
            try {
              entries.push({
                type: 'include',
                entries: readEntries(includedFile, baseDir, depth + 1)
              })
            } catch (e) {
              // Missing include files are silently ignored, like ssh does
            }
          })
        })
        break

      default:
        entries.push({ type: 'option', key: parsed.key, args: parsed.args })
    }
  })

  return entries
}

function matchHostPatterns (patterns, alias) {
  let matched = false

  for (const pattern of patterns) {
    const negated = pattern.startsWith('!')
    const re = globToRegExp(negated ? pattern.substr(1) : pattern)

    if (re.test(alias)) {
      if (negated) {
        return false
      }

      matched = true
    }
  }

  return matched
}

function collectAliases (entries, aliases) {
  entries.forEach(entry => {
    if (entry.type === 'host') {
      entry.patterns
        .filter(p => !/[*?!]/.test(p))
        .forEach(p => {
          if (!aliases.some(a => a.toLowerCase() === p.toLowerCase())) {
            aliases.push(p)
          }
        })
    }

    if (entry.type === 'include') {
      collectAliases(entry.entries, aliases)
    }
  })

  return aliases
}

function evaluate (entries, alias, options) {
  let active = true

  entries.forEach(entry => {
    switch (entry.type) {
      case 'host':
        active = matchHostPatterns(entry.patterns, alias)
        break

      case 'match':
        // Only "Match all" can be evaluated statically
        active = entry.args.length === 1 && entry.args[0] === 'all'
        break

      case 'include':
        if (active) {
          evaluate(entry.entries, alias, options)
        }
        break

      case 'option':
        if (!active || entry.args.length === 0) {
          break
        }

        if (entry.key === 'identityfile') {
          options.identityfile = options.identityfile || []
          options.identityfile.push(entry.args[0])
        } else if (!(entry.key in options)) {
          options[entry.key] = entry.args.join(' ')
        }
        break
    }
  })

  return options
}

function expandTokens (value, ctx) {
  return expandTilde(value).replace(/%([%hrudp])/g, (all, token) => {
    switch (token) {
      case '%': return '%'
      case 'h': return ctx.hostName
      case 'r': return ctx.user
      case 'u': return ctx.localUser
      case 'd': return os.homedir()
      case 'p': return String(ctx.port)
      default: return all
    }
  })
}

function findDefaultIdentityFile () {
  const sshDir = path.join(os.homedir(), '.ssh')

  for (const name of DEFAULT_IDENTITY_FILES) {
    const file = path.join(sshDir, name)

    if (fs.existsSync(file)) {
      return file
    }
  }

  return null
}

function parseJumpDestination (spec) {
  const trimmed = spec.trim()
  let user = null
  let rest = trimmed

  const atIndex = rest.lastIndexOf('@')

  if (atIndex !== -1) {
    user = rest.slice(0, atIndex) || null
    rest = rest.slice(atIndex + 1)
  }

  let host = ''
  let port = null

  if (rest.startsWith('[')) {
    const closeBracket = rest.indexOf(']')

    if (closeBracket === -1) {
      return null
    }

    host = rest.slice(1, closeBracket)
    const afterBracket = rest.slice(closeBracket + 1)

    if (afterBracket.startsWith(':')) {
      const parsedPort = parseInt(afterBracket.slice(1), 10)

      if (!Number.isInteger(parsedPort) || parsedPort < 1 || parsedPort > 65535) {
        return null
      }

      port = parsedPort
    } else if (afterBracket !== '') {
      return null
    }
  } else {
    const colonIndex = rest.lastIndexOf(':')

    if (colonIndex !== -1 && rest.indexOf(':') === colonIndex) {
      host = rest.slice(0, colonIndex)
      const parsedPort = parseInt(rest.slice(colonIndex + 1), 10)

      if (!Number.isInteger(parsedPort) || parsedPort < 1 || parsedPort > 65535) {
        return null
      }

      port = parsedPort
    } else {
      host = rest
    }
  }

  if (!host) {
    return null
  }

  return { user, host, port }
}

function resolveIdentityFile (options, ctx, warnings, labelPrefix = '') {
  if (options.identityfile && options.identityfile[0].toLowerCase() !== 'none') {
    const identityFile = path.normalize(expandTokens(options.identityfile[0], ctx))

    if (!fs.existsSync(identityFile)) {
      warnings.push(`${labelPrefix}Identity file not found: ${identityFile}`)
    }

    return { identityFile, fromConfig: true }
  }

  return { identityFile: findDefaultIdentityFile(), fromConfig: false }
}

function resolveJumpHosts (entries, proxyJumpValue, parentCtx, visited, warnings, depth = 0) {
  if (!proxyJumpValue || proxyJumpValue.toLowerCase() === 'none') {
    return []
  }

  if (depth >= MAX_JUMP_DEPTH) {
    warnings.push(`ProxyJump chain exceeds maximum depth (${MAX_JUMP_DEPTH})`)
    return []
  }

  const expanded = expandTokens(proxyJumpValue, parentCtx)
  const specs = expanded.split(',').map(s => s.trim()).filter(Boolean)
  const localUser = localUserName()
  const resolved = []

  specs.forEach((spec, index) => {
    const dest = parseJumpDestination(spec)

    if (!dest) {
      warnings.push(`Invalid ProxyJump entry: "${spec}"`)
      return
    }

    const hopKey = dest.host.toLowerCase()

    if (visited.has(hopKey)) {
      warnings.push(`Circular ProxyJump reference detected: "${dest.host}"`)
      return
    }

    const hopOpts = evaluate(entries, dest.host, {})
    const hopCtx = {
      hostName: dest.host,
      user: dest.user || hopOpts.user || localUser,
      localUser,
      port: dest.port || parseInt(hopOpts.port, 10) || 22
    }

    if (hopOpts.hostname) {
      hopCtx.hostName = expandTokens(hopOpts.hostname, hopCtx)
    }

    const { identityFile } = resolveIdentityFile(
      hopOpts,
      hopCtx,
      warnings,
      `Jump host "${dest.host}": `
    )

    // In OpenSSH, "ProxyJump hop1,hop2" respects hop1's own ProxyJump before hop1,
    // while subsequent hops in a comma-separated list are reached via the preceding hop.
    if (index === 0 && hopOpts.proxyjump && hopOpts.proxyjump.toLowerCase() !== 'none') {
      const nextVisited = new Set(visited)
      nextVisited.add(hopKey)

      const nestedHops = resolveJumpHosts(
        entries,
        hopOpts.proxyjump,
        hopCtx,
        nextVisited,
        warnings,
        depth + 1
      )

      resolved.push(...nestedHops)
    }

    if (hopOpts.proxycommand && hopOpts.proxycommand.toLowerCase() !== 'none') {
      warnings.push(`Jump host "${dest.host}": ProxyCommand is not supported and will be ignored`)
    }

    resolved.push({
      name: dest.host,
      host: hopCtx.hostName,
      user: hopCtx.user,
      port: hopCtx.port,
      keyFile: identityFile || ''
    })
  })

  return resolved
}

function resolveHost (entries, alias) {
  const options = evaluate(entries, alias, {})
  const localUser = localUserName()
  const warnings = []

  const ctx = {
    hostName: alias,
    user: options.user || localUser,
    localUser,
    port: parseInt(options.port, 10) || 22
  }

  if (options.hostname) {
    ctx.hostName = expandTokens(options.hostname, ctx)
  }

  if (!options.user) {
    warnings.push(`No User set, using local user name "${localUser}"`)
  }

  const { identityFile, fromConfig: identityFileFromConfig } = resolveIdentityFile(options, ctx, warnings)

  const visited = new Set([alias.toLowerCase()])
  const jumpHosts = resolveJumpHosts(entries, options.proxyjump, ctx, visited, warnings)

  if (options.proxycommand && options.proxycommand.toLowerCase() !== 'none') {
    warnings.push('ProxyCommand is not supported and will be ignored')
  }

  return {
    alias,
    hostName: ctx.hostName,
    user: ctx.user,
    port: ctx.port,
    identityFile,
    identityFileFromConfig,
    jumpHosts,
    warnings
  }
}

/*
 * Parses an ssh config file and returns the resolved settings of every
 * concrete (non-wildcard) host alias defined in it.
 */
export function parseSshConfig (configPath = defaultSshConfigPath()) {
  const resolvedPath = path.resolve(expandTilde(configPath))
  const entries = readEntries(resolvedPath, path.dirname(resolvedPath), 0)

  return collectAliases(entries, []).map(alias => resolveHost(entries, alias))
}

export default parseSshConfig
