# Rulebook: Ironline Fitness Clubs

Dated 2026-11-23. Written from the owner's answers to the Axiom Office discovery interview. Each rule names the answer it comes from and where it is enforced. Rules marked Office standard come with the Office and were not chosen in the interview.

Business: A chain of six gyms with a members app, class timetables and a monthly promotion. Team size: 85. Time zone: America/New_York.

## How strong each rule is

- Blocked by code: the call is refused before it runs.
- Held for your yes: you are asked first. Where nobody can be asked (a headless run), the call is refused.
- Instruction only: written into the agents' instructions. An agent can still get it wrong; nothing in code stops it.
- Exception you chose: a tool you opened up on purpose.

Blocks on specialists apply to specialists only. The orchestrator's own actions go through Claude Code's normal permission prompt.

## Rules

### R01 One front door

You talk only to the orchestrator. Specialists never message you or each other; they hand work back to the orchestrator, which reports to you.

Source: Office standard (not from your answers; it comes with the Office).

Strength: Blocked by code

Enforced by: `config/axiom-office.json#enforce_front_door`, `config/axiom-office.json#block_direct_turns`, `config/axiom-office.json#block_specialist_questions`, `config/axiom-office.json#peer_messages`, `config/axiom-office.json#orchestrator_names`, `.claude/agents/*.md#R01`, `CLAUDE-orchestrator.md#R01`

### R02 Only the orchestrator sends outside

Specialists cannot send, post, publish or message anyone outside the session (channels you named: sms, email, instagram). They write drafts and hand them to the orchestrator.

Source: Q3 - channels you named: "sms"; "email"; "instagram".

Strength: Blocked by code

Enforced by: `config/axiom-office.json#send_words`, `config/axiom-office.json#send_tools`, `config/axiom-office.json#bash_deny`, `.claude/agents/*.md#R02`, `CLAUDE-orchestrator.md#R02`

### R03 Contact only these people, and only with recorded consent

Outside messages go only to: current members who opted in to club news. A message to anyone without consent recorded for that channel is refused.

Source: Q3 - who may be contacted: "current members who opted in to club news".

Strength: Blocked by code

Enforced by: `config/gatekeeper/policy.json#/settings/require_consent`, `.claude/agents/*.md#R03`, `CLAUDE-orchestrator.md#R03`

### R04 Never contact these people

Never contact: members under 16 (their parent only); former members. If one appears in a task, stop and ask.

Source: Q3 - who must never be contacted: "members under 16 (their parent only)"; "former members".

Strength: Instruction only

Enforced by: `.claude/agents/*.md#R04`, `CLAUDE-orchestrator.md#R04`

### R05 Do not message the same person too often

At most one message to the same person every 12 hours; a closer one is held for you.

Source: Q3 - the gap you chose: 12 hours.

Strength: Held for your yes

Enforced by: `config/gatekeeper/policy.json#/settings/min_gap_seconds`, `.claude/agents/*.md#R05`, `CLAUDE-orchestrator.md#R05`

### R06 Quiet hours

No outside messages from 21:00 to 09:00 in the recipient's local time. A recipient with no time zone on record is held for you.

Source: Q4 - your quiet hours: 21:00 to 09:00.

Strength: Blocked by code

Enforced by: `config/gatekeeper/policy.json#/settings/start`, `config/gatekeeper/policy.json#/settings/end`, `.claude/agents/*.md#R06`, `CLAUDE-orchestrator.md#R06`

### R07 Time zone for reports and records

Times in reports and requests to you are in America/New_York. Consent records use America/New_York unless the contact is in another zone.

Source: Q4 - your time zone: America/New_York.

Strength: Instruction only

Enforced by: `.claude/agents/*.md#R07`, `CLAUDE-orchestrator.md#R07`

### R08 Outside messages use approved wording only

An outside message must match one of the 2 approved wordings exactly (see Approved wording below). Any other message is held for your yes.

Source: Q5 - approved wording: "Hi ${first_name}, this week at ${club}: ${offer}. Reply STOP to opt out."; "Hi ${first_name}, your class booking at ${club} is confirmed.".

Strength: Held for your yes

Enforced by: `config/gatekeeper/policy.json#/settings/templates`, `.claude/agents/*.md#R08`, `CLAUDE-orchestrator.md#R08`

### R09 Things never to say

Never say or imply: any health or weight-loss result; that a competitor is worse.

