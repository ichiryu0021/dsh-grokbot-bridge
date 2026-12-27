export const TOOL_DEFINITIONS = Object.freeze([
  {
    name: 'dsh_list_workspaces',
    description: 'List the existing DeepSeek Harness (DSH) workspaces on the user\'s computer with their ids, titles, folders, and recent sessions. Call this first to choose where work should run. Only workspaces returned here can be used; this tool does not accept an arbitrary directory path.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {},
    },
  },
  {
    name: 'dsh_list_sessions',
    description: 'List DeepSeek Harness sessions on the user\'s computer, including their ids, titles, folders, and whether they are running. Use this to find an existing conversation to continue or monitor.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        workspaceId: {
          type: 'string',
          description: 'Optional workspace id from dsh_list_workspaces. Omit to list sessions across all available workspaces.',
        },
        limit: {
          type: 'integer',
          minimum: 1,
          maximum: 50,
          default: 20,
          description: 'Maximum number of sessions to return.',
        },
      },
    },
  },
  {
    name: 'dsh_start_task',
    description: 'Create a new DeepSeek Harness session in an existing workspace on the user\'s computer and queue a task prompt for it. This returns as soon as DSH accepts the prompt; it does not wait for the work to finish. Follow with dsh_wait_session or dsh_get_session. Only use workspaceId values returned by dsh_list_workspaces. Optional permissionPreset applies a DSH permission preset to the new session before its first prompt (use only when the user explicitly asks to change permissions). Ask the user before destructive, irreversible, external, or costly operations, and give DSH a self-contained prompt with the goal, constraints, and expected verification.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['workspaceId', 'prompt'],
      properties: {
        workspaceId: {
          type: 'string',
          description: 'Existing DSH workspace id returned by dsh_list_workspaces.',
        },
        prompt: {
          type: 'string',
          minLength: 1,
          maxLength: 24000,
          description: 'The task for the local DSH agent. Include what to change, relevant constraints, and how to verify it.',
        },
        permissionPreset: {
          type: 'string',
          minLength: 1,
          description: 'Optional permission preset value from dsh_get_session.permissionCatalog, applied to the new session before its first prompt. Omit to keep the DSH default. Only raise permissions when the user explicitly asked for it.',
        },
      },
    },
  },
  {
    name: 'dsh_message_session',
    description: 'Send a follow-up prompt to an existing DeepSeek Harness session on the user\'s computer. mode="queue" (default) queues the prompt after the current turn. mode="steer" is insert-and-send (插话发送): DSH delivers it at the nearest next step boundary of the running turn without cancelling that turn; an idle session starts a turn normally. Steering is best-effort and may be parked or discarded if the turn has closed. Use dsh_get_session first if the session may be waiting for approval or an answer. Follow with dsh_wait_session or dsh_get_session.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['sessionId', 'prompt'],
      properties: {
        sessionId: {
          type: 'string',
          description: 'DSH session id from dsh_start_task, dsh_list_sessions, or dsh_get_session.',
        },
        prompt: {
          type: 'string',
          minLength: 1,
          maxLength: 24000,
          description: 'Follow-up instructions for the local DSH agent.',
        },
        mode: {
          type: 'string',
          enum: ['queue', 'steer'],
          default: 'queue',
          description: 'Delivery mode. "queue" appends a new turn after the current one. "steer" injects the prompt into the running turn at the next step boundary (insert/steer send); it does not cancel the turn or its tools. Use "steer" only when the user wants to redirect active work; otherwise queue.',
        },
      },
    },
  },
  {
    name: 'dsh_inject_context',
    description: 'Inject model-facing context into an existing DeepSeek Harness session without starting a new turn. Use this for background facts, constraints, or findings that the DSH agent should read at its next step; use dsh_message_session for an instruction or question that should wake or steer the session. Injection never wakes an idle session. While the session is running it is claimed at the nearest later step boundary; an idle session keeps it pending until an ordinary prompt or steer wakes it. Cancellation or disposal may discard it, and injected context is not an ordinary user message.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['sessionId', 'text'],
      properties: {
        sessionId: {
          type: 'string',
          description: 'DSH session id from dsh_start_task, dsh_list_sessions, or dsh_get_session.',
        },
        text: {
          type: 'string',
          minLength: 1,
          maxLength: 24000,
          description: 'Context text for the DSH model. Treat it as additional background, not as a new user instruction.',
        },
      },
    },
  },
  {
    name: 'dsh_set_permission_preset',
    description: 'Switch one live DeepSeek Harness session to another permission preset (for example read-only, workspace-write, or danger-full-access). This changes the session\'s sandbox and approval policy and is recorded in the DSH session log. Use it only when the user explicitly asks to raise or change permissions. Read dsh_get_session.permissionCatalog for the available preset names and descriptions. Changing permissions does not itself run any work.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['sessionId', 'preset'],
      properties: {
        sessionId: {
          type: 'string',
          description: 'DSH session id whose permission preset should be changed.',
        },
        preset: {
          type: 'string',
          minLength: 1,
          description: 'Permission preset value from dsh_get_session.permissionCatalog, for example workspace-write or danger-full-access.',
        },
      },
    },
  },
  {
    name: 'dsh_get_session',
    description: 'Read the current state of a DeepSeek Harness session and its recent user/assistant messages. Pass the cursor from the previous response as afterSeq to receive only newer messages. A running=false session is not necessarily finished: inspect pendingInput, lastTurn, queueCount, and pendingDeliveries. pendingDeliveries lists accepted queue, steering, and injected-context items that DSH has not claimed yet. The response also includes permissionPreset (the session\'s current permission preset), permissionCatalog (available presets), and pendingInput. If pendingInput is non-empty, DSH is waiting for the user to approve something or answer a question; only the user can do that on the DSH computer. Do not claim the task succeeded when lastTurn.kind is error, blocked, or aborted.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['sessionId'],
      properties: {
        sessionId: {
          type: 'string',
          description: 'DSH session id to inspect.',
        },
        afterSeq: {
          type: 'integer',
          minimum: 0,
          description: 'Return messages whose sequence number is greater than this cursor. Omit to get the most recent messages.',
        },
        maxMessages: {
          type: 'integer',
          minimum: 1,
          maximum: 30,
          default: 12,
          description: 'Maximum number of user/assistant messages to return.',
        },
        includeMessages: {
          type: 'boolean',
          default: true,
          description: 'Set false to fetch only status and cursor without message text.',
        },
      },
    },
  },
  {
    name: 'dsh_wait_session',
    description: 'Wait up to 60 seconds for a DeepSeek Harness session to become idle or require user input, then return the same state and messages as dsh_get_session plus waitReason. If waitReason is "timeout" and running is true, call again to keep waiting. Do not repeatedly wait silently for a long task; tell the user it is still running if needed.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['sessionId'],
      properties: {
        sessionId: {
          type: 'string',
          description: 'DSH session id to wait for.',
        },
        timeoutSeconds: {
          type: 'integer',
          minimum: 1,
          maximum: 60,
          default: 30,
          description: 'Maximum time to wait before returning the current state.',
        },
        afterSeq: {
          type: 'integer',
          minimum: 0,
          description: 'Same cursor as dsh_get_session. afterSeq is forwarded to get only newer messages.',
        },
        maxMessages: {
          type: 'integer',
          minimum: 1,
          maximum: 30,
          default: 12,
          description: 'Maximum number of user/assistant messages to return.',
        },
      },
    },
  },
  {
    name: 'dsh_cancel_turn',
    description: 'Request cancellation of the active turn in a DeepSeek Harness session on the user\'s computer. This does not remove queued follow-up prompts. Check dsh_get_session afterwards and tell the user if anything is still running or queued.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['sessionId'],
      properties: {
        sessionId: {
          type: 'string',
          description: 'DSH session id whose active turn should be cancelled.',
        },
      },
    },
  },
])

