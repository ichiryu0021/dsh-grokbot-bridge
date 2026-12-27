import fs from 'node:fs'
import path from 'node:path'

/** In-memory DSH Host services used to exercise the bridge without molesting a real profile. */
export class FakeHarness {
  constructor() {
    this.workspaces = []
    this.environments = new Map()
    this.sessions = []
    this.events = new Map()
    this.waiters = []
    this.promptCalls = []
    this.injected = []
    this.permissionSelections = new Map()
    this.nextSession = 0
    this.workspaceRegistry = {
      list: () => this.workspaces,
      get: (id) => this.workspaces.find((workspace) => workspace.id === id),
      environments: {
        mainDirectory: (id) => {
          if (!this.environments.has(id)) throw new Error(`Unknown environment ${id}`)
          return this.environments.get(id)
        },
      },
    }
    this.agents = {
      list: () => [],
      get: () => undefined,
    }
    this.sessionsService = {
      get: () => undefined,
    }
    this.sessionTitle = {
      get: () => undefined,
    }
    this.permissionPresets = {
      catalog: () => ({
        options: [
          { value: 'read-only', name: 'Read Only' },
          { value: 'workspace-write', name: 'Workspace Write' },
          { value: 'danger-full-access', name: 'Full Access' },
        ],
        defaultOptions: [
          { value: 'workspace-write', name: 'Workspace Write' },
          { value: 'danger-full-access', name: 'Full Access' },
        ],
        defaultPreset: 'workspace-write',
      }),
      set: (session, name) => {
        this.permissionSelections.set(session.id, name)
      },
      current: (session) => this.permissionSelections.get(session.id) ?? 'workspace-write',
      setPreset: ({ sessionId, preset }) => {
        if (!['read-only', 'workspace-write', 'danger-full-access'].includes(preset)) {
          throw new Error(`unknown permission preset: ${preset}`)
        }
        this.permissionSelections.set(sessionId, preset)
        return { currentValue: preset }
      },
    }
    this.sessionController = this.#controller()
    this.sessionQuery = {
      readSession: async (sessionId) => {
        const session = this.#session(sessionId)
        if (!session) throw new Error(`Unknown session ${sessionId}`)
        return {
          session: { id: session.id, cwd: this.#workspaceDirectory(this.#workspace(session.workspaceId)) },
          inheritedEventCount: 0,
          events: [...(this.events.get(session.id) ?? [])],
        }
      },
      readTitleSnapshots: async (ids) => ids.map((sessionId) => {
        const session = this.#session(sessionId)
        if (!session) return { sessionId, status: 'rejected', reason: new Error('not found') }
        return {
          sessionId,
          status: 'fulfilled',
          value: {
            session: { id: session.id },
            title: { title: session.title, eventSeq: 0, updatedAt: Date.now() },
          },
        }
      }),
      readTitle: async (sessionId) => {
        const session = this.#session(sessionId)
        return session ? { title: session.title } : undefined
      },
    }
  }

  get(name) {
    if (name === 'sessions') return this.sessionsService
    return this[name]
  }

  addWorkspace(id, title, directory) {
    fs.mkdirSync(directory, { recursive: true })
    const environmentId = `env-${id}`
    const mainDirectory = fs.realpathSync(directory)
    this.environments.set(environmentId, mainDirectory)
    const workspace = {
      id,
      title,
      defaultEnvironmentId: environmentId,
      sessionIds: [],
    }
    this.workspaces.push(workspace)
    return workspace
  }

  addSession({ id, workspaceId, title = 'Existing session', running = false, blank = false, pendingInput = [], origin, parentSessionId, updatedAt = Date.now() }) {
    const session = {
      id,
      workspaceId,
      title,
      running,
      blank,
      pendingInput: [...pendingInput],
      origin,
      parentSessionId,
      updatedAt,
      queue: [],
    }
    this.sessions.push(session)
    this.events.set(id, [])
    this.#workspace(workspaceId)?.sessionIds.push(id)
    return session
  }

  #workspace(id) {
    return this.workspaces.find((workspace) => workspace.id === id)
  }

