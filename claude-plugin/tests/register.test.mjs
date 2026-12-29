// Hook-level tests (node:test): the real hooks module is loaded and its hooks are fired through a
// small stand-in for Claude Code's `on` and `$`. Covers the promises that matter: the front door only
// denies, it fails closed for specialists, the pane fails open, and nothing is written anywhere.
// Run: node --test claude-plugin/tests/
import assert from 'node:assert/strict'
import path from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'office', 'hooks')
const { register } = await import(path.join(ROOT, 'register.js'))
const { NOTE } = await import(path.join(ROOT, 'lib', 'config.mjs'))

const SECRET = 'CANARY-b81d44'
const T0 = 1_700_000_000_000

// A stand-in for Claude Code. `fire` runs every hook registered for the event whose matcher fits,
// outermost first, ending at `base` (Claude Code's own behaviour).
function harness(options = {}, over = {}) {
  const hooks = []
  const on = (event, a, b) => {
    const matcher = typeof a === 'function' ? {} : a
    const fn = typeof a === 'function' ? a : b
    const entry = { event, matcher, fn, catcher: null }
    hooks.push(entry)
    return { catch: (c) => { entry.catcher = c; return entry } }
  }
  const calls = []
  const panes = []
  const state = {
    agents: [], usage: { startedAt: T0 - 1000, context: { tokens: 1000, window: 1_000_000 } }, now: T0, surfaces: ['terminal'],
    openResult: { isPlaced: true }, timerFn: null, timerCancelled: false,
    ...over,
  }
  const $ = {
    command: { register: async (c) => { calls.push(['command.register', c.name]) } },
    clock: {
      now: async () => state.now,
      every: (ms, fn) => { state.timerFn = fn; return { cancel: () => { state.timerCancelled = true } } },
    },
    agent: { list: async () => { if (state.listThrows) throw new Error('boom'); return state.agents } },
    session: { usage: async () => state.usage, surfaces: async () => state.surfaces, cwd: async () => '/work' },
    env: { get: async (k) => (k === 'HOME' ? '/home/owner' : undefined) },
    fs: { stat: async (p) => ({ realPath: state.real?.[p] ?? p }) },
    ui: {
      panes: async () => panes.map((id) => ({ id, title: id, isShown: state.unplaced !== true, isFocused: false, isPlaced: state.unplaced !== true })),
      open: async (a) => { calls.push(['ui.open', a.id]); if (state.openThrows) throw new Error('no'); if (!panes.includes(a.id)) panes.push(a.id); return state.openResult },
      close: async (a) => { calls.push(['ui.close', a.id]); panes.splice(panes.indexOf(a.id), 1) },
      invalidate: (k) => { calls.push(['ui.invalidate', k]) },
      toast: (t) => { calls.push(['ui.toast', t]) },
      log: (t) => { calls.push(['ui.log', t]) },
      resolve: () => ({ Box: (p) => ({ name: 'Box', ...p }), Text: (p) => ({ name: 'Text', ...p }) }),
    },
  }
  register(on, options)

  const chain = (event, e) => hooks.filter((h) => h.event === event
    && Object.entries(h.matcher).every(([k, v]) => (Array.isArray(v) ? v.includes(e[k]) : v instanceof RegExp ? v.test(e[k]) : e[k] === v)))

  // Runs a promise-style event. `base` is what Claude Code does at the end of the chain.
  async function fire(event, e, base = async (x) => x) {
    const list = chain(event, e)
    const run = async (i, ev) => {
      if (i >= list.length) return base(ev)
      const h = list[i]
      const next = Object.assign(async (x) => { next.called = true; return run(i + 1, x) }, { called: false, origin: { plugin: 'engine', tier: 'core' } })
      try {
        return await h.fn($, ev, next)
      } catch (err) {
        if (!h.catcher) return run(i + 1, ev) // Claude Code skips a hook that throws
        const nx = Object.assign(async (x) => run(i + 1, x), { called: next.called, error: { kind: 'throw', message: String(err) } })
        return h.catcher($, ev, nx)
      }
    }
    return run(0, e)
  }

  // A streaming event: collect what the hook yields and its result.
  async function step(e, modelChunks = [{ kind: 'text', index: 0, text: 'model answer' }]) {
    const h = chain('turn.step', e)[0]
    const out = { chunks: [], result: null, modelCalled: false }
    const next = (x) => (async function* () {
      out.modelCalled = true
      for (const c of modelChunks) yield c
      return { turnId: x.turnId, index: x.index, answer: 'model answer', toolUses: [], stopReason: 'end_turn', usage: null }
    })()
    const gen = h.fn($, e, next)
    for (;;) {
      const r = await gen.next()
      if (r.done) { out.result = r.value; break }
      out.chunks.push(r.value)
    }
    return out
  }

  return { hooks, calls, panes, state, fire, step, $ }
}