Source: Q5 - things never to say: "any health or weight-loss result"; "that a competitor is worse".

Strength: Instruction only

Enforced by: `.claude/agents/*.md#R09`, `CLAUDE-orchestrator.md#R09`

### R10 Money needs your yes

Any payment, purchase, refund, billing change or other movement of money waits for your yes.

Source: Q6 - money needs your yes.

Strength: Held for your yes

Enforced by: `config/axiom-standing.json#levels`, `.claude/agents/*.md#R10`, `CLAUDE-orchestrator.md#R10`

### R11 Prices need your yes

No new price, discount or quote is stated to anyone until you approve it.

Source: Q6 - prices need your yes.

Strength: Held for your yes

Enforced by: `config/gatekeeper/policy.json#/settings/templates`, `.claude/agents/*.md#R11`, `CLAUDE-orchestrator.md#R11`

### R12 Promises need your yes

No promise, guarantee or commitment is made to anyone until you approve it.

Source: Q6 - promises need your yes.

Strength: Held for your yes

Enforced by: `config/gatekeeper/policy.json#/settings/templates`, `.claude/agents/*.md#R12`, `CLAUDE-orchestrator.md#R12`

### R13 Deleting needs your yes

Deleting or moving files, records or client data waits for your yes.

Source: Q6 - deletes need your yes.

Strength: Held for your yes

Enforced by: `config/axiom-standing.json#levels`, `.claude/agents/*.md#R13`, `CLAUDE-orchestrator.md#R13`

### R14 Other things that need your yes

These also wait for your yes: freezing or cancelling a membership.

Source: Q6 - other things you named: "freezing or cancelling a membership".

Strength: Instruction only

Enforced by: `.claude/agents/*.md#R14`, `CLAUDE-orchestrator.md#R14`

### R15 Sensitive folders and files are the orchestrator's alone

