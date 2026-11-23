// Mod-level tests through Claude Code's own test kit (`claude plugin test`): the real hooks module is
// loaded and events fire through the real engine, so element trees are checked for each surface and
// the middleware chain behaves as it does in a session. See run_kit_tests.sh.
import { expect, test } from 'claude-code/testing'

const NOTE = 'Axiom Office: talk to the orchestrator; it routes the work.'
const SECRET = 'CANARY-5e2b90'
const T0 = 1_700_000_000_000

const PANE = (surface: 'terminal' | 'desktop' | 'vscode', requestId = 'axiom-office') => ({
  plugin: 'axiom-office',
  component: 'Pane',
  requestId,
  surface,
  viewport: { columns: 160, rows: 40 },
  props: { title: 'Office', isFocused: false, bodyColumns: 46, placement: 'dock', scroll: { offset: 0, bodyRows: 30 }, view: {} },
}) as const

const AGENTS = [
  { id: 'a1', teammateId: 'alpha@s', description: 'Run date', type: 'general-purpose', status: 'running', name: 'alpha', kind: 'in_process_teammate', taskStatus: 'running', label: 'Run the date command', startTime: T0 - 5000, cwd: '/w', model: 'm', contextWindowSize: 1_000_000, tokenCount: 27_000, tokenSamples: [27_000], hasRow: true },
  { id: 'b1', teammateId: 'beta@s', description: 'Run echo', type: 'general-purpose', status: 'completed', name: 'beta', kind: 'local_agent', taskStatus: 'completed', label: 'Run echo', startTime: T0 - 9000, cwd: '/w', model: 'm', contextWindowSize: 1_000_000, tokenCount: 3000, tokenSamples: [3000], hasRow: true },
]

function stubs(on: any, { agents = AGENTS, surfaces = ['terminal'], onRegister = (_name: string) => {} }: { agents?: any[]; surfaces?: string[]; onRegister?: (name: string) => unknown } = {}) {
  on('command.register', (_$: any, e: any) => { onRegister(e.name); return { value: undefined } })
  on('session.start', () => ({ cwd: '/work' }))
  on('session.surfaces', () => ({ value: surfaces }))
  on('agent.list', () => ({ value: agents }))
  on('session.usage', () => ({ value: { startedAt: T0 - 60_000, context: { tokens: 144_000, window: 1_000_000, percent: 14 }, rateLimits: [], cost: { usd: 0 } } }))
  on('clock.now', () => ({ value: T0 }))
  on('clock.every', () => ({ value: { cancel: () => {} } }))
  on('ui.log', () => ({ value: undefined }))
  on('ui.toast', () => ({ value: undefined }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('ui.panes', () => ({ value: [] }))
  on('env.get', () => ({ value: '/home/owner' }))
}

test('the Office pane draws on terminal, desktop and VS Code with every agent', async ($, on) => {
  stubs(on)
  for (const surface of ['terminal', 'desktop', 'vscode'] as const) {
    const ui = await $.ui.mount(PANE(surface))
    expect(await ui.find({ type: 'Text', text: /AXIOM OFFICE/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /orchestrator/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /alpha/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /beta/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /ctx/ })).toBeDefined()
    expect(await ui.find({ type: 'Button' })).toBeUndefined() // display only
    await ui.unmount()
  }
})

test('another mod’s pane is left alone', async ($, on) => {
  stubs(on)
  const ui = await $.ui.mount(PANE('terminal', 'someone-else'))
  expect(await ui.keepsBeneath()).toBe(true)
  await ui.unmount()
})

test('/office registers, and status prints the roster', async ($, on) => {
  const registered: string[] = []
  stubs(on, { onRegister: (name: string) => registered.push(name) })
  await $.session.start({ cwd: '/work', surface: 'terminal', isInteractive: true })
  expect(registered).toEqual(['office'])
  const out = await $.command.run({ command: 'office', args: 'status' })
  expect(out.text).toContain('AXIOM OFFICE')
  expect(out.text).toContain('alpha')
})

test('a specialist’s send tool is refused and the orchestrator’s goes through', async ($, on) => {
  stubs(on)
  on('tool.call', () => ({ result: 'ran' }))
  const refused = await $.tool.call({ tool: 'mcp__fake__send_message', agentId: 'a1', text: SECRET })
  expect(refused.deny).toContain('orchestrator')
  expect(JSON.stringify(refused)).not.toContain(SECRET)
  const own = await $.tool.call({ tool: 'mcp__fake__send_message', text: SECRET })
  expect(own.result).toBe('ran')
})

test('a specialist’s shell send is refused, a plain command is not', async ($, on) => {
  stubs(on)
  on('tool.call', () => ({ result: 'ran' }))
  const bad = await $.tool.call({ tool: 'Bash', agentId: 'a1', command: 'imsg send someone hello' })
  expect(bad.deny).toContain('outside the team')
  const ok = await $.tool.call({ tool: 'Bash', agentId: 'a1', command: 'date' })
  expect(ok.result).toBe('ran')
})

test('tool.check denies and never allows', async ($, on) => {
  stubs(on)
  on('tool.check', () => ({ decision: 'allow' }))
  const bad = await $.tool.check({ tool: 'mcp__fake__send_message', agentId: 'a1', input: {} })
  expect(bad.decision).toBe('deny')
  const own = await $.tool.check({ tool: 'mcp__fake__send_message', input: {} })
  expect(own.decision).toBe('allow')
})

test('a message typed into a teammate is replaced before it is stored, and its turn is answered with the note', async ($, on) => {
  stubs(on)
  let stored: any = null
  let modelCalled = false
  on('session.append', (_$: any, e: any, next: any) => { stored = e; return next(e) })
  on('turn.step', async function* (_$: any, e: any) {
    modelCalled = true
    return { turnId: e.turnId, index: e.index, answer: 'model', toolUses: [], stopReason: 'end_turn', usage: null }
  })
  await $.session.append({
    agentId: 'a1', door: 'prompt', uuid: 'u1', origin: { kind: 'composer' },
    message: { type: 'user', role: 'user', content: [{ type: 'text', text: SECRET }] },
  })
  expect(JSON.stringify(stored)).not.toContain(SECRET)
  expect(JSON.stringify(stored)).toContain(NOTE)

  const stream = $.turn.step({ turnId: 't1', index: 0, model: 'claude-test', messageCount: 2, agentId: 'a1' })
  let step = await stream.next()
  while (step.done !== true) step = await stream.next()
  expect(modelCalled).toBe(false)
  expect(step.value.answer).toBe(NOTE)
})

test('the same row typed into the orchestrator is stored as typed', async ($, on) => {
  stubs(on)
  let stored: any = null
  on('session.append', (_$: any, e: any, next: any) => { stored = e; return next(e) })
  await $.session.append({
    door: 'prompt', uuid: 'u2', origin: { kind: 'composer' },
    message: { type: 'user', role: 'user', content: [{ type: 'text', text: SECRET }] },
  })
  expect(JSON.stringify(stored)).toContain(SECRET)
})
