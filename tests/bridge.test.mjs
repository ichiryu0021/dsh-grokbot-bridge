import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { apply, createGrokBotBridge } from '../index.js'
import { findNodeExecutable, GrokBotBridgeService, workspaceDirectory } from '../src/bridgeService.js'
import { FakeHarness } from './fakeHarness.mjs'

const TOOL_NAMES = [
  'dsh_cancel_turn',
  'dsh_get_session',
  'dsh_inject_context',
  'dsh_list_sessions',
  'dsh_list_workspaces',
  'dsh_message_session',
  'dsh_set_permission_preset',
  'dsh_start_task',
  'dsh_wait_session',
]

async function startBridge({ config = {}, setup } = {}) {
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'dsh-grokbot-bridge-test-'))
  const harness = new FakeHarness()
  harness.addWorkspace('ws-a', 'Alpha project', path.join(root, 'alpha'))
  harness.addWorkspace('ws-b', 'Beta project', path.join(root, 'beta'))
  if (setup) await setup(harness, root)
  const service = new GrokBotBridgeService({
    ctx: harness,
    config: {
      dataDir: path.join(root, 'data'),
      nodePath: process.execPath,
      ...config,
    },
    version: '1.0.0-test',
  })
  await service.init()
  return {
    root,
    harness,
    service,
    async close() {
      await service.dispose()
      await fsp.rm(root, { recursive: true, force: true })
    },
  }
}

function httpCall(port, { op = 'handshake', args = {}, token, host, method = 'POST', contentType = 'application/json', pathname = '/v1/call' } = {}) {
  return new Promise((resolve, reject) => {
    const body = method === 'GET' ? '' : JSON.stringify({ op, args })
    const headers = {}
    if (host !== null) headers.host = host ?? `127.0.0.1:${port}`
    if (method !== 'GET') {
      headers['content-type'] = contentType
      headers['content-length'] = Buffer.byteLength(body)
    }
    if (token !== undefined) headers.authorization = `Bearer ${token}`
    const req = http.request({ hostname: '127.0.0.1', port, path: pathname, method, headers }, (res) => {
      const chunks = []
      res.on('data', (chunk) => chunks.push(chunk))
      res.on('end', () => {
        let parsed = null
        const text = Buffer.concat(chunks).toString('utf8')
        try { parsed = JSON.parse(text) } catch {}
        resolve({ status: res.statusCode, body: parsed, text })
      })
    })
    req.on('error', reject)
    if (method === 'GET') req.end()
    else req.end(body)
  })
}

class McpClient {
  constructor(child) {
    this.child = child
    this.nextId = 1
    this.pending = new Map()
    this.buffer = ''
    this.stderr = ''
    child.stdout.on('data', (chunk) => {
      this.buffer += chunk.toString('utf8')
      let index
      while ((index = this.buffer.indexOf('\n')) >= 0) {
        const line = this.buffer.slice(0, index).trim()
        this.buffer = this.buffer.slice(index + 1)
        if (!line) continue
        const message = JSON.parse(line)
        if (message.id !== undefined && this.pending.has(message.id)) {
          const pending = this.pending.get(message.id)
          this.pending.delete(message.id)
          clearTimeout(pending.timer)
          if (message.error) pending.reject(new Error(`${message.error.code}: ${message.error.message}`))
          else pending.resolve(message.result)
        }
      }
    })
    child.stderr.on('data', (chunk) => { this.stderr += chunk.toString('utf8') })
    child.once('exit', (code) => {
      for (const pending of this.pending.values()) {
        clearTimeout(pending.timer)
        pending.reject(new Error(`MCP server exited (${code}): ${this.stderr}`))
      }
      this.pending.clear()
    })
  }

