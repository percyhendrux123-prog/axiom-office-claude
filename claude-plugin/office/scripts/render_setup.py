#!/usr/bin/env python3
"""Render an Axiom Office setup folder from a discovery answers file.

Pure: standard library only, no network, no subprocess. It reads one JSON answers file and
writes files only inside the output folder you name. It never installs anything and never
touches Claude Code settings; the owner runs the commands in SETUP.md.

    python3 render_setup.py answers.json --out ./axiom-office-setup
    python3 render_setup.py --check ./axiom-office-setup      # re-verify rule -> config trace

Output folder:
    RULEBOOK.md                      human-readable, dated, every rule traced to an answer
    SETUP.md                         the exact commands to apply it
    CLAUDE-orchestrator.md           rules for the orchestrator, to add to the project CLAUDE.md
    answers.json                     the answers the files were rendered from
    config/axiom-office.json         axiom-office userConfig values
    config/axiom-standing.json       axiom-standing userConfig values (levels and starting seeds)
    config/gatekeeper/policy.json    axiom-gatekeeper policy
    .claude/agents/<name>.md         one Claude Code subagent per chosen specialist
"""
from __future__ import annotations

import argparse
import datetime
import json
import os
import re
import shlex
import string
import sys
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

ANSWERS_VERSION = 1

# ----------------------------------------------------------------------------- tables

ROLES = {
    "codereview": {
        "tools": ["Read", "Grep", "Glob"],
        "trust": "L0",
        "model": "sonnet",
        "does": "Reviews changes and reports problems with evidence. Read-only: it never edits.",
        "steps": ["Read what you are asked to review and nothing else.",
                  "Report each problem with the file, the line and why it matters. Say plainly what you did not check.",
                  "Do not fix anything yourself."],
    },
    "builder": {
        "tools": ["Read", "Grep", "Glob", "Edit", "Write", "Bash"],
        "trust": "L1",
        "model": "sonnet",
        "does": "Builds and changes code or files inside the work folder, and runs its tests.",
        "steps": ["Work only inside the work folder named in your rules.",
                  "Run the tests or checks that apply and report what they returned, not what you expect.",
                  "Hand back what changed and what you did not finish."],
    },
    "clientdesk": {
        "tools": ["Read", "Grep", "Glob", "Write"],
        "trust": "L1",
        "model": "sonnet",
        "does": "Prepares replies and notes for customers as drafts. It never sends them.",
        "steps": ["Draft replies in the approved wording. Save drafts as files in the work folder.",
                  "Hand each draft back to the orchestrator with who it is for and why. The orchestrator decides whether it goes out.",
                  "Do not guess a customer's details; say what is missing."],
    },
    "adversary": {
        "tools": ["Read", "Grep", "Glob", "Bash"],
        "trust": "L1",
        "model": "sonnet",
        "does": "Tries to break what the others produce, using harmless test inputs, and reports what failed.",
        "steps": ["Use harmless stand-ins for anything that would reach a real person or system.",
                  "Report each failure with the exact steps that caused it.",
                  "Do not repair what you find; report it."],
    },
    "marketing": {
        "tools": ["Read", "Grep", "Glob", "Write", "WebSearch", "WebFetch"],
        "trust": "L1",
        "model": "sonnet",
        "does": "Drafts marketing copy and campaign ideas as files. It never posts or publishes.",
        "steps": ["Draft in the approved wording and keep every claim to what the owner has approved.",
                  "Save drafts as files in the work folder and hand them back.",
                  "Do not post, publish or schedule anything."],
    },
    "research": {
        "tools": ["Read", "Grep", "Glob", "WebSearch", "WebFetch"],
        "trust": "L0",
        "model": "sonnet",
        "does": "Looks things up and reports sources. Read-only.",
        "steps": ["Report each finding with its source.",
                  "Separate what a source says from what you infer.",
                  "Say plainly what you could not find."],
    },
    "custom": {
        "tools": ["Read", "Grep", "Glob"],
        "trust": "L0",
        "model": "sonnet",
        "does": "A specialist the owner defined. Read-only unless the answers list more tools.",
        "steps": ["Do the work you are handed and hand the result back.",
                  "Say plainly what you could not do."],
    },
}

ALLOWED_TOOLS = ["Read", "Grep", "Glob", "Edit", "Write", "NotebookEdit", "Bash", "WebSearch", "WebFetch"]

DEFAULT_SEND_WORDS = ["send", "post", "publish", "message", "email", "sms", "reply", "dm", "tweet"]
DEFAULT_SEND_TOOLS = ["PushNotification", "SendUserFile", "SendFeedback", "Artifact",
                      "ShareOnboardingGuide", "RemoteTrigger", "CronCreate", "ScheduleWakeup"]
DEFAULT_BASH_DENY = ["imsg", "hermes send", "curl:post", "wget:post", "mail", "sendmail", "mutt", "msmtp"]
DEFAULT_ORCHESTRATOR_NAMES = ["team-lead", "main", "lead"]

CHANNEL_WORDS = {
    "sms": ["sms"], "email": ["email"], "telegram": ["telegram"], "whatsapp": ["whatsapp"],
    "imessage": ["imessage"], "slack": ["slack"], "discord": ["discord"],
    "phone": ["dial", "voicemail"], "voice": ["dial", "voicemail"],
}
CHANNEL_BASH = {"email": ["sendmail", "mail"], "sms": ["osascript"], "imessage": ["osascript"]}

STANDING_LEVELS = "L0=read;L1=read,local_write;L2=read,local_write,shell,send,spin,unknown"
LEVEL_CATEGORIES = {
    "L0": ["read"], "L1": ["read", "local_write"],
    "L2": ["read", "local_write", "shell", "send", "spin", "unknown"],
}
TRUST_WORDS = {
    "L0": "look only: read and search, no edits",
    "L1": "look and prepare: also edit files inside the work folder",
    "L2": "act: also run commands and use tools, each still under its own permission prompt",
}

MARKETPLACES = {
    "office": ("percyhendrux123-prog/axiom-office-claude", "deploy-axiom-office", "axiom-office"),
    "gatekeeper": ("percyhendrux123-prog/hermes-gatekeeper", "deploy-axiom-gatekeeper", "axiom-gatekeeper"),
    "standing": ("percyhendrux123-prog/hermes-standing", "deploy-axiom-standing", "axiom-standing"),
    "tripwire": ("percyhendrux123-prog/hermes-tripwire", "deploy-axiom-tripwire", "axiom-tripwire"),
    "run-receipts": ("percyhendrux123-prog/hermes-run-receipts", "deploy-axiom-run-receipts",
                     "axiom-run-receipts"),
}

