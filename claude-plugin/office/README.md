# Axiom Office for Claude Code

A pane that shows every agent in a Claude Code session, and a front door that keeps the owner talking to one of them.

Claude Code can run a lead with subagents or agent-team teammates. They work in parallel, each in its own context, and by default you can type straight into any teammate and a teammate can send things out. Axiom Office adds two things, as one mod:

**A. The Office pane (display only).** A pane beside the transcript lists the orchestrator (your main session) and every subagent or teammate: name and type, state (working, waiting, done, failed), a current-task line, elapsed time, context use, and a brass mark when a permission prompt or question is waiting on you. It has no buttons and takes no actions.

**B. One front door (rules as code).**
1. You talk only to the orchestrator. A message typed into a teammate's or subagent's view is not delivered; the agent answers with `Axiom Office: talk to the orchestrator; it routes the work.`
2. Specialists are refused sends. A subagent or teammate is refused send-like tools, and shell lines that match the shell rules (`bash_deny`). The orchestrator is not, and its sends still go through Claude Code's normal permission prompt.
3. A data tier you list in config is for the orchestrator only. A specialist's read, write or shell command that names a protected path is refused.

The front door only ever refuses. It never returns `allow` and never widens a permission. The front-door checks fail closed for specialists. The pane fails open: if it breaks, Claude Code draws nothing in its place and carries on.

Status: 0.1.1, built against Claude Code 2.1.330. Not in Anthropic's directory (the directory refuses plugins with mods from organizations that are not verified), so it installs from GitHub.

## Install

```sh
claude plugin marketplace add percyhendrux123-prog/axiom-office-claude
claude plugin install axiom-office@deploy-axiom-office
```

To install from a local clone instead, use the clone's path in place of the GitHub name. Run `/reload-plugins` in an open session, or start a new one.

To try it for one session without installing: `claude --plugin-dir ./claude-plugin/office`.

Agent teams are an experimental Claude Code feature (`CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS=1`). The pane and the rules work for plain subagents too.

## Use

- The pane opens by itself when two or more agents are active (the orchestrator counts as one, so the orchestrator plus one working specialist is two).
- `/office` shows or hides the pane. `/office status` prints the same information as text, which is also what you get where nothing can draw (`claude -p`).
- A pane that a mod opens without being asked only appears in a terminal at least 144 columns wide (110 once you have opened it yourself). In a narrower one you get a short toast, `Axiom Office: 3 agents are active. Type /office to open the pane.`, and `/office` opens it at any width.
- If you close the pane, it does not reopen by itself this session.

## Settings

Set them in `/plugin` (Installed, then the plugin), or from a shell: `echo '{"protected_paths":"~/clients/**"}' | claude plugin configure axiom-office@deploy-axiom-office --values-stdin` (lists are entries separated by `;`). Every setting has a default.

| Setting | Default | What it does |
| :- | :- | :- |
| `auto_open` | true | Open the pane by itself. |
| `auto_open_at` | 2 | Active agents before it opens, counting the orchestrator. |
| `enforce_front_door` | true | Off drops every rule below and keeps the pane. |
| `block_direct_turns` | true | Hold messages you type straight to a specialist. |
| `block_specialist_questions` | true | Refuse `AskUserQuestion` from a specialist. |
| `send_words` | send, post, publish, message, email, sms, reply, dm, tweet | A specialist's MCP tool whose name has one of these words is refused. Whole words and plurals; `post` does not catch `postgres`. The server name is not judged. |
| `send_tools` | PushNotification, SendUserFile, SendFeedback, Artifact, ShareOnboardingGuide, RemoteTrigger, CronCreate, ScheduleWakeup | Built-in tools that push, upload or publish outside the session, or schedule work for later. `*` patterns allowed. |
| `send_allow` | none | Send-like tools specialists may use anyway, such as `mcp__crm__post_note`. Wins over the two lists above. |
| `bash_deny` | imsg; hermes send; curl:post; wget:post; mail; sendmail; mutt; msmtp | Shell rules (Bash, PowerShell and Monitor). A program (`imsg`), a program and subcommand (`hermes send`), or `program:post`, which refuses only a line that sends data (`-X POST`, `-d`, `--json`, `-F`, `-T`, `--post-data` and the like). Sees through `bash -c`, `sudo`, `env`, `xargs`, `$( )`, `if`/`for` blocks and `find -exec`. |
| `protected_paths` | none | The data tier: absolute paths, `~` paths, or `*` and `**` patterns. Matched case-insensitively, with `..` folded and symlinks followed. In shell lines, `cd` and wildcards that could reach a plainly named path count too. An entry that cannot be resolved refuses every specialist file and shell call, and so does a relative path when the specialist's working folder can't be read. Empty protects nothing. |
| `peer_messages` | orchestrator_only | Refuses a specialist's `SendMessage` unless it goes to the orchestrator. `allow` lets teammates message each other. |
| `orchestrator_names` | team-lead, main, lead | Names that mean the orchestrator for `orchestrator_only`. |

