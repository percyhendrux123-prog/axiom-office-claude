// A small shell reader for the front door. It is not a shell: it splits a Bash line into commands
// and words well enough to see which program runs and which paths it names. Best effort, never a
// sandbox. It sees through quotes, ; && || | & newlines, $( ), backticks, bash -c "...", and the
// usual wrappers (sudo, env, nohup, time, xargs, ...). It cannot follow variables or scripts.

const WRAPPERS = {
  sudo: ['-u', '-g', '-C', '-D', '-h', '-p', '-r', '-t', '-T', '-U'],
  doas: ['-u', '-C'],
  env: ['-u', '-C', '-S'],
  command: [], exec: [], nohup: [], time: [], builtin: [], stdbuf: [],
  nice: ['-n'], ionice: ['-c', '-n', '-p'],
  timeout: ['-s', '-k'],
  setsid: [], caffeinate: ['-t', '-w'],
  xargs: ['-n', '-I', '-L', '-P', '-d', '-E', '-s', '-a'],
}
// Words that sit in front of a command without being one: `then imsg ...`, `{ imsg ...; }`.
const KEYWORDS = new Set(['if', 'then', 'elif', 'else', 'while', 'until', 'do', '!', '{', '}', 'coproc'])
const FIND_RUNS = new Set(['-exec', '-execdir', '-ok', '-okdir'])
const SHELLS = new Set(['sh', 'bash', 'zsh', 'dash', 'ksh', 'fish'])
const MAX_DEPTH = 4

// A quoted or escaped wildcard is an ordinary letter to the shell. While `mark` is on, it is carried
// as a private-use character, so a path check can tell "a*.txt" from a*.txt.
const WILD = '*?[]{}'
const MARK = 0xe100
const marked = (c) => (WILD.includes(c) ? String.fromCharCode(MARK + WILD.indexOf(c)) : c)
export const plainText = (word) => String(word).replace(/[\ue100-\ue105]/g, (c) => WILD[c.charCodeAt(0) - MARK])