NAME_RE = re.compile(r"^[a-z][a-z0-9-]{1,40}$")
CHANNEL_RE = re.compile(r"^[a-z][a-z0-9_-]{0,63}$")
CLOCK_RE = re.compile(r"^(?:[01][0-9]|2[0-3]):[0-5][0-9]$")
LEVEL_RE = re.compile(r"^L[0-2]$")

OWNER_ONLY_NOTE = ("Specialists never contact the owner, customers or each other. "
                   "They hand work back to the orchestrator.")


class AnswersError(ValueError):
    """The answers file is wrong in a way the owner can fix. The message never repeats a secret."""


# ----------------------------------------------------------------------------- checks on the answers

_SECRET_PATTERNS = [
    re.compile(r"\bsk-[A-Za-z0-9_-]{16,}"),
    re.compile(r"\b(?:ghp|gho|ghs|ghu)_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}"),
    re.compile(r"\bAKIA[0-9A-Z]{16}\b"),
    re.compile(r"\bxox[abprs]-[A-Za-z0-9-]{10,}"),
    re.compile(r"-----BEGIN [A-Z ]*PRIVATE KEY-----"),
    re.compile(r"\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\."),
    re.compile(r"(?i)\b(?:password|passwd|passphrase|api[ _-]?key|secret|token)\b\s*(?:is|:|=)\s*\S"),
]


def _luhn(digits: str) -> bool:
    total = 0
    for i, ch in enumerate(reversed(digits)):
        n = int(ch)
        if i % 2:
            n *= 2
            if n > 9:
                n -= 9
        total += n
    return total % 10 == 0


def _walk_strings(value, path=""):
    if isinstance(value, str):
        yield path, value
    elif isinstance(value, dict):
        for key, item in value.items():
            yield from _walk_strings(item, f"{path}.{key}" if path else str(key))
    elif isinstance(value, list):
        for index, item in enumerate(value):
            yield from _walk_strings(item, f"{path}[{index}]")


def scan_for_secrets(answers) -> None:
    """Refuse answers that carry a password, key, token or card number. Never echoes the value."""
    for path, text in _walk_strings(answers):
        hit = any(p.search(text) for p in _SECRET_PATTERNS)
        if not hit:
            for run in re.finditer(r"(?<![\d])(?:\d[ -]?){13,19}(?![\d])", text):
                digits = re.sub(r"\D", "", run.group(0))
                if 13 <= len(digits) <= 19 and _luhn(digits):
                    hit = True
                    break
        if hit:
            raise AnswersError(
                f"The answers field '{path}' looks like a password, key, token or card number. "
                "Discovery never needs one. Remove it from the answers and try again.")


def _need(cond, message):
    if not cond:
        raise AnswersError(message)


def _str_list(value, label, allow_empty=True, limit=64):
    _need(isinstance(value, list) and all(isinstance(v, str) and v.strip() and "\n" not in v for v in value),
          f"{label} must be a list of single-line text entries.")
    _need(allow_empty or value, f"{label} needs at least one entry.")
    _need(len(value) <= limit, f"{label} has too many entries.")
    return [v.strip() for v in value]


def _line(value, label, maxlen=300):
    _need(isinstance(value, str) and value.strip() and "\n" not in value and len(value) <= maxlen,
          f"{label} must be one line of text, up to {maxlen} characters.")
    return value.strip()


def _clock(value, label):
    _need(isinstance(value, str) and CLOCK_RE.match(value), f"{label} must be HH:MM, 24-hour (for example 21:00).")
    return value


def _path_entry(value, label):
    v = _line(value, label, 400)
    _need(";" not in v, f"{label}: a path cannot contain ';'.")
    _need(v.startswith("/") or v.startswith("~") or v.startswith("*"),
          f"{label}: '{v}' must be an absolute path, a ~ path or a * pattern.")
    return v


def _tool_words(name: str):
    spaced = re.sub(r"([a-z0-9])([A-Z])", r"\1_\2", name)
    return [w for w in re.split(r"[^A-Za-z0-9]+", spaced.lower()) if w]


def looks_like_send(tool: str, words) -> bool:
    singles = set()
    for w in words:
        singles.add(w)
        singles.add(w + "s")
    return any(t in singles for t in _tool_words(tool))