A bad value is reported in the transcript and replaced by the default, which enforces. An emptied list falls back to its default, so a blank box cannot open the door.

## Discovery: write the rulebook and the configuration

`/axiom-office:discovery [folder]` interviews the owner in plain language, one question at a time, and writes a dated rulebook plus the exact configuration for the Office and its rule plugins. It does not install anything and does not change any Claude Code setting. The owner reads `SETUP.md` and runs each command, so the whole change can be reviewed first.

The nine questions, in order: the business and team size; the three recurring jobs to put agents on; who agents may contact and on which channels (and who never, and how often); quiet hours and time zone; approved wording and things never to say; what needs the owner's yes (money, prices, promises, deletes); which folders and files only the orchestrator may touch, and the one work folder; which specialists the jobs need, with a one-line reason each; the trust level each specialist starts at. It never asks for a password, card number or API key. If one is offered it says not to share it, and the renderer refuses an answers file that contains something shaped like one.

It writes into the folder you name (default `./axiom-office-setup/`):

| File | What it is |
| :- | :- |
| `RULEBOOK.md` | Every rule, dated, with the answer it came from, how strong it is (blocked by code, held for your yes, or instruction only), and the config entries that enforce it. A "Left open" section lists what the interview did not settle. |
| `SETUP.md` | The `claude plugin marketplace add` and `install --config` commands for the Office, Gatekeeper, Standing, Tripwire and Run Receipts, the Gatekeeper policy step, and the undo. |
| `config/axiom-office.json` | The Office settings, in the format `claude plugin configure --values-stdin` takes (one string per setting, lists separated by `;`). |
| `config/axiom-standing.json` | Standing's settings: the starting level of the orchestrator and of each specialist (`seed`), the level map, the work folder. |
| `config/gatekeeper/policy.json` | Gatekeeper's policy: permitted hours, approved wording, minimum gap, consent required. |
| `.claude/agents/<name>.md` | One Claude Code subagent per chosen specialist, with a narrow `tools` list and a prompt that states the front-door rules. |
| `CLAUDE-orchestrator.md` | The same rules for the orchestrator, to add to the project's `CLAUDE.md`. |
| `answers.json` | The answers the files were made from. |

The skill writes `answers.json` and runs `scripts/render_setup.py`, which turns it into the other files. The script is pure: standard library only, no network, no subprocess, and it writes only inside the folder it is given. It can be run by hand: `python3 claude-plugin/office/scripts/render_setup.py answers.json --out ./axiom-office-setup`. `--check <folder>` re-verifies that every rule in `RULEBOOK.md` has a source answer and points at a config entry or agent file that exists. The renderer runs that check itself and fails if it does not hold.

Specialist roles are codereview, builder, clientdesk, adversary, marketing, research and custom. Each role has a fixed tool list (see `skills/discovery/answers-format.md`); clientdesk and marketing can draft but have no shell, and codereview and research are read-only. Trust levels start at L0, L1 or L2 and never L3; L3 is the owner's alone, set at the prompt.

