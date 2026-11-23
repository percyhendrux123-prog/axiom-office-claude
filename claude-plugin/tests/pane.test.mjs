// Tests for the pane's model and drawing (node:test). Pure: no Claude Code needed.
// Run: node --test claude-plugin/tests/
import assert from 'node:assert/strict'
import path from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const LIB = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'office', 'hooks', 'lib')
const { Office, liveCount } = await import(path.join(LIB, 'model.mjs'))
const T = await import(path.join(LIB, 'tree.mjs'))

const T0 = 1_700_000_000_000
const agent = (o) => ({
  id: 'a1', name: 'alpha', type: 'general-purpose', kind: 'in_process_teammate', status: 'running', taskStatus: 'running',
  label: 'Run the date command', description: 'Run date', startTime: T0, cwd: '/w', model: 'm', contextWindowSize: 1_000_000, tokenCount: 26_779, ...o,
})
const usage = { startedAt: T0 - 60_000, context: { tokens: 144_000, window: 1_000_000, percent: 14 } }

// ---------- formatting ----------

test('elapsed, tokens, bar and clip', () => {
  assert.equal(T.elapsed(0), '0:00')
  assert.equal(T.elapsed(65_000), '1:05')
  assert.equal(T.elapsed(3_725_000), '1:02:05')
  assert.equal(T.tokens(950), '950')
  assert.equal(T.tokens(26_779), '27k')
  assert.equal(T.tokens(1_000_000), '1M')
  assert.equal(T.tokens(1_250_000), '1.3M')
  assert.equal(T.bar(0), '\u2591'.repeat(10))
  assert.equal(T.bar(100), '\u2588'.repeat(10))
  assert.equal(T.bar(50).length, 10)
  assert.equal(T.clip('abcdef', 4), 'abc\u2026')
  assert.equal(T.clip('abc', 4), 'abc')
  assert.equal(T.clip('abc', 0), '')
})

test('no emoji anywhere in the marks or the pane text', () => {
  const emoji = /\p{Extended_Pictographic}/u
  for (const m of Object.values(T.MARK)) assert.ok(!emoji.test(m), m)
  const o = new Office()
  const snap = o.snapshot({ agents: [agent()], usage, now: T0 + 5000 })
  for (const l of T.lines(snap)) assert.ok(!emoji.test(l), l)
})

// ---------- the roster ----------

test('the orchestrator is first, then agents in start order', () => {
  const o = new Office()
  const snap = o.snapshot({ agents: [agent({ id: 'b', name: 'beta', startTime: T0 + 10 }), agent({ id: 'a', name: 'alpha' })], usage, now: T0 + 1000 })
  assert.deepEqual(snap.rows.map((r) => r.name), ['orchestrator', 'alpha', 'beta'])
  assert.equal(snap.rows[0].role, 'orchestrator')
})

test('every status maps to working, waiting, done or failed', () => {
  const o = new Office()
  const states = {}
  for (const status of ['pending', 'running', 'waiting', 'idle', 'completed', 'failed', 'killed']) {
    states[status] = o.snapshot({ agents: [agent({ status })], usage, now: T0 }).rows[1].state
  }
  assert.deepEqual(states, { pending: 'waiting', running: 'working', waiting: 'waiting', idle: 'waiting', completed: 'done', failed: 'failed', killed: 'failed' })
})

test('a subagent that finished its task is done even while it reads idle (live finding)', () => {
  const o = new Office()
  const r = (a) => o.snapshot({ agents: [agent(a)], usage, now: T0 }).rows[1]
  assert.equal(r({ kind: 'local_agent', status: 'idle', taskStatus: 'completed' }).state, 'done')
  assert.equal(r({ kind: 'local_agent', status: 'idle', taskStatus: 'failed' }).state, 'failed')
  assert.equal(r({ kind: 'local_agent', status: 'idle', taskStatus: 'killed' }).stateNote, 'stopped')
  // a teammate between turns reads running at the task level and idle at the loop level: still waiting
  assert.equal(r({ kind: 'in_process_teammate', status: 'idle', taskStatus: 'running' }).state, 'waiting')
})

test('the state word separates idle, starting and stopped from plain waiting', () => {
  const o = new Office()
  const r = (status) => o.snapshot({ agents: [agent({ status })], usage, now: T0 }).rows[1]
  assert.equal(r('idle').stateNote, 'idle')
  assert.equal(r('pending').stateNote, 'starting')
  assert.equal(r('killed').stateNote, 'stopped')
})

