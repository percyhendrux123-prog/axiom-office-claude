// Drawing the Office pane. Pure: the elements (Box, Text) are passed in, so nothing here touches
// Claude Code. Only Box and Text are used, which every surface draws (terminal, Desktop, VS Code).
// Palette from the Axiom design contract: stone text, dim for secondary lines, brass for one small
// mark (the owner is wanted). State is always a word as well as a mark, never colour alone.

export const BRASS = '#8C7350'
export const RULE = '#2C2D31'
export const DIM = '#96928A'

export const MARK = { working: '\u25cf', waiting: '\u25cb', done: '\u00b7', failed: '\u00d7' }

export function elapsed(ms) {
  const total = Math.max(0, Math.floor(ms / 1000))
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  const two = (n) => String(n).padStart(2, '0')
  return h ? h + ':' + two(m) + ':' + two(s) : m + ':' + two(s)
}

export function tokens(n) {
  if (n >= 1_000_000) return (n / 1_000_000).toFixed(n >= 10_000_000 ? 0 : 1).replace(/\.0$/, '') + 'M'
  if (n >= 1000) return Math.round(n / 1000) + 'k'
  return String(Math.max(0, Math.round(n)))
}

export function bar(pct, cells = 10) {
  const full = Math.min(cells, Math.max(0, Math.round((pct / 100) * cells)))
  return '\u2588'.repeat(full) + '\u2591'.repeat(cells - full)
}

export function clip(text, n) {
  const t = String(text ?? '')
  if (n <= 0) return ''
  return t.length <= n ? t : t.slice(0, Math.max(0, n - 1)) + '\u2026'
}

export function ctxText(ctx, width = 44) {
  if (!ctx || !ctx.window) return ''
  const pct = Math.min(100, Math.round((ctx.tokens / ctx.window) * 100))
  // Counts only where there is room for them.
  return bar(pct, width < 38 ? 8 : 10) + ' ' + pct + '%' + (width < 38 ? '' : ' ' + tokens(ctx.tokens) + '/' + tokens(ctx.window))
}

const counts = (snap, w) => snap.rows.length + (snap.rows.length === 1 ? ' agent' : ' agents') + (w < 38 ? '' : ' \u00b7 ' + snap.working + ' working')

const STATE_WORD = (r) => (r.stateNote && r.state === 'waiting' ? r.stateNote : r.state)

const RIGHT = 18 // state (8), gap, time (7), gap, owner mark (1)

/** The inner width a pane body can use: the pane's body columns less its own padding. */
export const innerWidth = (columns) => Math.max(26, Math.min(78, (columns || 44) - 3))

/** One agent's header row as three fixed-width pieces, so the row never wraps. */
export function rowParts(r, w) {
  const state = STATE_WORD(r)
  const nameW = Math.max(4, w - RIGHT - 1 - 2)
  return {
    mark: MARK[r.state] + ' ',
    name: clip(r.name, nameW).padEnd(nameW) + ' ',
    right: state.padEnd(8) + ' ' + elapsed(r.elapsedMs).padStart(7) + ' ',
    owner: r.owner ? '\u25c6' : ' ',
  }
}

const detail = (r) => [r.role === 'specialist' ? r.type : '', r.task].filter(Boolean).join(' \u00b7 ')

/** The same content as plain lines: the pane's fallback, /office status, and the tests' view of it. */
export function lines(snap, columns = 47) {
  const w = innerWidth(columns)
  const out = []
  out.push('AXIOM OFFICE  ' + counts(snap, w))
  out.push('\u2500'.repeat(w))
  for (const r of snap.rows) {
    const p = rowParts(r, w)
    out.push(p.mark + p.name + p.right + p.owner)
    const d = detail(r)
    if (d) out.push('  ' + clip(d, w - 2))
    const c = ctxText(r.ctx, w)
    if (c) out.push('  ctx ' + c)
    out.push('')
  }
  if (snap.waitingOnOwner.length) {
    out.push(clip('\u25c6 waiting on you: ' + snap.waitingOnOwner.map((x) => x.who + ' (' + x.tool + ')').join(', '), w))
  }
  if (snap.heldTotal) out.push('front door held ' + snap.heldTotal + (snap.heldTotal === 1 ? ' call' : ' calls'))
  out.push(clip('display only \u00b7 talk to the orchestrator', w))
  return out
}

/** The tree for a Pane render site. `els` is { Box, Text } from $.ui.resolve(e). */
export function buildTree(els, snap, columns = 47) {
  // Props that are false or undefined are left out: some props accept only true.
  const clean = (props) => Object.fromEntries(Object.entries(props).filter(([, v]) => v !== false && v !== undefined))
  const Box = (props) => els.Box(clean(props))
  const Text = (props) => els.Text(clean(props))
  const w = innerWidth(columns)
  const kids = []
  let n = 0
  const key = () => 'o' + (n += 1)
  const text = (children, props = {}) => Text({ key: key(), children: [children], ...props })

  kids.push(Text({
    key: key(),
    children: [
      Text({ key: key(), children: ['AXIOM OFFICE'], weight: 'semibold' }),
      Text({ key: key(), children: ['  ' + counts(snap, w)], dimColor: true }),
    ],
  }))
  kids.push(text('\u2500'.repeat(w), { color: RULE }))

  for (const r of snap.rows) {
    const p = rowParts(r, w)
    const quiet = r.state === 'done'
    const head = [
      Text({ key: key(), children: [p.mark], weight: r.state === 'working' ? 'semibold' : 'regular', dimColor: quiet }),
      Text({ key: key(), children: [p.name], weight: r.role === 'orchestrator' ? 'semibold' : 'regular', dimColor: quiet }),
      Text({ key: key(), children: [p.right], weight: r.state === 'working' || r.state === 'failed' ? 'semibold' : 'regular', dimColor: r.state === 'waiting' || quiet }),
      r.owner ? Text({ key: key(), children: [p.owner], color: BRASS }) : Text({ key: key(), children: [p.owner] }),
    ]
    kids.push(Box({ key: key(), flexDirection: 'row', children: head }))
    const d = detail(r)
    if (d) kids.push(text('  ' + clip(d, w - 2), { dimColor: true }))
    const c = ctxText(r.ctx, w)
    if (c) kids.push(text('  ctx ' + c, { dimColor: true }))
    kids.push(text(' '))
  }

  if (snap.waitingOnOwner.length) {
    kids.push(Text({
      key: key(),
      children: [
        Text({ key: key(), children: ['\u25c6 '], color: BRASS }),
        Text({ key: key(), children: [clip('waiting on you: ' + snap.waitingOnOwner.map((x) => x.who + ' (' + x.tool + ')').join(', '), w - 2)], weight: 'semibold' }),
      ],
    }))
  }
  if (snap.heldTotal) kids.push(text('front door held ' + snap.heldTotal + (snap.heldTotal === 1 ? ' call' : ' calls'), { dimColor: true }))
  kids.push(text(clip('display only \u00b7 talk to the orchestrator', w), { dimColor: true }))
  return Box({ key: 'axiom-office', flexDirection: 'column', paddingX: 1, children: kids })
}