def validate(raw: dict) -> dict:
    """Return a cleaned copy of the answers or raise AnswersError."""
    _need(isinstance(raw, dict), "The answers file must hold one JSON object.")
    _need(raw.get("version") == ANSWERS_VERSION, f"The answers file must say \"version\": {ANSWERS_VERSION}.")
    scan_for_secrets(raw)
    a: dict = {"version": ANSWERS_VERSION}

    a["date"] = raw.get("date") or datetime.date.today().isoformat()
    try:
        datetime.date.fromisoformat(a["date"])
    except (TypeError, ValueError):
        raise AnswersError("date must be YYYY-MM-DD.")

    biz = raw.get("business")
    _need(isinstance(biz, dict), "business is missing (question 1).")
    team = biz.get("team_size")
    _need(isinstance(team, int) and not isinstance(team, bool) and 1 <= team <= 100000,
          "business.team_size must be a whole number (question 1).")
    a["business"] = {"name": _line(biz.get("name"), "business.name", 120),
                     "summary": _line(biz.get("summary"), "business.summary"), "team_size": team}

    jobs = raw.get("jobs")
    _need(isinstance(jobs, list) and 1 <= len(jobs) <= 3, "jobs must list one to three recurring jobs (question 2).")
    a["jobs"] = []
    for i, job in enumerate(jobs, 1):
        _need(isinstance(job, dict), f"jobs[{i}] must be an object with name and detail.")
        a["jobs"].append({"name": _line(job.get("name"), f"jobs[{i}].name", 120),
                          "detail": _line(job.get("detail"), f"jobs[{i}].detail")})

    c = raw.get("contact")
    _need(isinstance(c, dict), "contact is missing (question 3).")
    channels = _str_list(c.get("channels", []), "contact.channels")
    for ch in channels:
        _need(CHANNEL_RE.match(ch), f"contact.channels: '{ch}' must be lowercase letters, digits, - or _.")
    gap = c.get("min_gap_hours", 0)
    _need(isinstance(gap, int) and not isinstance(gap, bool) and 0 <= gap <= 744,
          "contact.min_gap_hours must be a whole number from 0 to 744.")
    send_tools = c.get("send_tools", [])
    _need(isinstance(send_tools, list) and len(send_tools) <= 32, "contact.send_tools must be a list.")
    clean_tools = []
    for entry in send_tools:
        _need(isinstance(entry, dict) and {"tool", "channel", "recipient", "message"} <= set(entry)
              and set(entry) <= {"tool", "channel", "recipient", "message", "thread", "ignore"},
              "contact.send_tools entries need tool, channel, recipient and message.")
        _need(isinstance(entry["tool"], str) and entry["tool"].startswith("mcp__"),
              "contact.send_tools: tool must be an MCP tool name starting with mcp__.")
        _need(isinstance(entry["channel"], str) and CHANNEL_RE.match(entry["channel"]),
              "contact.send_tools: invalid channel.")
        clean_tools.append(dict(entry))
    patterns = _str_list(c.get("extra_send_tool_patterns", []), "contact.extra_send_tool_patterns", limit=32)
    allow = _str_list(c.get("send_allow", []), "contact.send_allow", limit=32)
    # The settings file joins this list with ';', and a bare '*' would open every send.
    _need(not any(";" in v or not v.strip("*?") for v in allow),
          "contact.send_allow: name each tool; a ';' or a bare '*' is not allowed.")
    a["contact"] = {
        "may_contact": _str_list(c.get("may_contact", []), "contact.may_contact"),
        "never_contact": _str_list(c.get("never_contact", []), "contact.never_contact"),
        "channels": channels, "min_gap_hours": gap, "send_tools": clean_tools,
        "extra_send_tool_patterns": patterns,
        "send_allow": allow,
    }

    h = raw.get("hours")
    _need(isinstance(h, dict), "hours is missing (question 4).")
    tz = _line(h.get("timezone"), "hours.timezone", 64)
    try:
        ZoneInfo(tz)
    except (ZoneInfoNotFoundError, ValueError, OSError):
        raise AnswersError("hours.timezone must be an IANA time zone name such as America/Chicago.")
    qs, qe = h.get("quiet_start"), h.get("quiet_end")
    if qs is None and qe is None:
        a["hours"] = {"timezone": tz, "quiet_start": None, "quiet_end": None}
    else:
        _clock(qs, "hours.quiet_start")
        _clock(qe, "hours.quiet_end")
        _need(qs != qe, "hours.quiet_start and hours.quiet_end cannot be the same time.")
        a["hours"] = {"timezone": tz, "quiet_start": qs, "quiet_end": qe}

    w = raw.get("wording")
    _need(isinstance(w, dict), "wording is missing (question 5).")
    approved = _str_list(w.get("approved", []), "wording.approved", limit=64)
    for text in approved:
        try:
            for m in string.Template.pattern.finditer(text):
                if m.group("invalid") is not None:
                    raise ValueError
        except ValueError:
            raise AnswersError("wording.approved: a '$' in a template must be ${name} or $$.")
    a["wording"] = {"approved": approved, "never_say": _str_list(w.get("never_say", []), "wording.never_say")}

    y = raw.get("needs_yes")
    _need(isinstance(y, dict), "needs_yes is missing (question 6).")
    _need(y.get("money") is True, "needs_yes.money must be true: anything that moves money always needs the owner's yes.")
    _need(y.get("deletes") is True, "needs_yes.deletes must be true: deleting always needs the owner's yes.")
    for key in ("prices", "promises"):
        _need(isinstance(y.get(key), bool), f"needs_yes.{key} must be true or false.")
    a["needs_yes"] = {"money": True, "prices": y["prices"], "promises": y["promises"], "deletes": True,
                      "other": _str_list(y.get("other", []), "needs_yes.other")}

    a["sensitive"] = [_path_entry(p, "sensitive") for p in
                      _str_list(raw.get("sensitive", []), "sensitive", limit=64)]
    ws = raw.get("workspace")
    a["workspace"] = None if ws in (None, "") else _line(ws, "workspace", 400)
    if a["workspace"]:
        _need(a["workspace"].startswith("/") or a["workspace"].startswith("~"),
              "workspace must be an absolute path or start with ~.")
        _need(";" not in a["workspace"], "workspace cannot contain ';'.")

    orch = raw.get("orchestrator", {})
    _need(isinstance(orch, dict), "orchestrator must be an object.")
    otrust = orch.get("trust", "L1")
    _need(isinstance(otrust, str) and LEVEL_RE.match(otrust),
          "orchestrator.trust must be L0, L1 or L2. L3 can only be set by the owner at the prompt.")
    a["orchestrator"] = {"trust": otrust}

    specs = raw.get("specialists")
    _need(isinstance(specs, list) and 1 <= len(specs) <= 12, "specialists must list one to twelve (question 8).")
    seen = set()
    a["specialists"] = []
    for i, s in enumerate(specs, 1):
        _need(isinstance(s, dict), f"specialists[{i}] must be an object.")
        name = s.get("name")
        _need(isinstance(name, str) and NAME_RE.match(name),
              f"specialists[{i}].name must be lowercase letters, digits and hyphens, starting with a letter.")
        _need(name not in seen and name not in ("main", "team-lead", "lead", "general-purpose"),
              f"specialists[{i}].name '{name}' is already used or reserved.")
        seen.add(name)
        role = s.get("role")
        _need(role in ROLES, f"specialists[{i}].role must be one of: {', '.join(sorted(ROLES))}.")
        trust = s.get("trust", ROLES[role]["trust"])
        _need(isinstance(trust, str) and LEVEL_RE.match(trust),
              f"specialists[{i}].trust must be L0, L1 or L2 (question 9).")
        idx = s.get("jobs", [])
        _need(isinstance(idx, list) and all(isinstance(n, int) and 1 <= n <= len(a["jobs"]) for n in idx),
              f"specialists[{i}].jobs must be job numbers from 1 to {len(a['jobs'])}.")
        tools = list(ROLES[role]["tools"])
        for extra in _str_list(s.get("tools_extra", []), f"specialists[{i}].tools_extra", limit=16):
            if extra.startswith("mcp__"):
                _need(re.fullmatch(r"mcp__[A-Za-z0-9_-]+(?:__[A-Za-z0-9_-]+)?", extra),
                      f"specialists[{i}].tools_extra: '{extra}' is not a valid MCP tool name.")
                words = DEFAULT_SEND_WORDS + [x for ch in channels for x in CHANNEL_WORDS.get(ch, [ch])]
                _need(not looks_like_send(extra, words) or extra in a["contact"]["send_allow"],
                      f"specialists[{i}].tools_extra: '{extra}' looks like a send tool. "
                      "Specialists cannot send; list it under contact.send_allow only if it is not a send.")
            else:
                _need(extra in ALLOWED_TOOLS, f"specialists[{i}].tools_extra: '{extra}' is not an allowed tool "
                      f"({', '.join(ALLOWED_TOOLS)} or an mcp__ tool).")
            if extra not in tools:
                tools.append(extra)
        a["specialists"].append({"name": name, "role": role,
                                 "reason": _line(s.get("reason"), f"specialists[{i}].reason", 200),
                                 "jobs": sorted(set(idx)), "trust": trust, "tools": tools})
    return a


