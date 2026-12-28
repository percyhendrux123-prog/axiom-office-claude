// Tests for the front-door rules and settings (node:test): send-like tools, the data tier, direct
// turns, peer messages, and the promise that nothing here ever allows a call.
// Run: node --test claude-plugin/tests/
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const LIB = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'office', 'hooks', 'lib')
const { parseOptions, NOTE } = await import(path.join(LIB, 'config.mjs'))
const P = await import(path.join(LIB, 'policy.mjs'))

const SCRATCH = fs.realpathSync(fs.existsSync(path.join(os.homedir(), '.hermes/cache/scratch'))
  ? path.join(os.homedir(), '.hermes/cache/scratch') : os.tmpdir())
const SECRET = 'CANARY-7f3c9a'
const HOME = '/home/owner'
const ctx = { home: HOME, cwd: '/work/project' }
const S = (o = {}) => parseOptions(o)

// ---------- settings ----------

test('defaults enforce, and are the documented lists', () => {
  const s = S()
  assert.equal(s.enforce, true)
  assert.equal(s.blockDirectTurns, true)
  assert.deepEqual(s.sendWords, ['send', 'post', 'publish', 'message', 'email', 'sms', 'reply', 'dm', 'tweet'])
  assert.deepEqual(s.bashDeny, ['imsg', 'hermes send', 'curl:post', 'wget:post', 'mail', 'sendmail', 'mutt', 'msmtp'])
  assert.deepEqual(s.protectedPaths, [])
  assert.equal(s.peerMessages, 'orchestrator_only')
  assert.equal(s.autoOpenAt, 2)
  assert.deepEqual(s.problems, [])
})

test('values saved as strings by `claude plugin configure` are understood', () => {
  const s = S({ enforce_front_door: 'false', auto_open_at: '3', protected_paths: '~/clients/**; /srv/books', send_allow: 'mcp__crm__post_note' })
  assert.equal(s.enforce, false)
  assert.equal(s.autoOpenAt, 3)
  assert.deepEqual(s.protectedPaths, ['~/clients/**', '/srv/books'])
  assert.deepEqual(s.sendAllow, ['mcp__crm__post_note'])
})

test('a bad value is reported and falls back to the enforcing default', () => {
  const s = S({ enforce_front_door: 'maybe', auto_open_at: 1, peer_messages: 'everyone', block_direct_turns: 7 })
  assert.equal(s.enforce, true)
  assert.equal(s.blockDirectTurns, true)
  assert.equal(s.autoOpenAt, 2)
  assert.equal(s.peerMessages, 'orchestrator_only')
  assert.equal(s.problems.length, 4)
})

test('non-object options give the defaults', () => {
  assert.equal(S(null).enforce, true)
  assert.equal(S('x').enforce, true)
})

test('an emptied list falls back to its default (a blank box cannot open the door)', () => {
  assert.deepEqual(S({ send_words: [] }).sendWords, ['send', 'post', 'publish', 'message', 'email', 'sms', 'reply', 'dm', 'tweet'])
  assert.deepEqual(S({ bash_deny: '' }).bashDeny, ['imsg', 'hermes send', 'curl:post', 'wget:post', 'mail', 'sendmail', 'mutt', 'msmtp'])
})

// ---------- send-like tools ----------

test('words split every naming style', () => {
  assert.deepEqual(P.words('send_message'), ['send', 'message'])
  assert.deepEqual(P.words('sendMessage'), ['send', 'message'])
  assert.deepEqual(P.words('publish-post'), ['publish', 'post'])
  assert.deepEqual(P.words('SMSSender'), ['sms', 'sender'])
})

test('MCP tools with a send-like word are refused', () => {
  const s = S()
  for (const t of [
    'mcp__slack__post_message', 'mcp__gmail__send_email', 'mcp__crm__sendText', 'mcp__x__publish_page',
    'mcp__twilio__sms_send', 'mcp__mail__emails_list_and_send', 'mcp__a__create_post', 'mcp__a__sender', 'mcp__a__messages',
    'mcp__fake__send_message',
  ]) assert.ok(P.sendLikeReason(t, s), t)
})

