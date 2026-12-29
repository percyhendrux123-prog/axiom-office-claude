// Axiom Office settings. Every value has a safe default. A bad value is reported and replaced by
// the default (which enforces), never by something looser: invalid config cannot open the front door.

export const SEND_WORDS = ['send', 'post', 'publish', 'message', 'email', 'sms', 'reply', 'dm', 'tweet']
export const SEND_TOOLS = ['PushNotification', 'SendUserFile', 'SendFeedback', 'Artifact', 'ShareOnboardingGuide', 'RemoteTrigger', 'CronCreate', 'ScheduleWakeup']
export const BASH_DENY = ['imsg', 'hermes send', 'curl:post', 'wget:post', 'mail', 'sendmail', 'mutt', 'msmtp']
export const ORCHESTRATOR_NAMES = ['team-lead', 'main', 'lead']

export const NOTE = 'Axiom Office: talk to the orchestrator; it routes the work.'

const asList = (value) => {
  if (value === undefined || value === null || value === '') return []
  if (Array.isArray(value)) return value.map((x) => String(x).trim()).filter(Boolean)
  // `claude plugin configure` saves a single-line string, so entries may be separated by ;
  if (typeof value === 'string') return value.split(';').map((x) => x.trim()).filter(Boolean)
  return null
}

const asBool = (value, fallback, problems, key) => {
  if (value === undefined || value === null || value === '') return fallback
  if (value === true || value === 'true') return true
  if (value === false || value === 'false') return false
  problems.push(key + ' must be true or false; using ' + fallback + '.')
  return fallback
}

/**
 * Turn the plugin's userConfig values into settings.
 * Never throws. `problems` lists anything that was replaced by its default.
 */
export function parseOptions(options = {}) {
  const o = options && typeof options === 'object' ? options : {}
  const problems = []
  const list = (key, fallback) => {
    const v = asList(o[key])
    if (v === null) { problems.push(key + ' must be a list; using the default.'); return [...fallback] }
    return v.length ? v : [...fallback]
  }
  // An empty list is a legitimate choice for lists whose default is empty.
  const extra = (key) => {
    const v = asList(o[key])
    if (v === null) { problems.push(key + ' must be a list; ignored.'); return [] }
    return v
  }
  const s = {
    autoOpen: asBool(o.auto_open, true, problems, 'auto_open'),
    autoOpenAt: 2,
    enforce: asBool(o.enforce_front_door, true, problems, 'enforce_front_door'),
    blockDirectTurns: asBool(o.block_direct_turns, true, problems, 'block_direct_turns'),
    blockQuestions: asBool(o.block_specialist_questions, true, problems, 'block_specialist_questions'),
    sendWords: list('send_words', SEND_WORDS).map((w) => w.toLowerCase()),
    sendTools: list('send_tools', SEND_TOOLS),
    sendAllow: extra('send_allow'),
    bashDeny: list('bash_deny', BASH_DENY),
    protectedPaths: extra('protected_paths'),
    peerMessages: 'orchestrator_only',
    orchestratorNames: list('orchestrator_names', ORCHESTRATOR_NAMES).map((n) => n.toLowerCase()),
    routedPrefixes: extra('routed_prefixes'),
    problems,
  }
  if (o.auto_open_at !== undefined && o.auto_open_at !== null && o.auto_open_at !== '') {
    const n = Number(o.auto_open_at)
    if (Number.isInteger(n) && n >= 2 && n <= 50) s.autoOpenAt = n
    else problems.push('auto_open_at must be a whole number from 2 to 50; using 2.')
  }
  if (o.peer_messages !== undefined && o.peer_messages !== null && o.peer_messages !== '') {
    if (o.peer_messages === 'allow' || o.peer_messages === 'orchestrator_only') s.peerMessages = o.peer_messages
    else problems.push('peer_messages must be allow or orchestrator_only; using orchestrator_only.')
  }
  return s
}
