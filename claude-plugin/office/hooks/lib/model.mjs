// What the Office pane knows, all in memory. Nothing here is written to disk, and no tool
// arguments, prompts or message text are kept: only names, states, counts and times.

const OWNER_TTL_MS = 10 * 60 * 1000
const PENDING_TTL_TICKS = 60 // one tick a second

export const STATE_OF = {
  pending: 'waiting', waiting: 'waiting', idle: 'waiting',
  running: 'working',
  completed: 'done',
  failed: 'failed', killed: 'failed',
}

export class Office {
  constructor() {
    this.mainWorking = false
    this.mainSince = 0
    this.mainTool = ''
    this.turns = new Map() // agentId -> turnId of its running turn
    this.owner = new Map() // tool_use_id -> { agentId, tool, kind, at }
    this.endedAt = new Map() // agentId -> ms first seen ended
    this.lastTool = new Map() // agentId -> tool name
    this.blockedTurns = new Set()
    this.pending = new Map() // agentId -> ms a direct row was held
    this.held = new Map() // agentId (or 'main') -> count of refusals
    this.heldTotal = 0
    this.lastHeld = null // { at, who, kind } no text
    this.autoOpened = false
    this.closedByPerson = false
    this.toasted = false
    this.tick = 0
    this.routed = new Set() // fingerprints of prompts and messages the team's own tools carried
  }

  // ----- the orchestrator -----
  turnStart(agentId, turnId, now) {
    if (agentId) { this.turns.set(agentId, turnId); return }
    this.mainWorking = true
    this.mainSince = now
  }

  turnEnd(agentId, turnId) {
    if (agentId) { if (this.turns.get(agentId) === turnId) this.turns.delete(agentId); this.blockedTurns.delete(turnId); return }
    this.mainWorking = false
    this.mainTool = ''
    this.blockedTurns.delete(turnId)
  }

  noteTool(agentId, tool) {
    if (agentId) this.lastTool.set(agentId, String(tool))
    else this.mainTool = String(tool)
  }

  // ----- waiting on the owner -----
  openOwner(id, entry, now) { this.owner.set(id, { ...entry, at: now }) }
  closeOwner(id) { this.owner.delete(id) }

  ownerWaiting(now) {
    for (const [k, v] of this.owner) if (now - v.at > OWNER_TTL_MS) this.owner.delete(k)
    return [...this.owner.values()]
  }

  // ----- the front door -----
  noteHeld(who, kind, now) {
    const key = who || 'main'
    this.held.set(key, (this.held.get(key) ?? 0) + 1)
    this.heldTotal += 1
    this.lastHeld = { at: now, who: key, kind }
  }

  /** Remember (as a fingerprint only) a prompt or message that the team itself sent. */
  noteRouted(fp) {
    if (!fp) return
    this.routed.add(fp)
    if (this.routed.size > 500) this.routed.delete(this.routed.values().next().value)
  }

  markDirect(agentId) {
    // A turn already running takes the held row inside it; only an idle agent needs its next turn stopped.
    if (!this.turns.has(agentId)) this.pending.set(agentId, this.tick)
  }

  /** True once per held message: the next turn of this agent is the owner's direct one. */
  takeDirect(agentId) {
    const at = this.pending.get(agentId)
    if (at === undefined) return false
    this.pending.delete(agentId)
    return this.tick - at <= PENDING_TTL_TICKS
  }

  // ----- the roster -----
  /** Rows for the pane: the orchestrator first, then every agent in start order. */
  snapshot({ agents, usage, now }) {
    const waiting = this.ownerWaiting(now)
    const rows = []
    const sessionStart = usage && typeof usage.startedAt === 'number' ? usage.startedAt : now
    const ctx = usage && usage.context && usage.context.window
      ? { tokens: usage.context.tokens ?? 0, window: usage.context.window } : null
    const mainOwner = waiting.filter((w) => !w.agentId)
    rows.push({
      id: 'main',
      role: 'orchestrator',
      name: 'orchestrator',
      type: 'main session',
      state: this.mainWorking ? 'working' : 'waiting',
      task: mainOwner.length ? 'waiting on you: ' + mainOwner[0].tool
        : this.mainWorking ? (this.mainTool ? 'using ' + this.mainTool : 'working on your last message') : 'waiting for you',
      elapsedMs: Math.max(0, now - sessionStart),
      ctx,
      owner: mainOwner.length > 0,
      held: this.held.get('main') ?? 0,
    })
    const sorted = [...(agents ?? [])].sort((a, b) => (a.startTime ?? 0) - (b.startTime ?? 0))
    for (const a of sorted) {
      // A subagent that finished its task reads `idle` while a message could still resume it; its task is done.
      const finished = a.taskStatus === 'completed' || a.taskStatus === 'failed' || a.taskStatus === 'killed'
      const state = STATE_OF[finished ? a.taskStatus : a.status] ?? 'waiting'
      if (state === 'done' || state === 'failed') { if (!this.endedAt.has(a.id)) this.endedAt.set(a.id, now) } else this.endedAt.delete(a.id)
      const end = this.endedAt.get(a.id) ?? now
      const own = waiting.filter((w) => w.agentId === a.id)
      const tool = this.lastTool.get(a.id)
      const name = String(a.name || a.description || a.type || 'agent').replace(/\s+/g, ' ').trim()
      let task = String(a.label ?? a.description ?? '').replace(/\s+/g, ' ').trim()
      if (task === name) task = ''
      if (!task && tool) task = 'using ' + tool
      rows.push({
        id: a.id,
        role: 'specialist',
        name,
        type: a.kind === 'in_process_teammate' ? 'teammate' : (a.type || 'subagent'),
        state: own.length ? 'waiting' : state,
        stateNote: state === 'failed' && (a.status === 'killed' || a.taskStatus === 'killed') ? 'stopped' : state === 'waiting' && a.status === 'idle' ? 'idle' : state === 'waiting' && a.status === 'pending' ? 'starting' : '',
        task: own.length ? 'waiting on you: ' + own[0].tool : task,
        elapsedMs: Math.max(0, end - (a.startTime ?? end)),
        ctx: a.contextWindowSize ? { tokens: a.tokenCount ?? 0, window: a.contextWindowSize } : null,
        owner: own.length > 0,
        held: this.held.get(a.id) ?? 0,
      })
    }
    return {
      rows,
      working: rows.filter((r) => r.state === 'working').length,
      waitingOnOwner: waiting.map((w) => ({ who: w.agentId ? (rows.find((r) => r.id === w.agentId)?.name ?? 'agent') : 'orchestrator', tool: w.tool, kind: w.kind })),
      heldTotal: this.heldTotal,
    }
  }
}

/** How many agents are alive and not ended, counting the orchestrator: what auto-open compares. */
export function liveCount(agents) {
  let n = 1
  for (const a of agents ?? []) if (a.status === 'running' || a.status === 'waiting' || a.status === 'pending') n += 1
  return n
}