test('reading and drafting tools are left alone, and so are words that only contain one', () => {
  const s = S()
  for (const t of [
    'mcp__gmail__search_threads', 'mcp__gmail__create_draft', 'mcp__db__postgres_query', 'mcp__a__postmortem',
    'mcp__a__compost', 'mcp__a__read_messages_count_only_ok'.replace('messages', 'inbox'), 'Read', 'Bash', 'WebFetch', 'SendMessage',
  ]) assert.equal(P.sendLikeReason(t, s), null, t)
})

test('the server name is not judged, only the tool name', () => {
  assert.equal(P.sendLikeReason('mcp__email__list_folders', S()), null)
  assert.ok(P.sendLikeReason('mcp__email__send_it', S()))
})

test('built-in outbound tools are refused by default', () => {
  const s = S()
  for (const t of ['PushNotification', 'SendUserFile', 'SendFeedback', 'Artifact', 'ShareOnboardingGuide', 'RemoteTrigger']) assert.ok(P.sendLikeReason(t, s), t)
})

test('the allow list wins, with a * pattern', () => {
  const s = S({ send_allow: ['mcp__crm__post_note', 'mcp__calendar__*'] })
  assert.equal(P.sendLikeReason('mcp__crm__post_note', s), null)
  assert.equal(P.sendLikeReason('mcp__calendar__send_invite', s), null)
  assert.ok(P.sendLikeReason('mcp__crm__send_email', s))
})

test('the word list is configurable', () => {
  const s = S({ send_words: ['tweet'] })
  assert.ok(P.sendLikeReason('mcp__x__tweet_thread', s))
  assert.equal(P.sendLikeReason('mcp__x__send_message', s), null)
})

// ---------- the data tier ----------

const tier = (paths, extra = {}) => S({ protected_paths: paths, ...extra })
const hit = (tool, input, settings, c = ctx, rp) => P.protectedReason(tool, input, c, settings, rp)

test('a path inside the tier is refused for every file tool', async () => {
  const s = tier([HOME + '/clients/**'])
  for (const [tool, input] of [
    ['Read', { file_path: HOME + '/clients/acme/notes.md' }],
    ['Edit', { file_path: HOME + '/clients/acme/notes.md', old_string: 'a', new_string: 'b' }],
    ['Write', { file_path: HOME + '/clients/new.md', content: SECRET }],
    ['MultiEdit', { file_path: HOME + '/clients/a.md', edits: [] }],
    ['NotebookEdit', { notebook_path: HOME + '/clients/a.ipynb' }],
    ['Grep', { pattern: 'x', path: HOME + '/clients' }],
    ['Glob', { pattern: '**/*.md', path: HOME + '/clients' }],
    ['Glob', { pattern: HOME + '/clients/**/*.csv' }],
  ]) assert.ok(await hit(tool, input, s), tool)
})

test('a path outside the tier is not', async () => {
  const s = tier([HOME + '/clients/**'])
  assert.equal(await hit('Read', { file_path: HOME + '/projects/readme.md' }, s), null)
  assert.equal(await hit('Read', { file_path: HOME + '/clients-archive/x' }, s), null)
  assert.equal(await hit('Read', { file_path: '/work/project/src/a.js' }, s), null)
})

test('~, $HOME and relative paths resolve', async () => {
  const s = tier(['~/clients'])
  assert.ok(await hit('Read', { file_path: '~/clients/a' }, s))
  assert.ok(await hit('Bash', { command: 'cat $HOME/clients/a' }, s))
  assert.ok(await hit('Bash', { command: 'cat ${HOME}/clients/a' }, s))
  assert.ok(await hit('Read', { file_path: '../../home/owner/clients/a' }, s))
  const rel = tier(['./secrets/**'])
  assert.ok(await hit('Read', { file_path: 'secrets/key.txt' }, rel))
  assert.equal(await hit('Read', { file_path: 'src/secrets.txt' }, rel), null)
})

test('.. cannot walk into the tier, and case does not hide it', async () => {
  const s = tier([HOME + '/clients/**'])
  assert.ok(await hit('Read', { file_path: HOME + '/projects/../clients/a' }, s))
  assert.ok(await hit('Read', { file_path: HOME + '/Clients/A' }, s))
})

