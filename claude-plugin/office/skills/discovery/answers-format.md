# Answers file format (version 1)

The discovery skill writes one JSON file, `answers.json`, into the output folder. The renderer
(`scripts/render_setup.py`) reads it and refuses anything malformed. All text is one line. Nothing in it may
be a password, key, token or card number; the renderer refuses the file if it finds one.

```json
{
  "version": 1,
  "date": "YYYY-MM-DD",
  "business": {"name": "...", "summary": "one sentence", "team_size": 30},
  "jobs": [{"name": "short job name", "detail": "what it involves"}],
  "contact": {
    "may_contact": ["who agents may contact"],
    "never_contact": ["who they must never contact"],
    "channels": ["email", "sms"],
    "min_gap_hours": 24,
    "send_tools": [],
    "extra_send_tool_patterns": [],
    "send_allow": []
  },
  "hours": {"timezone": "America/Chicago", "quiet_start": "20:00", "quiet_end": "08:00"},
  "wording": {"approved": ["Hi ${first_name}, ..."], "never_say": ["..."]},
  "needs_yes": {"money": true, "prices": true, "promises": true, "deletes": true, "other": ["..."]},
  "sensitive": ["~/folder/**", "/absolute/path"],
  "workspace": "~/work",
  "orchestrator": {"trust": "L1"},
  "specialists": [
    {"name": "policy-desk", "role": "clientdesk", "reason": "one line", "jobs": [1, 2], "trust": "L1"}
  ]
}
```

Notes for filling it in:

- `jobs`: one to three, numbered from 1 in the order the owner gave them. `specialists[].jobs` uses those numbers.
- `contact.min_gap_hours`: 0 means no limit. `send_tools` and `extra_send_tool_patterns` stay empty unless the owner
  already names a messaging tool; if so, `send_tools` entries are
  `{"tool": "mcp__server__tool", "channel": "sms", "recipient": "<input field>", "message": "<input field>"}`.
  `send_allow` lists a tool a specialist may use even though its name looks like a send (a CRM note, say).
- `hours.quiet_start` and `quiet_end` are the quiet window, 24-hour. Both null means no quiet hours.
- `wording.approved`: exact messages. `${name}` placeholders are filled from the owner's own contact records. Use `$$` for
  a literal dollar sign.
- `needs_yes.money` and `needs_yes.deletes` must be true. They cannot be switched off.
- `sensitive`: absolute paths, `~` paths or `*` and `**` patterns. `workspace`: one folder.
- `orchestrator.trust` and `specialists[].trust`: `L0` look only, `L1` look and prepare (edit in the work folder),
  `L2` act (run commands and tools, each still under a permission prompt). Never `L3`: only the owner can set it, at the
  prompt, with `/standing set`.
- `specialists[].role`, the tools each gets, and its default starting trust:

| role | tools | default trust | use it for |
| - | - | - | - |
| codereview | Read, Grep, Glob | L0 | reviewing changes; read-only |
| builder | Read, Grep, Glob, Edit, Write, Bash | L1 | building or changing code and files |
| clientdesk | Read, Grep, Glob, Write | L1 | drafting customer replies; never sends |
| adversary | Read, Grep, Glob, Bash | L1 | trying to break what others make |
| marketing | Read, Grep, Glob, Write, WebSearch, WebFetch | L1 | drafting copy; never posts |
| research | Read, Grep, Glob, WebSearch, WebFetch | L0 | looking things up; read-only |
| custom | Read, Grep, Glob (plus `tools_extra`) | L0 | anything else the jobs need |

  `tools_extra` (optional) adds tools: Edit, Write, NotebookEdit, Bash, WebSearch, WebFetch, or an `mcp__server__tool`
  name that does not look like a send. Names are lowercase with hyphens, for example `policy-desk`.