Things to know before relying on it:

- Rules marked "Instruction only" are in the agents' prompts and nothing in code stops an agent from getting them wrong. The rulebook says which rules these are. Examples: never contact a particular kind of person, the never-say list, prices and promises (Gatekeeper holds off-wording messages, but nothing detects a price in free text).
- An orchestrator that starts below L2 asks before each hand-off to a specialist, because Standing counts starting a helper as acting. The rulebook flags it. A run with nobody to ask refuses the hand-off.
- A specialist's prompt names the protected paths so it knows what to stay away from. The paths are not secrets, but the contents never go in a prompt.
- Gatekeeper uses each recipient's own time zone from the consent records. The renderer cannot know it; `SETUP.md` shows how to record it.
- The renderer was checked against the two sibling plugins' README formats and a live install of them; it does not import their code. If those plugins change a format, the golden tests here will not notice.

## How it works

Claude Code's mods API gives it what it needs, and the names below are the ones in the docs.

- Pane: `$.agent.list()` (status, label, `tokenCount`, `contextWindowSize`, `startTime` for each agent), `$.session.usage()` (the orchestrator's context), `$.ui.open` / `ui.render` on the `Pane` site, drawn with `Box` and `Text` only.
- Waiting on you: a `tool.check` whose decision is `ask`, until the surrounding `tool.call` returns; and `AskUserQuestion`.
- Rule 2 and 3: `tool.call` (the refusal carries a note the model can act on) and `tool.check` (the same decision again, deny only). A call is a specialist's when it carries an `agentId`.
- Rule 1: `session.append` replaces the text of a row the owner typed into a specialist's conversation before it is stored, and `turn.step` answers that agent's next turn with the note instead of calling the model. The row is told apart from the lead's hand-off by its text: team messages arrive wrapped as `<teammate-message ...>`, and prompts and `SendMessage` bodies that the team's own tools carried are recognised by fingerprint.

## Privacy

Everything the pane knows is held in memory for the session and is gone when it ends. Nothing is written to disk, sent over the network, or logged. (The discovery skill is separate: it writes files, but only into the folder the owner names, and only when the owner runs it.) No tool arguments, prompts or message text are kept: the pane holds agent names, states, counts and times; recognising the team's own messages uses a short fingerprint, not the text. The transcript line for a refusal names the tool and the kind of refusal, never the arguments. A refusal sent back to the model does not repeat what the call carried. The mod has no network, file-write, process or MCP calls (the tests check this). The discovery script has no network or process calls either, and writes only inside its output folder (also tested).

## Known limits

Stated from the tests and from the live checks, not from the docs alone.

- **Split-pane teammates are not covered.** In tmux or iTerm2 split-pane mode a teammate is its own Claude Code process. This mod loads there too, but nothing in that process says "I am a specialist", so the front door does not apply and the pane lists such a teammate without its context or request details. Not run live. Use in-process teammates (the default) or subagents if you rely on the rules.
- **Proven live, with version 0.1.0, in the terminal and the Claude Desktop app (Code tab, 2026-11-23).** The rules added since have been run through the tests only. In Desktop the pane opened on its own beside the transcript with three agents; a specialist was refused a send tool and a protected read, and the orchestrator read the same file. Screenshots: `docs/desktop-2026-11-23/`. **VS Code is not proven live**; the test kit mounts the pane there and checks the tree only.
- **The pane opens by itself only in wide terminals.** See Use. This is Claude Code's rule for panes a mod opens unasked, and it is the reason for the toast and `/office`.
- **Your typed words still show in the teammate's view.** What you type is echoed by the interface as you typed it. The stored row and the model see the held notice instead, and the agent replies with the note. A message typed while the agent is mid-turn is replaced inside that turn; the turn itself carries on.
- **The direct-turn check works from text.** A row you type into a specialist has the same origin (`coordinator`) as the lead's hand-off, so the mod holds a user row that is not a team message and not a prompt or `SendMessage` body its own hooks saw. If another mod rewrites an Agent prompt after Office has seen it, that hand-off would be held (it fails closed). Messages from Remote Control into a specialist's view are held the same way; that route was not tried live.
- **The waiting-on-you marker covers Claude Code's own permission prompts and `AskUserQuestion`.** It does not see a dialog another mod raises with `$.ui.ask`, and plan-approval waits show only as the agent's own `waiting` state. How it behaves in auto mode was not checked.
- **The shell reader is not a sandbox.** It cannot follow a variable, an alias, a script, or code in another language (`python -c "requests.post(...)"`, `node -e fetch(...)`), and it reads PowerShell as if it were Bash. For a hard guarantee, take Bash away from specialists in their agent definition and give them the tools they need.
- **Not every way out is a send rule.** A specialist with shell or web tools can carry data out in a web address (`WebFetch`, `WebSearch`, `curl` without a body) or with `ssh`, `scp`, `rsync`, `git push`, `gh`, `npm publish`, `osascript` or `nc`. Add the ones you care about to `bash_deny`, or leave those tools off the specialist.
- **Send tools are matched by name.** An MCP tool that sends under a name without one of the `send_words` (for example `forward`, `notify`, `comment`, `upload`, `create_issue`) is not refused; add the word. A read tool named with one (`get_dm`) is refused; add it to `send_allow`.
- **It does not protect its own settings.** A specialist that may write files can edit Claude Code settings or hook files, subject to Claude Code's own prompts. Listing your settings folder in `protected_paths` closes the plain route.
- **Some shell lines are refused that did no harm**, when `protected_paths` is set: one naming more than 1,000 different words that could be paths (a long here-document), or a search with no folder named run above a protected folder.
- **A check that hangs was not tested.** A check that throws refuses the specialist's call; what Claude Code does when a mod's check never returns has not been tried.
- **The data tier is matched by path.** A link to a protected path is followed. A protected folder that is itself a symlink, a hard link, or a link that does not exist yet is not caught. Relative entries are read from each specialist's working folder, so use absolute or `~` paths. Wildcards are checked against plainly named entries, not against entries that contain `*`, and a search with options that take values (`rg -g '*.js' word`) is not treated as searching the working folder. An MCP tool that reads by id rather than by path cannot be fenced.
- **Peer messages are closed by default** (`orchestrator_only`): a specialist may message only the orchestrator. Set `peer_messages` to `allow` to let teammates talk to each other; that also lets them message other sessions Claude Code can reach.
- **It guards specialists, not the orchestrator.** The orchestrator's own sends still go through Claude Code's permission prompt, which is the only check on them. A compromised orchestrator is outside what this mod can stop.
- **Organization settings can switch it off.** `disableAllHooks`, `--safe-mode`, or an organization that allows only its own mods will stop it. It shows as nothing rather than as an error.
- **Discovery is instructions to the model.** The renderer script stays inside its output folder, but the skill pre-approves Read and Write while it runs.
- **Elapsed time keeps counting for an idle teammate**, from the start of its latest run.

## Tests

```sh
node --test claude-plugin/tests/*.test.mjs   # 131 tests: shell reader, rules, other routes, settings, model, drawing, hooks
sh claude-plugin/tests/run_kit_tests.sh      # 8 tests through Claude Code's own kit (real engine, three surfaces)
python3 -m unittest discover -s claude-plugin/tests -p 'test_*.py'   # 44 tests: discovery renderer, skill text, two fake owners with golden files
claude plugin validate --strict claude-plugin/office
claude plugin validate --strict .
```

The tests live outside the plugin folder so they do not ship. `run_kit_tests.sh` copies the plugin to a scratch folder to run the kit, which only finds tests inside a plugin.

## License

MIT. Deploy Axiom, https://deployaxiom.com.