test('the task line is the agent label, and falls back to its last tool', () => {
  const o = new Office()
  assert.equal(o.snapshot({ agents: [agent()], usage, now: T0 }).rows[1].task, 'Run the date command')
  o.noteTool('a1', 'Bash')
  assert.equal(o.snapshot({ agents: [agent({ label: '', description: '' })], usage, now: T0 }).rows[1].task, 'using Bash')
  assert.equal(o.snapshot({ agents: [agent({ label: 'a\nb\n  c' })], usage, now: T0 }).rows[1].task, 'a b c')
})

test('elapsed counts from the start, and freezes when the agent ends', () => {
  const o = new Office()
  assert.equal(o.snapshot({ agents: [agent()], usage, now: T0 + 12_000 }).rows[1].elapsedMs, 12_000)
  o.snapshot({ agents: [agent({ status: 'completed' })], usage, now: T0 + 20_000 })
  assert.equal(o.snapshot({ agents: [agent({ status: 'completed' })], usage, now: T0 + 90_000 }).rows[1].elapsedMs, 20_000)
})

test('context use: an agent from tokenCount over its window, the orchestrator from the session', () => {
  const o = new Office()
  const rows = o.snapshot({ agents: [agent()], usage, now: T0 }).rows
  assert.deepEqual(rows[0].ctx, { tokens: 144_000, window: 1_000_000 })
  assert.deepEqual(rows[1].ctx, { tokens: 26_779, window: 1_000_000 })
  assert.equal(o.snapshot({ agents: [agent({ contextWindowSize: undefined })], usage: null, now: T0 }).rows[1].ctx, null)
})

test('the orchestrator is working during a turn and waiting for you otherwise', () => {
  const o = new Office()
  assert.equal(o.snapshot({ agents: [], usage, now: T0 }).rows[0].state, 'waiting')
  o.turnStart(undefined, 't1', T0)
  assert.equal(o.snapshot({ agents: [], usage, now: T0 }).rows[0].state, 'working')
  o.turnEnd(undefined, 't1')
  assert.equal(o.snapshot({ agents: [], usage, now: T0 }).rows[0].state, 'waiting')
})

test('a subagent turn does not make the orchestrator look busy', () => {
  const o = new Office()
  o.turnStart('a1', 't2', T0)
  assert.equal(o.snapshot({ agents: [], usage, now: T0 }).rows[0].state, 'waiting')
})

// ---------- waiting on the owner ----------

test('an open prompt marks its agent and lists in the footer; closing clears it', () => {
  const o = new Office()
  o.openOwner('tu1', { agentId: 'a1', tool: 'Bash', kind: 'permission' }, T0)
  let snap = o.snapshot({ agents: [agent()], usage, now: T0 + 1000 })
  assert.equal(snap.rows[1].owner, true)
  assert.equal(snap.rows[1].state, 'waiting')
  assert.equal(snap.rows[1].task, 'waiting on you: Bash')
  assert.deepEqual(snap.waitingOnOwner, [{ who: 'alpha', tool: 'Bash', kind: 'permission' }])
  o.closeOwner('tu1')
  snap = o.snapshot({ agents: [agent()], usage, now: T0 + 2000 })
  assert.equal(snap.rows[1].owner, false)
  assert.equal(snap.waitingOnOwner.length, 0)
})

test('a question for the orchestrator marks the orchestrator', () => {
  const o = new Office()
  o.openOwner('tu2', { agentId: undefined, tool: 'question', kind: 'question' }, T0)
  const snap = o.snapshot({ agents: [], usage, now: T0 })
  assert.equal(snap.rows[0].owner, true)
  assert.equal(snap.waitingOnOwner[0].who, 'orchestrator')
})

test('a prompt nobody closes expires after ten minutes', () => {
  const o = new Office()
  o.openOwner('tu3', { agentId: 'a1', tool: 'Bash', kind: 'permission' }, T0)
  assert.equal(o.snapshot({ agents: [agent()], usage, now: T0 + 9 * 60_000 }).waitingOnOwner.length, 1)
  assert.equal(o.snapshot({ agents: [agent()], usage, now: T0 + 11 * 60_000 }).waitingOnOwner.length, 0)
})

// ---------- direct turns and held calls ----------

test('a held message to an idle agent stops its next turn once', () => {
  const o = new Office()
  o.markDirect('a1')
  assert.equal(o.takeDirect('a1'), true)
  assert.equal(o.takeDirect('a1'), false)
})

test('a held message inside a running turn needs no second stop', () => {
  const o = new Office()
  o.turnStart('a1', 't', T0)
  o.markDirect('a1')
  assert.equal(o.takeDirect('a1'), false)
})

test('a held message that is never followed by a turn goes stale', () => {
  const o = new Office()
  o.markDirect('a1')
  o.tick += 61
  assert.equal(o.takeDirect('a1'), false)
})