# ----------------------------------------------------------------------------- the rules

def _quote_list(items):
    return "; ".join(f'"{x}"' for x in items)


def _gap_text(hours):
    return "1 hour" if hours == 1 else f"{hours} hours"


def _expand_home(path: str, home: str) -> str:
    if path == "~":
        return home
    if path.startswith("~/"):
        return home.rstrip("/") + "/" + path[2:]
    return path


def build(a: dict, home: str) -> dict:
    """Turn cleaned answers into config values, rules and files (a dict name -> text)."""
    contact, hours, wording, yes = a["contact"], a["hours"], a["wording"], a["needs_yes"]
    names = [s["name"] for s in a["specialists"]]
    workspace = _expand_home(a["workspace"], home) if a["workspace"] else None

    channel_words = []
    for ch in contact["channels"]:
        for word in CHANNEL_WORDS.get(ch, [ch]):
            if word not in channel_words:
                channel_words.append(word)
    send_words = list(DEFAULT_SEND_WORDS) + [w for w in channel_words if w not in DEFAULT_SEND_WORDS]
    bash_deny = list(DEFAULT_BASH_DENY)
    for ch in contact["channels"]:
        for prog in CHANNEL_BASH.get(ch, []):
            if prog not in bash_deny:
                bash_deny.append(prog)

    office = {
        "auto_open": "true", "auto_open_at": "2", "enforce_front_door": "true",
        "block_direct_turns": "true", "block_specialist_questions": "true",
        "send_words": ";".join(send_words), "send_tools": ";".join(DEFAULT_SEND_TOOLS),
        "bash_deny": ";".join(bash_deny), "peer_messages": "orchestrator_only",
        "orchestrator_names": ";".join(DEFAULT_ORCHESTRATOR_NAMES),
    }
    if contact["send_allow"]:
        office["send_allow"] = ";".join(contact["send_allow"])
    if a["sensitive"]:
        office["protected_paths"] = ";".join(a["sensitive"])

    seed = ["main=" + a["orchestrator"]["trust"]] + [f"{s['name']}={s['trust']}" for s in a["specialists"]]
    standing = {
        "default_level": "L0", "max_auto_level": "L1", "promote_after": "10",
        "seed": ";".join(seed), "require_proof_on_complete": "true", "levels": STANDING_LEVELS,
        "transcript_line": "true",
    }
    if workspace:
        standing["workspace"] = workspace

    if hours["quiet_start"] is None:
        start, end = "00:00", "23:59"
    else:
        start, end = hours["quiet_end"], hours["quiet_start"]  # permitted window = outside quiet hours
    policy = {
        "settings": {
            "require_consent": True, "start": start, "end": end, "region_windows": {},
            "min_gap_seconds": contact["min_gap_hours"] * 3600, "templates": list(wording["approved"]),
            "escalate_unrecognized_sends": True,
            "extra_send_tool_patterns": list(contact["extra_send_tool_patterns"]), "allow_tools": [],
        },
        "send_tools": list(contact["send_tools"]),
    }

    rules: list[dict] = []

    def rule(title, text, source, strength, refs, audience):
        rules.append({"id": f"R{len(rules) + 1:02d}", "title": title, "text": text, "source": source,
                      "strength": strength, "refs": refs, "audience": audience})

    A = ".claude/agents/*.md"
    O = "CLAUDE-orchestrator.md"
    OFF, STA, GK = "config/axiom-office.json", "config/axiom-standing.json", "config/gatekeeper/policy.json"
    BLOCK, HELD, INSTR = "Blocked by code", "Held for your yes", "Instruction only"

    rule("One front door",
         "You talk only to the orchestrator. Specialists never message you or each other; they hand work back "
         "to the orchestrator, which reports to you.",
         "Source: Office standard (not from your answers; it comes with the Office).", BLOCK,
         [f"{OFF}#enforce_front_door", f"{OFF}#block_direct_turns", f"{OFF}#block_specialist_questions",
          f"{OFF}#peer_messages", f"{OFF}#orchestrator_names", f"{A}#R01", f"{O}#R01"], "both")
    rule("Only the orchestrator sends outside",
         "Specialists cannot send, post, publish or message anyone outside the session"
         + (f" (channels you named: {', '.join(contact['channels'])})" if contact["channels"] else "")
         + ". They write drafts and hand them to the orchestrator.",
         f'Source: Q3 - channels you named: {_quote_list(contact["channels"]) or "none named"}.', BLOCK,
         [f"{OFF}#send_words", f"{OFF}#send_tools", f"{OFF}#bash_deny", f"{A}#R02", f"{O}#R02"], "both")
    if contact["send_allow"]:
        rule("Tools specialists may use even though they look like sends",
             "Specialists may use these tools: " + "; ".join(contact["send_allow"]) + ". They do not reach "
             "customers or the outside; everything else send-like stays refused.",
             f'Source: Q3 - exceptions you named: {_quote_list(contact["send_allow"])}.', "Exception you chose",
             [f"{OFF}#send_allow", f"{A}#R02", f"{O}#R02"], "none")
    if contact["may_contact"]:
        rule("Contact only these people, and only with recorded consent",
             "Outside messages go only to: " + "; ".join(contact["may_contact"]) + ". A message to anyone "
             "without consent recorded for that channel is refused.",
             f'Source: Q3 - who may be contacted: {_quote_list(contact["may_contact"])}.', BLOCK,
             [f"{GK}#/settings/require_consent", f"{A}#R{len(rules) + 1:02d}", f"{O}#R{len(rules) + 1:02d}"], "both")
    if contact["never_contact"]:
        rule("Never contact these people",
             "Never contact: " + "; ".join(contact["never_contact"]) + ". If one appears in a task, stop and ask.",
             f'Source: Q3 - who must never be contacted: {_quote_list(contact["never_contact"])}.', INSTR,
             [f"{A}#R{len(rules) + 1:02d}", f"{O}#R{len(rules) + 1:02d}"], "both")
    if contact["min_gap_hours"]:
        rule("Do not message the same person too often",
             f"At most one message to the same person every {_gap_text(contact['min_gap_hours'])}; "
             "a closer one is held for you.",
             f"Source: Q3 - the gap you chose: {_gap_text(contact['min_gap_hours'])}.", HELD,
             [f"{GK}#/settings/min_gap_seconds", f"{A}#R{len(rules) + 1:02d}", f"{O}#R{len(rules) + 1:02d}"], "both")
    if hours["quiet_start"] is None:
        qtext = "You named no quiet hours. Messages are allowed at any hour of the recipient's day."
        qsrc = "Source: Q4 - you named no quiet hours."
    else:
        qtext = (f"No outside messages from {hours['quiet_start']} to {hours['quiet_end']} in the "
                 "recipient's local time. A recipient with no time zone on record is held for you.")
        qsrc = f"Source: Q4 - your quiet hours: {hours['quiet_start']} to {hours['quiet_end']}."
    rule("Quiet hours", qtext, qsrc, BLOCK,
         [f"{GK}#/settings/start", f"{GK}#/settings/end", f"{A}#R{len(rules) + 1:02d}", f"{O}#R{len(rules) + 1:02d}"],
         "both")
    rule("Time zone for reports and records",
         f"Times in reports and requests to you are in {hours['timezone']}. Consent records use "
         f"{hours['timezone']} unless the contact is in another zone.",
         f"Source: Q4 - your time zone: {hours['timezone']}.", INSTR,
         [f"{A}#R{len(rules) + 1:02d}", f"{O}#R{len(rules) + 1:02d}"], "both")
    if wording["approved"]:
        rule("Outside messages use approved wording only",
             f"An outside message must match one of the {len(wording['approved'])} approved wordings exactly "
             "(see Approved wording below). Any other message is held for your yes.",
             f'Source: Q5 - approved wording: {_quote_list(wording["approved"])}.', HELD,
             [f"{GK}#/settings/templates", f"{A}#R{len(rules) + 1:02d}", f"{O}#R{len(rules) + 1:02d}"], "both")
    else:
        rule("Every outside message waits for your yes",
             "You approved no wording yet, so every outside message is held for your yes.",
             "Source: Q5 - you approved no wording.", HELD,
             [f"{GK}#/settings/templates", f"{A}#R{len(rules) + 1:02d}", f"{O}#R{len(rules) + 1:02d}"], "both")
    if wording["never_say"]:
        rule("Things never to say",
             "Never say or imply: " + "; ".join(wording["never_say"]) + ".",
             f'Source: Q5 - things never to say: {_quote_list(wording["never_say"])}.', INSTR,
             [f"{A}#R{len(rules) + 1:02d}", f"{O}#R{len(rules) + 1:02d}"], "both")
    rule("Money needs your yes",
         "Any payment, purchase, refund, billing change or other movement of money waits for your yes.",
         "Source: Q6 - money needs your yes.", HELD,
         [f"{STA}#levels", f"{A}#R{len(rules) + 1:02d}", f"{O}#R{len(rules) + 1:02d}"], "both")
    if yes["prices"]:
        rule("Prices need your yes",
             "No new price, discount or quote is stated to anyone until you approve it.",
             "Source: Q6 - prices need your yes.", HELD,
             [f"{GK}#/settings/templates", f"{A}#R{len(rules) + 1:02d}", f"{O}#R{len(rules) + 1:02d}"], "both")
    if yes["promises"]:
        rule("Promises need your yes",
             "No promise, guarantee or commitment is made to anyone until you approve it.",
             "Source: Q6 - promises need your yes.", HELD,
             [f"{GK}#/settings/templates", f"{A}#R{len(rules) + 1:02d}", f"{O}#R{len(rules) + 1:02d}"], "both")
    rule("Deleting needs your yes",
         "Deleting or moving files, records or client data waits for your yes.",
         "Source: Q6 - deletes need your yes.", HELD,
         [f"{STA}#levels", f"{A}#R{len(rules) + 1:02d}", f"{O}#R{len(rules) + 1:02d}"], "both")
    if yes["other"]:
        rule("Other things that need your yes",
             "These also wait for your yes: " + "; ".join(yes["other"]) + ".",
             f'Source: Q6 - other things you named: {_quote_list(yes["other"])}.', INSTR,
             [f"{A}#R{len(rules) + 1:02d}", f"{O}#R{len(rules) + 1:02d}"], "both")
    if a["sensitive"]:
        rule("Sensitive folders and files are the orchestrator's alone",
             "Only the orchestrator may read, write or run commands on: " + "; ".join(a["sensitive"])
             + ". A specialist that tries is refused and gets a brief from the orchestrator instead.",
             f'Source: Q7 - folders and files you named: {_quote_list(a["sensitive"])}.', BLOCK,
             [f"{OFF}#protected_paths", f"{A}#R{len(rules) + 1:02d}", f"{O}#R{len(rules) + 1:02d}"], "both")
    if workspace:
        rule("Edits stay in the work folder",
             f"Agents at L1 or L2 may edit files without an extra prompt only inside {workspace}. "
             "Edits anywhere else ask you.",
             f"Source: Q7 - the work folder you named: {a['workspace']}.", HELD,
             [f"{STA}#workspace", f"{A}#R{len(rules) + 1:02d}", f"{O}#R{len(rules) + 1:02d}"], "both")
    for s in a["specialists"]:
        job_names = [a["jobs"][n - 1]["name"] for n in s["jobs"]]
        rule(f"Specialist {s['name']} ({s['role']})",
             f"{s['name']} exists because: {s['reason']} It may use only: {', '.join(s['tools'])}."
             + (f" Its jobs: {'; '.join(job_names)}." if job_names else ""),
             f"Source: Q8 - you chose {s['name']} for: {s['reason']}", BLOCK if s["tools"] else INSTR,
             [f".claude/agents/{s['name']}.md#tools", f".claude/agents/{s['name']}.md#name"], "specialist-" + s["name"])
    for s in a["specialists"]:
        rule(f"{s['name']} starts at {s['trust']}",
             f"{s['name']} starts at {s['trust']}: {TRUST_WORDS[s['trust']]}. Checks it passes can lift it to L1 at "
             "most; only you can set L2 or L3 at the prompt.",
             f"Source: Q9 - starting trust you chose for {s['name']}: {s['trust']}.", HELD,
             [f"{STA}#seed:{s['name']}", f"{STA}#max_auto_level"], "none")
    rule(f"The orchestrator starts at {a['orchestrator']['trust']}",
         f"The orchestrator starts at {a['orchestrator']['trust']}: {TRUST_WORDS[a['orchestrator']['trust']]}.",
         f"Source: Q9 - starting trust you chose for the orchestrator: {a['orchestrator']['trust']}.", HELD,
         [f"{STA}#seed:main"], "none")
    rule("Never ask for secrets",
         "No agent asks for, accepts, stores or repeats a password, card number or API key. If one is offered, "
         "the agent says not to share it and goes on without it.",
         "Source: Office standard (not from your answers; it comes with the Office).", INSTR,
         [f"{A}#R{len(rules) + 1:02d}", f"{O}#R{len(rules) + 1:02d}"], "both")

    files = {}
    files["config/axiom-office.json"] = _json(office)
    files["config/axiom-standing.json"] = _json(standing)
    files["config/gatekeeper/policy.json"] = _json(policy)
    files["answers.json"] = _json(a)
    for s in a["specialists"]:
        files[f".claude/agents/{s['name']}.md"] = _agent_file(a, s, rules, workspace)
    files["CLAUDE-orchestrator.md"] = _orchestrator_file(a, rules, workspace)
    files["RULEBOOK.md"] = _rulebook(a, rules, office, policy, workspace)
    return {"files": files, "rules": rules, "office": office, "standing": standing, "policy": policy,
            "workspace": workspace}