const toolCall = (over) => ({ tool: 'Bash', tool_use_id: 'tu1', ...over })
const RAN = async () => ({ result: 'ran' })
const agent = (o) => ({ id: 'a1', name: 'alpha', type: 'general-purpose', kind: 'in_process_teammate', status: 'running', label: 'Run date', startTime: T0 - 5000, cwd: '/work', contextWindowSize: 1_000_000, tokenCount: 5000, ...o })

// ---------- loading ----------

test('the hooks module registers what it says it does', () => {
  const h = harness()
  const names = h.hooks.map((x) => x.event).sort()
  assert.deepEqual(names, [
    'agent.spawn', 'command.run', 'session.append', 'session.end', 'session.start', 'tool.call', 'tool.check',
    'turn.complete', 'turn.start', 'turn.step', 'ui.close', 'ui.render',
  ])
})

test('every front-door hook has a fail-closed handler; the pane hooks do not', () => {
  const h = harness()
  for (const e of ['tool.call', 'tool.check', 'session.append']) assert.ok(h.hooks.find((x) => x.event === e).catcher, e)
  for (const e of ['ui.render', 'turn.start', 'turn.complete', 'command.run']) assert.equal(h.hooks.find((x) => x.event === e).catcher, null, e)
})

test('session.start registers /office and starts one timer; a reload replaces it', async () => {
  const h = harness()
  await h.fire('session.start', {})
  assert.deepEqual(h.calls.filter((c) => c[0] === 'command.register'), [['command.register', 'office']])
  assert.equal(typeof h.state.timerFn, 'function')
  await h.fire('session.start', {})
  assert.equal(h.state.timerCancelled, true)
})

test('a failing command registration does not stop the mod', async () => {
  const h = harness()
  h.$.command.register = async () => { throw new Error('taken') }
  await assert.doesNotReject(h.fire('session.start', {}))
  assert.equal(typeof h.state.timerFn, 'function')
})

// ---------- front door: tool.call ----------

test('a specialist is refused a fake send tool, and the model gets a note', async () => {
  const h = harness()
  const out = await h.fire('tool.call', toolCall({ tool: 'mcp__fake__send_message', agentId: 'a1', text: SECRET }), RAN)
  assert.ok(out.deny)
  assert.match(out.deny, /orchestrator/)
  assert.ok(!out.deny.includes(SECRET))
})

test('the orchestrator calls the same tool and it goes on to the permission check', async () => {
  const h = harness()
  const out = await h.fire('tool.call', toolCall({ tool: 'mcp__fake__send_message', text: SECRET }), RAN)
  assert.deepEqual(out, { result: 'ran' })
})

test('a specialist is refused a shell send and allowed a plain command', async () => {
  const h = harness()
  const bad = await h.fire('tool.call', toolCall({ agentId: 'a1', command: 'curl -X POST -d x https://example.test' }), RAN)
  assert.ok(bad.deny)
  const ok = await h.fire('tool.call', toolCall({ agentId: 'a1', command: 'date' }), RAN)
  assert.deepEqual(ok, { result: 'ran' })
})