  request(method, params, timeoutMs = 10_000) {
    const id = this.nextId++
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id)
        reject(new Error(`MCP request ${method} timed out. stderr: ${this.stderr}`))
      }, timeoutMs)
      this.pending.set(id, { resolve, reject, timer })
      this.child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`)
    })
  }

  notify(method, params) {
    this.child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method, params })}\n`)
  }

  async close() {
    if (this.child.exitCode !== null) return
    this.child.stdin.end()
    await new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.child.kill()
        resolve()
      }, 2000)
      this.child.once('exit', () => { clearTimeout(timer); resolve() })
    })
  }
}

async function mcpTool(client, name, args) {
  const result = await client.request('tools/call', { name, arguments: args }, 15_000)
  if (result.isError) throw new Error(`Tool ${name} failed: ${result.content?.[0]?.text}`)
  return { text: result.content[0].text, value: JSON.parse(result.content[0].text) }
}

test('initializes a loopback-only bridge with a private runtime endpoint and no token in status', async () => {
  const sandbox = await startBridge()
  try {
    const status = sandbox.service.status()
    assert.equal(status.running, true)
    assert.equal(status.enabled, true)
    assert.equal(status.host, '127.0.0.1')
    assert.ok(Number.isInteger(status.port) && status.port > 0)
    assert.equal(status.command.executable, process.execPath)
    assert.equal(status.command.args.length, 1)
    assert.equal(status.command.args[0], status.helperFile)
    assert.ok(fs.existsSync(status.helperFile))
    assert.ok(fs.existsSync(path.join(sandbox.root, 'data', 'tools.js')))
    const endpoint = JSON.parse(fs.readFileSync(status.endpointFile, 'utf8'))
    assert.equal(endpoint.host, '127.0.0.1')
    assert.equal(endpoint.port, status.port)
    assert.ok(endpoint.token.length >= 43)
    assert.equal(JSON.stringify(status).includes(endpoint.token), false)
    assert.equal(fs.existsSync(path.join(sandbox.root, 'data', 'settings.json')), false)
  } finally {
    await sandbox.close()
  }
})

test('loopback HTTP endpoint rejects missing auth, wrong tokens, wrong hosts, methods and content types', async () => {
  const sandbox = await startBridge()
  try {
    const status = sandbox.service.status()
    const endpoint = JSON.parse(fs.readFileSync(status.endpointFile, 'utf8'))
    assert.equal((await httpCall(status.port)).status, 401)
    assert.equal((await httpCall(status.port, { token: 'wrong-token' })).status, 401)
    assert.equal((await httpCall(status.port, { token: endpoint.token, host: 'evil.example' })).status, 403)
    assert.equal((await httpCall(status.port, { token: endpoint.token, method: 'GET' })).status, 405)
    assert.equal((await httpCall(status.port, { token: endpoint.token, op: 'dsh_list_workspaces', contentType: 'text/plain' })).status, 415)
    assert.equal((await httpCall(status.port, { token: endpoint.token, op: 'dsh_list_workspaces', pathname: '/other' })).status, 404)

    const handshake = await httpCall(status.port, {
      token: endpoint.token,
      op: 'handshake',
      args: { client: { name: 'Grok Bot test', version: '1.0.0' } },
    })
    assert.equal(handshake.status, 200)
    assert.equal(handshake.body.ok, true)
    assert.equal(sandbox.service.status().connected.seen, true)
    assert.equal(sandbox.service.status().connected.lastClient.name, 'Grok Bot test')
    assert.equal(sandbox.service.status().connected.callsServed, 0)

    const listed = await httpCall(status.port, { token: endpoint.token, op: 'dsh_list_workspaces' })
    assert.equal(listed.status, 200)
    assert.equal(listed.body.ok, true)
    assert.deepEqual(listed.body.value.workspaces.map((workspace) => workspace.id).sort(), ['ws-a', 'ws-b'])
    assert.equal(sandbox.service.status().connected.callsServed, 1)
    assert.equal(listed.text.includes(endpoint.token), false)
    const unknown = await httpCall(status.port, { token: endpoint.token, op: 'not_a_tool' })
    assert.equal(unknown.status, 404)
    assert.equal(sandbox.service.status().connected.callsServed, 1)
  } finally {
    await sandbox.close()
  }
})

