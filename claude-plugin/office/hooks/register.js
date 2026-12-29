// Axiom Office for Claude Code.
//
// Part A, the pane (display only, no control actions): the orchestrator and every subagent or
// teammate, with state, current task, elapsed time, context use and a marker when the owner is wanted.
// Part B, one front door: the owner talks to the orchestrator only; specialists cannot send outside
// or read the data tier. These checks only ever deny; nothing here allows a call or widens a
// permission. The front-door checks fail closed for specialists; the pane fails open.
//
// Claude Code's static check wants `$` spelled $.noun.method(...) at each call site, and passed only
// to functions declared at the top of this file, so the helpers below take `$` as their first argument
// and the logic in ./lib never sees it.
import { NOTE, parseOptions } from './lib/config.mjs'
import { Office, liveCount } from './lib/model.mjs'
import { fingerprint, frontDoor, heldRow, isDirectRow } from './lib/policy.mjs'
import { buildTree, lines } from './lib/tree.mjs'

const PANE = 'axiom-office'
const UNCHECKED = 'Axiom Office: the front door could not check this call, so it did not run. Ask the orchestrator to do it.'

async function nowMs($) {
  try { return await $.clock.now() } catch { return 0 }
}

async function snapshotNow($, office) {
  let agents = []
  let usage = null
  try { agents = await $.agent.list() } catch { agents = [] }
  try { usage = await $.session.usage() } catch { usage = null }
  return office.snapshot({ agents, usage, now: await nowMs($) })
}

// null when the pane is not open; { isPlaced } when it is. An unasked pane in a terminal too narrow
// for it is open but not placed: it waits undrawn until the owner opens it or widens the terminal.
async function paneState($) {
  try {
    const mine = (await $.ui.panes()).find((p) => p.id === PANE)
    return mine ? { isPlaced: mine.isPlaced !== false } : null
  } catch { return null }
}

// What the front door needs to judge a path: home, and the folder the calling agent works in.
async function pathContext($, agentId, needed) {
  if (!needed) return { home: '', cwd: '' }
  let home = ''
  let cwd = ''
  try { home = (await $.env.get('HOME')) || '' } catch { home = '' }
  // Only an agent that is listed without a folder of its own may use the session's folder. One that is
  // not listed, or a list that fails, says nothing; an empty cwd makes the front door refuse relative paths.
  let known = false
  try {
    const mine = (await $.agent.list()).find((a) => a.id === agentId)
    known = Boolean(mine)
    cwd = (mine && mine.cwd) || ''
  } catch { known = false }
  if (!cwd && known) { try { cwd = (await $.session.cwd()) || '' } catch { cwd = '' } }
  return { home, cwd }
}

async function judge($, settings, e, input) {
  const needed = settings.protectedPaths.length > 0
  const ctx = await pathContext($, e.agentId, needed)
  const realpath = needed
    ? async (p) => { const st = await $.fs.stat(p, { resolve: true }); return st && st.realPath }
    : undefined
  return frontDoor({ tool: e.tool, input, agentId: e.agentId, settings, ctx, realpath })
}

async function refresh($) {
  try { $.ui.invalidate('ui.render') } catch { /* the pane is a courtesy */ }
}

async function openPane($, office, size) {
  let placed = null
  try { placed = await $.ui.open({ id: PANE, title: 'Office', columns: 46 }) } catch { return null }
  office.autoOpened = true
  if (placed && placed.isPlaced === false && !office.toasted) {
    office.toasted = true
    try { $.ui.toast('Axiom Office: ' + size + ' agents are active. Type /office to open the pane.') } catch { /* no surface */ }
  }
  return placed
}

// One second tick: notice that two or more agents are active, and keep elapsed times moving.
async function tick($, office, settings, last) {
  office.tick += 1
  try {
    const agents = await $.agent.list()
    const live = liveCount(agents)
    if (settings.autoOpen && !office.autoOpened && !office.closedByPerson && live >= settings.autoOpenAt) await openPane($, office, live)
    const pane = await paneState($)
    if (pane && pane.isPlaced) {
      const moving = office.mainWorking || agents.some((a) => a.status === 'running')
      const sig = agents.map((a) => a.id + a.status + (a.tokenCount ?? 0)).join(',') + '|' + office.owner.size + '|' + office.heldTotal
      if (moving || sig !== last.sig) { last.sig = sig; await refresh($) }
    }
  } catch { /* never disturb the session */ }
}

