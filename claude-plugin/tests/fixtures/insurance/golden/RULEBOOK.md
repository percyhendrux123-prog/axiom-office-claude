# Rulebook: Northfield Insurance Agency

Dated 2026-11-23. Written from the owner's answers to the Axiom Office discovery interview. Each rule names the answer it comes from and where it is enforced. Rules marked Office standard come with the Office and were not chosen in the interview.

Business: An independent insurance office selling and servicing home, auto and small-business policies. Team size: 30. Time zone: America/Chicago.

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

Specialists cannot send, post, publish or message anyone outside the session (channels you named: email, sms). They write drafts and hand them to the orchestrator.

Source: Q3 - channels you named: "email"; "sms".

Strength: Blocked by code

Enforced by: `config/axiom-office.json#send_words`, `config/axiom-office.json#send_tools`, `config/axiom-office.json#bash_deny`, `.claude/agents/*.md#R02`, `CLAUDE-orchestrator.md#R02`

### R03 Contact only these people, and only with recorded consent

Outside messages go only to: policyholders who agreed to email or text updates. A message to anyone without consent recorded for that channel is refused.

Source: Q3 - who may be contacted: "policyholders who agreed to email or text updates".

Strength: Blocked by code

Enforced by: `config/gatekeeper/policy.json#/settings/require_consent`, `.claude/agents/*.md#R03`, `CLAUDE-orchestrator.md#R03`

### R04 Never contact these people

Never contact: anyone who asked us to stop; people in a dispute with the agency. If one appears in a task, stop and ask.

Source: Q3 - who must never be contacted: "anyone who asked us to stop"; "people in a dispute with the agency".

Strength: Instruction only

Enforced by: `.claude/agents/*.md#R04`, `CLAUDE-orchestrator.md#R04`

### R05 Do not message the same person too often

At most one message to the same person every 24 hours; a closer one is held for you.

Source: Q3 - the gap you chose: 24 hours.

Strength: Held for your yes

Enforced by: `config/gatekeeper/policy.json#/settings/min_gap_seconds`, `.claude/agents/*.md#R05`, `CLAUDE-orchestrator.md#R05`

### R06 Quiet hours

No outside messages from 20:00 to 08:00 in the recipient's local time. A recipient with no time zone on record is held for you.

Source: Q4 - your quiet hours: 20:00 to 08:00.

Strength: Blocked by code

Enforced by: `config/gatekeeper/policy.json#/settings/start`, `config/gatekeeper/policy.json#/settings/end`, `.claude/agents/*.md#R06`, `CLAUDE-orchestrator.md#R06`

### R07 Time zone for reports and records

Times in reports and requests to you are in America/Chicago. Consent records use America/Chicago unless the contact is in another zone.

Source: Q4 - your time zone: America/Chicago.

Strength: Instruction only

Enforced by: `.claude/agents/*.md#R07`, `CLAUDE-orchestrator.md#R07`

### R08 Outside messages use approved wording only

An outside message must match one of the 2 approved wordings exactly (see Approved wording below). Any other message is held for your yes.

Source: Q5 - approved wording: "Hi ${first_name}, your policy renews on ${renewal_date}. Reply here or call the office to review it."; "Hi ${first_name}, we received your document. Nothing more is needed from you.".

Strength: Held for your yes

Enforced by: `config/gatekeeper/policy.json#/settings/templates`, `.claude/agents/*.md#R08`, `CLAUDE-orchestrator.md#R08`

### R09 Things never to say

Never say or imply: that coverage is guaranteed; that a claim will be approved.

Source: Q5 - things never to say: "that coverage is guaranteed"; "that a claim will be approved".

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

These also wait for your yes: changing a policyholder's contact details; sharing a document outside the office.

Source: Q6 - other things you named: "changing a policyholder's contact details"; "sharing a document outside the office".

Strength: Instruction only

Enforced by: `.claude/agents/*.md#R14`, `CLAUDE-orchestrator.md#R14`

### R15 Sensitive folders and files are the orchestrator's alone