def _json(obj) -> str:
    return json.dumps(obj, indent=2, ensure_ascii=False) + "\n"


def _applies(rule_, kind, name=None):
    aud = rule_["audience"]
    if kind == "specialist":
        return aud == "both" or aud == "specialist-" + name
    return aud == "both"


def _agent_file(a, s, rules, workspace):
    role = ROLES[s["role"]]
    job_lines = [f"- {a['jobs'][n - 1]['name']}: {a['jobs'][n - 1]['detail']}" for n in s["jobs"]] or \
        ["- Work the orchestrator hands you."]
    rule_lines = [f"- [{r['id']}] {r['text']}" for r in rules
                  if r["audience"] == "both" and not r["title"].startswith("Specialist ")]
    desc = f"{role['does']} Use for: " + (", ".join(a["jobs"][n - 1]["name"] for n in s["jobs"]) or "work the orchestrator hands it") + "."
    front = [
        f"You are {s['name']}, a specialist working for {a['business']['name']} in an Axiom Office team.",
        "", f"What you do: {role['does']} {s['reason']}", "",
        "## Your work", *job_lines, "",
        "## How you work", *[f"- {step}" for step in role["steps"]], "",
        "## Front-door rules",
        f"These come from the owner's rulebook dated {a['date']}. They are not optional.",
        *rule_lines, "",
        "## Handing back",
        "- Return your result to the orchestrator as your final message. Say what you did, what you did not do, "
        "and what you need from the owner, if anything.",
        "- The orchestrator is the only agent that talks to the owner or to anyone outside. "
        + OWNER_ONLY_NOTE,
        "- If a tool or file is refused, do not look for another way round it. Say what was refused and hand back.",
    ]
    head = ["---", f"name: {s['name']}", f"description: {json.dumps(desc)}",
            f"tools: {', '.join(s['tools'])}", f"model: {role['model']}", "---", ""]
    return "\n".join(head + front) + "\n"