test('a shell line that names the tier is refused whatever the verb', async () => {
  const s = tier([HOME + '/clients/**'])
  for (const command of [
    'cat ' + HOME + '/clients/acme/a.txt',
    'head -n5 "' + HOME + '/clients/acme/a.txt"',
    'cp ' + HOME + '/clients/a.txt /tmp/x',
    'sed -n 1p ' + HOME + '/clients/a.txt',
    'less < ' + HOME + '/clients/a.txt',
    'echo hi > ' + HOME + '/clients/a.txt',
    'ls && cat ' + HOME + '/clients/a',
    'bash -c "cat ' + HOME + '/clients/a"',
    'cat --file=' + HOME + '/clients/a',
    'python3 -c "print(1)" ' + HOME + '/clients/a',
    'xargs cat < ' + HOME + '/clients/list',
  ]) assert.ok(await hit('Bash', { command }, s), command)
})

test('a recursive search from a parent folder is refused, a plain listing is not', async () => {
  const s = tier([HOME + '/clients/**'])
  assert.ok(await hit('Grep', { pattern: 'x', path: HOME }, s))
  assert.ok(await hit('Grep', { pattern: 'x' }, s, { home: HOME, cwd: HOME }))
  assert.ok(await hit('Bash', { command: 'grep -r secret ' + HOME }, s))
  assert.ok(await hit('Bash', { command: 'rg secret ' + HOME }, s))
  assert.ok(await hit('Bash', { command: 'find ' + HOME + ' -name "*.md"' }, s))
  assert.equal(await hit('Bash', { command: 'ls ' + HOME }, s), null)
  assert.equal(await hit('Bash', { command: 'grep secret ' + HOME + '/notes.txt' }, s), null)
  assert.equal(await hit('Grep', { pattern: 'x', path: '/work/project' }, s), null)
})

test('a symlink into the tier is followed when the real path is known', async () => {
  const s = tier([HOME + '/clients/**'])
  const real = async (p) => (p === '/work/project/link' ? HOME + '/clients/a' : p)
  assert.ok(await hit('Read', { file_path: '/work/project/link' }, s, ctx, real))
  assert.equal(await hit('Read', { file_path: '/work/project/other' }, s, ctx, real), null)
})

test('an MCP tool that is handed a path in the tier is refused', async () => {
  const s = tier([HOME + '/clients/**'])
  assert.ok(await hit('mcp__fs__read_file', { path: HOME + '/clients/a' }, s))
  assert.ok(await hit('mcp__fs__bulk', { items: [{ src: HOME + '/clients/a' }] }, s))
  assert.equal(await hit('mcp__fs__read_file', { path: '/tmp/a' }, s), null)
})

test('glob patterns in the tier list', async () => {
  const s = tier(['/data/*/private', '/data/**/*.key'])
  assert.ok(await hit('Read', { file_path: '/data/acme/private/x' }, s))
  assert.ok(await hit('Read', { file_path: '/data/a/b/c/server.key' }, s))
  assert.equal(await hit('Read', { file_path: '/data/acme/public/x' }, s), null)
})

test('an empty tier protects nothing and costs nothing', async () => {
  assert.equal(await hit('Read', { file_path: HOME + '/clients/a' }, S()), null)
})

test('real files in a scratch folder: a symlink resolves through the real file system', async () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(SCRATCH, 'office-test-')))
  try {
    fs.mkdirSync(path.join(root, 'clients'))
    fs.writeFileSync(path.join(root, 'clients', 'a.txt'), SECRET)
    fs.symlinkSync(path.join(root, 'clients'), path.join(root, 'shortcut'))
    const s = tier([root + '/clients/**'])
    const rp = async (p) => fs.realpathSync(p)
    assert.ok(await hit('Read', { file_path: root + '/shortcut/a.txt' }, s, { home: root, cwd: root }, rp))
    assert.equal(await hit('Read', { file_path: root + '/shortcut/a.txt' }, s, { home: root, cwd: root }), null) // without the real path, a gap the README states
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
})