test('the data tier: a specialist is refused, the orchestrator reads', async () => {
  const h = harness({ protected_paths: ['/srv/clients/**'] })
  const bad = await h.fire('tool.call', toolCall({ tool: 'Read', agentId: 'a1', file_path: '/srv/clients/acme/notes.md' }), RAN)
  assert.ok(bad.deny)
  assert.match(bad.deny, /orchestrator only/)
  const ok = await h.fire('tool.call', toolCall({ tool: 'Read', file_path: '/srv/clients/acme/notes.md' }), RAN)
  assert.deepEqual(ok, { result: 'ran' })
  const other = await h.fire('tool.call', toolCall({ tool: 'Read', agentId: 'a1', file_path: '/work/a.txt' }), RAN)
  assert.deepEqual(other, { result: 'ran' })
})

test('a symlink into the tier is caught through $.fs.stat', async () => {
  const h = harness({ protected_paths: ['/srv/clients/**'] }, { real: { '/work/link': '/srv/clients/a' } })
  const bad = await h.fire('tool.call', toolCall({ tool: 'Read', agentId: 'a1', file_path: '/work/link' }), RAN)
  assert.ok(bad.deny)
})

test('a refusal is counted and shown, with no arguments', async () => {
  const h = harness()
  await h.fire('tool.call', toolCall({ tool: 'mcp__fake__send_message', agentId: 'a1', text: SECRET }), RAN)
  const log = h.calls.filter((c) => c[0] === 'ui.log').map((c) => c[1]).join('\n')
  assert.match(log, /held a send call \(mcp__fake__send_message\)/)
  assert.ok(!JSON.stringify(h.calls).includes(SECRET))
  const text = (await h.fire('command.run', { command: 'office', args: 'status' })).text
  assert.match(text, /front door held 1 call/)
})

test('the switch off: the door is open and the pane still works', async () => {
  const h = harness({ enforce_front_door: false })
  const out = await h.fire('tool.call', toolCall({ tool: 'mcp__fake__send_message', agentId: 'a1' }), RAN)
  assert.deepEqual(out, { result: 'ran' })
})

// ---------- front door: fail closed ----------

test('if the check itself fails, a specialist call is refused and the orchestrator is not', async () => {
  const h = harness()
  h.hooks.find((x) => x.event === 'tool.call').fn = async () => { throw new Error('boom') }
  const bad = await h.fire('tool.call', toolCall({ agentId: 'a1' }), RAN)
  assert.match(bad.deny, /could not check/)
  const main = await h.fire('tool.call', toolCall({}), RAN)
  assert.deepEqual(main, { result: 'ran' })
})

test('a failing lookup (home, folder, real path) does not open the door: the path is still judged', async () => {
  const h = harness({ protected_paths: ['/srv/clients/**'] }, { listThrows: true })
  h.$.env.get = async () => { throw new Error('boom') }
  h.$.session.cwd = async () => { throw new Error('boom') }
  h.$.fs.stat = async () => { throw new Error('boom') }
  const inTier = await h.fire('tool.call', toolCall({ tool: 'Read', agentId: 'a1', file_path: '/srv/clients/a.txt' }), RAN)
  assert.ok(inTier.deny)
  const elsewhere = await h.fire('tool.call', toolCall({ tool: 'Read', agentId: 'a1', file_path: '/work/a.txt' }), RAN)
  assert.deepEqual(elsewhere, { result: 'ran' })
})

test('tool.check fails closed for a specialist with a deny, never an allow', async () => {
  const h = harness()
  h.hooks.find((x) => x.event === 'tool.check').fn = async () => { throw new Error('boom') }
  const bad = await h.fire('tool.check', { tool: 'Bash', input: { command: 'date' }, agentId: 'a1', tool_use_id: 't' }, async () => ({ decision: 'allow' }))
  assert.equal(bad.decision, 'deny')
  const main = await h.fire('tool.check', { tool: 'Bash', input: { command: 'date' }, tool_use_id: 't' }, async () => ({ decision: 'allow' }))
  assert.equal(main.decision, 'allow') // the orchestrator's decision is Claude Code's own, untouched
})