test('stdio MCP server lists its tools and runs a DSH task over the authenticated local bridge', async () => {
  const sandbox = await startBridge()
  const status = sandbox.service.status()
  const child = spawn(process.execPath, [status.helperFile], {
    cwd: sandbox.root,
    env: { ...process.env, DSH_GROKBOT_ENDPOINT: status.endpointFile },
    stdio: ['pipe', 'pipe', 'pipe'],
  })
  const client = new McpClient(child)
  try {
    const initialized = await client.request('initialize', {
      protocolVersion: '2025-06-18',
      capabilities: {},
      clientInfo: { name: 'Grok Bot test client', version: '1.0.0' },
    })
    assert.equal(initialized.protocolVersion, '2025-06-18')
    assert.equal(initialized.serverInfo.name, 'dsh-grokbot-bridge')
    assert.match(initialized.instructions, /pendingInput/)
    client.notify('notifications/initialized', {})

    const listed = await client.request('tools/list', {})
    assert.deepEqual(listed.tools.map((tool) => tool.name).sort(), TOOL_NAMES)
    const workspaceTool = listed.tools.find((tool) => tool.name === 'dsh_list_workspaces')
    assert.equal(workspaceTool.inputSchema.additionalProperties, false)
    const messageTool = listed.tools.find((tool) => tool.name === 'dsh_message_session')
    assert.deepEqual(messageTool.inputSchema.properties.mode.enum, ['queue', 'steer'])
    const injectTool = listed.tools.find((tool) => tool.name === 'dsh_inject_context')
    assert.deepEqual(injectTool.inputSchema.required, ['sessionId', 'text'])

    const workspaces = await mcpTool(client, 'dsh_list_workspaces', {})
    assert.deepEqual(workspaces.value.workspaces.map((workspace) => workspace.id).sort(), ['ws-a', 'ws-b'])
    assert.equal(
      workspaces.value.workspaces.find((workspace) => workspace.id === 'ws-a').path,
      fs.realpathSync(path.join(sandbox.root, 'alpha')),
    )

    const started = await mcpTool(client, 'dsh_start_task', {
      workspaceId: 'ws-a',
      prompt: 'Run a quick check and report the result.',
    })
    assert.equal(started.value.accepted, true)
    assert.equal(started.value.workspaceId, 'ws-a')
    const sessionId = started.value.sessionId
    assert.match(sessionId, /^session-/)
    assert.equal(sandbox.harness.promptCalls.length, 1)

    const steered = await mcpTool(client, 'dsh_message_session', {
      sessionId,
      prompt: 'Change course before the next step.',
      mode: 'steer',
    })
    assert.equal(steered.value.mode, 'steer')
    assert.equal(sandbox.harness.promptCalls.at(-1).mode, 'steer')
    assert.match(steered.value.note, /not cancelled/i)
    const injected = await mcpTool(client, 'dsh_inject_context', {
      sessionId,
      text: 'Background fact: the build uses pnpm.',
    })
    assert.equal(injected.value.accepted, true)
    assert.equal(injected.value.woke, false)

    setTimeout(() => sandbox.harness.finish(sessionId, 'Quick check passed.'), 80).unref()
    const waited = await mcpTool(client, 'dsh_wait_session', { sessionId, timeoutSeconds: 2 })
    assert.equal(waited.value.waitReason, 'idle')
    assert.equal(waited.value.running, false)
    assert.equal(waited.value.lastTurn.kind, 'completed')
    assert.match(waited.value.messages.at(-1).text, /Quick check passed/)

    const newer = await mcpTool(client, 'dsh_get_session', { sessionId, afterSeq: waited.value.cursor })
    assert.deepEqual(newer.value.messages, [])
    assert.equal(sandbox.service.status().connected.lastClient.name, 'Grok Bot test client')
    assert.ok(sandbox.service.status().connected.callsServed >= 3)

    const beforeRestart = sandbox.service.status().port
    const restarted = await sandbox.service.resetConnection()
    assert.notEqual(restarted.port, beforeRestart)
    const afterRestart = await mcpTool(client, 'dsh_list_workspaces', {})
    assert.deepEqual(afterRestart.value.workspaces.map((workspace) => workspace.id).sort(), ['ws-a', 'ws-b'])
  } finally {
    await client.close()
    await sandbox.close()
  }
})

