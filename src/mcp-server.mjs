#!/usr/bin/env node
import fsp from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import readline from 'node:readline'
import { SERVER_INSTRUCTIONS, TOOL_DEFINITIONS, TOOL_NAMES } from './tools.js'

const NAME = 'dsh-grokbot-bridge'
const VERSION = '1.2.1'
const PROTOCOL_FALLBACK = '2025-06-18'
const MAX_ENDPOINT_BYTES = 64 * 1024

class ClientError extends Error {
  constructor(message, code = -32000) {
    super(message)
    this.name = 'ClientError'
    this.code = code
  }
}

function endpointPath() {
  if (process.env.DSH_GROKBOT_ENDPOINT) return path.resolve(process.env.DSH_GROKBOT_ENDPOINT)
  const dshHome = path.resolve(process.env.DSH_HOME || path.join(os.homedir(), '.dsh'))
  return path.join(dshHome, 'grokbot-bridge', 'bridge.json')
}

function unavailable(detail) {
  return new ClientError(
    `DeepSeek Harness bridge is not reachable${detail ? ` (${detail})` : ''}. `
    + 'Ask the user to open DeepSeek Harness and make sure the Grok Bot Bridge plugin is enabled and not paused, then retry.',
    -32000,
  )
}

async function readEndpoint() {
  let text
  try {
    const stat = await fsp.stat(endpointPath())
    if (!stat.isFile() || stat.size > MAX_ENDPOINT_BYTES) throw new Error('invalid endpoint file')
    text = await fsp.readFile(endpointPath(), 'utf8')
  } catch (error) {
    if (error?.code === 'ENOENT') throw unavailable('no running DSH bridge')
    throw unavailable('cannot read endpoint file')
  }
  let value
  try { value = JSON.parse(text) } catch { throw unavailable('invalid endpoint file') }
  if (!value || value.version !== 1 || value.host !== '127.0.0.1'
    || !Number.isInteger(value.port) || value.port < 1 || value.port > 65535
    || typeof value.token !== 'string' || value.token.length < 32) {
    throw unavailable('invalid endpoint file')
  }
  return value
}

async function callBridge(op, args = {}, timeoutMs = 20_000) {
  const endpoint = await readEndpoint()
  let response
  let body
  let text
  try {
    response = await fetch(`http://${endpoint.host}:${endpoint.port}/v1/call`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${endpoint.token}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ op, args }),
      signal: AbortSignal.timeout(timeoutMs),
      redirect: 'error',
    })
    text = await response.text()
    try { body = JSON.parse(text) } catch { body = null }
  } catch (error) {
    if (error?.name === 'TimeoutError' || error?.name === 'AbortError') {
      throw new ClientError(`The DSH bridge did not answer within ${Math.round(timeoutMs / 1000)} seconds. Check DSH and retry.`, -32001)
    }
    throw unavailable('connection failed')
  }
  if (!response.ok || !body || body.ok !== true) {
    const code = body?.error?.code ?? `http_${response.status}`
    const message = body?.error?.message ?? `DSH bridge request failed (HTTP ${response.status}).`
    if (response.status === 401) {
      throw new ClientError(
        `${message} The Grok Bot connector may still be running against an old session; retry after the bridge is running again.`,
        -32002,
      )
    }
    throw new ClientError(`DSH bridge error (${code}): ${message}`, -32010)
  }
  return body.value
}

function send(message) {
  if (!process.stdout.writable) return
  process.stdout.write(`${JSON.stringify(message)}\n`)
}

function toolResult(value) {
  return {
    content: [{ type: 'text', text: JSON.stringify(value, null, 2) }],
    isError: false,
  }
}

function toolError(error) {
  return {
    content: [{ type: 'text', text: error?.message ?? String(error) }],
    isError: true,
  }
}

async function handleRequest(message) {
  const { id, method, params } = message
  if (method === 'initialize') {
    const requested = typeof params?.protocolVersion === 'string' && params.protocolVersion
      ? params.protocolVersion
      : PROTOCOL_FALLBACK
    const client = {
      name: typeof params?.clientInfo?.name === 'string' ? params.clientInfo.name : 'MCP client',
      version: typeof params?.clientInfo?.version === 'string' ? params.clientInfo.version : null,
      protocolVersion: requested,
    }
    void callBridge('handshake', { client }, 5000).catch(() => {})
    return {
      protocolVersion: requested,
      capabilities: { tools: { listChanged: false } },
      serverInfo: { name: NAME, version: VERSION },
      instructions: SERVER_INSTRUCTIONS,
    }
  }
  if (method === 'ping') return {}
  if (method === 'tools/list') return { tools: TOOL_DEFINITIONS }
  if (method === 'resources/list') return { resources: [] }
  if (method === 'prompts/list') return { prompts: [] }
  if (method === 'logging/setLevel') return {}
  if (method === 'tools/call') {
    const name = params?.name
    if (typeof name !== 'string' || !TOOL_NAMES.has(name)) {
      throw new ClientError(`Unknown DSH bridge tool: ${String(name)}`, -32602)
    }
    const args = params?.arguments ?? {}
    if (args === null || typeof args !== 'object' || Array.isArray(args)) {
      return toolError(new ClientError('Tool arguments must be a JSON object.', -32602))
    }
    const timeoutMs = name === 'dsh_wait_session'
      ? Math.min(60, Math.max(1, Number(args.timeoutSeconds) || 30)) * 1000 + 15_000
      : 20_000
    try {
      return toolResult(await callBridge(name, args, timeoutMs))
    } catch (error) {
      return toolError(error)
    }
  }
  throw new ClientError(`Method not found: ${String(method)}`, -32601)
}

async function handleLine(line) {
  const trimmed = line.trim()
  if (!trimmed) return
  let message
  try {
    message = JSON.parse(trimmed)
  } catch {
    send({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } })
    return
  }
  if (!message || typeof message !== 'object' || Array.isArray(message) || message.jsonrpc !== '2.0') {
    send({ jsonrpc: '2.0', id: message?.id ?? null, error: { code: -32600, message: 'Invalid Request' } })
    return
  }
  if (typeof message.method !== 'string') {
    if (message.id !== undefined) send({ jsonrpc: '2.0', id: message.id, error: { code: -32600, message: 'Invalid Request' } })
    return
  }
  const isNotification = message.id === undefined
  try {
    const result = await handleRequest(message)
    if (!isNotification) send({ jsonrpc: '2.0', id: message.id, result })
  } catch (error) {
    if (isNotification) return
    send({
      jsonrpc: '2.0',
      id: message.id,
      error: {
        code: Number.isInteger(error?.code) ? error.code : -32603,
        message: error?.message ?? 'Internal error',
      },
    })
  }
}

function main() {
  process.stdout.on('error', () => process.exit(0))
  process.stderr.on('error', () => {})
  const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity })
  let chain = Promise.resolve()
  rl.on('line', (line) => {
    chain = chain.then(() => handleLine(line)).catch((error) => {
      process.stderr.write(`[dsh-grokbot-bridge] ${error?.message ?? error}\n`)
    })
  })
  rl.on('close', () => {
    void chain.finally(() => process.exit(0))
  })
}

main()