test('a pane that throws is skipped, not closed over the session (fail open)', async () => {
  const h = harness()
  h.state.listThrows = true
  const out = await h.fire('ui.render', { component: 'Pane', requestId: 'axiom-office', props: { bodyColumns: 40 } }, async () => 'claude-code-default')
  // the list failing is swallowed and the pane still draws the orchestrator
  assert.equal(out.name, 'Box')
})

// ---------- front door: tool.check ----------

test('tool.check denies a specialist send with a reason, and never returns allow', async () => {
  const h = harness()
  const out = await h.fire('tool.check', { tool: 'mcp__fake__send_message', input: { text: SECRET }, agentId: 'a1', tool_use_id: 't' }, async () => ({ decision: 'allow' }))
  assert.equal(out.decision, 'deny')
  assert.ok(!JSON.stringify(out).includes(SECRET))
})

test('tool.check hands the orchestrator Claude Code’s own decision, whatever it is', async () => {
  const h = harness()
  for (const decision of ['allow', 'ask', 'deny']) {
    const out = await h.fire('tool.check', { tool: 'mcp__fake__send_message', input: {}, tool_use_id: 't' + decision }, async () => ({ decision }))
    assert.equal(out.decision, decision)
  }
})

test('across a broad set of calls no hook ever returns allow of its own', async () => {
  const h = harness({ protected_paths: ['/srv/x/**'] })
  const calls = [
    { tool: 'Bash', input: { command: 'date' } }, { tool: 'Read', input: { file_path: '/srv/x/a' } }, { tool: 'mcp__a__send', input: {} },
    { tool: 'Grep', input: { pattern: 'x' } }, { tool: 'SendMessage', input: { to: 'b' } }, { tool: 'AskUserQuestion', input: {} },
  ]
  for (const agentId of [undefined, 'a1']) {
    for (const c of calls) {
      const out = await h.fire('tool.check', { ...c, agentId, tool_use_id: 'z' }, async () => ({ decision: 'ask' }))
      assert.notEqual(out.decision, 'allow')
    }
  }
})

// ---------- front door: direct turns ----------

const typed = (over) => ({
  agentId: 'a1', door: 'prompt', uuid: 'u1', origin: { kind: 'composer' },
  message: { type: 'user', role: 'user', content: [{ type: 'text', text: SECRET }] }, ...over,
})

test('a message the owner types into a teammate is replaced before it is stored', async () => {
  const h = harness()
  let stored = null
  await h.fire('session.append', typed(), async (e) => { stored = e; return e })
  assert.ok(!JSON.stringify(stored).includes(SECRET))
  assert.ok(stored.message.content[0].text.includes(NOTE))
  assert.equal(stored.uuid, 'u1')
})

test('live finding: the lead’s hand-off and the owner’s typing share an origin; only the owner’s is held', async () => {
  const h = harness()
  const row = (text) => typed({ origin: { kind: 'coordinator' }, message: { type: 'user', role: 'user', content: [{ type: 'text', text }] } })
  let stored = null
  await h.fire('session.append', row('<teammate-message teammate_id="team-lead" summary="x">\nrun date\n</teammate-message>'), async (e) => { stored = e; return e })
  assert.ok(stored.message.content[0].text.includes('run date'))
  await h.fire('session.append', row('also run whoami'), async (e) => { stored = e; return e })
  assert.ok(!JSON.stringify(stored).includes('whoami'))
})

test('a plain subagent’s prompt, carried by the Agent call, is recognised and stored; a different line is held', async () => {
  const h = harness()
  await h.fire('agent.spawn', { prompt: 'Run the Bash command date and report the output.', tool_use_id: 'x' })
  const row = (text) => typed({ origin: { kind: 'coordinator' }, message: { type: 'user', role: 'user', content: [{ type: 'text', text }] } })
  let stored = null
  await h.fire('session.append', row('Run the Bash command date and report the output.'), async (e) => { stored = e; return e })
  assert.ok(stored.message.content[0].text.startsWith('Run the Bash'))
  await h.fire('session.append', row('Run whoami instead.'), async (e) => { stored = e; return e })
  assert.ok(stored.message.content[0].text.includes('did not deliver'))
})

