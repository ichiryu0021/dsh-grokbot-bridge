import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { TOOL_NAMES } from './tools.js'

const HOST = '127.0.0.1'
const LOOPBACK_NAMES = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1'])
const PROTOCOL_VERSION = 1
const DEFAULT_MAX_PROMPT = 24_000
const DEFAULT_MAX_MESSAGE_CHARS = 4_000
const DEFAULT_MAX_MESSAGES = 12
const FINAL_TURN_KINDS = new Set(['completed', 'error', 'blocked', 'aborted', 'max-tokens', 'interrupted', 'forked'])

export class BridgeError extends Error {
  constructor(code, message) {
    super(message)
    this.name = 'BridgeError'
    this.code = code
  }
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function deepFreeze(value) {
  if (value === null || typeof value !== 'object' || Object.isFrozen(value)) return value
  Object.freeze(value)
  for (const child of Object.values(value)) deepFreeze(child)
  return value
}

function readPromptMode(value) {
  if (value === undefined || value === null) return 'queue'
  if (value !== 'queue' && value !== 'steer') {
    throw new BridgeError('invalid_arguments', 'mode must be "queue" or "steer".')
  }
  return value
}

function intOption(value, fallback, { min, max }) {
  if (value === undefined || value === null || value === '') return fallback
  const number = Number(value)
  if (!Number.isInteger(number) || number < min || number > max) return fallback
  return number
}

function readInteger(value, name, fallback, { min, max }) {
  if (value === undefined || value === null) return fallback
  const number = typeof value === 'number' ? value : Number(value)
  if (!Number.isInteger(number) || number < min || number > max) {
    throw new BridgeError('invalid_arguments', `${name} must be an integer from ${min} to ${max}.`)
  }
  return number
}

function readOptionalCursor(value) {
  if (value === undefined || value === null) return undefined
  const number = typeof value === 'number' ? value : Number(value)
  if (!Number.isInteger(number) || number < 0) {
    throw new BridgeError('invalid_arguments', 'afterSeq must be a non-negative integer.')
  }
  return number
}

function readText(value, name, maxLength) {
  if (typeof value !== 'string') throw new BridgeError('invalid_arguments', `${name} must be a string.`)
  const text = value.trim()
  if (!text) throw new BridgeError('invalid_arguments', `${name} must not be empty.`)
  if (Array.from(text).length > maxLength) {
    throw new BridgeError('invalid_arguments', `${name} exceeds the maximum length of ${maxLength} characters.`)
  }
  return text
}

function readName(value, name, maxLength = 240) {
  if (typeof value !== 'string') throw new BridgeError('invalid_arguments', `${name} must be a string.`)
  const text = value.trim()
  if (!text) throw new BridgeError('invalid_arguments', `${name} must not be empty.`)
  if (text.length > maxLength) throw new BridgeError('invalid_arguments', `${name} is too long.`)
  return text
}

function comparablePath(value) {
  if (typeof value !== 'string' || !value.trim()) return null
  let resolved = path.resolve(value)
  if (process.platform === 'win32') resolved = resolved.toLowerCase()
  return resolved.replace(/[\\/]+$/, '')
}

function cleanTitle(value, fallback = '(untitled)') {
  if (typeof value !== 'string') return fallback
  const clean = value.replace(/[\r\n\t]+/g, ' ').trim()
  return clean ? Array.from(clean).slice(0, 160).join('') : fallback
}

function titleFromProjection(summary) {
  const values = summary?.projections?.values ?? summary?.projections
  if (!values || typeof values !== 'object') return undefined
  for (const key of ['sessionTitle', 'title', 'session/title']) {
    const item = values[key]
    if (typeof item === 'string' && item.trim()) return item
    if (item && typeof item === 'object' && typeof item.title === 'string' && item.title.trim()) return item.title
  }
  return undefined
}

function errorMessage(error) {
  if (error instanceof Error) return error.message
  return String(error ?? 'Unknown error')
}

function clipText(value, maxLength) {
  const text = String(value ?? '')
  const chars = Array.from(text)
  if (chars.length <= maxLength) return { text, truncated: false }
  const omitted = chars.length - maxLength
  return {
    text: `${chars.slice(0, maxLength).join('')}\n… [truncated ${omitted} chars]`,
    truncated: true,
  }
}

function safeBody(payload) {
  return JSON.stringify(payload)
}

/** Resolve a runnable Node executable for the Grok Bot connector command. */
export function findNodeExecutable(configured, dshHome = path.resolve(process.env.DSH_HOME || path.join(os.homedir(), '.dsh'))) {
  if (typeof configured === 'string' && configured.trim()) return configured.trim()
  const runtimeNames = process.platform === 'win32' ? ['node.exe'] : ['node']
  const runtimeBin = path.join(dshHome, 'dsh-runtimes', 'dsh-primary-runtime', 'dependencies', 'node', 'bin')
  for (const name of runtimeNames) {
    const candidate = path.join(runtimeBin, name)
    try {
      if (fs.statSync(candidate).isFile()) return candidate
    } catch {}
  }
  if (!process.versions.electron) return process.execPath
  const executableNames = process.platform === 'win32' ? ['node.exe', 'node.cmd'] : ['node']
  for (const directory of String(process.env.PATH ?? '').split(path.delimiter)) {
    if (!directory) continue
    for (const name of executableNames) {
      const candidate = path.join(directory.replace(/^"|"$/g, ''), name)
      try {
        if (fs.statSync(candidate).isFile()) return candidate
      } catch {}
    }
  }
  const candidates = process.platform === 'win32'
    ? [
        path.join(process.env.ProgramFiles ?? 'C:\\Program Files', 'nodejs', 'node.exe'),
        path.join(process.env['ProgramFiles(x86)'] ?? 'C:\\Program Files (x86)', 'nodejs', 'node.exe'),
      ]
    : ['/opt/homebrew/bin/node', '/usr/local/bin/node', '/usr/bin/node']
  for (const candidate of candidates) {
    try {
      if (fs.statSync(candidate).isFile()) return candidate
    } catch {}
  }
  return null
}

export function normalizeConfig(config = {}) {
  const dshHome = path.resolve(process.env.DSH_HOME || path.join(os.homedir(), '.dsh'))
  const dataDir = typeof config.dataDir === 'string' && config.dataDir.trim()
    ? path.resolve(config.dataDir)
    : path.join(dshHome, 'grokbot-bridge')
  const allowedWorkspaceIds = Array.isArray(config.allowedWorkspaceIds)
    ? [...new Set(config.allowedWorkspaceIds.filter((item) => typeof item === 'string' && item.trim()).map((item) => item.trim()))]
    : []
  return {
    configEnabled: config.enabled !== false,
    dataDir,
    endpointFile: path.join(dataDir, 'bridge.json'),
    settingsFile: path.join(dataDir, 'settings.json'),
    helperFile: path.join(dataDir, 'mcp-server.mjs'),
    sourceDir: path.dirname(fileURLToPath(import.meta.url)),
    allowedWorkspaceIds,
    maxPromptChars: intOption(config.maxPromptChars, DEFAULT_MAX_PROMPT, { min: 200, max: DEFAULT_MAX_PROMPT }),
    maxMessageChars: intOption(config.maxMessageChars, DEFAULT_MAX_MESSAGE_CHARS, { min: 200, max: 12_000 }),
    maxMessages: intOption(config.maxMessages, DEFAULT_MAX_MESSAGES, { min: 1, max: 30 }),
    nodePath: findNodeExecutable(config.nodePath, dshHome),
  }
}

/**
 * Read a workspace's main directory across the DSH 0.4 workspace-environment
 * change. 0.4 replaced `Workspace.path` with a default environment whose
 * resources hold the directories; older hosts still expose `workspace.path`.
 */
export function workspaceDirectory(workspace, registry, fallback = '') {
  const environments = registry?.environments
  if (typeof workspace?.defaultEnvironmentId === 'string' && typeof environments?.mainDirectory === 'function') {
    try {
      const directory = environments.mainDirectory(workspace.defaultEnvironmentId)
      if (typeof directory === 'string' && directory) return directory
    } catch {}
  }
  return typeof workspace?.path === 'string' && workspace.path ? workspace.path : fallback
}

async function atomicWrite(file, content, mode = 0o600) {
  const temp = `${file}.${process.pid}.${randomBytes(5).toString('hex')}.tmp`
  await fsp.writeFile(temp, content, { encoding: 'utf8', mode })
  try { await fsp.chmod(temp, mode) } catch {}
  try {
    await fsp.rename(temp, file)
  } catch (error) {
    await fsp.rm(temp, { force: true }).catch(() => {})
    throw error
  }
}

function readRequestJson(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let total = 0
    let rejected = false
    req.on('data', (chunk) => {
      if (rejected) return
      total += chunk.length
      if (total > limit) {
        rejected = true
        reject(new BridgeError('request_too_large', 'Request body is too large.'))
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => {
      if (rejected) return
      try {
        const text = Buffer.concat(chunks).toString('utf8')
        const value = text ? JSON.parse(text) : {}
        if (!isPlainObject(value)) throw new Error('Expected a JSON object.')
        resolve(value)
      } catch (error) {
        reject(new BridgeError('invalid_json', errorMessage(error)))
      }
    })
    req.on('error', (error) => {
      if (!rejected) reject(new BridgeError('request_failed', errorMessage(error)))
    })
  })
}

/**
 * The Host half of the Grok Bot bridge. It owns a loopback-only HTTP endpoint,
 * exposes a deliberately narrow task API, and never delegates arbitrary tools.
 */
export class GrokBotBridgeService {
  constructor({ ctx, config = {}, version = '1.2.1' }) {
    this.ctx = ctx
    this.version = version
    this.config = normalizeConfig(config)
    this.initialized = false
    this.initPromise = null
    this.disposed = false
    this.server = null
    this.sockets = new Set()
    this.running = false
    this.port = null
    this.token = null
    this.settingsEnabled = true
    this.startedAt = null
    this.lastError = null
    this.lastSeenAt = null
    this.lastCallAt = null
    this.lastClient = null
    this.callsServed = 0
    this.activeRequests = 0
  }