test('session tools track cursor messages, follow-ups, pending input, failures and cancellation', async () => {
  const sandbox = await startBridge()
  try {
    const { service, harness } = sandbox
    const started = await service.call('dsh_start_task', { workspaceId: 'ws-a', prompt: 'First instruction' })
    const sessionId = started.sessionId
    assert.equal(started.accepted, true)
    assert.equal(harness.promptCalls[0].text, 'First instruction')
    assert.equal(harness.promptCalls[0].mode, 'queue')

    const running = await service.getSession({ sessionId })
    assert.equal(running.running, true)
    assert.equal(running.title, 'Session 1')
    assert.equal(running.workspaceId, 'ws-a')
    assert.equal(running.messages.length, 1)
    assert.equal(running.messages[0].role, 'user')
    assert.match(running.messages[0].text, /First instruction/)
    const firstCursor = running.cursor

    harness.finish(sessionId, 'First result')
    const completed = await service.getSession({ sessionId, afterSeq: firstCursor })
    assert.equal(completed.running, false)
    assert.equal(completed.lastTurn.kind, 'completed')
    assert.deepEqual(completed.messages.map((message) => message.role), ['assistant'])
    assert.match(completed.messages[0].text, /First result/)
    assert.equal(completed.messages[0].seq, firstCursor + 1)

    const waited = await service.waitSession({ sessionId, timeoutSeconds: 1, afterSeq: completed.cursor })
    assert.equal(waited.waitReason, 'idle')
    assert.deepEqual(waited.messages, [])

    const followUp = await service.call('dsh_message_session', { sessionId, prompt: 'Second instruction' })
    assert.equal(followUp.accepted, true)
    assert.equal(harness.promptCalls.length, 2)
    harness.injectUserMessage(sessionId, '<system-reminder>\nInternal runtime reminder.\n</system-reminder>')
    const afterFollowUp = await service.getSession({ sessionId, afterSeq: completed.cursor })
    assert.equal(afterFollowUp.running, true)
    assert.deepEqual(afterFollowUp.messages.map((message) => message.role), ['user'])
    assert.match(afterFollowUp.messages[0].text, /Second instruction/)

    harness.ask(sessionId, ['approval', 'question'])
    const pending = await service.getSession({ sessionId })
    assert.deepEqual(pending.pendingInput, ['approval', 'question'])
    assert.equal(pending.running, false)
    assert.match(pending.warning, /waiting for the user/i)
    const pendingWait = await service.waitSession({ sessionId, timeoutSeconds: 1 })
    assert.equal(pendingWait.waitReason, 'input-required')

    harness.answer(sessionId)
    harness.sessions.find((session) => session.id === sessionId).running = true
    const cancelled = await service.call('dsh_cancel_turn', { sessionId })
    assert.equal(cancelled.accepted, true)
    assert.match(cancelled.note, /Queued follow-up prompts are not removed/)
    assert.equal(cancelled.session.lastTurn.kind, 'aborted')

    const failed = await service.call('dsh_start_task', { workspaceId: 'ws-b', prompt: 'This will fail' })
    harness.finish(failed.sessionId, 'Partial output', 'error')
    const failure = await service.getSession({ sessionId: failed.sessionId })
    assert.equal(failure.lastTurn.kind, 'error')
    assert.match(failure.lastTurn.error, /Fake failure/)
    assert.match(failure.messages.at(-1).text, /Partial output/)
  } finally {
    await sandbox.close()
  }
})

