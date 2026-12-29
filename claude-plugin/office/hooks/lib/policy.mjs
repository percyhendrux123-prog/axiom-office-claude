// The front door's rules as pure functions. They only ever produce a refusal; nothing in this file
// can allow a call. Specialists are the subagents and in-process teammates (a tool call that
// carries an agentId). The orchestrator is the main session, whose calls these rules never touch.
import { NOTE } from './config.mjs'
import { bashSendReason, hasMarks, plainText, programs } from './shell.mjs'

// ---------- send-like tools ----------

const globRe = (glob) => new RegExp('^' + String(glob).replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.') + '$', 'i')
const matchesAny = (name, globs) => globs.some((g) => globRe(g).test(name))

// Words that may be extended: "sender", "sendgrid", "messages", "emailing". "post" is kept exact so
// postgres and postmortem stay clear.
const PREFIX_OK = new Set(['send', 'publish', 'email', 'message'])

/** Split a tool name into lowercase words: send_message, sendMessage, send-message, send.message. */
export function words(name) {
  return String(name)
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .split(/[^A-Za-z0-9]+/)
    .map((w) => w.toLowerCase())
    .filter(Boolean)
}

/** The tool part of mcp__server__tool; the server name is not judged. */
export function mcpTool(name) {
  const parts = String(name).split('__')
  return parts[0] === 'mcp' && parts.length >= 3 ? parts.slice(2).join('__') : null
}

const inflections = (w) => [w, w + 's', w + 'es', w + 'ed', w + 'ing']

/**
 * Why a tool counts as send-like, or null. Applies to MCP tools by word, and to the configured
 * built-in tools by name. `send_allow` names tools (or globs) that stay open to specialists.
 */
export function sendLikeReason(tool, settings) {
  const name = String(tool)
  if (matchesAny(name, settings.sendAllow)) return null
  if (matchesAny(name, settings.sendTools)) return 'send-like tool'
  if (!name.startsWith('mcp__')) return null
  const part = mcpTool(name)
  if (!part) return null
  const toks = words(part)
  for (const w of settings.sendWords) {
    if (toks.some((t) => inflections(w).includes(t) || (PREFIX_OK.has(w) && t.startsWith(w)))) return 'send-like tool (' + w + ')'
  }
  return null
}

// ---------- protected paths (the data tier) ----------

// One form for accented letters: macOS treats both spellings as the same file.
const lower = (p) => p.normalize('NFC').toLowerCase()

function normalize(path) {
  const abs = path.startsWith('/')
  const out = []
  for (const seg of path.split('/')) {
    if (!seg || seg === '.') continue
    if (seg === '..') { out.pop(); continue }
    out.push(seg)
  }
  return (abs ? '/' : '') + out.join('/')
}

/** `shell` false: a file tool takes `$` and a backtick as ordinary letters of the name. */
export function expandPath(raw, ctx, shell = true) {
  let p = String(raw).trim()
  if (!p) return null
  if (p.startsWith('file://')) p = p.slice(7)
  const home = ctx.home || ''
  // Without a home folder, or for another user's (~name), the real path is unknown.
  if (p.startsWith('~') && (!home || !/^~(\/|$)/.test(p))) return null
  if (ctx.cwd) p = p.replace(/^\$\{?PWD\}?(?=\/|$)/, ctx.cwd)
  if (home) {
    if (p === '~') p = home
    else if (p.startsWith('~/')) p = home + p.slice(1)
    p = p.replace(/^\$\{?HOME\}?(?=\/|$)/, home)
  }
  if (shell && (p.includes('$') || p.includes('`'))) return null // a variable we cannot resolve
  if (!p.startsWith('/')) {
    if (!ctx.cwd) return null
    p = ctx.cwd.replace(/\/+$/, '') + '/' + p
  }
  return normalize(p)
}

const GLOB_CHARS = /[*?[]/

function patternToRegex(pattern) {
  let re = ''
  for (let i = 0; i < pattern.length; i += 1) {
    const c = pattern[i]
    if (c === '*') {
      if (pattern[i + 1] === '*') {
        i += 1
        if (pattern[i + 1] === '/') { re += '(?:.*/)?'; i += 1 } else re += '.*'
      } else re += '[^/]*'
    } else if (c === '?') re += '[^/]'
    else if (c === '[') {
      const end = pattern.indexOf(']', i + 1)
      if (end > i) { re += '[' + pattern.slice(i + 1, end).replace(/\\/g, '\\\\') + ']'; i = end } else re += '\\['
    } else re += c.replace(/[.+^${}()|\\\]]/g, '\\$&')
  }
  // Anything under a matching path matches too, so a pattern that names a folder covers its contents.
  return new RegExp('^' + re + '(?:/.*)?$')
}

/** Compile the data-tier list. Entries that cannot be resolved are returned as `bad`. */
export function compileProtected(patterns, ctx) {
  const rules = []
  const bad = []
  for (const raw of patterns) {
    const expanded = expandPath(raw.replace(/\/+$/, '') || raw, ctx)
    if (!expanded) { bad.push(raw); continue }
    const p = lower(expanded).replace(/\/\*\*$/, '') || '/' // "folder/**" means the folder and all it holds
    const segs = p.split('/')
    const at = segs.findIndex((s) => GLOB_CHARS.test(s))
    const baseDir = at < 0 ? p : segs.slice(0, at).join('/') || '/'
    rules.push({ raw, base: baseDir, re: patternToRegex(p), hasGlob: at >= 0 })
  }
  return { rules, bad }
}

/** Is this resolved absolute path inside the data tier? */
export function inTier(rules, abs) {
  const p = lower(abs)
  return rules.some((r) => r.re.test(p))
}

/** Is this path a folder that contains part of the data tier (so a recursive read would reach it)? */
export function containsTier(rules, abs) {
  const p = lower(abs).replace(/\/+$/, '') || '/'
  return rules.some((r) => r.base !== p && (p === '/' || r.base.startsWith(p + '/')))
}

// Shell wildcards, matched in one pass. [..] is read as any letter and {..} as any text.
function wildcard(pattern, name) {
  const p = pattern.replace(/\[[^[\]]*\]/g, '?').replace(/\{[^{}]*\}/g, '*')
  let i = 0
  let j = 0
  let star = -1
  let mark = 0
  while (j < name.length) {
    if (p[i] === '*') { star = i; mark = j; i += 1 }
    else if (p[i] === '?' || p[i] === name[j]) { i += 1; j += 1 }
    else if (star >= 0) { i = star + 1; mark += 1; j = mark }
    else return false
  }
  while (p[i] === '*') i += 1
  return i === p.length
}

/** Could the shell expand this word into a plainly named protected folder or file? */
export function globReaches(rules, abs) {
  if (!/[*?[{]/.test(abs)) return false
  const segs = lower(abs).split('/')
  return rules.some((r) => {
    if (r.hasGlob || r.base === '/') return false
    const base = r.base.split('/')
    return segs.length >= base.length && base.every((b, i) => segs[i] === b || wildcard(segs[i], b))
  })
}

export const SHELL_TOOLS = ['Bash', 'PowerShell', 'Monitor']
const SEARCHERS = new Set(['rg', 'ag', 'ack', 'fd'])
const MAX_PATHS = 1000
// Programs that read wildcards themselves, so quoting one from the shell does not make it a plain name.
const OWN_WILDCARDS = new Set(['git', 'find', 'fd', 'rg', 'ag', 'ack', 'tar', 'zip', 'unzip', 'rsync', 'scp', 'ssh'])

const RECURSIVE = new Set(['rg', 'ag', 'ack', 'find', 'tree', 'fd', 'cp', 'rsync', 'tar', 'zip', 'scp'])
const RECURSIVE_WITH_FLAG = new Set(['grep', 'egrep', 'fgrep'])

/**
 * Paths a call names, as { raw, recursive, pattern } entries. `pattern` is the word with its quoted
 * wildcards still marked (see shell.mjs). `recursive` means a folder named here is
 * searched or copied into, so a parent of the data tier counts.
 */
export function pathsOf(tool, input, cwd) {
  const i = input && typeof input === 'object' ? input : {}
  const out = []
  const add = (raw, recursive = false, pattern = raw) => {
    if (typeof raw === 'string' && raw.trim()) out.push({ raw, recursive, pattern })
  }
  // A search that names no folder runs in the working folder. When nobody knows which one that is, the
  // entry stays, empty, so that the call is refused and not taken for one that touches nothing.
  const here = () => (cwd ? add(cwd, true) : out.push({ raw: '', recursive: true, pattern: '' }))
  switch (tool) {
    case 'Read': case 'Edit': case 'Write': case 'MultiEdit':
      add(i.file_path); break
    case 'NotebookEdit': add(i.notebook_path ?? i.file_path); break
    case 'Grep':
      if (i.path) add(i.path, true); else here()
      add(i.glob && String(i.glob).startsWith('/') ? i.glob : null)
      break
    case 'Glob':
      if (i.path) add(i.path, true); else here()
      add(i.pattern && /^[~/]/.test(String(i.pattern)) ? i.pattern : null, true)
      break
    case 'Bash': case 'PowerShell': case 'Monitor': {
      const cmd = typeof i.command === 'string' ? i.command : ''
      let dir = '' // where an earlier `cd` in the same line went
      const relative = (w) => dir && !/^[/~$]/.test(w)
      // PowerShell expands wildcards inside quotes too, so there every one counts. So they do in a line
      // that already holds one of the characters used as a mark.
      const mark = tool !== 'PowerShell' && !hasMarks(cmd)
      for (const { prog, args } of programs(cmd, 0, mark)) {
        const own = !mark || OWN_WILDCARDS.has(prog)
        const word = (w, rec) => { const raw = mark ? plainText(w) : w; add(raw, rec, own ? raw : w) }
        const rec = RECURSIVE.has(prog) || (RECURSIVE_WITH_FLAG.has(prog) && args.some((a) => /^-[a-zA-Z]*[rR]|^--recursive$/.test(a)))
        for (const a of args) {
          if (a.startsWith('-') && !a.includes('=')) continue
          let w = a.replace(/^\d*[<>&]+/, '')
          const eq = w.indexOf('=')
          if (w.startsWith('-') && eq > 0) w = w.slice(eq + 1)
          if (w) word(w, rec)
          if (w && relative(w)) word(dir + '/' + w, rec)
        }
        // A search that names no folder searches the one it runs in.
        const plain = args.filter((a) => !a.startsWith('-')).length
        if (((SEARCHERS.has(prog) || (RECURSIVE_WITH_FLAG.has(prog) && rec)) && plain <= 1)
          || (prog === 'find' && (!args.length || args[0].startsWith('-'))) || (prog === 'tree' && !plain)) { if (dir) word(dir, true); else here() }
        if ((prog === 'cd' || prog === 'pushd') && args[0]) dir = relative(args[0]) ? dir + '/' + args[0] : args[0]
      }
      break
    }
    default:
      if (tool.startsWith('mcp__')) {
        // An MCP tool: judge every string argument that could be a path.
        const walk = (v, depth) => {
          if (depth > 6) return
          if (typeof v === 'string') { if (/^[~/.]|\//.test(v) && v.length < 4096) add(v) } else if (Array.isArray(v)) v.forEach((x) => walk(x, depth + 1))
          else if (v && typeof v === 'object') Object.values(v).forEach((x) => walk(x, depth + 1))
        }
        walk(i, 0)
      }
  }
  return out
}

export const PATH_TOOLS = ['Read', 'Edit', 'Write', 'MultiEdit', 'NotebookEdit', 'Grep', 'Glob', ...SHELL_TOOLS]

/**
 * Names a protected path a call touches, or null.
 * `realpath` (optional) maps a resolved path to its real path, to catch a symlink into the tier.
 */
export async function protectedReason(tool, input, ctx, settings, realpath) {
  if (!settings.protectedPaths.length) return null
  if (!PATH_TOOLS.includes(tool) && !String(tool).startsWith('mcp__')) return null
  const { rules, bad } = compileProtected(settings.protectedPaths, ctx)
  // An entry nobody can resolve must not quietly protect nothing.
  if (bad.length) return 'a protected entry that could not be read'
  const shell = SHELL_TOOLS.includes(tool)
  const mcp = String(tool).startsWith('mcp__')
  const entries = pathsOf(tool, input, ctx.cwd)
  const seen = new Set()
  for (const { raw, recursive, pattern } of entries) {
    const abs = expandPath(raw, ctx, shell)
    if (!abs) {
      // Not knowing where a path leads is not the same as knowing it is harmless.
      if (!ctx.cwd && !/^(?:[~/$]|[a-z][a-z0-9+.-]*:\/\/)/i.test(raw.trim())) return 'a relative path with no known folder'
      if (!ctx.home && /^~(\/|$)/.test(raw.trim())) return 'a home path with no known home'
      if (!shell && !mcp) return 'a path that could not be read'
      continue
    }
    const key = abs + '\0' + recursive + '\0' + pattern
    if (seen.has(key)) continue
    seen.add(key)
    const candidates = [abs]
    // Follow a symlink into the tier. A call naming too many paths to follow is refused.
    if (realpath) {
      if (seen.size > MAX_PATHS) return 'too many paths to check'
      try { const real = await realpath(abs); if (real && real !== abs) candidates.push(real) } catch { /* not there */ }
    }
    for (const c of candidates) {
      if (inTier(rules, c)) return 'protected path'
      if (recursive && containsTier(rules, c)) return 'a folder that holds protected data'
      if (shell && c === abs && globReaches(rules, expandPath(pattern, ctx) ?? c)) return 'a wildcard that reaches protected data'
    }
  }
  return null
}

// ---------- the front door ----------

export const refusal = {
  send: (tool) => 'Axiom Office: ' + tool + ' sends or publishes outside the team, and only the orchestrator may do that. '
    + 'Do not retry. Put what should go out in your report to the orchestrator; it will route it.',
  bash: () => 'Axiom Office: this command sends data outside the team, and only the orchestrator may do that. '
    + 'Do not retry. Put what should go out in your report to the orchestrator; it will route it.',
  tier: () => 'Axiom Office: this touches data held for the orchestrator only. '
    + 'Do not retry. Ask the orchestrator for the part of it you need; it will pass you a scoped brief.',
  question: () => 'Axiom Office: ask the orchestrator, not the owner. Put your question in your report; the orchestrator will ask.',
  peer: () => 'Axiom Office: messages go to the orchestrator, which routes them. Send this to the orchestrator instead.',
}

function peerReason(input, settings) {
  const to = String((input && (input.to ?? input.recipient)) ?? '').trim().toLowerCase()
  if (!to || to === '*') return 'peer'
  return settings.orchestratorNames.includes(to) ? null : 'peer'
}

/**
 * Decide a specialist's tool call. Returns { kind, reason } to refuse, or null to leave the call
 * to Claude Code's own decision. Never allows anything.
 */
export async function frontDoor({ tool, input, agentId, settings, ctx, realpath }) {
  if (!settings.enforce || !agentId) return null
  const name = String(tool)
  if (name === 'AskUserQuestion') return settings.blockQuestions ? { kind: 'question', reason: refusal.question() } : null
  if (name === 'SendMessage') {
    return settings.peerMessages === 'orchestrator_only' && peerReason(input, settings) ? { kind: 'peer', reason: refusal.peer() } : null
  }
  const send = sendLikeReason(name, settings)
  if (send) return { kind: 'send', reason: refusal.send(name) }
  if (SHELL_TOOLS.includes(name)) {
    const command = input && typeof input.command === 'string' ? input.command : ''
    if (bashSendReason(command, settings.bashDeny)) return { kind: 'send', reason: refusal.bash() }
  }
  if (await protectedReason(name, input, ctx, settings, realpath)) return { kind: 'tier', reason: refusal.tier() }
  return null
}

// ---------- direct turns (the owner typing to a specialist) ----------

// A specialist's conversation gets its work from the orchestrator or a peer, always through a tool
// the mod can see (the Agent call's prompt, a SendMessage body) or wrapped as a team message. Live
// check: a message the owner types into a teammate's view is stamped with the same `coordinator`
// origin as the lead's hand-off, so the origin alone cannot tell them apart; the text can.
const OWNER_KINDS = new Set(['composer', 'bridge', 'coordinator', 'slack-ping'])
const ENVELOPES = ['<teammate-message', '<task-notification', '<agent-message', 'Another Claude session sent a message']

/** Small stable hash of trimmed text, so routed messages can be recognised without keeping them. */
export function fingerprint(text) {
  const t = String(text ?? '').trim()
  let h = 0x811c9dc5
  for (let i = 0; i < t.length; i += 1) {
    h ^= t.charCodeAt(i)
    h = Math.imul(h, 0x01000193) >>> 0
  }
  return h.toString(16) + ':' + t.length
}

export function rowText(message) {
  const blocks = message && Array.isArray(message.content) ? message.content : []
  return blocks.filter((b) => b && b.type === 'text' && typeof b.text === 'string').map((b) => b.text).join('\n')
}

/** Did this text reach the agent through the team (an envelope, or a prompt a tool carried)? */
export function isRoutedText(text, known) {
  const t = String(text ?? '').trimStart()
  if (ENVELOPES.some((p) => t.startsWith(p))) return true
  return Boolean(known && known.has(fingerprint(text)))
}

/**
 * A user row in a specialist's conversation that nothing in the team sent: the owner typing into the
 * teammate's or subagent's view, or the same from Remote Control. `known` is the set of fingerprints
 * of prompts and messages the team's own tools carried.
 */
export function isDirectRow(e, known) {
  if (!e || !e.agentId || e.door !== 'prompt') return false
  const kind = e.origin && e.origin.kind
  if (!OWNER_KINDS.has(kind)) return false
  if (!e.message || e.message.role !== 'user') return false
  const text = rowText(e.message)
  if (!text.trim()) return false
  return !isRoutedText(text, known)
}

export const HELD_ROW = 'Axiom Office held a message typed here and did not deliver it. ' + NOTE

/** Replace the text of a direct row so the specialist never reads what was typed. */
export function heldRow(e) {
  return { ...e, message: { ...e.message, content: [{ type: 'text', text: HELD_ROW }] } }
}