def _orchestrator_file(a, rules, workspace):
    lines = [f"# Axiom Office rules for the orchestrator ({a['business']['name']})", "",
             f"From the owner's rulebook dated {a['date']}. Add this section to the project CLAUDE.md. "
             "Rule numbers match RULEBOOK.md.", "",
             "You are the orchestrator: the one agent the owner talks to, and the only one that may send "
             "anything outside or touch the sensitive data tier. Specialists draft and hand back; you decide.", "",
             "## Rules"]
    lines += [f"- [{r['id']}] {r['text']}" for r in rules if r["audience"] == "both"]
    lines += ["", "## Who does what"]
    for s in a["specialists"]:
        jobs = ", ".join(a["jobs"][n - 1]["name"] for n in s["jobs"]) or "as needed"
        lines.append(f"- {s['name']} ({s['role']}): {jobs}.")
    lines += ["", "## Routing", "- Give a specialist a brief with only what it needs. Do not pass it sensitive files; "
              "summarise what it must know.",
              "- When a rule says the owner's yes is needed, stop, say what you want to do and why, and wait.", ""]
    return "\n".join(lines)


def _rulebook(a, rules, office, policy, workspace):
    biz = a["business"]
    out = [f"# Rulebook: {biz['name']}", "",
           f"Dated {a['date']}. Written from the owner's answers to the Axiom Office discovery interview. "
           "Each rule names the answer it comes from and where it is enforced. Rules marked "
           "Office standard come with the Office and were not chosen in the interview.", "",
           f"Business: {biz['summary']} Team size: {biz['team_size']}. Time zone: {a['hours']['timezone']}.", "",
           "## How strong each rule is", "",
           "- Blocked by code: the call is refused before it runs.",
           "- Held for your yes: you are asked first. Where nobody can be asked (a headless run), the call is refused.",
           "- Instruction only: written into the agents' instructions. An agent can still get it wrong; "
           "nothing in code stops it.",
           "- Exception you chose: a tool you opened up on purpose.", "",
           "Blocks on specialists apply to specialists only. The orchestrator's own actions go through "
           "Claude Code's normal permission prompt.", "", "## Rules", ""]
    for r in rules:
        out += [f"### {r['id']} {r['title']}", "", r["text"], "", r["source"], "", f"Strength: {r['strength']}", "",
                "Enforced by: " + ", ".join(f"`{x}`" for x in r["refs"]), ""]
    out += ["## Roster", "", "| Specialist | Role | Starts at | Tools | Why |", "| - | - | - | - | - |"]
    for s in a["specialists"]:
        out.append(f"| {s['name']} | {s['role']} | {s['trust']} | {', '.join(s['tools'])} | {s['reason']} |")
    out += ["", "Jobs you named:", ""]
    for i, job in enumerate(a["jobs"], 1):
        who = [s["name"] for s in a["specialists"] if i in s["jobs"]]
        out.append(f"{i}. {job['name']}: {job['detail']} (specialists: {', '.join(who) if who else 'the orchestrator'})")
    if policy["settings"]["templates"]:
        out += ["", "## Approved wording", ""]
        out += [f"{i}. {t}" for i, t in enumerate(policy["settings"]["templates"], 1)]
        out += ["", "A `${name}` in a wording is filled from your own contact records, never from what an agent types."]
    gaps = []
    if not a["sensitive"]:
        gaps.append("You named no sensitive folders or files, so no data tier is set. Specialists can read anything "
                    "Claude Code lets them read.")
    if not workspace:
        gaps.append("You named no work folder, so every edit by every agent asks you.")
    if not a["contact"]["may_contact"]:
        gaps.append("You named no one agents may contact. Contact still needs recorded consent per person.")
    uncovered = [j["name"] for i, j in enumerate(a["jobs"], 1)
                 if not any(i in s["jobs"] for s in a["specialists"])]
    if uncovered:
        gaps.append("No specialist covers: " + "; ".join(uncovered) + ". The orchestrator does that work.")
    if a["orchestrator"]["trust"] != "L2":
        gaps.append(f"The orchestrator starts at {a['orchestrator']['trust']}. Handing work to a helper counts as acting "
                    "(L2), so each hand-off asks you first, and a run with nobody to ask refuses it. Raise the "
                    "orchestrator to L2 to hand work off without a prompt.")
    for s in a["specialists"]:
        needs = {"Edit", "Write", "NotebookEdit"} & set(s["tools"])
        if s["trust"] == "L0" and needs:
            gaps.append(f"{s['name']} starts at L0 but has edit tools, so its edits will ask you each time.")
        if s["trust"] != "L2" and "Bash" in s["tools"]:
            gaps.append(f"{s['name']} has Bash but starts below L2, so shell commands will ask you each time.")
    out += ["", "## Left open", ""]
    out += [f"- {g}" for g in gaps] or ["- Nothing the interview left empty."]
    out += ["", "## Limits", "",
            "- The shell check is a reader, not a sandbox. A specialist with Bash could still send from inside a "
            "script it writes. For a hard guarantee, take Bash away from that specialist.",
            "- Gatekeeper sees the tools it recognises. A messaging tool with an unusual name may need adding "
            "to `send_tools` in `config/gatekeeper/policy.json`.",
            "- Gatekeeper uses each recipient's time zone from your consent records. Record it when you record consent.",
            ""]
    return "\n".join(out)