/** Split one line into commands (arrays of words). */
export function tokenize(line, depth = 0, mark = false) {
  const quoted = mark ? marked : (c) => c
  const commands = []
  let words = []
  let buf = ''
  let has = false
  let quote = null
  const endWord = () => { if (has) { words.push(buf); buf = ''; has = false } }
  const endCommand = () => { endWord(); if (words.length) commands.push(words); words = [] }
  const s = String(line)
  for (let i = 0; i < s.length; i += 1) {
    const c = s[i]
    if (quote === "'") {
      if (c === "'") quote = null
      else buf += quoted(c)
      continue
    }
    if (quote === '"') {
      if (c === '"') quote = null
      else if (c === '\\' && i + 1 < s.length) { if (s[i + 1] !== '\n') buf += quoted(s[i + 1]); i += 1 } else buf += quoted(c)
      continue
    }
    if (c === "'" || c === '"') { quote = c; has = true; continue }
    // A backslash at the end of a line joins it to the next.
    if (c === '\\' && i + 1 < s.length) { if (s[i + 1] !== '\n') { buf += quoted(s[i + 1]); has = true } i += 1; continue }
    // The & of 2>&1 and &>file redirects; it does not end the command.
    if (c === '&' && (s[i - 1] === '>' || s[i - 1] === '<' || s[i + 1] === '>')) { buf += c; has = true; continue }
    if (c === '#' && !has) { while (i < s.length && s[i] !== '\n') i += 1; endCommand(); continue }
    if (c === ' ' || c === '\t') { endWord(); continue }
    if (c === '\n' || c === ';' || c === '&' || c === '|' || c === '(' || c === ')' || c === '`') { endCommand(); continue }
    buf += c
    has = true
  }
  endCommand()
  if (depth < MAX_DEPTH) {
    // Command substitutions inside quotes: $(...) and `...`
    const inner = []
    for (const m of s.matchAll(/\$\(([^()]*)\)|`([^`]*)`/g)) inner.push(m[1] ?? m[2] ?? '')
    for (const text of inner) for (const c of tokenize(text, depth + 1, mark)) commands.push(c)
  }
  return commands
}

const base = (word) => String(word).split('/').pop().toLowerCase()
const isAssign = (w) => /^[A-Za-z_][A-Za-z0-9_]*=/.test(w)

/**
 * Peel wrappers and shell -c. Returns every command that would actually run, each as
 * { prog, args, words } where words are all the words after the wrappers.
 */
export function programs(line, depth = 0, mark = false) {
  const out = []
  for (const raw of tokenize(line, depth, mark)) {
    let words = [...raw]
    while (words.length) {
      while (words.length && isAssign(words[0])) words.shift()
      if (!words.length) break
      if (KEYWORDS.has(words[0])) { words.shift(); continue }
      const prog = base(words[0])
      if (Object.hasOwn(WRAPPERS, prog)) {
        const takesArg = WRAPPERS[prog]
        words.shift()
        if (prog === 'timeout') {
          // timeout [flags] DURATION command
          while (words.length && words[0].startsWith('-')) { const f = words.shift(); if (takesArg.includes(f)) words.shift() }
          if (words.length) words.shift()
          continue
        }
        while (words.length && (words[0].startsWith('-') || isAssign(words[0]))) {
          const f = words.shift()
          if (takesArg.includes(f) && words.length) words.shift()
        }
        continue
      }
      break
    }
    if (!words.length) continue
    const prog = base(words[0])
    const args = words.slice(1)
    out.push({ prog, args, words })
    if (SHELLS.has(prog) && depth < MAX_DEPTH) {
      const i = args.findIndex((a) => /^-[a-zA-Z]*c[a-zA-Z]*$/.test(a))
      if (i >= 0 && args[i + 1] !== undefined) for (const p of programs(plainText(args[i + 1]), depth + 1, mark)) out.push(p)
    }
    if (prog === 'find' && depth < MAX_DEPTH) {
      for (let i = 0; i < args.length; i += 1) {
        if (!FIND_RUNS.has(args[i])) continue
        let end = i + 1
        while (end < args.length && args[end] !== ';' && args[end] !== '+') end += 1
        const run = args.slice(i + 1, end)
        if (run.length) out.push({ prog: base(run[0]), args: run.slice(1), words: run })
        i = end
      }
    }
    if (prog === 'eval' && depth < MAX_DEPTH) for (const p of programs(plainText(args.join(' ')), depth + 1, mark)) out.push(p)
  }
  return out
}

const POST_METHODS = /^(post|put|patch|delete)$/i
// curl's one-letter options that take a value: the rest of the word is that value, not more options.
const CURL_VALUE = new Set('AbcCDeEhHKmoPQrtuUwxyYz')
// The common long ones. A name missing here only means its value is read as one more option.
const CURL_LONG_VALUE = new Set(['--output', '--output-dir', '--header', '--user', '--user-agent', '--url', '--cookie',
  '--cookie-jar', '--referer', '--range', '--max-time', '--connect-timeout', '--retry', '--proxy', '--write-out',
  '--dump-header', '--cacert', '--cert', '--key', '--resolve', '--interface', '--limit-rate'])

// Reads one `-sSd@file` style word: does it carry a body, an upload or a sending method?
function curlShort(word, next) {
  for (let j = 1; j < word.length; j += 1) {
    const c = word[j]
    if (c === 'd' || c === 'F' || c === 'T') return true
    if (c === 'X') return POST_METHODS.test(word.slice(j + 1) || next || '')
    if (CURL_VALUE.has(c)) return false
  }
  return false
}

// Does this option take the next word as its value? (`-o name`, `-sSLo name`, `--output name`)
function curlTakesNext(word) {
  if (word.startsWith('--')) return CURL_LONG_VALUE.has(word)
  for (let j = 1; j < word.length; j += 1) if (CURL_VALUE.has(word[j])) return j === word.length - 1
  return false
}

/** Does this curl or wget line send data (POST, PUT, PATCH, DELETE, a body, a form, an upload)? */
export function sendsData(prog, args) {
  const a = args.map(String)
  for (let i = 0; i < a.length; i += 1) {
    const w = a[i]
    if (prog === 'curl') {
      if (w === '--request') { if (POST_METHODS.test(a[i + 1] ?? '')) return true; continue }
      if (/^--request=/.test(w) && POST_METHODS.test(w.split('=')[1] ?? '')) return true
      if (/^--(data|json|form|upload-file)/.test(w)) return true
      if (/^-[^-]/.test(w) && curlShort(w, a[i + 1])) return true
      if (w.startsWith('-') && curlTakesNext(w)) i += 1
    } else if (prog === 'wget') {
      if (/^--(post-data|post-file|body-data|body-file)(=|$)/.test(w)) return true
      if (w === '--method') { if (POST_METHODS.test(a[i + 1] ?? '')) return true; continue }
      if (/^--method=/.test(w) && POST_METHODS.test(w.split('=')[1] ?? '')) return true
    } else if (/^(-d|--data|--post-data|--json|-X|--request|--method)$/.test(w)) {
      // Generic `prog:post` rule for other programs: any of the usual body or method flags.
      if (!/^(-X|--request|--method)$/.test(w)) return true
      if (POST_METHODS.test(a[i + 1] ?? '')) return true
    }
  }
  return false
}

/**
 * Rules are strings: "imsg" (the program), "hermes send" (program plus a subcommand word),
 * "curl:post" (the program only when the line sends data).
 * Returns the matching rule, or null.
 */
export function bashSendReason(command, rules) {
  let found = null
  for (const { prog, args } of programs(command)) {
    for (const rule of rules) {
      const r = String(rule).trim()
      if (!r) continue
      if (r.includes(':')) {
        const [p, mode] = r.split(':')
        if (base(p) === prog && mode.trim().toLowerCase() === 'post' && sendsData(prog, args)) { found = r; break }
        continue
      }
      const [p, ...sub] = r.split(/\s+/)
      if (base(p) !== prog) continue
      if (!sub.length) { found = r; break }
      const plain = args.filter((x) => !x.startsWith('-'))
      if (sub.every((word) => plain.includes(word))) { found = r; break }
    }
    if (found) break
  }
  return found
}