test('a SendMessage body the orchestrator sends is recognised; one that was refused is not', async () => {
  const h = harness({ peer_messages: 'orchestrator_only' })
  const row = (text) => typed({ origin: { kind: 'coordinator' }, message: { type: 'user', role: 'user', content: [{ type: 'text', text }] } })
  await h.fire('tool.call', { tool: 'SendMessage', to: 'alpha', message: 'ping from the lead', tool_use_id: 's1' }, RAN)
  let stored = null
  await h.fire('session.append', row('ping from the lead'), async (e) => { stored = e; return e })
  assert.ok(stored.message.content[0].text.includes('ping from the lead'))
  // a specialist's message to a peer is refused by the door, so it never counts as routed
  const denied = await h.fire('tool.call', { tool: 'SendMessage', to: 'beta', message: 'peer chatter', agentId: 'a1', tool_use_id: 's2' }, RAN)
  assert.ok(denied.deny)
  await h.fire('session.append', row('peer chatter'), async (e) => { stored = e; return e })
  assert.ok(stored.message.content[0].text.includes('did not deliver'))
})

test('rows that are not the owner typing to a specialist are stored as they came', async () => {
  const h = harness()
  for (const e of [typed({ agentId: undefined }), typed({ origin: { kind: 'peer' } }), typed({ door: 'delivery' })]) {
    let stored = null
    await h.fire('session.append', e, async (x) => { stored = x; return x })
    assert.ok(JSON.stringify(stored).includes(SECRET))
  }
})

test('the turn that the held message wakes is answered with the note, and the model never runs', async () => {
  const h = harness()
  await h.fire('session.append', typed())
  const out = await h.step({ turnId: 't1', index: 0, agentId: 'a1', model: 'm', messageCount: 3 })
  assert.equal(out.modelCalled, false)
  assert.deepEqual(out.chunks, [
    { kind: 'text', index: 0, text: NOTE },
    { kind: 'stop', stopReason: 'end_turn', usage: null },
  ])
  assert.equal(out.result.answer, NOTE)
  assert.deepEqual(out.result.toolUses, [])
  assert.ok(h.calls.some((c) => c[0] === 'ui.toast' && c[1] === NOTE))
})

test('the owner is told once per held message, and the next turn is normal', async () => {
  const h = harness()
  await h.fire('session.append', typed())
  await h.step({ turnId: 't1', index: 0, agentId: 'a1' })
  assert.equal(h.calls.filter((c) => c[0] === 'ui.toast' && c[1] === NOTE).length, 1)
  const next = await h.step({ turnId: 't2', index: 0, agentId: 'a1' })
  assert.equal(next.modelCalled, true)
})

test('a routed turn (a message from the team) reaches the model', async () => {
  const h = harness()
  await h.fire('session.append', typed({ origin: { kind: 'peer' } }))
  const out = await h.step({ turnId: 't1', index: 0, agentId: 'a1' })
  assert.equal(out.modelCalled, true)
})

test('the orchestrator’s own turns are never stopped', async () => {
  const h = harness()
  await h.fire('session.append', typed({ agentId: undefined }))
  const out = await h.step({ turnId: 't1', index: 0 })
  assert.equal(out.modelCalled, true)
})

test('a message typed while the agent is mid-turn is replaced and does not stop its later turns', async () => {
  const h = harness()
  await h.fire('turn.start', { turnId: 't0', agentId: 'a1', text: '' })
  await h.fire('session.append', typed())
  await h.fire('turn.complete', { turnId: 't0', agentId: 'a1' })
  const out = await h.step({ turnId: 't1', index: 0, agentId: 'a1' })
  assert.equal(out.modelCalled, true)
})