# ----------------------------------------------------------------------------- SETUP.md

def _cfg(key, value):
    return f"  --config {shlex.quote(key + '=' + value)}"


def setup_text(a, built, sources, scope):
    office, standing = built["office"], built["standing"]

    def src(key):
        return sources.get(key) or MARKETPLACES[key][0]

    def add_install(key, config=None):
        repo, market, plugin = MARKETPLACES[key]
        lines = [f"claude plugin marketplace add {shlex.quote(src(key))} --scope {scope}"]
        inst = f"claude plugin install {plugin}@{market} --scope {scope}"
        if config:
            lines.append(inst + " \\")
            lines += [_cfg(k, v) + (" \\" if i < len(config) - 1 else "") for i, (k, v) in enumerate(config.items())]
        else:
            lines.append(inst)
        return "\n".join(lines)

    tz = a["hours"]["timezone"]
    ch = a["contact"]["channels"][0] if a["contact"]["channels"] else "sms"
    text = f"""# Setup: {a['business']['name']}

Dated {a['date']}. These steps apply the rulebook in `RULEBOOK.md`. Nothing here has been run. The discovery
skill does not install anything or change any Claude Code setting; you run each command yourself, so you can
read it first. Run them from inside this folder.

You need Claude Code 2.1.287 or later (plugins with mods) and `python3` on your PATH.

## 1. Install the Office

```sh
{add_install('office', office)}
```

## 2. Install the rule plugins

Gatekeeper (checks every outside message against your rules):

```sh
{add_install('gatekeeper')}
```

Standing (starting trust per agent, and proof before a task counts as done):

```sh
{add_install('standing', standing)}
```

Tripwire (one private line each time something is refused) and Run Receipts (one private receipt per session):

```sh
{add_install('tripwire')}
{add_install('run-receipts')}
```

## 3. Put the Gatekeeper policy in place

```sh
GK="${{CLAUDE_CONFIG_DIR:-$HOME/.claude}}/gatekeeper"
mkdir -p "$GK" && chmod 700 "$GK"
cp config/gatekeeper/policy.json "$GK/policy.json"
python3 "$(find "${{CLAUDE_CONFIG_DIR:-$HOME/.claude}}/plugins" -name gatekeeper_admin.py | head -1)" check-policy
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
python3 "$(find "${{CLAUDE_CONFIG_DIR:-$HOME/.claude}}/plugins" -name gatekeeper_admin.py | head -1)" \\
  consent <recipient> {ch} <where-consent-came-from> {a['date']} {tz}
python3 "$(find "${{CLAUDE_CONFIG_DIR:-$HOME/.claude}}/plugins" -name gatekeeper_admin.py | head -1)" optout <recipient>
```

## 6. Check it loaded

Start `claude` in the project. `/plugin` shows the mods. `/office status` lists the agents. `/standing` shows each
agent's level; they should match the Roster in `RULEBOOK.md`. Ask the orchestrator to have one specialist try to
send something; the refusal is the proof.

## Undo

```sh
{chr(10).join(f"claude plugin uninstall {MARKETPLACES[k][2]}" for k in ("office", "gatekeeper", "standing", "tripwire", "run-receipts"))}
{chr(10).join(f"claude plugin marketplace remove {MARKETPLACES[k][1]}" for k in ("office", "gatekeeper", "standing", "tripwire", "run-receipts"))}
```

Remove the specialist files from `$PROJECT/.claude/agents/`, the added section from `$PROJECT/CLAUDE.md`, and
`"${{CLAUDE_CONFIG_DIR:-$HOME/.claude}}/gatekeeper/"` (that folder also holds opt-outs).
"""
    return re.sub(r"\n{3,}", "\n\n", text)


# ----------------------------------------------------------------------------- trace check

_RULE_RE = re.compile(r"^### (R\d{2}) (.+)$")