  #workspaceDirectory(workspace) {
    return workspace ? this.environments.get(workspace.defaultEnvironmentId) : undefined
  }

  #session(id) {
    return this.sessions.find((session) => session.id === id)
  }

  #nextSeq(sessionId) {
    const events = this.events.get(sessionId) ?? []
    return (events[events.length - 1]?.seq ?? 0) + 1
  }

  #push(sessionId, type, data) {
    const events = this.events.get(sessionId)
    const event = { type, seq: this.#nextSeq(sessionId), time: Date.now(), data }
    events.push(event)
    return event
  }

  #controller() {
    const harness = this
    return {
      async resolveAgent(sessionId) {
        const session = harness.#session(sessionId)
        if (!session) {
          return { error: Object.assign(new Error(`session "${sessionId}" not found`), { code: 'session/not-found' }) }
        }
        if (session.origin === 'subagent' || session.parentSessionId) {
          return { error: Object.assign(new Error('subagent ownership'), { code: 'session/agent-busy' }) }
        }
        return { agent: harness.#agent(session) }
      },
      async projections({ sessionId }) {
        const session = harness.#session(sessionId)
        if (!session) throw new Error(`Unknown session ${sessionId}`)
        return {
          kind: 'sequenced',
          asOfSeq: harness.#nextSeq(sessionId) - 1,
          values: {
            permissions: { currentValue: harness.permissionPresets.current({ id: session.id }) },
          },
        }
      },
      async list() {
        return {
          items: harness.sessions.map((session) => ({
            sessionId: session.id,
            cwd: harness.#workspaceDirectory(harness.#workspace(session.workspaceId)),
            running: session.running,
            blank: session.blank,
            origin: session.origin,
            parentSessionId: session.parentSessionId,
            updatedAt: session.updatedAt,
            agentAvailable: true,
          })),
        }
      },
      async create({ workspaceId }) {
        const workspace = harness.#workspace(workspaceId)
        if (!workspace) throw new Error('workspace not found')
        const session = harness.addSession({
          id: `session-${++harness.nextSession}`,
          workspaceId,
          title: 'New session',
          blank: true,
          updatedAt: Date.now(),
        })
        session.title = `Session ${harness.nextSession}`
        return { sessionId: session.id }
      },
      async prompt(request, signal) {
        if (signal?.aborted) throw new Error('aborted')
        const session = harness.#session(request.sessionId)
        if (!session) throw new Error('session not found')
        const text = request.content.filter((part) => part.type === 'text').map((part) => part.text).join('\n')
        if (!text.trim()) throw new Error('empty prompt')
        const mode = request.mode ?? 'queue'
        harness.promptCalls.push({ ...request, mode, text, at: Date.now() })
        if (session.running) {
          session.queue.push({
            id: `queued-${harness.promptCalls.length}`,
            placement: mode === 'steer' ? 'steering' : 'queued',
            rpcId: request.requestId,
            content: request.content,
          })
          return { accepted: true }
        }
        harness.#push(session.id, 'user/message', {
          role: 'user',
          content: [{ type: 'text', text }],
        })
        session.running = true
        session.blank = false
        session.updatedAt = Date.now()
        return { accepted: true }
      },
      async state({ sessionId }) {
        const session = harness.#session(sessionId)
        if (!session) throw new Error('session not found')
        const events = harness.events.get(sessionId) ?? []
        return {
          cursor: events[events.length - 1]?.seq ?? 0,
          active: session.running,
          running: session.running,
          pendingInput: [...session.pendingInput],
          queue: session.queue ?? [],
        }
      },
      async wait(request, signal) {
        const session = harness.#session(request.sessionId)
        if (!session) throw new Error('session not found')
        if (session.pendingInput.length && !session.running) {
          return { reason: 'input-required', state: await this.state(request), output: { records: [], truncated: false } }
        }
        if (!session.running) {
          return { reason: 'idle', state: await this.state(request), output: { records: [], truncated: false } }
        }
        return await new Promise((resolve, reject) => {
          const waiter = { sessionId: session.id, resolve, reject, signal, timer: null }
          waiter.timer = setTimeout(() => {
            harness.waiters = harness.waiters.filter((item) => item !== waiter)
            void this.state(request).then((state) => resolve({ reason: 'timeout', state, output: { records: [], truncated: false } }))
          }, request.timeoutMs ?? 30_000)
          waiter.timer.unref?.()
          const onAbort = () => {
            clearTimeout(waiter.timer)
            harness.waiters = harness.waiters.filter((item) => item !== waiter)
            reject(Object.assign(new Error('aborted'), { name: 'AbortError' }))
          }
          if (signal) {
            if (signal.aborted) { onAbort(); return }
            signal.addEventListener('abort', onAbort, { once: true })
            waiter.onAbort = onAbort
          }
          harness.waiters.push(waiter)
        })
      },
      async cancel({ sessionId }) {
        const session = harness.#session(sessionId)
        if (!session) throw new Error('session not found')
        session.running = false
        harness.#push(sessionId, 'turn/end', { reason: { kind: 'aborted', reason: { kind: 'user' } } })
        harness.resolveWaiters(sessionId, 'idle')
        return { accepted: true }
      },
    }
  }

  #agent(session) {
    const harness = this
    return {
      id: session.id,
      session: { id: session.id },
      inject(message) {
        if (!harness.#session(session.id)) throw new Error('session not found')
        session.queue ??= []
        session.queue.push({
          id: message.id ?? `injected-${harness.injected.length + 1}`,
          placement: message.source?.kind === 'user' ? 'steering' : 'context',
          content: message.content,
        })
        harness.injected.push({ sessionId: session.id, message })
      },
    }
  }

  resolveWaiters(sessionId, reason) {
    const pending = this.waiters.filter((waiter) => waiter.sessionId === sessionId)
    this.waiters = this.waiters.filter((waiter) => waiter.sessionId !== sessionId)
    for (const waiter of pending) {
      clearTimeout(waiter.timer)
      if (waiter.onAbort) waiter.signal.removeEventListener('abort', waiter.onAbort)
      void this.sessionController.state({ sessionId }).then((state) => {
        waiter.resolve({ reason, state, output: { records: [], truncated: false } })
      })
    }
  }

  finish(sessionId, output, kind = 'completed') {
    const session = this.#session(sessionId)
    if (!session) throw new Error(`Unknown session ${sessionId}`)
    session.running = false
    session.updatedAt = Date.now()
    if (output) {
      this.#push(sessionId, 'assistant/message', {
        turn: 1,
        step: 1,
        message: { role: 'assistant', content: [{ type: 'text', text: output }] },
      })
    }
    this.#push(sessionId, 'turn/end', kind === 'error'
      ? { turn: 1, reason: { kind: 'error', error: { message: 'Fake failure', code: 'fake_error' } } }
      : { turn: 1, reason: { kind } })
    this.resolveWaiters(sessionId, 'idle')
  }

  ask(sessionId, kinds = ['approval']) {
    const session = this.#session(sessionId)
    session.running = false
    session.pendingInput = [...kinds]
    this.resolveWaiters(sessionId, 'input-required')
  }

  answer(sessionId) {
    const session = this.#session(sessionId)
    session.pendingInput = []
  }

  injectUserMessage(sessionId, text) {
    this.#push(sessionId, 'user/message', {
      role: 'user',
      content: [{ type: 'text', text }],
    })
  }
}