test('the row replacement still happens if the hook fails (its catch handler)', async () => {
  const h = harness()
  h.hooks.find((x) => x.event === 'session.append').fn = async () => { throw new Error('boom') }
  let stored = null
  await h.fire('session.append', typed(), async (e) => { stored = e; return e })
  assert.ok(!JSON.stringify(stored).includes(SECRET))
})

test('the switch for direct turns', async () => {
  const h = harness({ block_direct_turns: false })
  let stored = null
  await h.fire('session.append', typed(), async (e) => { stored = e; return e })
  assert.ok(JSON.stringify(stored).includes(SECRET))
})

// ---------- the pane ----------

const pane = { component: 'Pane', requestId: 'axiom-office', props: { bodyColumns: 46 } }
const textOf = (node, out = []) => { if (typeof node === 'string') out.push(node); else for (const c of node.children ?? []) textOf(c, out); return out.join('') }

test('the pane draws only its own id', async () => {
  const h = harness()
  const other = await h.fire('ui.render', { ...pane, requestId: 'someone-else' }, async () => 'theirs')
  assert.equal(other, 'theirs')
  const own = await h.fire('ui.render', pane, async () => 'default')
  assert.equal(own.name, 'Box')
})

test('the pane shows the orchestrator and every agent with state, task, time and context', async () => {
  const h = harness({}, { agents: [agent(), agent({ id: 'b', name: 'beta', status: 'completed', label: 'Run echo' })] })
  await h.fire('turn.start', { turnId: 't', text: 'go' })
  const out = textOf(await h.fire('ui.render', pane, async () => 'default'))
  for (const want of ['orchestrator', 'working', 'alpha', 'Run date', '0:05', 'ctx', 'beta', 'done', 'Run echo']) assert.ok(out.includes(want), want)
})

test('a permission prompt on a specialist shows the waiting-on-you marker until the call ends', async () => {
  const h = harness({}, { agents: [agent()] })
  let during = null
  await h.fire('tool.call', toolCall({ agentId: 'a1', command: 'date' }), async (e) => {
    await h.fire('tool.check', { tool: 'Bash', input: { command: 'date' }, agentId: 'a1', tool_use_id: 'tu1' }, async () => ({ decision: 'ask' }))
    during = textOf(await h.fire('ui.render', pane, async () => 'default'))
    return { result: 'ran' }
  })
  assert.match(during, /waiting on you: alpha \(Bash\)/)
  assert.match(during, /\u25c6/)
  const after = textOf(await h.fire('ui.render', pane, async () => 'default'))
  assert.ok(!after.includes('waiting on you'))
})

test('a question for the owner shows the marker too', async () => {
  const h = harness()
  let during = null
  await h.fire('tool.call', toolCall({ tool: 'AskUserQuestion' }), async () => {
    during = textOf(await h.fire('ui.render', pane, async () => 'default'))
    return { result: 'answered' }
  })
  assert.match(during, /waiting on you: orchestrator \(question\)/)
})

test('/office toggles the pane, and /office status prints the same information', async () => {
  const h = harness()
  assert.deepEqual(await h.fire('command.run', { command: 'office', args: '' }), {})
  assert.deepEqual(h.panes, ['axiom-office'])
  assert.deepEqual(await h.fire('command.run', { command: 'office', args: '' }), {})
  assert.deepEqual(h.panes, [])
  const status = await h.fire('command.run', { command: 'office', args: 'status' })
  assert.match(status.text, /AXIOM OFFICE/)
  assert.equal(status.isTextDisplayOnly, true)
})

test('live finding: a pane opened by itself in a narrow terminal is open but undrawn, so /office draws it, not closes it', async () => {
  const h = harness({}, { agents: [agent()], openResult: { isPlaced: false, reason: 'narrow' } })
  await h.fire('session.start', {})
  await tick(h)
  h.state.unplaced = true
  assert.deepEqual(await h.fire('command.run', { command: 'office', args: '' }), {})
  assert.equal(h.calls.filter((c) => c[0] === 'ui.close').length, 0)
  assert.equal(h.calls.filter((c) => c[0] === 'ui.open').length, 2) // once by itself, once by the owner
  h.state.unplaced = false
  await h.fire('command.run', { command: 'office', args: '' })
  assert.equal(h.calls.filter((c) => c[0] === 'ui.close').length, 1)
})

