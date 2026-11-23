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
  xargs: ['-n', '-I', '-L', '-P', '-d', '-E', '-s', '-a'],
}
const SHELLS = new Set(['sh', 'bash', 'zsh', 'dash', 'ksh', 'fish'])
const MAX_DEPTH = 4

/** Split one line into commands (arrays of words). */
export function tokenize(line, depth = 0) {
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
      else buf += c
      continue
    }
    if (quote === '"') {
      if (c === '"') quote = null
      else if (c === '\\' && i + 1 < s.length) { buf += s[i + 1]; i += 1 } else buf += c
      continue
    }
    if (c === "'" || c === '"') { quote = c; has = true; continue }
    if (c === '\\' && i + 1 < s.length) { buf += s[i + 1]; has = true; i += 1; continue }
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
    for (const text of inner) for (const c of tokenize(text, depth + 1)) commands.push(c)
  }
  return commands
}

const base = (word) => String(word).split('/').pop().toLowerCase()
const isAssign = (w) => /^[A-Za-z_][A-Za-z0-9_]*=/.test(w)

/**
 * Peel wrappers and shell -c. Returns every command that would actually run, each as
 * { prog, args, words } where words are all the words after the wrappers.
 */
export function programs(line, depth = 0) {
  const out = []
  for (const raw of tokenize(line, depth)) {
    let words = [...raw]
    for (let guard = 0; guard < 8 && words.length; guard += 1) {
      while (words.length && isAssign(words[0])) words.shift()
      if (!words.length) break
      const prog = base(words[0])
      if (prog in WRAPPERS) {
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
      if (i >= 0 && args[i + 1] !== undefined) for (const p of programs(args[i + 1], depth + 1)) out.push(p)
    }
    if (prog === 'eval' && depth < MAX_DEPTH) for (const p of programs(args.join(' '), depth + 1)) out.push(p)
  }
  return out
}

const POST_METHODS = /^(post|put|patch|delete)$/i

/** Does this curl or wget line send data (POST, PUT, PATCH, DELETE, a body, a form, an upload)? */
export function sendsData(prog, args) {
  const a = args.map(String)
  for (let i = 0; i < a.length; i += 1) {
    const w = a[i]
    if (prog === 'curl') {
      if (w === '-X' || w === '--request') { if (POST_METHODS.test(a[i + 1] ?? '')) return true; continue }
      if (/^-X.+/.test(w) && POST_METHODS.test(w.slice(2))) return true
      if (/^--request=/.test(w) && POST_METHODS.test(w.split('=')[1] ?? '')) return true
      if (/^(-d|--data(-[a-z]+)?|--json|-F|--form(-string)?|-T|--upload-file)$/.test(w)) return true
      if (/^--(data|json|form|upload-file)/.test(w)) return true
      if (/^-[a-zA-Z]+$/.test(w) && /[dFT]/.test(w.slice(1))) return true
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
