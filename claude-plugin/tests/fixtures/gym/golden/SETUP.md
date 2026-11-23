# Setup: Ironline Fitness Clubs

Dated 2026-11-23. These steps apply the rulebook in `RULEBOOK.md`. Nothing here has been run. The discovery
skill does not install anything or change any Claude Code setting; you run each command yourself, so you can
read it first. Run them from inside this folder.

You need Claude Code 2.1.287 or later (plugins with mods) and `python3` on your PATH.

## 1. Install the Office

```sh
claude plugin marketplace add percyhendrux123-prog/axiom-office-claude --scope user
claude plugin install axiom-office@deploy-axiom-office --scope user \
  --config auto_open=true \
  --config auto_open_at=2 \
  --config enforce_front_door=true \
  --config block_direct_turns=true \
  --config block_specialist_questions=true \
  --config 'send_words=send;post;publish;message;email;sms;instagram' \
  --config 'send_tools=PushNotification;SendUserFile;SendFeedback;Artifact;ShareOnboardingGuide;RemoteTrigger' \
  --config 'bash_deny=imsg;hermes send;curl:post;wget:post;osascript;sendmail;mail' \
  --config peer_messages=orchestrator_only \
  --config 'orchestrator_names=team-lead;main;lead' \
  --config 'protected_paths=~/gym/members/**;~/gym/payroll/**;~/gym/billing'
```

The Office repository name above is a placeholder until the repo is published; replace it with a local path if you have one.

## 2. Install the rule plugins

Gatekeeper (checks every outside message against your rules):

```sh
claude plugin marketplace add percyhendrux123-prog/hermes-gatekeeper --scope user
claude plugin install axiom-gatekeeper@deploy-axiom-gatekeeper --scope user
```

Standing (starting trust per agent, and proof before a task counts as done):

```sh
claude plugin marketplace add percyhendrux123-prog/hermes-standing --scope user
claude plugin install axiom-standing@deploy-axiom-standing --scope user \
  --config default_level=L0 \
  --config max_auto_level=L1 \
  --config promote_after=10 \
  --config 'seed=main=L1;member-desk=L1;promo-writer=L1;promo-checker=L0;timetable-builder=L2' \
  --config require_proof_on_complete=true \
  --config 'levels=L0=read;L1=read,local_write;L2=read,local_write,shell,send,spin,unknown' \
  --config transcript_line=true \
  --config workspace=/srv/gym/work
```

Tripwire (one private line each time something is refused) and Run Receipts (one private receipt per session):

```sh
claude plugin marketplace add percyhendrux123-prog/hermes-tripwire --scope user
claude plugin install axiom-tripwire@deploy-axiom-tripwire --scope user
claude plugin marketplace add percyhendrux123-prog/hermes-run-receipts --scope user
claude plugin install axiom-run-receipts@deploy-axiom-run-receipts --scope user
```

## 3. Put the Gatekeeper policy in place

```sh
GK="${CLAUDE_CONFIG_DIR:-$HOME/.claude}/gatekeeper"
mkdir -p "$GK" && chmod 700 "$GK"
cp config/gatekeeper/policy.json "$GK/policy.json"
python3 "$(find "${CLAUDE_CONFIG_DIR:-$HOME/.claude}/plugins" -name gatekeeper_admin.py | head -1)" check-policy
```

`check-policy` should say the policy is valid. A policy it cannot read blocks recognised sends until fixed.

## 4. Add the specialists and the orchestrator rules to your project

Set `PROJECT` to the folder you will run Claude Code in.

```sh
PROJECT=/path/to/your/project
mkdir -p "$PROJECT/.claude/agents"
cp .claude/agents/*.md "$PROJECT/.claude/agents/"
cat CLAUDE-orchestrator.md >> "$PROJECT/CLAUDE.md"
```

## 5. Record who may be contacted

Gatekeeper refuses a message to anyone without consent recorded for that channel. You record it yourself, from
your own terminal, not through an agent. One line per person and channel (the values below are placeholders):

```sh
python3 "$(find "${CLAUDE_CONFIG_DIR:-$HOME/.claude}/plugins" -name gatekeeper_admin.py | head -1)" \
  consent <recipient> sms <where-consent-came-from> 2026-11-23 America/New_York
python3 "$(find "${CLAUDE_CONFIG_DIR:-$HOME/.claude}/plugins" -name gatekeeper_admin.py | head -1)" optout <recipient>
```

## 6. Check it loaded

Start `claude` in the project. `/plugin` shows the mods. `/office status` lists the agents. `/standing` shows each
agent's level; they should match the Roster in `RULEBOOK.md`. Ask the orchestrator to have one specialist try to
send something; the refusal is the proof.

## Undo

```sh
claude plugin uninstall axiom-office
claude plugin uninstall axiom-gatekeeper
claude plugin uninstall axiom-standing
claude plugin uninstall axiom-tripwire
claude plugin uninstall axiom-run-receipts
claude plugin marketplace remove deploy-axiom-office
claude plugin marketplace remove deploy-axiom-gatekeeper
claude plugin marketplace remove deploy-axiom-standing
claude plugin marketplace remove deploy-axiom-tripwire
claude plugin marketplace remove deploy-axiom-run-receipts
```

Remove the specialist files from `$PROJECT/.claude/agents/`, the added section from `$PROJECT/CLAUDE.md`, and
`"${CLAUDE_CONFIG_DIR:-$HOME/.claude}/gatekeeper/"` (that folder also holds opt-outs).