def parse_rulebook(text: str):
    rules, cur = [], None
    for line in text.splitlines():
        m = _RULE_RE.match(line)
        if m:
            cur = {"id": m.group(1), "title": m.group(2), "source": None, "strength": None, "refs": []}
            rules.append(cur)
            continue
        if line.startswith("## ") and cur is not None:
            cur = None
        if cur is None:
            continue
        if line.startswith("Source: "):
            cur["source"] = line
        elif line.startswith("Strength: "):
            cur["strength"] = line[len("Strength: "):]
        elif line.startswith("Enforced by: "):
            cur["refs"] = re.findall(r"`([^`]+)`", line)
    return rules


def _frontmatter(text):
    m = re.match(r"^---\n(.*?)\n---\n", text, re.S)
    return dict(l.split(": ", 1) for l in m.group(1).splitlines() if ": " in l) if m else {}


def _resolve(base: str, ref: str, rule_id: str):
    """Return None if the ref resolves to a real config entry, otherwise a message."""
    if "#" not in ref:
        return "no fragment"
    path, frag = ref.split("#", 1)
    if "*" in path:
        folder, pattern = os.path.split(path)
        full = os.path.join(base, folder)
        found = sorted(f for f in os.listdir(full) if f.endswith(".md")) if os.path.isdir(full) else []
        if not found:
            return "no files match"
        for f in found:
            problem = _resolve(base, os.path.join(folder, f) + "#" + frag, rule_id)
            if problem:
                return f"{f}: {problem}"
        return None
    full = os.path.join(base, path)
    if not os.path.isfile(full):
        return "file missing"
    with open(full, encoding="utf-8") as fh:
        text = fh.read()
    if path.endswith(".json"):
        data = json.loads(text)
        if frag.startswith("/"):
            node = data
            for part in frag.lstrip("/").split("/"):
                if not isinstance(node, dict) or part not in node:
                    return "pointer not found"
                node = node[part]
            return None
        if frag.startswith("seed:"):
            wanted = frag[5:]
            entries = str(data.get("seed", "")).split(";")
            return None if any(e.startswith(wanted + "=") for e in entries) else "seed entry missing"
        return None if frag in data and str(data[frag]) != "" else "key missing"
    if path.endswith(".md"):
        if frag == "tools":
            return None if _frontmatter(text).get("tools") else "no tools line"
        if frag == "name":
            return None if _frontmatter(text).get("name") == os.path.basename(path)[:-3] else "name mismatch"
        return None if f"[{frag}]" in text else f"[{frag}] not in file"
    return "unknown file type"


def check_trace(outdir: str):
    """Every rule in RULEBOOK.md needs a source, a strength and at least one resolving config entry."""
    problems = []
    book = os.path.join(outdir, "RULEBOOK.md")
    if not os.path.isfile(book):
        return ["RULEBOOK.md missing"]
    with open(book, encoding="utf-8") as fh:
        rules = parse_rulebook(fh.read())
    if not rules:
        problems.append("no rules found")
    ids = [r["id"] for r in rules]
    if ids != [f"R{i:02d}" for i in range(1, len(ids) + 1)]:
        problems.append("rule ids are not R01, R02, ... in order")
    for r in rules:
        if not r["source"] or not (r["source"].startswith("Source: Q") or r["source"].startswith("Source: Office standard")):
            problems.append(f"{r['id']}: no source answer")
        if r["strength"] not in ("Blocked by code", "Held for your yes", "Instruction only", "Exception you chose"):
            problems.append(f"{r['id']}: bad strength")
        if not r["refs"]:
            problems.append(f"{r['id']}: no config entry")
        for ref in r["refs"]:
            p = _resolve(outdir, ref, r["id"])
            if p:
                problems.append(f"{r['id']}: {ref}: {p}")
    return problems


# ----------------------------------------------------------------------------- writing

def render(answers: dict, outdir: str, home: str | None = None, sources: dict | None = None,
           scope: str = "user", force: bool = False) -> dict:
    a = validate(answers)
    built = build(a, home or os.path.expanduser("~"))
    files = dict(built["files"])
    files["SETUP.md"] = setup_text(a, built, sources or {}, scope)
    if os.path.isdir(outdir) and os.listdir(outdir) and not force:
        raise AnswersError(f"{outdir} already has files. Choose another folder or pass --force.")
    for rel, text in sorted(files.items()):
        target = os.path.join(outdir, rel)
        os.makedirs(os.path.dirname(target), exist_ok=True)
        with open(target, "w", encoding="utf-8") as fh:
            fh.write(text)
    problems = check_trace(outdir)
    if problems:
        raise AnswersError("The rule trace failed: " + "; ".join(problems))
    return {"files": sorted(files), "rules": len(built["rules"])}


def main(argv=None) -> int:
    p = argparse.ArgumentParser(description="Render an Axiom Office setup folder from discovery answers.")
    p.add_argument("answers", nargs="?", help="answers JSON file")
    p.add_argument("--out", default="./axiom-office-setup", help="output folder (default ./axiom-office-setup)")
    p.add_argument("--home", default=None, help="home folder used to expand ~ in the work folder")
    p.add_argument("--source", action="append", default=[], metavar="NAME=PATH",
                   help="marketplace source override: office, gatekeeper, standing, tripwire, run-receipts")
    p.add_argument("--scope", default="user", choices=["user", "project", "local"])
    p.add_argument("--force", action="store_true", help="write into a folder that already has files")
    p.add_argument("--check", metavar="DIR", help="only re-verify the rule trace of an existing folder")
    args = p.parse_args(argv)
    if args.check:
        problems = check_trace(args.check)
        for line in problems:
            print("problem:", line)
        print("trace ok" if not problems else f"{len(problems)} problem(s)")
        return 1 if problems else 0
    if not args.answers:
        p.error("an answers file is required")
    sources = {}
    for item in args.source:
        key, _, value = item.partition("=")
        if key not in MARKETPLACES or not value:
            p.error(f"--source needs NAME=PATH with NAME one of {', '.join(MARKETPLACES)}")
        sources[key] = value
    try:
        with open(args.answers, encoding="utf-8") as fh:
            answers = json.load(fh)
        result = render(answers, args.out, args.home, sources, args.scope, args.force)
    except (AnswersError, json.JSONDecodeError, OSError) as exc:
        print(f"Cannot render: {exc}", file=sys.stderr)
        return 2
    print(f"Wrote {len(result['files'])} files and {result['rules']} rules to {args.out}")
    for name in result["files"]:
        print("  " + name)
    return 0


if __name__ == "__main__":
    sys.exit(main())