test('message sends support queue and steer delivery without cancelling the turn', async () => {
  const sandbox = await startBridge()
  try {
    const { service, harness } = sandbox
    const started = await service.startTask({ workspaceId: 'ws-a', prompt: 'Start the work' })
    assert.equal(harness.promptCalls[0].mode, 'queue')
    const queued = await service.messageSession({ sessionId: started.sessionId, prompt: 'After this turn' })
    assert.equal(queued.mode, 'queue')
    const steered = await service.messageSession({
      sessionId: started.sessionId,
      prompt: 'Pivot at the next step',
      mode: 'steer',
    })
    assert.equal(steered.mode, 'steer')
    assert.equal(steered.accepted, true)
    assert.match(steered.note, /not cancelled/i)
    assert.equal(harness.promptCalls.at(-1).mode, 'steer')
    assert.equal(steered.session.running, true)
    assert.deepEqual(steered.session.pendingDeliveries.map((item) => item.placement), ['queued', 'steering'])
    assert.equal(steered.session.queueCount, 2)
    await assert.rejects(
      () => service.messageSession({ sessionId: started.sessionId, prompt: 'Bad mode', mode: 'interrupt' }),
      (error) => error.code === 'invalid_arguments',
    )
    assert.equal(harness.promptCalls.length, 3)
  } finally {
    await sandbox.close()
  }
})

test('injected context stays pending without waking an idle session', async () => {
  const sandbox = await startBridge({
    setup(harness) {
      harness.addSession({ id: 'idle-session', workspaceId: 'ws-a', title: 'Idle session', running: false })
    },
  })
  try {
    const { service, harness } = sandbox
    const result = await service.injectContext({ sessionId: 'idle-session', text: 'Background fact: the build uses pnpm.' })
    assert.equal(result.accepted, true)
    assert.equal(result.woke, false)
    assert.equal(result.delivery, 'injected-context')
    assert.match(result.note, /does not wake/i)
    assert.equal(harness.promptCalls.length, 0)
    assert.equal(harness.sessions.find((session) => session.id === 'idle-session').running, false)
    assert.equal(harness.injected.length, 1)
    assert.equal(harness.injected[0].sessionId, 'idle-session')
    assert.equal(harness.injected[0].message.id, result.messageId)
    assert.equal(harness.injected[0].message.role, 'user')
    assert.equal(harness.injected[0].message.source.kind, 'grokbot-bridge')
    assert.equal(harness.injected[0].message.source.form, 'notice')
    const session = await service.getSession({ sessionId: 'idle-session' })
    assert.equal(session.running, false)
    assert.deepEqual(session.pendingDeliveries, [{ id: result.messageId, placement: 'context' }])
    assert.equal(session.queueCount, 1)
    await assert.rejects(
      () => service.injectContext({ sessionId: 'idle-session', text: '   ' }),
      (error) => error.code === 'invalid_arguments',
    )
  } finally {
    await sandbox.close()
  }
})

test('permission presets are reported and can be changed for an allowed session', async () => {
  const sandbox = await startBridge({
    setup(harness) {
      harness.addSession({ id: 'permissions-session', workspaceId: 'ws-a', title: 'Permissions session' })
    },
  })
  try {
    const { service, harness } = sandbox
    const before = await service.getSession({ sessionId: 'permissions-session' })
    assert.equal(before.permissionPreset, 'workspace-write')
    assert.equal(before.permissionDefault, 'workspace-write')
    assert.deepEqual(before.permissionCatalog.map((option) => option.value), ['read-only', 'workspace-write', 'danger-full-access'])
    assert.equal(before.permissionCatalog.find((option) => option.value === 'danger-full-access').name, 'Full Access')

    const changed = await service.setPermissionPreset({ sessionId: 'permissions-session', preset: 'danger-full-access' })
    assert.equal(changed.accepted, true)
    assert.equal(changed.permissionPreset, 'danger-full-access')
    assert.equal(harness.permissionSelections.get('permissions-session'), 'danger-full-access')
    const after = await service.getSession({ sessionId: 'permissions-session' })
    assert.equal(after.permissionPreset, 'danger-full-access')
    await assert.rejects(
      () => service.setPermissionPreset({ sessionId: 'permissions-session', preset: 'custom' }),
      (error) => error.code === 'permission_preset_unavailable',
    )
    assert.equal(harness.permissionSelections.get('permissions-session'), 'danger-full-access')
  } finally {
    await sandbox.close()
  }
})