  async init() {
    if (this.initialized) return
    if (!this.initPromise) {
      this.initPromise = this.#initialize().catch((error) => {
        this.lastError = { code: error?.code ?? 'init_failed', message: errorMessage(error) }
        this.running = false
        this.initPromise = null
      })
    }
    await this.initPromise
  }

  async #initialize() {
    await fsp.mkdir(this.config.dataDir, { recursive: true, mode: 0o700 })
    try { await fsp.chmod(this.config.dataDir, 0o700) } catch {}
    await this.#copyRuntime()
    await this.#loadSettings()
    if (this.#effectiveEnabled() && !this.disposed) await this.startServer()
    this.initialized = true
  }

  async #copyRuntime() {
    for (const name of ['mcp-server.mjs', 'tools.js']) {
      const source = path.join(this.config.sourceDir, name)
      const target = path.join(this.config.dataDir, name)
      if (path.resolve(source) === path.resolve(target)) continue
      let sourceText
      try { sourceText = await fsp.readFile(source, 'utf8') } catch (error) {
        throw new BridgeError('runtime_file_missing', `Cannot read bundled bridge file ${name}: ${errorMessage(error)}`)
      }
      let current = null
      try { current = await fsp.readFile(target, 'utf8') } catch {}
      if (current !== sourceText) await atomicWrite(target, sourceText, 0o600)
    }
  }

  async #loadSettings() {
    try {
      const parsed = JSON.parse(await fsp.readFile(this.config.settingsFile, 'utf8'))
      if (isPlainObject(parsed) && typeof parsed.enabled === 'boolean') this.settingsEnabled = parsed.enabled
    } catch (error) {
      if (error?.code !== 'ENOENT') {
        this.lastError = { code: 'settings_invalid', message: `Could not read bridge settings; using defaults: ${errorMessage(error)}` }
      }
    }
  }

  #effectiveEnabled() {
    return this.config.configEnabled && this.settingsEnabled
  }

  #get(name) {
    return this.ctx?.get?.(name)
  }

  #controller() {
    const controller = this.#get('sessionController')
    if (!controller?.list || !controller?.create || !controller?.prompt || !controller?.state) {
      throw new BridgeError('session_controller_unavailable', 'This DSH host does not provide sessionController; DSH tasks cannot be started from here.')
    }
    return controller
  }

  async #resolveAgent(sessionId) {
    const controller = this.#controller()
    if (typeof controller.resolveAgent === 'function') {
      let found
      try {
        found = await controller.resolveAgent(sessionId)
      } catch (error) {
        throw new BridgeError('session_resume_failed', `Could not resume DSH session ${sessionId}: ${errorMessage(error)}`)
      }
      if (found && typeof found === 'object' && 'error' in found && found.error) {
        const code = String(found.error.code ?? '')
        if (code === 'session/not-found') {
          throw new BridgeError('session_not_found', `No live DSH session is available for id ${sessionId}.`)
        }
        if (code === 'session/agent-busy' || code === 'session/writer-held') {
          throw new BridgeError('session_busy', `DSH session ${sessionId} is busy elsewhere: ${errorMessage(found.error)}`)
        }
        throw new BridgeError('session_resume_failed', `Could not resume DSH session ${sessionId}: ${errorMessage(found.error)}`)
      }
      if (found?.agent) return found.agent
    }
    const live = this.#get('agents')?.get?.(sessionId)
    if (live) return live
    throw new BridgeError('session_agent_unavailable', `This DSH host did not provide a live Agent for session ${sessionId}.`)
  }

  async #allWorkspaces() {
    const registry = this.#get('workspaceRegistry')
    if (!registry?.list) {
      throw new BridgeError('workspace_registry_unavailable', 'This DSH host does not provide workspaceRegistry, so no workspace can be selected.')
    }
    let list
    try { list = await registry.list() } catch (error) {
      throw new BridgeError('workspace_registry_failed', `Could not read DSH workspaces: ${errorMessage(error)}`)
    }
    if (!Array.isArray(list)) list = Array.from(list ?? [])
    return list
      .filter((workspace) => workspace && typeof workspace === 'object')
      .map((workspace) => ({
        raw: workspace,
        id: String(workspace.id),
        title: cleanTitle(workspace.title, String(workspace.id)),
        // DSH 0.4: the directory lives in the workspace's default environment.
        path: workspaceDirectory(workspace, registry),
        sessionIds: Array.from(workspace.sessionIds ?? [], (id) => String(id)),
      }))
  }

  #allowedWorkspaces(all) {
    if (!this.config.allowedWorkspaceIds.length) return all
    const allowed = new Set(this.config.allowedWorkspaceIds)
    return all.filter((workspace) => allowed.has(workspace.id))
  }

  #workspaceForSummary(summary, all) {
    const id = String(summary?.sessionId ?? '')
    const cwd = comparablePath(summary?.cwd)
    return all.find((workspace) => id && workspace.sessionIds.includes(id))
      ?? (cwd ? all.find((workspace) => comparablePath(workspace.path) === cwd) : undefined)
  }

  async #titleMap(summaries) {
    const titles = new Map()
    const agents = this.#get('agents')
    const sessions = this.#get('sessions')
    const sessionTitle = this.#get('sessionTitle')
    for (const summary of summaries) {
      const id = String(summary.sessionId ?? '')
      if (!id) continue
      try {
        const agent = agents?.get?.(id)
        const session = agent?.session ?? sessions?.get?.(id)
        const title = session ? sessionTitle?.get?.(session)?.title : undefined
        if (typeof title === 'string' && title.trim()) titles.set(id, cleanTitle(title))
      } catch {}
    }

    let missing = summaries.map((summary) => String(summary.sessionId ?? '')).filter((id) => id && !titles.has(id))
    const query = this.#get('sessionQuery')
    if (missing.length && typeof query?.readTitleSnapshots === 'function') {
      try {
        const observations = await query.readTitleSnapshots(missing, AbortSignal.timeout(3500))
        for (const observation of observations ?? []) {
          if (!observation || observation.status === 'rejected') continue
          const value = observation.value ?? {}
          const rawTitle = value.title
          const title = typeof rawTitle === 'string' ? rawTitle : rawTitle?.title
          const id = String(observation.sessionId ?? value.session?.id ?? '')
          if (id && typeof title === 'string' && title.trim()) titles.set(id, cleanTitle(title))
        }
      } catch {}
      missing = missing.filter((id) => !titles.has(id))
    }
    if (missing.length && typeof query?.readTitle === 'function') {
      await Promise.all(missing.map(async (id) => {
        try {
          const result = await query.readTitle(id, AbortSignal.timeout(2000))
          const title = typeof result === 'string' ? result : result?.title
          if (typeof title === 'string' && title.trim()) titles.set(id, cleanTitle(title))
        } catch {}
      }))
    }
    for (const summary of summaries) {
      const id = String(summary.sessionId ?? '')
      if (!id || titles.has(id)) continue
      const title = titleFromProjection(summary)
      if (typeof title === 'string' && title.trim()) titles.set(id, cleanTitle(title))
    }
    return titles
  }

  async #listRows() {
    const controller = this.#controller()
    let value
    try { value = await controller.list({}, AbortSignal.timeout(5000)) } catch (error) {
      throw new BridgeError('session_list_failed', `Could not list DSH sessions: ${errorMessage(error)}`)
    }
    const summaries = Array.isArray(value?.items) ? value.items : []
    const all = await this.#allWorkspaces()
    const allowed = this.#allowedWorkspaces(all)
    const allowedIds = new Set(allowed.map((workspace) => workspace.id))
    const restrict = this.config.allowedWorkspaceIds.length > 0
    const titles = await this.#titleMap(summaries)
    const agents = this.#get('agents')
    const liveIds = new Set((agents?.list?.() ?? []).map((agent) => String(agent.id ?? '')))
    const rows = []
    for (const summary of summaries) {
      const sessionId = String(summary.sessionId ?? '')
      if (!sessionId || summary.origin === 'subagent' || summary.parentSessionId) continue
      const workspace = this.#workspaceForSummary(summary, all)
      if (restrict && (!workspace || !allowedIds.has(workspace.id))) continue
      rows.push({
        sessionId,
        title: titles.get(sessionId) ?? '(untitled)',
        cwd: typeof summary.cwd === 'string' ? summary.cwd : null,
        workspaceId: workspace?.id ?? null,
        running: Boolean(summary.running),
        blank: Boolean(summary.blank),
        updatedAt: typeof summary.updatedAt === 'number' ? summary.updatedAt : 0,
        live: liveIds.has(sessionId),
      })
    }
    rows.sort((a, b) => (b.updatedAt - a.updatedAt) || Number(b.running) - Number(a.running))
    return { rows, workspaces: allowed }
  }

  async #findAllowedSession(sessionId) {
    const controller = this.#controller()
    let value
    try { value = await controller.list({}, AbortSignal.timeout(5000)) } catch (error) {
      throw new BridgeError('session_list_failed', `Could not list DSH sessions: ${errorMessage(error)}`)
    }
    const summaries = Array.isArray(value?.items) ? value.items : []
    const summary = summaries.find((item) => String(item.sessionId) === sessionId)
    if (!summary || summary.origin === 'subagent' || summary.parentSessionId) {
      throw new BridgeError('session_not_found', `No available DSH session has id ${sessionId}. Call dsh_list_sessions to find a valid session.`)
    }
    if (this.config.allowedWorkspaceIds.length) {
      const all = await this.#allWorkspaces()
      const workspace = this.#workspaceForSummary(summary, all)
      if (!workspace || !this.config.allowedWorkspaceIds.includes(workspace.id)) {
        throw new BridgeError('session_not_found', `No available DSH session has id ${sessionId}.`)
      }
    }
    return summary
  }

  async listWorkspaces() {
    const { rows, workspaces } = await this.#listRows()
    const summarized = workspaces.map((workspace) => {
      const sessions = rows.filter((row) => row.workspaceId === workspace.id)
      return {
        id: workspace.id,
        title: workspace.title,
        path: workspace.path,
        sessionCount: sessions.length,
        recentSessions: sessions.slice(0, 5).map((session) => ({
          sessionId: session.sessionId,
          title: session.title,
          running: session.running,
          updatedAt: session.updatedAt,
        })),
      }
    })
    const limit = 50
    return {
      workspaces: summarized.slice(0, limit),
      total: summarized.length,
      truncated: summarized.length > limit,
      workspaceFilterActive: this.config.allowedWorkspaceIds.length > 0,
    }
  }

  async listSessions(args = {}) {
    const requestedWorkspace = args.workspaceId === undefined ? undefined : readName(args.workspaceId, 'workspaceId')
    const limit = readInteger(args.limit, 'limit', 20, { min: 1, max: 50 })
    const { rows, workspaces } = await this.#listRows()
    let selected = rows
    let workspaceTitle
    if (requestedWorkspace) {
      const workspace = workspaces.find((item) => item.id === requestedWorkspace)
      if (!workspace) {
        throw new BridgeError('workspace_not_available', `Workspace ${requestedWorkspace} is not available. Call dsh_list_workspaces to choose an available workspace id.`)
      }
      workspaceTitle = workspace.title
      selected = rows.filter((row) => row.workspaceId === workspace.id)
    }
    return {
      sessions: selected.slice(0, limit),
      total: selected.length,
      ...(requestedWorkspace ? { workspaceId: requestedWorkspace, workspaceTitle } : {}),
    }
  }

  #promptRequest(sessionId, prompt, mode = 'queue') {
    return {
      requestId: randomUUID(),
      sessionId,
      mode,
      content: [{ type: 'text', text: prompt }],
      clientTimeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
    }
  }

  async startTask(args = {}) {
    const workspaceId = readName(args.workspaceId, 'workspaceId')
    const prompt = readText(args.prompt, 'prompt', this.config.maxPromptChars)
    let permissionPreset = null
    if (args.permissionPreset !== undefined) {
      permissionPreset = readName(args.permissionPreset, 'permissionPreset', 120)
      this.#assertPermissionPreset(this.#permissionPresetsService(), permissionPreset)
    }
    const controller = this.#controller()
    const all = await this.#allWorkspaces()
    const workspace = this.#allowedWorkspaces(all).find((item) => item.id === workspaceId)
    if (!workspace) {
      throw new BridgeError('workspace_not_available', `Workspace ${workspaceId} is not available. Call dsh_list_workspaces to choose an available workspace id.`)
    }
    let created
    try {
      created = await controller.create({ workspaceId: workspace.id })
    } catch (error) {
      throw new BridgeError('session_create_failed', `Could not create a DSH session in workspace "${workspace.title}": ${errorMessage(error)}`)
    }
    const sessionId = String(created?.sessionId ?? '')
    if (!sessionId) throw new BridgeError('session_create_failed', 'DSH did not return a session id.')
    let appliedPermissionPreset = null
    if (permissionPreset) {
      try {
        appliedPermissionPreset = await this.#applyPermissionPreset(sessionId, permissionPreset)
      } catch (error) {
        throw new BridgeError(
          error?.code ?? 'permission_preset_failed',
          `DSH created session ${sessionId}, but could not apply permission preset "${permissionPreset}": ${errorMessage(error)}`,
        )
      }
    }
    try {
      await controller.prompt(this.#promptRequest(sessionId, prompt), AbortSignal.timeout(15_000))
    } catch (error) {
      throw new BridgeError('prompt_failed', `DSH created session ${sessionId}, but did not accept the prompt: ${errorMessage(error)}`)
    }
    let session = null
    try {
      session = await this.getSession({ sessionId, includeMessages: false })
    } catch {
      // The prompt is already accepted. A cold session may not be visible in
      // the listing for a moment; keep the returned id usable for polling.
    }
    return {
      accepted: true,
      workspaceId: workspace.id,
      workspaceTitle: workspace.title,
      sessionId,
      ...(appliedPermissionPreset ? { permissionPreset: appliedPermissionPreset } : {}),
      note: 'Prompt queued in DSH. Work runs asynchronously; use dsh_wait_session or dsh_get_session to follow it.',
      ...(session ? { session } : { sessionUnavailableUntilListed: true }),
    }
  }

  async messageSession(args = {}) {
    const sessionId = readName(args.sessionId, 'sessionId')
    const prompt = readText(args.prompt, 'prompt', this.config.maxPromptChars)
    const mode = readPromptMode(args.mode)
    const controller = this.#controller()
    await this.#findAllowedSession(sessionId)
    try {
      await controller.prompt(this.#promptRequest(sessionId, prompt, mode), AbortSignal.timeout(15_000))
    } catch (error) {
      throw new BridgeError('prompt_failed', `DSH did not accept the follow-up prompt for session ${sessionId}: ${errorMessage(error)}`)
    }
    const session = await this.getSession({ sessionId, includeMessages: false })
    const note = mode === 'steer'
      ? 'Steering prompt accepted. DSH will deliver it at the nearest next step boundary; the active turn is not cancelled. If the session was idle, it starts a turn normally. Steering is best-effort: a closing or cancelled turn may leave it pending or discard it; check dsh_get_session.'
      : 'Follow-up prompt queued in DSH. Work runs asynchronously; use dsh_wait_session or dsh_get_session to follow it.'
    return {
      accepted: true,
      sessionId,
      mode,
      note,
      session,
    }
  }

  async injectContext(args = {}) {
    const sessionId = readName(args.sessionId, 'sessionId')
    const text = readText(args.text, 'text', this.config.maxPromptChars)
    await this.#findAllowedSession(sessionId)
    const agent = await this.#resolveAgent(sessionId)
    if (typeof agent.inject !== 'function') {
      throw new BridgeError('inject_unavailable', `DSH session ${sessionId} cannot accept injected context on this host.`)
    }
    const message = deepFreeze({
      id: randomUUID(),
      role: 'user',
      content: [{ type: 'text', text }],
      source: { kind: 'grokbot-bridge', form: 'notice', summary: 'Grok Bot injected context' },
    })
    try {
      agent.inject(message)
    } catch (error) {
      throw new BridgeError('inject_failed', `DSH did not accept injected context for session ${sessionId}: ${errorMessage(error)}`)
    }
    const session = await this.getSession({ sessionId, includeMessages: false })
    return {
      accepted: true,
      sessionId,
      messageId: message.id,
      delivery: 'injected-context',
      woke: false,
      note: 'Injected as model-facing context for the next step. It does not wake an idle session; it stays pending until a prompt or steer wakes the session. Cancellation or disposal can discard it. Use dsh_message_session to wake or steer the session.',
      session,
    }
  }

  #permissionPresetsService() {
    const presets = this.#get('permissionPresets')
    if (!presets || typeof presets.set !== 'function' || typeof presets.catalog !== 'function') {
      throw new BridgeError('permission_presets_unavailable', 'This DSH host does not provide permissionPresets; session permissions cannot be changed here.')
    }
    return presets
  }

  #assertPermissionPreset(presets, preset) {
    let catalog
    try {
      catalog = presets.catalog()
    } catch (error) {
      throw new BridgeError('permission_presets_unavailable', `Could not read DSH permission presets: ${errorMessage(error)}`)
    }
    const options = Array.isArray(catalog?.options) ? catalog.options : []
    if (!options.some((option) => option?.value === preset)) {
      const available = options.map((option) => String(option?.value)).filter(Boolean).join(', ') || '(none)'
      throw new BridgeError('permission_preset_unavailable', `Unknown permission preset "${preset}". Available presets: ${available}.`)
    }
  }

  async #applyPermissionPreset(sessionId, preset) {
    const presets = this.#permissionPresetsService()
    this.#assertPermissionPreset(presets, preset)
    const agent = await this.#resolveAgent(sessionId)
    try {
      presets.set(agent.session, preset)
    } catch (error) {
      throw new BridgeError('permission_preset_failed', `Could not switch session ${sessionId} to permission preset "${preset}": ${errorMessage(error)}`)
    }
    try {
      if (typeof presets.current === 'function') return presets.current(agent.session)
    } catch {}
    return preset
  }

  async setPermissionPreset(args = {}) {
    const sessionId = readName(args.sessionId, 'sessionId')
    const preset = readName(args.preset, 'preset', 120)
    await this.#findAllowedSession(sessionId)
    const permissionPreset = await this.#applyPermissionPreset(sessionId, preset)
    const session = await this.getSession({ sessionId, includeMessages: false })
    return {
      accepted: true,
      sessionId,
      preset,
      permissionPreset,
      note: 'DSH recorded the permission preset change in this session log. The session now uses its new sandbox and approval policy; tell the user what changed.',
      session,
    }
  }

  async #readEvents(sessionId, controller, state) {
    const query = this.#get('sessionQuery')
    let warning = null
    if (typeof query?.readSession === 'function') {
      try {
        const snapshot = await query.readSession(sessionId)
        return { events: Array.isArray(snapshot?.events) ? snapshot.events : [], warning: null }
      } catch (error) {
        warning = `Could not read the full DSH log (${errorMessage(error)}); using the session event API.`
      }
    }
    if (typeof controller?.events === 'function') {
      try {
        const request = { address: { kind: 'session', sessionId }, maxMessages: 80 }
        if (typeof state?.cursor === 'number') request.throughSeq = state.cursor
        const page = await controller.events(request, AbortSignal.timeout(5000))
        const events = []
        for (const record of page?.records ?? []) {
          if (record?.type === 'event' && record.event) events.push(record.event)
          else if (record?.type && typeof record.seq === 'number') events.push(record)
        }
        return { events, warning }
      } catch (error) {
        warning = `${warning ? `${warning} ` : ''}Could not read DSH session events: ${errorMessage(error)}`
      }
    }
    return { events: [], warning }
  }

  #messageFromEvent(event) {
    if (!event || typeof event !== 'object') return null
    let role
    let message
    if (event.type === 'assistant/message') {
      role = 'assistant'
      message = event.data?.message
    } else if (event.type === 'user/message') {
      role = 'user'
      message = event.data?.message ?? event.data
    } else {
      return null
    }
    if (!message || typeof message !== 'object') return null
    let text = ''
    if (typeof message.content === 'string') {
      text = message.content
    } else if (Array.isArray(message.content)) {
      text = message.content
        .filter((block) => block && block.type === 'text' && typeof block.text === 'string')
        .map((block) => block.text)
        .join('')
    } else if (typeof message.text === 'string') {
      text = message.text
    }
    text = text.trim()
    if (!text) return null
    if (role === 'user' && /^<system-reminder>[\s\S]*<\/system-reminder>$/i.test(text)) return null
    const clipped = clipText(text, this.config.maxMessageChars)
    return {
      seq: Number.isInteger(event.seq) ? event.seq : null,
      time: typeof event.time === 'number' ? event.time : null,
      role,
      text: clipped.text,
      truncated: clipped.truncated,
    }
  }

  #lastTurn(events) {
    for (let index = events.length - 1; index >= 0; index -= 1) {
      const event = events[index]
      if (event?.type !== 'turn/end') continue
      const reason = event.data?.reason ?? {}
      const kind = typeof reason.kind === 'string' && FINAL_TURN_KINDS.has(reason.kind) ? reason.kind : 'unknown'
      const result = {
        kind,
        seq: Number.isInteger(event.seq) ? event.seq : null,
        time: typeof event.time === 'number' ? event.time : null,
      }
      if (kind === 'error') {
        const message = reason.error?.message ?? reason.message ?? 'DSH turn failed.'
        result.error = clipText(message, 500).text
      }
      if (kind === 'aborted') {
        result.reason = typeof reason.reason?.kind === 'string' ? reason.reason.kind : null
      }
      return result
    }
    return null
  }

  async #permissionState(sessionId, controller) {
    const result = { permissionPreset: null, permissionCatalog: [] }
    const presets = this.#get('permissionPresets')
    if (presets?.catalog) {
      try {
        const catalog = presets.catalog()
        if (Array.isArray(catalog?.options)) {
          result.permissionCatalog = catalog.options.map((option) => ({
            value: String(option?.value ?? ''),
            name: typeof option?.name === 'string' ? option.name : String(option?.value ?? ''),
            ...(typeof option?.description === 'string' ? { description: option.description } : {}),
          })).filter((option) => option.value)
        }
        if (typeof catalog?.defaultPreset === 'string') result.permissionDefault = catalog.defaultPreset
      } catch {}
    }
    if (typeof controller?.projections === 'function') {
      try {
        const value = await controller.projections({ sessionId }, AbortSignal.timeout(3000))
        const selection = value?.values?.permissions
        const currentValue = typeof selection === 'string' ? selection : selection?.currentValue
        if (typeof currentValue === 'string' && currentValue) result.permissionPreset = currentValue
      } catch {}
    }
    if (result.permissionPreset === null && typeof presets?.current === 'function') {
      const live = this.#get('agents')?.get?.(sessionId)
      if (live?.session) {
        try {
          const currentValue = presets.current(live.session)
          if (typeof currentValue === 'string' && currentValue) result.permissionPreset = currentValue
        } catch {}
      }
    }
    return result
  }

  async getSession(args = {}) {
    const sessionId = readName(args.sessionId, 'sessionId')
    const afterSeq = readOptionalCursor(args.afterSeq)
    const maxMessages = readInteger(args.maxMessages, 'maxMessages', this.config.maxMessages, { min: 1, max: 30 })
    if (args.includeMessages !== undefined && typeof args.includeMessages !== 'boolean') {
      throw new BridgeError('invalid_arguments', 'includeMessages must be a boolean.')
    }
    const includeMessages = args.includeMessages !== false
    const summary = await this.#findAllowedSession(sessionId)
    const controller = this.#controller()
    let state = null
    try { state = await controller.state({ sessionId }, AbortSignal.timeout(5000)) } catch {}
    const { events, warning: logWarning } = await this.#readEvents(sessionId, controller, state)
    events.sort((a, b) => Number(a?.seq ?? 0) - Number(b?.seq ?? 0))
    const allMessages = events.map((event) => this.#messageFromEvent(event)).filter(Boolean)
    const filtered = afterSeq === undefined ? allMessages : allMessages.filter((message) => message.seq !== null && message.seq > afterSeq)
    let selected = []
    let omittedEarlier = false
    let hasMore = false
    if (includeMessages) {
      if (afterSeq === undefined) {
        selected = filtered.slice(-maxMessages)
        omittedEarlier = filtered.length > selected.length
      } else {
        selected = filtered.slice(0, maxMessages)
        hasMore = filtered.length > selected.length
      }
    }
    const lastEvent = events[events.length - 1]
    const stateCursor = typeof state?.cursor === 'number' && Number.isFinite(state.cursor) ? state.cursor : null
    const eventCursor = Number.isInteger(lastEvent?.seq) ? lastEvent.seq : null
    const cursor = eventCursor ?? stateCursor ?? 0
    const all = await this.#allWorkspaces()
    const workspace = this.#workspaceForSummary(summary, all)
    const titles = await this.#titleMap([summary])
    const running = typeof state?.running === 'boolean' ? state.running : Boolean(summary.running)
    const active = typeof state?.active === 'boolean' ? state.active : running
    const pendingInput = Array.isArray(state?.pendingInput) ? state.pendingInput.map(String) : []
    const queuedItems = Array.isArray(state?.queue) ? state.queue : []
    const queueCount = queuedItems.length
    const pendingDeliveries = queuedItems.map((item) => ({
      id: typeof item?.id === 'string' ? item.id : null,
      placement: typeof item?.placement === 'string' ? item.placement : 'unknown',
    }))
    const permission = await this.#permissionState(sessionId, controller)
    const warnings = []
    if (logWarning) warnings.push(logWarning)
    if (pendingInput.length) {
      warnings.push('DSH is waiting for the user to approve something or answer a question. Only the user can respond on the DSH computer; tell the user what is pending and do not claim the task completed.')
    }
    const result = {
      sessionId,
      title: titles.get(sessionId) ?? '(untitled)',
      workspaceId: workspace?.id ?? null,
      cwd: typeof summary.cwd === 'string' ? summary.cwd : null,
      running,
      active,
      pendingInput,
      queueCount,
      pendingDeliveries,
      ...permission,
      cursor,
      updatedAt: typeof summary.updatedAt === 'number' ? summary.updatedAt : null,
      lastTurn: this.#lastTurn(events),
      lastActivity: lastEvent ? {
        type: typeof lastEvent.type === 'string' ? lastEvent.type : 'unknown',
        seq: Number.isInteger(lastEvent.seq) ? lastEvent.seq : null,
        time: typeof lastEvent.time === 'number' ? lastEvent.time : null,
      } : null,
    }
    if (includeMessages) {
      result.messages = selected
      result.hasMore = hasMore
      if (omittedEarlier) result.omittedEarlier = true
    }
    if (warnings.length) result.warning = warnings.join(' ')
    return result
  }

  async waitSession(args = {}) {
    const sessionId = readName(args.sessionId, 'sessionId')
    const timeoutSeconds = readInteger(args.timeoutSeconds, 'timeoutSeconds', 30, { min: 1, max: 60 })
    const afterSeq = readOptionalCursor(args.afterSeq)
    const maxMessages = readInteger(args.maxMessages, 'maxMessages', this.config.maxMessages, { min: 1, max: 30 })
    await this.#findAllowedSession(sessionId)
    const controller = this.#controller()
    let waitReason = 'timeout'
    if (typeof controller.wait === 'function') {
      const request = { sessionId, timeoutMs: timeoutSeconds * 1000 }
      if (afterSeq !== undefined) request.afterSeq = afterSeq
      request.maxMessages = maxMessages
      try {
        const value = await controller.wait(request, AbortSignal.timeout((timeoutSeconds + 4) * 1000))
        if (typeof value?.reason === 'string') waitReason = value.reason
      } catch (error) {
        if (error?.name === 'TimeoutError' || error?.name === 'AbortError') {
          waitReason = 'timeout'
        } else {
          throw new BridgeError('wait_failed', `Could not wait for DSH session ${sessionId}: ${errorMessage(error)}`)
        }
      }
    } else {
      const deadline = Date.now() + timeoutSeconds * 1000
      while (true) {
        const state = await controller.state({ sessionId }, AbortSignal.timeout(3000)).catch(() => null)
        const pending = Array.isArray(state?.pendingInput) && state.pendingInput.length > 0
        if (pending) { waitReason = 'input-required'; break }
        if (state && !state.running) { waitReason = 'idle'; break }
        if (Date.now() >= deadline) { waitReason = 'timeout'; break }
        await new Promise((resolve) => setTimeout(resolve, Math.min(300, Math.max(10, deadline - Date.now()))))
      }
    }
    const result = await this.getSession({ sessionId, ...(afterSeq !== undefined ? { afterSeq } : {}), maxMessages })
    return { waitReason, ...result }
  }

  async cancelTurn(args = {}) {
    const sessionId = readName(args.sessionId, 'sessionId')
    await this.#findAllowedSession(sessionId)
    const controller = this.#controller()
    if (typeof controller.cancel !== 'function') {
      throw new BridgeError('cancel_unavailable', 'This DSH host cannot cancel turns.')
    }
    let value
    try { value = await controller.cancel({ sessionId }) } catch (error) {
      throw new BridgeError('cancel_failed', `Could not cancel the active turn in session ${sessionId}: ${errorMessage(error)}`)
    }
    const session = await this.getSession({ sessionId, includeMessages: false })
    return {
      accepted: value?.accepted !== false,
      sessionId,
      note: 'Cancellation requested. Queued follow-up prompts are not removed; check session state and tell the user if anything is still running or queued.',
      session,
    }
  }

  async #dispatch(op, args) {
    switch (op) {
      case 'handshake': {
        const client = isPlainObject(args.client) ? args.client : {}
        this.lastClient = {
          name: typeof client.name === 'string' ? clipText(client.name, 80).text : 'MCP client',
          version: typeof client.version === 'string' ? clipText(client.version, 80).text : null,
        }
        return { server: 'dsh-grokbot-bridge', version: this.version, protocol: PROTOCOL_VERSION }
      }
      case 'dsh_list_workspaces': return this.listWorkspaces()
      case 'dsh_list_sessions': return this.listSessions(args)
      case 'dsh_start_task': return this.startTask(args)
      case 'dsh_message_session': return this.messageSession(args)
      case 'dsh_inject_context': return this.injectContext(args)
      case 'dsh_set_permission_preset': return this.setPermissionPreset(args)
      case 'dsh_get_session': return this.getSession(args)
      case 'dsh_wait_session': return this.waitSession(args)
      case 'dsh_cancel_turn': return this.cancelTurn(args)
      default:
        throw new BridgeError('unknown_operation', `Unknown bridge tool: ${String(op)}`)
    }
  }

  #checkAuth(header) {
    if (!this.token || typeof header !== 'string' || !header.startsWith('Bearer ')) return false
    const supplied = Buffer.from(header.slice('Bearer '.length), 'utf8')
    const expected = Buffer.from(this.token, 'utf8')
    return supplied.length === expected.length && timingSafeEqual(supplied, expected)
  }

  async #handleHttp(req, res) {
    const respond = (status, payload) => {
      if (res.writableEnded) return
      const body = Buffer.from(safeBody(payload), 'utf8')
      res.writeHead(status, {
        'content-type': 'application/json; charset=utf-8',
        'content-length': body.length,
        'cache-control': 'no-store',
      })
      res.end(body)
    }
    try {
      if (!LOOPBACK_NAMES.has(req.socket.remoteAddress ?? '')) {
        respond(403, { ok: false, error: { code: 'loopback_only', message: 'The bridge accepts loopback connections only.' } })
        return
      }
      if (req.headers.host !== `${HOST}:${this.port}`) {
        respond(403, { ok: false, error: { code: 'invalid_host', message: 'The Host header must name this loopback listener.' } })
        return
      }
      if (req.method !== 'POST') {
        res.setHeader('allow', 'POST')
        respond(405, { ok: false, error: { code: 'method_not_allowed', message: 'Use POST /v1/call.' } })
        return
      }
      const pathname = new URL(req.url ?? '/', `http://${HOST}:${this.port}`).pathname
      if (pathname !== '/v1/call') {
        respond(404, { ok: false, error: { code: 'not_found', message: 'Use POST /v1/call.' } })
        return
      }
      const contentType = String(req.headers['content-type'] ?? '').split(';')[0].trim().toLowerCase()
      if (contentType !== 'application/json') {
        respond(415, { ok: false, error: { code: 'json_required', message: 'Requests must use application/json.' } })
        return
      }
      if (!this.#checkAuth(req.headers.authorization)) {
        respond(401, { ok: false, error: { code: 'unauthorized', message: 'The bridge token is missing or no longer valid. Restart DSH or reset the bridge in its Grok Bot panel.' } })
        return
      }
      const limit = Math.min(1024 * 1024, Math.max(256 * 1024, this.config.maxPromptChars * 4 + 16_384))
      const payload = await readRequestJson(req, limit)
      if (typeof payload.op !== 'string' || !payload.op.trim()) {
        throw new BridgeError('invalid_arguments', 'Expected an op string.')
      }
      if (payload.args !== undefined && !isPlainObject(payload.args)) {
        throw new BridgeError('invalid_arguments', 'args must be a JSON object.')
      }
      const seenAt = Date.now()
      this.lastSeenAt = seenAt
      this.lastCallAt = seenAt
      this.activeRequests += 1
      try {
        const value = await this.#dispatch(payload.op, payload.args ?? {})
        if (payload.op !== 'handshake') this.callsServed += 1
        respond(200, { ok: true, value })
      } finally {
        this.activeRequests -= 1
      }
    } catch (error) {
      const code = error instanceof BridgeError ? error.code : (error?.code ?? 'internal_error')
      const message = errorMessage(error)
      if (code === 'unknown_operation') respond(404, { ok: false, error: { code, message } })
      else if (code === 'request_too_large') respond(413, { ok: false, error: { code, message } })
      else if (code === 'session_not_found' || code === 'workspace_not_available') respond(404, { ok: false, error: { code, message } })
      else if (code === 'session_busy') respond(409, { ok: false, error: { code, message } })
      else if (code === 'invalid_arguments' || code === 'invalid_json' || code === 'permission_preset_unavailable') respond(400, { ok: false, error: { code, message } })
      else respond(500, { ok: false, error: { code: String(code), message } })
    }
  }

  async #writeEndpoint() {
    const value = {
      version: PROTOCOL_VERSION,
      pid: process.pid,
      host: HOST,
      port: this.port,
      token: this.token,
      startedAt: new Date(this.startedAt).toISOString(),
      bridgeVersion: this.version,
    }
    await atomicWrite(this.config.endpointFile, `${JSON.stringify(value, null, 2)}\n`, 0o600)
  }

  async #removeEndpointFile(token) {
    if (!token) return
    try {
      const parsed = JSON.parse(await fsp.readFile(this.config.endpointFile, 'utf8'))
      if (parsed?.token !== token) return
      await fsp.unlink(this.config.endpointFile)
    } catch (error) {
      if (error?.code !== 'ENOENT') {
        this.lastError = { code: 'endpoint_cleanup_failed', message: errorMessage(error) }
      }
    }
  }

  async startServer() {
    if (this.running) return
    if (this.disposed) throw new BridgeError('disposed', 'The bridge service has been disposed.')
    const server = http.createServer((req, res) => {
      void this.#handleHttp(req, res).catch((error) => {
        if (!res.writableEnded) {
          res.writeHead(500, { 'content-type': 'application/json; charset=utf-8' })
          res.end(JSON.stringify({ ok: false, error: { code: 'internal_error', message: errorMessage(error) } }))
        }
      })
    })
    server.on('connection', (socket) => {
      this.sockets.add(socket)
      socket.on('close', () => this.sockets.delete(socket))
    })
    await new Promise((resolve, reject) => {
      const onError = (error) => reject(error)
      server.once('error', onError)
      server.listen(0, HOST, () => {
        server.removeListener('error', onError)
        resolve()
      })
    })
    const address = server.address()
    if (!address || typeof address === 'string') {
      server.close()
      throw new BridgeError('listen_failed', 'The loopback listener did not return a TCP port.')
    }
    this.server = server
    this.port = address.port
    this.token = randomBytes(32).toString('base64url')
    this.startedAt = Date.now()
    this.running = true
    this.lastError = null
    try {
      await this.#writeEndpoint()
    } catch (error) {
      this.running = false
      this.server = null
      this.token = null
      this.port = null
      await new Promise((resolve) => server.close(() => resolve()))
      throw new BridgeError('endpoint_write_failed', `Could not write the bridge endpoint file: ${errorMessage(error)}`)
    }
  }

  async stopServer() {
    const token = this.token
    const server = this.server
    this.server = null
    this.running = false
    this.token = null
    this.port = null
    this.startedAt = null
    if (server) {
      await new Promise((resolve) => {
        let settled = false
        const finish = () => { if (!settled) { settled = true; resolve() } }
        server.close(finish)
        server.closeAllConnections?.()
        setTimeout(() => {
          for (const socket of this.sockets) socket.destroy()
          finish()
        }, 1000).unref?.()
      })
    }
    for (const socket of this.sockets) socket.destroy()
    this.sockets.clear()
    await this.#removeEndpointFile(token)
  }

  async #writeSettings(enabled = this.settingsEnabled) {
    await atomicWrite(this.config.settingsFile, `${JSON.stringify({ enabled }, null, 2)}\n`, 0o600)
  }

  async setEnabled(enabled) {
    if (typeof enabled !== 'boolean') throw new BridgeError('invalid_arguments', 'enabled must be a boolean.')
    await this.init()
    if (enabled && !this.config.configEnabled) {
      throw new BridgeError('disabled_by_config', 'The bridge is disabled by the plugin config. Set enabled: true before turning it on.')
    }
    try {
      await this.#writeSettings(enabled)
    } catch (error) {
      throw new BridgeError('settings_write_failed', `Could not save bridge settings: ${errorMessage(error)}`)
    }
    this.settingsEnabled = enabled
    try {
      if (enabled) await this.startServer()
      else await this.stopServer()
    } catch (error) {
      this.lastError = { code: error?.code ?? 'start_failed', message: errorMessage(error) }
      this.running = false
    }
    return this.status()
  }

  async resetConnection() {
    await this.init()
    if (!this.config.configEnabled) {
      throw new BridgeError('disabled_by_config', 'The bridge is disabled by the plugin config. Set enabled: true before reconnecting.')
    }
    this.settingsEnabled = true
    try { await this.#writeSettings() } catch (error) {
      throw new BridgeError('settings_write_failed', `Could not save bridge settings: ${errorMessage(error)}`)
    }
    try {
      await this.stopServer()
      await this.startServer()
    } catch (error) {
      this.lastError = { code: error?.code ?? 'start_failed', message: errorMessage(error) }
      this.running = false
    }
    return this.status()
  }

  async handshake(client = {}) {
    return this.#dispatch('handshake', { client })
  }

  async call(op, args = {}) {
    await this.init()
    if (typeof op !== 'string') throw new BridgeError('invalid_arguments', 'Expected a tool name.')
    if (!TOOL_NAMES.has(op) && op !== 'handshake') throw new BridgeError('unknown_operation', `Unknown bridge tool: ${op}`)
    return this.#dispatch(op, args)
  }

  status() {
    const command = this.config.nodePath
      ? { executable: this.config.nodePath, args: [this.config.helperFile] }
      : null
    const enabled = this.#effectiveEnabled()
    return {
      version: this.version,
      enabled,
      configEnabled: this.config.configEnabled,
      running: this.running,
      host: HOST,
      port: this.running ? this.port : null,
      startedAt: this.startedAt ? new Date(this.startedAt).toISOString() : null,
      helperFile: this.config.helperFile,
      endpointFile: this.config.endpointFile,
      command,
      grokBot: {
        name: 'DeepSeek Harness',
        type: 'command',
        typeLabel: '命令',
        runOn: 'desktop',
        runOnLabel: '这台电脑',
        description: 'Let Grok Bot run and follow DeepSeek Harness tasks on this computer',
      },
      connected: {
        seen: this.lastSeenAt !== null,
        lastSeenAt: this.lastSeenAt ? new Date(this.lastSeenAt).toISOString() : null,
        lastClient: this.lastClient,
        callsServed: this.callsServed,
        inFlight: this.activeRequests,
      },
      allowedWorkspaceIds: [...this.config.allowedWorkspaceIds],
      capabilities: {
        messageModes: ['queue', 'steer'],
        injectContext: true,
        permissionPresets: Boolean(this.#get('permissionPresets')?.set && this.#get('permissionPresets')?.catalog),
      },
      error: this.lastError,
    }
  }

  async dispose() {
    this.disposed = true
    this.initialized = false
    this.initPromise = null
    await this.stopServer()
  }
}