export function register(on, options = {}) {
  const settings = parseOptions(options)
  const office = new Office()
  const last = { sig: '' }
  let timer = null

  on('session.start', async ($, e, next) => {
    try {
      await $.command.register({
        name: 'office',
        description: 'Show or hide the Axiom Office pane: who is working, who is waiting on you',
        argumentHint: '[open | close | status]',
        immediate: true,
      })
    } catch { /* a taken name must not stop the rest */ }
    try {
      if (timer) timer.cancel()
      timer = $.clock.every(1000, async () => { await tick($, office, settings, last) })
    } catch { timer = null }
    if (settings.problems.length) {
      try { $.ui.log('Axiom Office config: ' + settings.problems.join(' ')) } catch { /* optional */ }
    }
    return next(e)
  })

  on('session.end', async ($, e, next) => {
    if (e.reason !== 'clear' && e.reason !== 'resume' && timer) { try { timer.cancel() } catch { /* gone */ } timer = null }
    return next(e)
  })

  // /office: toggle the pane. A command the owner typed opens it at any width.
  on('command.run', { command: 'office' }, async ($, e) => {
    const arg = String(e.args ?? '').trim().toLowerCase()
    let surfaces = []
    try { surfaces = await $.session.surfaces() } catch { surfaces = [] }
    if (arg === 'status' || !surfaces.length) {
      const snap = await snapshotNow($, office)
      return { text: lines(snap).join('\n'), isTextDisplayOnly: true }
    }
    const pane = await paneState($)
    // A pane that is open but waiting undrawn is not "shown": /office draws it instead of closing it.
    const shown = Boolean(pane && pane.isPlaced)
    if (arg === 'close' || (arg !== 'open' && shown)) {
      if (pane) { try { await $.ui.close({ id: PANE }) } catch { /* already gone */ } }
      office.closedByPerson = true
      return {}
    }
    office.closedByPerson = false
    try { await $.ui.open({ id: PANE, title: 'Office', columns: 46 }) } catch { return { text: 'Axiom Office could not open the pane here. /office status prints the same information.', isTextDisplayOnly: true } }
    return {}
  })

  on('ui.close', async ($, e, next) => {
    if (e.id === PANE && e.origin && e.origin.kind === 'person') office.closedByPerson = true
    return next(e)
  })

  // The pane. Fails open: a hook that throws is skipped and Claude Code draws nothing in its place.
  on('ui.render', { component: 'Pane' }, async ($, e, next) => {
    if (e.requestId !== PANE) return next(e)
    const els = $.ui.resolve(e)
    const snap = await snapshotNow($, office)
    return buildTree(els, snap, e.props && e.props.bodyColumns)
  })

  // Turns: who is working. A direct turn to a specialist is stopped one step later, in turn.step.
  on('turn.start', async ($, e, next) => {
    office.turnStart(e.agentId, e.turnId, await nowMs($))
    await refresh($)
    return next(e)
  })

  on('turn.complete', async ($, e, next) => {
    office.turnEnd(e.agentId, e.turnId)
    await refresh($)
    return next(e)
  })

  // Front door 1: the owner talks to the orchestrator only. When the owner types into a teammate's
  // or subagent's conversation, the row is replaced before it is stored, and that agent's turn is
  // answered here with the note instead of going to the model.
  on('session.append', { door: 'prompt' }, async ($, e, next) => {
    if (settings.enforce && settings.blockDirectTurns && isDirectRow(e, office.routed)) {
      office.markDirect(e.agentId)
      return next(heldRow(e))
    }
    return next(e)
  }).catch(async ($, e, next) => {
    if (next.called) return next(e)
    if (settings.enforce && settings.blockDirectTurns && isDirectRow(e, office.routed)) {
      office.markDirect(e.agentId)
      return next(heldRow(e))
    }
    return next(e)
  })

  on('turn.step', async function* ($, e, next) {
    const direct = e.agentId && settings.enforce && settings.blockDirectTurns
      && (office.blockedTurns.has(e.turnId) || (e.index === 0 && office.takeDirect(e.agentId)))
    if (!direct) return yield* next(e)
    if (!office.blockedTurns.has(e.turnId)) {
      office.blockedTurns.add(e.turnId)
      office.noteHeld(e.agentId, 'direct', await nowMs($))
      try { $.ui.toast(NOTE) } catch { /* no surface */ }
      await refresh($)
    }
    yield { kind: 'text', index: 0, text: NOTE }
    yield { kind: 'stop', stopReason: 'end_turn', usage: null }
    return { turnId: e.turnId, index: e.index, answer: NOTE, toolUses: [], stopReason: 'end_turn', usage: null }
  })

  // What the team itself sends is recognised later by fingerprint (never kept as text): the prompt an
  // Agent call hands a new agent, and the body of a SendMessage that is let through.
  on('agent.spawn', async ($, e, next) => {
    office.noteRouted(fingerprint(e.prompt))
    return next(e)
  })

  // Front door 2 and 3: specialists cannot send outside or read the data tier. The call is
  // refused before Claude Code's permission check, with a note the model can act on.
  on('tool.call', async ($, e, next) => {
    if (e.agentId) {
      const hit = await judge($, settings, e, e)
      if (hit) {
        office.noteHeld(e.agentId, hit.kind, await nowMs($))
        try { $.ui.log('Axiom Office held a ' + hit.kind + ' call (' + e.tool + ') from a specialist.') } catch { /* optional */ }
        await refresh($)
        return { deny: hit.reason }
      }
    }
    office.noteTool(e.agentId, e.tool)
    if (e.tool === 'SendMessage') office.noteRouted(fingerprint(typeof e.message === 'string' ? e.message : e.content))
    if (e.tool === 'AskUserQuestion') {
      // A question is open until the owner answers it.
      office.openOwner(e.tool_use_id, { agentId: e.agentId, tool: 'question', kind: 'question' }, await nowMs($))
      await refresh($)
    }
    try {
      return await next(e)
    } finally {
      office.closeOwner(e.tool_use_id)
    }
  }).catch(async ($, e, next) => {
    if (next.called) return next(e)
    if (settings.enforce && e.agentId) return { deny: UNCHECKED }
    return next(e)
  })

  // The same checks again at the permission decision (a call another mod answered still passes
  // here), and the 'waiting on you' marker: a decision of ask means a prompt is about to open.
  on('tool.check', async ($, e, next) => {
    if (e.agentId) {
      const hit = await judge($, settings, e, e.input)
      if (hit) return { decision: 'deny', reason: hit.reason }
    }
    const decided = await next(e)
    if (decided && decided.decision === 'ask') {
      office.openOwner(e.tool_use_id, { agentId: e.agentId, tool: e.tool, kind: e.tool === 'AskUserQuestion' ? 'question' : 'permission' }, await nowMs($))
      await refresh($)
    }
    return decided
  }).catch(async ($, e, next) => {
    if (next.called) return next(e)
    if (settings.enforce && e.agentId) return { decision: 'deny', reason: UNCHECKED }
    return next(e)
  })
}