test('with nothing to draw on (claude -p) /office answers in text', async () => {
  const h = harness({}, { surfaces: [] })
  const out = await h.fire('command.run', { command: 'office', args: '' })
  assert.match(out.text, /AXIOM OFFICE/)
  assert.deepEqual(h.panes, [])
})

test('the pane has no controls: nothing in it can be pressed', async () => {
  const h = harness({}, { agents: [agent()] })
  const els = []
  const orig = h.$.ui.resolve
  h.$.ui.resolve = () => { const r = orig(); return { Box: (p) => { els.push('Box'); return r.Box(p) }, Text: (p) => { els.push('Text'); return r.Text(p) }, Button: () => { els.push('Button') } } }
  await h.fire('ui.render', pane, async () => 'default')
  assert.ok(!els.includes('Button'))
})

// ---------- opening by itself ----------

const tick = async (h) => { await h.state.timerFn() }

test('two agents active open the pane by themselves', async () => {
  const h = harness({}, { agents: [agent()] })
  await h.fire('session.start', {})
  await tick(h)
  assert.deepEqual(h.calls.filter((c) => c[0] === 'ui.open'), [['ui.open', 'axiom-office']])
})

test('only the orchestrator: nothing opens', async () => {
  const h = harness({}, { agents: [] })
  await h.fire('session.start', {})
  await tick(h)
  assert.equal(h.calls.filter((c) => c[0] === 'ui.open').length, 0)
})

test('idle and finished agents do not count', async () => {
  const h = harness({}, { agents: [agent({ status: 'idle' }), agent({ id: 'b', status: 'completed' })] })
  await h.fire('session.start', {})
  await tick(h)
  assert.equal(h.calls.filter((c) => c[0] === 'ui.open').length, 0)
})

test('the threshold is configurable and counts the orchestrator', async () => {
  const h = harness({ auto_open_at: 3 }, { agents: [agent()] })
  await h.fire('session.start', {})
  await tick(h)
  assert.equal(h.calls.filter((c) => c[0] === 'ui.open').length, 0)
  h.state.agents = [agent(), agent({ id: 'b', name: 'beta' })]
  await tick(h)
  assert.equal(h.calls.filter((c) => c[0] === 'ui.open').length, 1)
})

test('it opens once, and not again after the owner closes it', async () => {
  const h = harness({}, { agents: [agent()] })
  await h.fire('session.start', {})
  await tick(h)
  await tick(h)
  assert.equal(h.calls.filter((c) => c[0] === 'ui.open').length, 1)
  const h2 = harness({}, { agents: [agent()] })
  await h2.fire('ui.close', { id: 'axiom-office', origin: { kind: 'person' } })
  await h2.fire('session.start', {})
  await tick(h2)
  assert.equal(h2.calls.filter((c) => c[0] === 'ui.open').length, 0)
})

test('a pane the mod closed itself, or another pane closing, does not stop it', async () => {
  const h = harness({}, { agents: [agent()] })
  await h.fire('ui.close', { id: 'axiom-office', origin: { kind: 'plugin' } })
  await h.fire('ui.close', { id: 'other', origin: { kind: 'person' } })
  await h.fire('session.start', {})
  await tick(h)
  assert.equal(h.calls.filter((c) => c[0] === 'ui.open').length, 1)
})

test('in a terminal too narrow for an unasked pane, the owner gets a toast that names /office', async () => {
  const h = harness({}, { agents: [agent()], openResult: { isPlaced: false, reason: 'terminal too narrow' } })
  await h.fire('session.start', {})
  await tick(h)
  await tick(h)
  const toasts = h.calls.filter((c) => c[0] === 'ui.toast')
  assert.equal(toasts.length, 1)
  assert.match(toasts[0][1], /\/office/)
})

