import { GrokBotBridgeService } from './src/bridgeService.js'

export const name = 'grokbot-bridge'
export const inject = ['tools']

const ACTIONS = ['status', 'enable', 'disable', 'rotate']

const parameters = {
  type: 'object',
  additionalProperties: false,
  required: ['action'],
  properties: {
    action: {
      type: 'string',
      enum: ACTIONS,
      description: 'status: read the bridge state, latest Grok Bot connection, and the exact command/arguments for the Grok Bot connector. enable/disable: start or pause the local bridge (persists until changed). rotate: issue a new per-run endpoint token and restart the bridge, invalidating the old token.',
    },
  },
}

const output = {
  schema: {
    type: 'object',
    additionalProperties: false,
    required: ['summary', 'data'],
    properties: {
      summary: { type: 'string' },
      data: { type: 'object', additionalProperties: true },
    },
  },
  render: (_args, value) => [{
    type: 'text',
    text: `${value.summary}\n\n${JSON.stringify(value.data, null, 2)}`,
  }],
}

function describe(status) {
  const lines = []
  if (status.running) {
    lines.push(`Grok Bot bridge is running on http://${status.host}:${status.port} (loopback only).`)
  } else if (!status.enabled) {
    lines.push(status.configEnabled
      ? 'Grok Bot bridge is paused. Run action "enable" or use the panel to start it.'
      : 'Grok Bot bridge is disabled by its plugin config (enabled: false).')
  } else {
    lines.push('Grok Bot bridge is not running yet.')
  }
  if (status.error) lines.push(`Bridge error: ${status.error.message}`)
  lines.push(status.connected.seen
    ? `Grok Bot has contacted the bridge: ${status.connected.callsServed} successful tool call(s), last at ${status.connected.lastSeenAt}${status.connected.lastClient?.name ? ` (${status.connected.lastClient.name})` : ''}.`
    : 'Grok Bot has not called the bridge yet.')
  if (status.command) {
    lines.push(
      'Set up in Grok Bot: 连接应用 → 你的插件 → 添加自定义连接器.',
      `名称: ${status.grokBot.name}`,
      '类型: 命令',
      '运行位置: 这台电脑',
      `命令: ${status.command.executable}`,
      `参数: ${status.command.args[0]}`,
    )
  } else {
    lines.push('No Node.js executable was found for the Grok Bot connector command. Install Node.js 20+ or set config.nodePath.')
  }
  lines.push('The bridge never returns its runtime token to this tool or to the Web panel. Grok Bot can choose existing workspaces and sessions, send queued or steering (insert/steer) prompts, inject model-facing context, and switch a session\'s DSH permission preset when the host provides permissionPresets. DSH approvals and questions still require the user on this computer.')
  return lines.join('\n')
}

function makeTool(service) {
  return {
    name: 'grokbot_bridge',
    description: [
      'Inspect or control the local Grok Bot bridge for DeepSeek Harness. Use it when the user asks how to connect Grok Bot, wants Grok Bot (Grok Bot desktop app) to direct DSH work on this computer, or asks about the bridge status.',
      'status is read-only and returns the exact Grok Bot custom-connector command and argument to copy, bridge state, and whether Grok Bot has called in. enable starts the loopback bridge, disable pauses it, and rotate replaces its per-run token. The bridge token is intentionally not returned; never ask the user to paste it into chat.',
      'The bridge exposes only existing-workspace task tools to Grok Bot. Its sends accept a delivery mode (queue or steer) and it can inject context or change a session\'s permission preset. DSH approvals and questions still require the user on this computer.',
    ].join(' '),
    parameters,
    output,
    isConcurrencySafe: () => false,
    async execute(args) {
      await service.init()
      let status
      switch (args?.action) {
        case 'status': status = service.status(); break
        case 'enable': status = await service.setEnabled(true); break
        case 'disable': status = await service.setEnabled(false); break
        case 'rotate': status = await service.resetConnection(); break
        default: throw new Error(`Unsupported Grok Bot bridge action: ${String(args?.action)}`)
      }
      return { summary: describe(status), data: status }
    },
  }
}

function sendUiJson(res, status, payload) {
  if (res.writableEnded) return
  const body = Buffer.from(JSON.stringify(payload), 'utf8')
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': body.length,
    'cache-control': 'no-store',
  })
  res.end(body)
}

async function readUiJson(req) {
  const chunks = []
  let total = 0
  for await (const chunk of req) {
    total += chunk.length
    if (total > 32 * 1024) throw new Error('Request body is too large.')
    chunks.push(chunk)
  }
  let parsed
  try { parsed = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}') } catch { throw new Error('Expected valid JSON.') }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('Expected a JSON object.')
  return parsed
}

function registerUiRoutes(ctx, service) {
  const register = (webCtx) => {
    const webServer = webCtx.get?.('webServer') ?? webCtx.webServer
    if (!webServer?.register) return
    const handle = (method, path, operation) => {
      webCtx.effect(() => webServer.register({
        kind: 'exact',
        path,
        handler: async (req, res) => {
          try {
            // Resolve per request: `connection` may mount after webServer on a
            // cold start, and `requestRejection` no longer exists in DSH 0.4.
            const rejection = webCtx.get?.('connection')?.requestRejection?.(req)
            if (rejection !== undefined) {
              res.statusCode = rejection
              res.end()
              return
            }
            if (req.method !== method) {
              res.setHeader('allow', method)
              sendUiJson(res, 405, { ok: false, error: { code: 'method_not_allowed', message: `Use ${method}.` } })
              return
            }
            const body = method === 'POST' ? await readUiJson(req) : {}
            const value = await operation(body)
            sendUiJson(res, 200, { ok: true, value })
          } catch (error) {
            const code = error?.code ?? 'ui_route_error'
            sendUiJson(res, code === 'invalid_arguments' ? 400 : 500, {
              ok: false,
              error: { code: String(code), message: error instanceof Error ? error.message : String(error) },
            })
          }
        },
      }), `grokbot-bridge: ${method} ${path}`)
    }
    handle('GET', '/dsh-grokbot/state', async () => service.status())
    handle('POST', '/dsh-grokbot/set-enabled', async (body) => {
      if (typeof body.enabled !== 'boolean') throw Object.assign(new Error('enabled must be a boolean.'), { code: 'invalid_arguments' })
      return service.setEnabled(body.enabled)
    })
    handle('POST', '/dsh-grokbot/reset', async () => service.resetConnection())
  }
  // On a cold start this plugin activates as soon as `tools` is ready, which
  // can be before the WebServer row mounts. Wait for the service instead of
  // silently skipping the panel routes forever.
  if (typeof ctx.inject === 'function') ctx.inject(['webServer'], register)
  else register(ctx)
}

/** Create the Host service, DSH tool, and UI-ready wiring. Exported for tests. */
export function createGrokBotBridge(ctx, config = {}, options = {}) {
  const service = new GrokBotBridgeService({ ctx, config, version: options.version ?? '1.2.1' })
  return { service, tool: makeTool(service) }
}

/** Cordis Host plugin entry. */
export function apply(ctx, config = {}) {
  const { service, tool } = createGrokBotBridge(ctx, config)
  void service.init().catch(() => {})
  ctx.effect(() => {
    const disposeTool = ctx.tools.register(tool)
    return async () => {
      try { disposeTool?.() } catch {}
      await service.dispose()
    }
  })
  registerUiRoutes(ctx, service)
}