test('held calls are counted by agent, with no text kept', () => {
  const o = new Office()
  o.noteHeld('a1', 'send', T0)
  o.noteHeld('a1', 'tier', T0)
  o.noteHeld(undefined, 'direct', T0)
  const snap = o.snapshot({ agents: [agent()], usage, now: T0 })
  assert.equal(snap.heldTotal, 3)
  assert.equal(snap.rows[1].held, 2)
  assert.equal(snap.rows[0].held, 1)
  assert.deepEqual(Object.keys(o.lastHeld).sort(), ['at', 'kind', 'who'])
})

test('auto-open counts the orchestrator plus agents that are running, waiting or starting', () => {
  assert.equal(liveCount([]), 1)
  assert.equal(liveCount([agent()]), 2)
  assert.equal(liveCount([agent(), agent({ id: 'b', status: 'pending' })]), 3)
  assert.equal(liveCount([agent({ status: 'idle' }), agent({ id: 'b', status: 'completed' })]), 1)
})

// ---------- drawing ----------

const fakeEls = () => {
  const make = (name) => (props) => ({ name, ...props })
  return { Box: make('Box'), Text: make('Text') }
}
const flatten = (node, out = []) => {
  if (typeof node === 'string') { out.push(node); return out }
  for (const c of node.children ?? []) flatten(c, out)
  return out
}

test('the plain lines carry every field', () => {
  const o = new Office()
  o.openOwner('tu1', { agentId: 'a1', tool: 'Bash', kind: 'permission' }, T0)
  o.noteHeld('a1', 'send', T0)
  const out = T.lines(o.snapshot({ agents: [agent(), agent({ id: 'b', name: 'beta', status: 'completed' })], usage, now: T0 + 65_000 }), 50).join('\n')
  assert.match(out, /AXIOM OFFICE\s+3 agents/)
  assert.match(out, /^\u2500+$/m)
  assert.match(out, /orchestrator\s+waiting\s+2:05/)
  assert.match(out, /alpha\s+waiting\s+1:05/)
  assert.match(out, /teammate \u00b7 waiting on you: Bash/)
  assert.match(out, /waiting on you: alpha \(Bash\)/)
  assert.match(out, /ctx \u2588+\u2591* 14% 144k\/1M/)
  assert.match(out, /beta\s+done\s+1:05/)
  assert.match(out, /front door held 1 call/)
  assert.match(out, /display only/)
})

test('the pane tree has the right shape, brass only on the owner mark, and no controls', () => {
  const o = new Office()
  o.turnStart(undefined, 't', T0)
  o.openOwner('tu1', { agentId: 'a1', tool: 'Bash', kind: 'permission' }, T0)
  const tree = T.buildTree(fakeEls(), o.snapshot({ agents: [agent(), agent({ id: 'b', name: 'beta' })], usage, now: T0 + 5000 }), 46)
  const texts = flatten(tree).join('|')
  assert.match(texts, /AXIOM OFFICE/)
  assert.match(texts, /orchestrator/)
  assert.match(texts, /alpha/)
  assert.match(texts, /beta/)
  assert.match(texts, /working/)
  const brass = []
  const walk = (n) => { if (typeof n === 'string') return; if (n.color === T.BRASS) brass.push(flatten(n).join('')); (n.children ?? []).forEach(walk) }
  walk(tree)
  assert.ok(brass.length >= 2)
  for (const b of brass) assert.match(b, /^\s*\u25c6\s*$/) // a mark and nothing else
  const names = new Set()
  const collect = (n) => { if (typeof n === 'string') return; names.add(n.name); (n.children ?? []).forEach(collect) }
  collect(tree)
  assert.deepEqual([...names].sort(), ['Box', 'Text']) // no Button, Input or Select: display only
})

test('false and undefined props are dropped, since some props accept only true', () => {
  const seen = []
  const els = { Box: (p) => { seen.push(p); return { name: 'Box', ...p } }, Text: (p) => { seen.push(p); return { name: 'Text', ...p } } }
  T.buildTree(els, new Office().snapshot({ agents: [agent({ status: 'completed' })], usage, now: T0 }), 40)
  for (const p of seen) for (const v of Object.values(p)) assert.ok(v !== false && v !== undefined)
})

test('the tree stays inside the width it is given', () => {
  const o = new Office()
  const long = agent({ name: 'a-very-long-specialist-name-indeed', label: 'x'.repeat(300) })
  for (const columns of [20, 30, 46, 47, 80, 200]) {
    const w = T.innerWidth(columns)
    const out = T.lines(o.snapshot({ agents: [long], usage, now: T0 }), columns)
    for (const l of out) assert.ok(l.length <= w, columns + ': ' + l.length + ' > ' + w)
  }
})
