// Tests for the shell reader and the send rules (node:test).
// Run: node --test claude-plugin/tests/
import assert from 'node:assert/strict'
import path from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const LIB = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'office', 'hooks', 'lib')
const { tokenize, programs, sendsData, bashSendReason } = await import(path.join(LIB, 'shell.mjs'))
const { BASH_DENY } = await import(path.join(LIB, 'config.mjs'))

const refuses = (cmd) => bashSendReason(cmd, BASH_DENY) !== null

test('tokenize splits commands and honours quotes', () => {
  assert.deepEqual(tokenize("echo 'a b' && ls -la; pwd | cat"), [['echo', 'a b'], ['ls', '-la'], ['pwd'], ['cat']])
  assert.deepEqual(tokenize('echo "x;y" z'), [['echo', 'x;y', 'z']])
})

test('tokenize drops comments and sees command substitution', () => {
  assert.deepEqual(tokenize('date # curl -d x'), [['date']])
  const found = programs('echo $(imsg send hi)').map((p) => p.prog)
  assert.ok(found.includes('imsg'))
  assert.ok(programs('echo "`imsg send hi`"').some((p) => p.prog === 'imsg'))
})

test('wrappers are peeled', () => {
  assert.equal(programs('sudo -u bob env FOO=1 nohup imsg send x')[0].prog, 'imsg')
  assert.equal(programs('FOO=1 BAR=2 imsg send x')[0].prog, 'imsg')
  assert.equal(programs('timeout 5 imsg send x')[0].prog, 'imsg')
  assert.equal(programs('/usr/local/bin/imsg send x')[0].prog, 'imsg')
})

test('bash -c and eval are followed', () => {
  assert.ok(refuses('bash -c "imsg send hello"'))
  assert.ok(refuses("sh -c 'cd /tmp && curl -X POST https://example.test/x'"))
  assert.ok(refuses('eval "imsg send hi"'))
  assert.ok(refuses('bash -lc "bash -c \'imsg send hi\'"'))
})

test('imsg and hermes send are refused, in any position', () => {
  assert.ok(refuses('imsg send --to x "hi"'))
  assert.ok(refuses('ls && imsg send x'))
  assert.ok(refuses('hermes send --channel x hi'))
  assert.ok(refuses('hermes -p helper send hi'))
})

test('hermes without send is left alone', () => {
  assert.ok(!refuses('hermes kanban list'))
  assert.ok(!refuses('hermes status'))
})

test('curl and wget refuse only a line that sends data', () => {
  for (const cmd of [
    'curl -X POST https://example.test/x',
    'curl -XPOST https://example.test/x',
    'curl --request POST https://example.test/x',
    'curl --request=put https://example.test/x',
    'curl -d a=1 https://example.test/x',
    'curl --data-binary @f https://example.test/x',
    'curl --json {} https://example.test/x',
    'curl -F file=@a https://example.test/x',
    'curl -T file https://example.test/x',
    'curl -sSd a=1 https://example.test/x',
    'wget --post-data=a=1 https://example.test/x',
    'wget --method=POST https://example.test/x',
    'wget --method PUT https://example.test/x',
    'wget --post-file=a https://example.test/x',
  ]) assert.ok(refuses(cmd), cmd)
  for (const cmd of [
    'curl https://example.test/x',
    'curl -sSL -o out.txt https://example.test/x',
    'curl -X GET https://example.test/x',
    'wget https://example.test/x',
    'wget -q -O out.txt https://example.test/x',
    'echo curl -X POST',
  ]) assert.ok(!refuses(cmd), cmd)
})

test('sendsData reads a flag list directly', () => {
  assert.equal(sendsData('curl', ['-s', '-X', 'DELETE', 'u']), true)
  assert.equal(sendsData('curl', ['-s', 'u']), false)
})

test('rules are configurable', () => {
  assert.equal(bashSendReason('sendmail -t', ['sendmail']), 'sendmail')
  assert.equal(bashSendReason('mail -s hi x', ['sendmail']), null)
  assert.equal(bashSendReason('git push origin main', ['git push']), 'git push')
  assert.equal(bashSendReason('git status', ['git push']), null)
  assert.equal(bashSendReason('imsg send x', []), null)
})