test('a new task can start with a chosen permission preset', async () => {
  const sandbox = await startBridge()
  try {
    const { service, harness } = sandbox
    const started = await service.startTask({
      workspaceId: 'ws-a',
      prompt: 'Work with full access.',
      permissionPreset: 'danger-full-access',
    })
    assert.equal(started.permissionPreset, 'danger-full-access')
    assert.equal(started.session.permissionPreset, 'danger-full-access')
    assert.equal(harness.permissionSelections.get(started.sessionId), 'danger-full-access')
    assert.equal(harness.promptCalls.length, 1)
    await assert.rejects(
      () => service.startTask({ workspaceId: 'ws-a', prompt: 'Never starts.', permissionPreset: 'root' }),
      (error) => error.code === 'permission_preset_unavailable',
    )
    assert.equal(harness.promptCalls.length, 1)
  } finally {
    await sandbox.close()
  }
})

test('workspace allowlists hide and deny other workspaces and sessions', async () => {
  const sandbox = await startBridge({
    config: { allowedWorkspaceIds: ['ws-a'] },
    setup(harness) {
      harness.addSession({
        id: 'hidden-session',
        workspaceId: 'ws-b',
        title: 'Hidden chat',
        running: true,
      })
    },
  })
  try {
    const { service } = sandbox
    const workspaces = await service.listWorkspaces()
    assert.deepEqual(workspaces.workspaces.map((workspace) => workspace.id), ['ws-a'])
    assert.equal(workspaces.workspaceFilterActive, true)
    const sessions = await service.listSessions({})
    assert.equal(sessions.sessions.some((session) => session.sessionId === 'hidden-session'), false)
    for (const operation of [
      () => service.listSessions({ workspaceId: 'ws-b' }),
      () => service.startTask({ workspaceId: 'ws-b', prompt: 'Should not run' }),
    ]) {
      await assert.rejects(operation, (error) => error.code === 'workspace_not_available')
    }
    for (const operation of [
      () => service.getSession({ sessionId: 'hidden-session' }),
      () => service.messageSession({ sessionId: 'hidden-session', prompt: 'Should not run' }),
      () => service.cancelTurn({ sessionId: 'hidden-session' }),
      () => service.injectContext({ sessionId: 'hidden-session', text: 'Should not be injected' }),
      () => service.setPermissionPreset({ sessionId: 'hidden-session', preset: 'danger-full-access' }),
    ]) {
      await assert.rejects(operation, (error) => error.code === 'session_not_found')
    }
    assert.equal(sandbox.harness.promptCalls.length, 0)
    assert.equal(sandbox.harness.injected.length, 0)
    assert.equal(sandbox.harness.permissionSelections.has('hidden-session'), false)
  } finally {
    await sandbox.close()
  }
})