export const TOOL_NAMES = Object.freeze(new Set(TOOL_DEFINITIONS.map((tool) => tool.name)))

export const SERVER_INSTRUCTIONS = [
  'DeepSeek Harness bridge for this computer. Use these tools when the user asks you to run, continue, check, or stop work in DeepSeek Harness (DSH) on their computer. Start by calling dsh_list_workspaces, then dsh_start_task or dsh_message_session. Work runs asynchronously: use dsh_wait_session or dsh_get_session to follow it, and report the real outcome to the user.',
  'To interject while a turn is running, call dsh_message_session with mode="steer" (insert/steer send at the next step boundary). It does not cancel the active turn. Use dsh_inject_context for model-facing background context only: injection never wakes an idle session and stays pending until a prompt or steer wakes it. Use dsh_set_permission_preset, or dsh_start_task.permissionPreset, only when the user explicitly asks to change permissions; a full-access preset widens what the DSH agent may do on this computer.',
  'These tools only choose existing DSH workspaces and sessions. DSH enforces its own tool permissions and approval rules; the bridge cannot approve requests or answer questions. If pendingInput is non-empty, stop and tell the user that DSH is waiting for them to respond on that computer.',
  'Do not claim that work completed unless DSH reports running=false, lastTurn.kind="completed", and no pending input remains. Give the user concrete results from DSH messages, and mention any error, interruption, or still-running work.',
].join('\n')