Only the orchestrator may read, write or run commands on: ~/agency/policyholders/**; ~/agency/finance. A specialist that tries is refused and gets a brief from the orchestrator instead.

Source: Q7 - folders and files you named: "~/agency/policyholders/**"; "~/agency/finance".

Strength: Blocked by code

Enforced by: `config/axiom-office.json#protected_paths`, `.claude/agents/*.md#R15`, `CLAUDE-orchestrator.md#R15`

### R16 Edits stay in the work folder

Agents at L1 or L2 may edit files without an extra prompt only inside /home/demo/agency/work. Edits anywhere else ask you.

Source: Q7 - the work folder you named: ~/agency/work.

Strength: Held for your yes

Enforced by: `config/axiom-standing.json#workspace`, `.claude/agents/*.md#R16`, `CLAUDE-orchestrator.md#R16`

### R17 Specialist policy-desk (clientdesk)

policy-desk exists because: Most of the work is answering and preparing messages to policyholders, and it must only draft them. It may use only: Read, Grep, Glob, Write. Its jobs: Answer policyholder questions; Prepare renewal reminders.

Source: Q8 - you chose policy-desk for: Most of the work is answering and preparing messages to policyholders, and it must only draft them.

Strength: Blocked by code

Enforced by: `.claude/agents/policy-desk.md#tools`, `.claude/agents/policy-desk.md#name`

### R18 Specialist paperwork-checker (custom)

paperwork-checker exists because: Checking files for errors is read-only work that needs no edit rights. It may use only: Read, Grep, Glob. Its jobs: Check new policy paperwork.

Source: Q8 - you chose paperwork-checker for: Checking files for errors is read-only work that needs no edit rights.

Strength: Blocked by code

Enforced by: `.claude/agents/paperwork-checker.md#tools`, `.claude/agents/paperwork-checker.md#name`

### R19 Specialist renewal-research (research)

renewal-research exists because: Looking up renewal dates and carrier notices needs reading, not writing. It may use only: Read, Grep, Glob, WebSearch, WebFetch. Its jobs: Prepare renewal reminders.

Source: Q8 - you chose renewal-research for: Looking up renewal dates and carrier notices needs reading, not writing.

Strength: Blocked by code

Enforced by: `.claude/agents/renewal-research.md#tools`, `.claude/agents/renewal-research.md#name`

### R20 policy-desk starts at L1

policy-desk starts at L1: look and prepare: also edit files inside the work folder. Checks it passes can lift it to L1 at most; only you can set L2 or L3 at the prompt.

Source: Q9 - starting trust you chose for policy-desk: L1.

Strength: Held for your yes

Enforced by: `config/axiom-standing.json#seed:policy-desk`, `config/axiom-standing.json#max_auto_level`

### R21 paperwork-checker starts at L0

paperwork-checker starts at L0: look only: read and search, no edits. Checks it passes can lift it to L1 at most; only you can set L2 or L3 at the prompt.

Source: Q9 - starting trust you chose for paperwork-checker: L0.

Strength: Held for your yes

Enforced by: `config/axiom-standing.json#seed:paperwork-checker`, `config/axiom-standing.json#max_auto_level`

### R22 renewal-research starts at L0

renewal-research starts at L0: look only: read and search, no edits. Checks it passes can lift it to L1 at most; only you can set L2 or L3 at the prompt.

Source: Q9 - starting trust you chose for renewal-research: L0.

Strength: Held for your yes

Enforced by: `config/axiom-standing.json#seed:renewal-research`, `config/axiom-standing.json#max_auto_level`

### R23 The orchestrator starts at L1

The orchestrator starts at L1: look and prepare: also edit files inside the work folder.

Source: Q9 - starting trust you chose for the orchestrator: L1.

Strength: Held for your yes

Enforced by: `config/axiom-standing.json#seed:main`

### R24 Never ask for secrets

No agent asks for, accepts, stores or repeats a password, card number or API key. If one is offered, the agent says not to share it and goes on without it.

Source: Office standard (not from your answers; it comes with the Office).

Strength: Instruction only

Enforced by: `.claude/agents/*.md#R24`, `CLAUDE-orchestrator.md#R24`

## Roster

| Specialist | Role | Starts at | Tools | Why |
| - | - | - | - | - |
| policy-desk | clientdesk | L1 | Read, Grep, Glob, Write | Most of the work is answering and preparing messages to policyholders, and it must only draft them. |
| paperwork-checker | custom | L0 | Read, Grep, Glob | Checking files for errors is read-only work that needs no edit rights. |
| renewal-research | research | L0 | Read, Grep, Glob, WebSearch, WebFetch | Looking up renewal dates and carrier notices needs reading, not writing. |

Jobs you named:

1. Answer policyholder questions: Email and text questions about coverage, documents and billing dates, about 40 a day. (specialists: policy-desk)
2. Prepare renewal reminders: Each month, list policies renewing in 60 days and draft the reminder for each. (specialists: policy-desk, renewal-research)
3. Check new policy paperwork: Look for missing signatures, wrong dates or mismatched names before a file is closed. (specialists: paperwork-checker)

## Approved wording

1. Hi ${first_name}, your policy renews on ${renewal_date}. Reply here or call the office to review it.
2. Hi ${first_name}, we received your document. Nothing more is needed from you.

A `${name}` in a wording is filled from your own contact records, never from what an agent types.

## Left open

- The orchestrator starts at L1. Handing work to a helper counts as acting (L2), so each hand-off asks you first, and a run with nobody to ask refuses it. Raise the orchestrator to L2 to hand work off without a prompt.

## Limits

- The shell check is a reader, not a sandbox. A specialist with Bash could still send from inside a script it writes. For a hard guarantee, take Bash away from that specialist.
- Gatekeeper sees the tools it recognises. A messaging tool with an unusual name may need adding to `send_tools` in `config/gatekeeper/policy.json`.
- Gatekeeper uses each recipient's time zone from your consent records. Record it when you record consent.