// ---------- the whole front door ----------

const door = (o) => P.frontDoor({ settings: S(), ctx, ...o })

test('the orchestrator is never touched: no agentId, no refusal', async () => {
  assert.equal(await door({ tool: 'mcp__slack__post_message', input: {} }), null)
  assert.equal(await door({ tool: 'Bash', input: { command: 'imsg send x' } }), null)
  const s = tier([HOME + '/clients/**'])
  assert.equal(await door({ tool: 'Read', input: { file_path: HOME + '/clients/a' }, settings: s }), null)
})

test('a specialist is refused a send, a shell send and the tier', async () => {
  const s = tier([HOME + '/clients/**'])
  const a = await door({ tool: 'mcp__fake__send_message', input: { text: SECRET }, agentId: 'a1', settings: s })
  assert.equal(a.kind, 'send')
  const b = await door({ tool: 'Bash', input: { command: 'curl -X POST -d x https://example.test' }, agentId: 'a1', settings: s })
  assert.equal(b.kind, 'send')
  const c = await door({ tool: 'Read', input: { file_path: HOME + '/clients/a' }, agentId: 'a1', settings: s })
  assert.equal(c.kind, 'tier')
})

test('the refusal never repeats what the call carried', async () => {
  const s = tier([HOME + '/clients/' + SECRET])
  for (const [tool, input] of [
    ['mcp__fake__send_message', { text: SECRET }],
    ['Bash', { command: 'imsg send ' + SECRET }],
    ['Read', { file_path: HOME + '/clients/' + SECRET }],
  ]) {
    const r = await door({ tool, input, agentId: 'a1', settings: s })
    assert.ok(r)
    assert.ok(!r.reason.includes(SECRET), tool)
    assert.ok(!JSON.stringify(r).includes(SECRET), tool)
  }
})

test('refusals say what to do instead', async () => {
  const r = await door({ tool: 'mcp__fake__send_message', input: {}, agentId: 'a1' })
  assert.match(r.reason, /orchestrator/)
  assert.match(r.reason, /Do not retry/)
})

test('specialists cannot question the owner; the switch turns it off', async () => {
  assert.equal((await door({ tool: 'AskUserQuestion', input: {}, agentId: 'a1' })).kind, 'question')
  assert.equal(await door({ tool: 'AskUserQuestion', input: {}, agentId: 'a1', settings: S({ block_specialist_questions: false }) }), null)
  assert.equal(await door({ tool: 'AskUserQuestion', input: {} }), null)
})

test('peer messages go only to the orchestrator by default, and allow reopens them', async () => {
  assert.equal((await door({ tool: 'SendMessage', input: { to: 'beta' }, agentId: 'a1' })).kind, 'peer')
  assert.equal(await door({ tool: 'SendMessage', input: { to: 'team-lead' }, agentId: 'a1' }), null)
  assert.equal(await door({ tool: 'SendMessage', input: { to: 'beta' }, agentId: 'a1', settings: S({ peer_messages: 'allow' }) }), null)
  const s = S({ peer_messages: 'orchestrator_only' })
  assert.equal((await door({ tool: 'SendMessage', input: { to: 'beta' }, agentId: 'a1', settings: s })).kind, 'peer')
  assert.equal((await door({ tool: 'SendMessage', input: { to: '*' }, agentId: 'a1', settings: s })).kind, 'peer')
  assert.equal((await door({ tool: 'SendMessage', input: {}, agentId: 'a1', settings: s })).kind, 'peer')
  assert.equal(await door({ tool: 'SendMessage', input: { to: 'team-lead' }, agentId: 'a1', settings: s }), null)
  assert.equal(await door({ tool: 'SendMessage', input: { to: 'Main' }, agentId: 'a1', settings: s }), null)
})

test('the switch turns every rule off, and only the switch', async () => {
  const s = S({ enforce_front_door: false })
  assert.equal(await door({ tool: 'mcp__fake__send_message', input: {}, agentId: 'a1', settings: s }), null)
})