Only the orchestrator may read, write or run commands on: ~/gym/members/**; ~/gym/payroll/**; ~/gym/billing. A specialist that tries is refused and gets a brief from the orchestrator instead.

Source: Q7 - folders and files you named: "~/gym/members/**"; "~/gym/payroll/**"; "~/gym/billing".

Strength: Blocked by code

Enforced by: `config/axiom-office.json#protected_paths`, `.claude/agents/*.md#R15`, `CLAUDE-orchestrator.md#R15`

### R16 Edits stay in the work folder

Agents at L1 or L2 may edit files without an extra prompt only inside /srv/gym/work. Edits anywhere else ask you.

Source: Q7 - the work folder you named: /srv/gym/work.

Strength: Held for your yes

Enforced by: `config/axiom-standing.json#workspace`, `.claude/agents/*.md#R16`, `CLAUDE-orchestrator.md#R16`

### R17 Specialist member-desk (clientdesk)

member-desk exists because: Member questions are the biggest daily volume and must only be drafted. It may use only: Read, Grep, Glob, Write. Its jobs: Answer member questions.

Source: Q8 - you chose member-desk for: Member questions are the biggest daily volume and must only be drafted.

Strength: Blocked by code

Enforced by: `.claude/agents/member-desk.md#tools`, `.claude/agents/member-desk.md#name`

### R18 Specialist promo-writer (marketing)

promo-writer exists because: Weekly promotions are drafting work from approved offers. It may use only: Read, Grep, Glob, Write, WebSearch, WebFetch. Its jobs: Draft weekly promotions.

Source: Q8 - you chose promo-writer for: Weekly promotions are drafting work from approved offers.

Strength: Blocked by code

Enforced by: `.claude/agents/promo-writer.md#tools`, `.claude/agents/promo-writer.md#name`

### R19 Specialist promo-checker (adversary)

promo-checker exists because: Offers have gone out with wrong dates before; something should try to break them first. It may use only: Read, Grep, Glob, Bash. Its jobs: Draft weekly promotions.

Source: Q8 - you chose promo-checker for: Offers have gone out with wrong dates before; something should try to break them first.

Strength: Blocked by code

Enforced by: `.claude/agents/promo-checker.md#tools`, `.claude/agents/promo-checker.md#name`

### R20 Specialist timetable-builder (builder)

timetable-builder exists because: Updating the timetable page is small, repeatable website work. It may use only: Read, Grep, Glob, Edit, Write, Bash. Its jobs: Keep the timetable page current.

Source: Q8 - you chose timetable-builder for: Updating the timetable page is small, repeatable website work.

Strength: Blocked by code

Enforced by: `.claude/agents/timetable-builder.md#tools`, `.claude/agents/timetable-builder.md#name`

### R21 member-desk starts at L1

member-desk starts at L1: look and prepare: also edit files inside the work folder. Checks it passes can lift it to L1 at most; only you can set L2 or L3 at the prompt.

Source: Q9 - starting trust you chose for member-desk: L1.

Strength: Held for your yes

Enforced by: `config/axiom-standing.json#seed:member-desk`, `config/axiom-standing.json#max_auto_level`

### R22 promo-writer starts at L1

promo-writer starts at L1: look and prepare: also edit files inside the work folder. Checks it passes can lift it to L1 at most; only you can set L2 or L3 at the prompt.

Source: Q9 - starting trust you chose for promo-writer: L1.

Strength: Held for your yes

Enforced by: `config/axiom-standing.json#seed:promo-writer`, `config/axiom-standing.json#max_auto_level`

### R23 promo-checker starts at L0

promo-checker starts at L0: look only: read and search, no edits. Checks it passes can lift it to L1 at most; only you can set L2 or L3 at the prompt.

Source: Q9 - starting trust you chose for promo-checker: L0.

Strength: Held for your yes

Enforced by: `config/axiom-standing.json#seed:promo-checker`, `config/axiom-standing.json#max_auto_level`

### R24 timetable-builder starts at L2

timetable-builder starts at L2: act: also run commands and use tools, each still under its own permission prompt. Checks it passes can lift it to L1 at most; only you can set L2 or L3 at the prompt.

Source: Q9 - starting trust you chose for timetable-builder: L2.

Strength: Held for your yes

Enforced by: `config/axiom-standing.json#seed:timetable-builder`, `config/axiom-standing.json#max_auto_level`

### R25 The orchestrator starts at L1

The orchestrator starts at L1: look and prepare: also edit files inside the work folder.

Source: Q9 - starting trust you chose for the orchestrator: L1.

Strength: Held for your yes

Enforced by: `config/axiom-standing.json#seed:main`

### R26 Never ask for secrets

No agent asks for, accepts, stores or repeats a password, card number or API key. If one is offered, the agent says not to share it and goes on without it.

Source: Office standard (not from your answers; it comes with the Office).

Strength: Instruction only

Enforced by: `.claude/agents/*.md#R26`, `CLAUDE-orchestrator.md#R26`

## Roster

| Specialist | Role | Starts at | Tools | Why |
| - | - | - | - | - |
| member-desk | clientdesk | L1 | Read, Grep, Glob, Write | Member questions are the biggest daily volume and must only be drafted. |
| promo-writer | marketing | L1 | Read, Grep, Glob, Write, WebSearch, WebFetch | Weekly promotions are drafting work from approved offers. |
| promo-checker | adversary | L0 | Read, Grep, Glob, Bash | Offers have gone out with wrong dates before; something should try to break them first. |
| timetable-builder | builder | L2 | Read, Grep, Glob, Edit, Write, Bash | Updating the timetable page is small, repeatable website work. |

Jobs you named:

1. Answer member questions: Freezes, class bookings and opening hours, by text and email, about 120 a day. (specialists: member-desk)
2. Draft weekly promotions: One email and one social post per club each week, built from the approved offers. (specialists: promo-writer, promo-checker)
3. Keep the timetable page current: Update class times and trainer names on the website when a club sends a change. (specialists: timetable-builder)

## Approved wording

1. Hi ${first_name}, this week at ${club}: ${offer}. Reply STOP to opt out.
2. Hi ${first_name}, your class booking at ${club} is confirmed.

A `${name}` in a wording is filled from your own contact records, never from what an agent types.

## Left open

- The orchestrator starts at L1. Handing work to a helper counts as acting (L2), so each hand-off asks you first, and a run with nobody to ask refuses it. Raise the orchestrator to L2 to hand work off without a prompt.
- promo-checker has Bash but starts below L2, so shell commands will ask you each time.

## Limits

- The shell check is a reader, not a sandbox. A specialist with Bash could still send from inside a script it writes. For a hard guarantee, take Bash away from that specialist.
- Gatekeeper sees the tools it recognises. A messaging tool with an unusual name may need adding to `send_tools` in `config/gatekeeper/policy.json`.
- Gatekeeper uses each recipient's time zone from your consent records. Record it when you record consent.