test('auto-open off', async () => {
  const h = harness({ auto_open: false }, { agents: [agent()] })
  await h.fire('session.start', {})
  await tick(h)
  assert.equal(h.calls.filter((c) => c[0] === 'ui.open').length, 0)
})

test('a failing open or list never throws out of the timer', async () => {
  const h = harness({}, { agents: [agent()], openThrows: true })
  await h.fire('session.start', {})
  await assert.doesNotReject(tick(h))
  h.state.listThrows = true
  await assert.doesNotReject(tick(h))
})

test('the timer stops when the session ends, but not on /clear', async () => {
  const h = harness()
  await h.fire('session.start', {})
  await h.fire('session.end', { reason: 'clear' })
  assert.equal(h.state.timerCancelled, false)
  await h.fire('session.end', { reason: 'prompt_input_exit' })
  assert.equal(h.state.timerCancelled, true)
})

test('an open pane is redrawn while an agent is running', async () => {
  const h = harness({}, { agents: [agent()] })
  await h.fire('session.start', {})
  await tick(h)
  const before = h.calls.filter((c) => c[0] === 'ui.invalidate').length
  await tick(h)
  assert.ok(h.calls.filter((c) => c[0] === 'ui.invalidate').length > before)
})

// ---------- nothing leaves the process ----------

test('the module touches no file, network or process API', async () => {
  const src = (await import('node:fs')).readFileSync(path.join(ROOT, 'register.js'), 'utf8')
  for (const bad of ['$.fs.write', '$.http', '$.process', '$.store', '$.mcp', '$.model', '$.prompt', '$.session.send', '$.session.append', '$.agent.spawn', '$.agent.call', '$.tool.call']) {
    assert.ok(!src.includes(bad), bad)
  }
  for (const f of ['config.mjs', 'shell.mjs', 'policy.mjs', 'model.mjs', 'tree.mjs']) {
    const lib = (await import('node:fs')).readFileSync(path.join(ROOT, 'lib', f), 'utf8')
    assert.ok(!/from 'node:|require\(|\bfetch\(|process\./.test(lib), f)
  }
})

test('the only decisions the module can return are deny and the pass-through', async () => {
  const src = (await import('node:fs')).readFileSync(path.join(ROOT, 'register.js'), 'utf8')
  assert.ok(!/decision:\s*'allow'/.test(src))
  assert.ok(!/decision:\s*'ask'\s*[,}]/.test(src.replace(/decided\.decision === 'ask'/g, '')))
})

test('a relative path is refused when the specialist\'s folder cannot be read', async () => {
  const read = async (over, sessionCwd, file = 'drafts.txt') => {
    const h = harness({ protected_paths: '/sandbox/drafts.txt' }, over)
    if (sessionCwd) h.$.session.cwd = sessionCwd
    const out = await h.fire('tool.call', { tool: 'Read', agentId: 'a1', tool_use_id: 't1', file_path: file }, async () => ({ ran: true }))
    return out.ran === true ? 'ran' : 'refused'
  }
  const broken = async () => { throw new Error('boom') }
  const lone = agent({ cwd: undefined })
  assert.equal(await read({ agents: [agent({ cwd: '/sandbox' })] }), 'refused') // healthy, protected
  assert.equal(await read({ agents: [agent({ cwd: '/work' })] }), 'ran') // healthy, elsewhere
  assert.equal(await read({ agents: [lone] }), 'ran') // no folder of its own: the session's, /work
  assert.equal(await read({ agents: [agent({ id: 'other', cwd: '/work' })] }), 'refused') // not listed: nobody knows where it works
  assert.equal(await read({ agents: [] }, undefined, '/work/plan.txt'), 'ran')
  assert.equal(await read({ agents: [lone] }, broken), 'refused') // and that one failed
  assert.equal(await read({ agents: [lone] }, async () => ''), 'refused') // or was empty
  assert.equal(await read({ listThrows: true }), 'refused') // nobody can say where this agent works
  assert.equal(await read({ listThrows: true }, broken, '/work/plan.txt'), 'ran') // a full path needs no folder
})