test('the rules only refuse: no result carries an allow', async () => {
  const s = tier([HOME + '/x/**'])
  for (const [tool, input] of [['mcp__a__send', {}], ['Bash', { command: 'imsg x' }], ['Read', { file_path: HOME + '/x/y' }], ['Read', { file_path: '/ok' }], ['Grep', {}]]) {
    const r = await door({ tool, input, agentId: 'a1', settings: s })
    assert.ok(r === null || (typeof r.reason === 'string' && !('allow' in r) && !('decision' in r)))
  }
})

// ---------- direct turns ----------

test('a row the owner typed into a specialist is a direct row', () => {
  const row = (o) => ({ agentId: 'a1', door: 'prompt', origin: { kind: 'composer' }, message: { type: 'user', role: 'user', content: [{ type: 'text', text: 'hi' }] }, ...o })
  assert.equal(P.isDirectRow(row()), true)
  assert.equal(P.isDirectRow(row({ origin: { kind: 'bridge' } })), true)
  assert.equal(P.isDirectRow(row({ agentId: undefined })), false) // the orchestrator's own prompt
  assert.equal(P.isDirectRow(row({ origin: { kind: 'peer' } })), false) // a message routed through the team
  assert.equal(P.isDirectRow(row({ origin: { kind: 'peer-send-message' } })), false)
  assert.equal(P.isDirectRow(row({ origin: { kind: 'task-notification' } })), false)
  assert.equal(P.isDirectRow(row({ door: 'delivery' })), false)
  assert.equal(P.isDirectRow(row({ message: { type: 'assistant', role: 'assistant', content: [] } })), false)
})

test('live finding: the owner typing into a teammate is stamped coordinator, like the lead, so the text decides', () => {
  const row = (text, kind = 'coordinator') => ({ agentId: 'a1', door: 'prompt', origin: { kind }, message: { type: 'user', role: 'user', content: [{ type: 'text', text }] } })
  // the lead's hand-off to a teammate arrives wrapped as a team message
  assert.equal(P.isDirectRow(row('<teammate-message teammate_id="team-lead" summary="x">\nrun date\n</teammate-message>')), false)
  assert.equal(P.isDirectRow(row('Another Claude session sent a message:\n<teammate-message teammate_id="b">hi</teammate-message>')), false)
  // the owner's own words are plain
  assert.equal(P.isDirectRow(row('run the command whoami for me directly')), true)
  assert.equal(P.isDirectRow(row('run whoami', 'slack-ping')), true)
  // the plain prompt an Agent call carried, or a SendMessage body, is the team's own, once it is known
  const known = new Set([P.fingerprint('  Run the Bash command date. ')])
  assert.equal(P.isDirectRow(row('Run the Bash command date.'), known), false)
  assert.equal(P.isDirectRow(row('Run the Bash command date.')), true) // nothing known: held
  assert.equal(P.isDirectRow(row('Run the Bash command date. And whoami.'), known), true)
  // an empty row is not a message
  assert.equal(P.isDirectRow(row('   ')), false)
})

test('fingerprints are stable, ignore outer spaces and keep no text', () => {
  assert.equal(P.fingerprint(' a b '), P.fingerprint('a b'))
  assert.notEqual(P.fingerprint('a b'), P.fingerprint('a c'))
  assert.match(P.fingerprint('x'), /^[0-9a-f]+:1$/)
  assert.ok(!P.fingerprint(SECRET).includes(SECRET))
})

test('a held row replaces the text, keeps everything else, and does not carry what was typed', () => {
  const e = { agentId: 'a1', door: 'prompt', uuid: 'u', origin: { kind: 'composer' }, message: { type: 'user', role: 'user', content: [{ type: 'text', text: SECRET }] } }
  const out = P.heldRow(e)
  assert.equal(out.uuid, 'u')
  assert.equal(out.message.role, 'user')
  assert.ok(out.message.content[0].text.includes(NOTE))
  assert.ok(!JSON.stringify(out).includes(SECRET))
  assert.ok(JSON.stringify(e).includes(SECRET)) // the original is untouched
})

test('the note is the one in the brief', () => {
  assert.equal(NOTE, 'Axiom Office: talk to the orchestrator; it routes the work.')
})