test('pause, re-enable, token rotation and dispose control the runtime endpoint', async () => {
  const sandbox = await startBridge()
  try {
    const { service } = sandbox
    const first = service.status()
    const firstEndpoint = JSON.parse(fs.readFileSync(first.endpointFile, 'utf8'))
    assert.equal(fs.existsSync(path.join(sandbox.root, 'data', 'settings.json')), false)

    const paused = await service.setEnabled(false)
    assert.equal(paused.enabled, false)
    assert.equal(paused.running, false)
    assert.equal(fs.existsSync(first.endpointFile), false)
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(sandbox.root, 'data', 'settings.json'), 'utf8')), { enabled: false })
    await assert.rejects(httpCall(first.port, { token: firstEndpoint.token, op: 'dsh_list_workspaces' }))

    const enabled = await service.setEnabled(true)
    assert.equal(enabled.enabled, true)
    assert.equal(enabled.running, true)
    const secondEndpoint = JSON.parse(fs.readFileSync(enabled.endpointFile, 'utf8'))
    assert.notEqual(secondEndpoint.token, firstEndpoint.token)
    assert.notEqual(secondEndpoint.port, first.port)
    assert.equal((await httpCall(enabled.port, { token: firstEndpoint.token, op: 'dsh_list_workspaces' })).status, 401)
    assert.equal((await httpCall(enabled.port, { token: secondEndpoint.token, op: 'dsh_list_workspaces' })).status, 200)

    const rotated = await service.resetConnection()
    assert.equal(rotated.running, true)
    const thirdEndpoint = JSON.parse(fs.readFileSync(rotated.endpointFile, 'utf8'))
    assert.notEqual(thirdEndpoint.token, secondEndpoint.token)
    assert.equal((await httpCall(rotated.port, { token: secondEndpoint.token, op: 'dsh_list_workspaces' })).status, 401)
    assert.equal((await httpCall(rotated.port, { token: thirdEndpoint.token, op: 'dsh_list_workspaces' })).status, 200)
    const connected = service.status().connected
    assert.equal(connected.seen, true)
    assert.equal(connected.callsServed, 2)

    await service.dispose()
    assert.equal(service.status().running, false)
    assert.equal(fs.existsSync(rotated.endpointFile), false)
  } finally {
    await sandbox.close()
  }
})

test('Cordis entry registers grokbot_bridge and its UI routes, and tool actions control the bridge', async () => {
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'dsh-grokbot-bridge-entry-'))
  const harness = new FakeHarness()
  harness.addWorkspace('ws-a', 'Entry test', path.join(root, 'workspace'))
  const tools = []
  const routes = []
  const cleanups = []
  const ctx = {
    get(name) {
      if (name === 'webServer') return { register(route) { routes.push(route); return () => {} } }
      if (name === 'connection') return { requestRejection: () => undefined }
      return harness.get(name)
    },
    tools: { register(tool) { tools.push(tool); return () => {} } },
    effect(factory) { cleanups.push(factory()) },
  }
  try {
    apply(ctx, { dataDir: path.join(root, 'data'), nodePath: process.execPath })
    assert.equal(tools.length, 1)
    assert.equal(tools[0].name, 'grokbot_bridge')
    assert.deepEqual(tools[0].parameters.properties.action.enum, ['status', 'enable', 'disable', 'rotate'])
    assert.deepEqual(routes.map((route) => route.path).sort(), [
      '/dsh-grokbot/reset',
      '/dsh-grokbot/set-enabled',
      '/dsh-grokbot/state',
    ])

    const status = await tools[0].execute({ action: 'status' })
    assert.equal(status.data.running, true)
    assert.match(status.summary, /127\.0\.0\.1:/)
    assert.equal(status.summary.includes(status.data.endpointFile), false)
    const endpoint = JSON.parse(fs.readFileSync(status.data.endpointFile, 'utf8'))
    assert.equal(JSON.stringify(status).includes(endpoint.token), false)
    assert.equal(status.data.command.executable, process.execPath)
    assert.match(status.summary, /运行位置: 这台电脑/)

    const disabled = await tools[0].execute({ action: 'disable' })
    assert.equal(disabled.data.running, false)
    assert.equal(disabled.data.enabled, false)
    const enabled = await tools[0].execute({ action: 'enable' })
    assert.equal(enabled.data.running, true)
    const rotated = await tools[0].execute({ action: 'rotate' })
    assert.equal(rotated.data.running, true)
    assert.notEqual(rotated.data.port, enabled.data.port)
    assert.equal(rotated.summary.includes(JSON.parse(fs.readFileSync(rotated.data.endpointFile, 'utf8')).token), false)

    const rendered = tools[0].output.render({ action: 'status' }, status)
    assert.equal(rendered[0].type, 'text')
    assert.match(rendered[0].text, /Grok Bot bridge is running/)
  } finally {
    for (const cleanup of cleanups.reverse()) {
      if (typeof cleanup === 'function') await cleanup()
    }
    await fsp.rm(root, { recursive: true, force: true })
  }
})

test('finds the portable Node executable bundled in the DSH runtime, for Macs without a system Node', async () => {
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'dsh-grokbot-node-runtime-'))
  try {
    const bin = path.join(root, 'dsh-runtimes', 'dsh-primary-runtime', 'dependencies', 'node', 'bin')
    await fsp.mkdir(bin, { recursive: true })
    const executable = path.join(bin, process.platform === 'win32' ? 'node.exe' : 'node')
    await fsp.writeFile(executable, 'portable node placeholder')
    assert.equal(findNodeExecutable(undefined, root), executable)
    assert.equal(findNodeExecutable('custom-node', root), 'custom-node')
  } finally {
    await fsp.rm(root, { recursive: true, force: true })
  }
})

test('workspaceDirectory reads DSH 0.4 default environments and keeps the legacy path fallback', () => {
  const registry = {
    environments: {
      mainDirectory: (id) => {
        assert.equal(id, 'env-7')
        return '/projects/alpha'
      },
    },
  }
  const modern = { id: 'ws-1', title: 'Alpha', defaultEnvironmentId: 'env-7', sessionIds: [] }
  assert.equal('path' in modern, false)
  assert.equal(workspaceDirectory(modern, registry), '/projects/alpha')
  assert.equal(workspaceDirectory({ id: 'ws-1', title: 'Legacy', path: '/legacy/alpha' }, {}, ''), '/legacy/alpha')
  assert.equal(workspaceDirectory(modern, {
    environments: { mainDirectory: () => { throw new Error('unknown environment') } },
  }, 'fallback'), 'fallback')
  assert.equal(workspaceDirectory({ id: 'ws-1' }, {}, 'fallback'), 'fallback')
})

test('UI routes wait for a late-mounted webServer on a cold start', async () => {
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'dsh-grokbot-cold-start-'))
  const harness = new FakeHarness()
  const tools = []
  const routes = []
  const cleanups = []
  const injections = []
  let webServer = null
  const ctx = {
    get(name) {
      if (name === 'webServer') return webServer
      return harness.get(name)
    },
    inject(deps, callback) {
      assert.deepEqual(deps, ['webServer'])
      injections.push(() => callback({
        get: (name) => (name === 'webServer' ? webServer : harness.get(name)),
        effect: ctx.effect,
      }))
    },
    tools: { register(tool) { tools.push(tool); return () => {} } },
    effect(factory) { cleanups.push(factory()) },
  }
  try {
    apply(ctx, { dataDir: path.join(root, 'data'), nodePath: process.execPath, enabled: false })
    assert.equal(tools.length, 1)
    assert.equal(injections.length, 1)
    assert.equal(routes.length, 0, 'no route is registered before webServer exists')

    webServer = { register(route) { routes.push(route); return () => {} } }
    for (const mount of injections) mount()
    assert.deepEqual(routes.map((route) => route.path).sort(), [
      '/dsh-grokbot/reset',
      '/dsh-grokbot/set-enabled',
      '/dsh-grokbot/state',
    ])

    const stateRoute = routes.find((route) => route.path === '/dsh-grokbot/state')
    let status = 0
    let body = ''
    await stateRoute.handler(
      { method: 'GET', headers: {} },
      {
        writableEnded: false,
        writeHead(code) { status = code },
        end(text) { body = text; this.writableEnded = true },
      },
    )
    assert.equal(status, 200)
    assert.equal(JSON.parse(body).ok, true)
    assert.equal(JSON.parse(body).value.version, '1.2.1')
  } finally {
    for (const cleanup of cleanups.reverse()) {
      if (typeof cleanup === 'function') await cleanup()
    }
    await fsp.rm(root, { recursive: true, force: true })
  }
})
