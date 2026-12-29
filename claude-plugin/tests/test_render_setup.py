"""Tests for the discovery renderer, the skill text and the generated setup folders.

Run:  python3 -m unittest discover -s claude-plugin/tests -p 'test_*.py'

Two fake owners (a 30-person insurance office and a gym chain) are rendered and compared with golden
files in fixtures/<owner>/golden. To refresh the goldens after an intended change:
    UPDATE_GOLDEN=1 python3 -m unittest discover -s claude-plugin/tests -p 'test_*.py'
"""
import contextlib
import io
import json
import os
import re
import shlex
import shutil
import string
import subprocess
import sys
import tempfile
import unittest

HERE = os.path.dirname(os.path.realpath(__file__))
PLUGIN = os.path.realpath(os.path.join(HERE, "..", "office"))
sys.path.insert(0, os.path.join(PLUGIN, "scripts"))
import render_setup as rs  # noqa: E402

FIXTURES = os.path.join(HERE, "fixtures")
OWNERS = ["insurance", "gym"]
HOME = "/home/demo"


def scratch_dir():
    base = os.environ.get("OFFICE_SCRATCH") or os.path.expanduser("~/.hermes/cache/scratch")
    if not os.path.isdir(base):
        base = tempfile.gettempdir()
    return os.path.realpath(tempfile.mkdtemp(prefix="office-discovery.", dir=base))


def load(owner):
    with open(os.path.join(FIXTURES, owner, "answers.json"), encoding="utf-8") as fh:
        return json.load(fh)


def read(*parts):
    with open(os.path.join(*parts), encoding="utf-8") as fh:
        return fh.read()


def tree(root):
    out = {}
    for base, _dirs, names in os.walk(root):
        for n in names:
            full = os.path.join(base, n)
            out[os.path.relpath(full, root)] = read(full)
    return out


def _edit_json(root, rel, fn):
    path = os.path.join(root, rel)
    data = json.loads(read(path))
    fn(data)
    with open(path, "w", encoding="utf-8") as fh:
        json.dump(data, fh)


def _sub(root, rel, old, new):
    path = os.path.join(root, rel)
    text = read(path)
    assert old in text, (rel, old)
    with open(path, "w", encoding="utf-8") as fh:
        fh.write(text.replace(old, new))


class Rendered(unittest.TestCase):
    """Render both fake owners once."""

    @classmethod
    def setUpClass(cls):
        cls.tmp = scratch_dir()
        cls.out = {}
        for owner in OWNERS:
            target = os.path.join(cls.tmp, owner)
            rs.render(load(owner), target, home=HOME)
            cls.out[owner] = target

    @classmethod
    def tearDownClass(cls):
        shutil.rmtree(cls.tmp, ignore_errors=True)

    def cfg(self, owner, name):
        return json.loads(read(self.out[owner], "config", name))

    def book(self, owner):
        return read(self.out[owner], "RULEBOOK.md")


class GoldenTests(Rendered):
    def test_matches_golden(self):
        for owner in OWNERS:
            golden = os.path.join(FIXTURES, owner, "golden")
            made = tree(self.out[owner])
            if os.environ.get("UPDATE_GOLDEN"):
                shutil.rmtree(golden, ignore_errors=True)
                for rel, text in made.items():
                    path = os.path.join(golden, rel)
                    os.makedirs(os.path.dirname(path), exist_ok=True)
                    with open(path, "w", encoding="utf-8") as fh:
                        fh.write(text)
            want = tree(golden)
            self.assertEqual(sorted(want), sorted(made), owner)
            for rel in want:
                self.assertEqual(want[rel], made[rel], f"{owner}/{rel} differs from golden")

    def test_rendering_is_deterministic(self):
        again = os.path.join(self.tmp, "again")
        rs.render(load("gym"), again, home=HOME)
        self.assertEqual(tree(again), tree(self.out["gym"]))


class TraceTests(Rendered):
    def test_every_rule_traces_to_a_config_entry(self):
        for owner in OWNERS:
            self.assertEqual(rs.check_trace(self.out[owner]), [], owner)
            rules = rs.parse_rulebook(self.book(owner))
            self.assertGreaterEqual(len(rules), 15)
            for r in rules:
                self.assertTrue(r["refs"], f"{owner} {r['id']} has no config entry")
                self.assertTrue(r["source"], f"{owner} {r['id']} has no source")

    def test_each_rule_is_in_a_config_file_not_just_the_book(self):
        """Resolve each ref by hand, independently of check_trace, for the rules that carry hard config."""
        pol = self.cfg("insurance", "gatekeeper/policy.json")
        office = self.cfg("insurance", "axiom-office.json")
        standing = self.cfg("insurance", "axiom-standing.json")
        by_title = {r["title"]: r for r in rs.parse_rulebook(self.book("insurance"))}
        self.assertIn("config/axiom-office.json#protected_paths",
                      by_title["Sensitive folders and files are the orchestrator's alone"]["refs"])
        self.assertTrue(office["protected_paths"])
        self.assertIn("config/gatekeeper/policy.json#/settings/start", by_title["Quiet hours"]["refs"])
        self.assertEqual(pol["settings"]["start"], "08:00")
        self.assertIn("config/axiom-standing.json#seed:policy-desk", by_title["policy-desk starts at L1"]["refs"])
        self.assertIn("policy-desk=L1", standing["seed"])

    def test_rule_counts_follow_the_answers(self):
        n = {o: len(rs.parse_rulebook(self.book(o))) for o in OWNERS}
        self.assertGreater(n["gym"], n["insurance"])  # bigger roster, same optional rules answered

    def test_answers_show_up_in_the_rulebook(self):
        text = self.book("insurance")
        for needle in ["America/Chicago", "20:00 to 08:00", "policyholders who agreed to email or text updates",
                       "~/agency/policyholders/**", "that coverage is guaranteed", "24 hours", "Dated 2026-11-23"]:
            self.assertIn(needle, text)
        gym = self.book("gym")
        for needle in ["21:00 to 09:00", "members under 16", "/srv/gym/work", "freezing or cancelling a membership"]:
            self.assertIn(needle, gym)

    def test_tampering_is_caught(self):
        edits = {
            "protected_paths removed": lambda d: _edit_json(d, "config/axiom-office.json", lambda j: j.pop("protected_paths")),
            "seed entry removed": lambda d: _edit_json(d, "config/axiom-standing.json",
                                                      lambda j: j.__setitem__("seed", "main=L1")),
            "policy key removed": lambda d: _edit_json(d, "config/gatekeeper/policy.json",
                                                       lambda j: j["settings"].pop("templates")),
            "agent loses a rule": lambda d: _sub(d, ".claude/agents/policy-desk.md", "[R03]", "[R-gone]"),
            "agent loses tools": lambda d: _sub(d, ".claude/agents/policy-desk.md", "tools: ", "toolz: "),
            "orchestrator loses a rule": lambda d: _sub(d, "CLAUDE-orchestrator.md", "[R06]", "[R-gone]"),
            "agent file removed": lambda d: os.remove(os.path.join(d, ".claude/agents/paperwork-checker.md")),
            "source removed": lambda d: _sub(d, "RULEBOOK.md", "Source: Q4", "Said: Q4"),
            "strength invented": lambda d: _sub(d, "RULEBOOK.md", "Strength: Blocked by code", "Strength: Guaranteed"),
            "rule id skipped": lambda d: _sub(d, "RULEBOOK.md", "### R02 ", "### R05 "),
        }
        for label, edit in edits.items():
            work = os.path.join(self.tmp, "tamper")
            shutil.rmtree(work, ignore_errors=True)
            shutil.copytree(self.out["insurance"], work)
            edit(work)
            self.assertTrue(rs.check_trace(work), f"not caught: {label}")

    def test_check_flag(self):
        buf = io.StringIO()
        with contextlib.redirect_stdout(buf):
            code = rs.main(["--check", self.out["gym"]])
        self.assertEqual(code, 0)
        self.assertIn("trace ok", buf.getvalue())


class OfficeConfigTests(Rendered):
    def schema(self):
        return json.loads(read(PLUGIN, ".claude-plugin", "plugin.json"))["userConfig"]

    def test_keys_and_values_fit_the_plugin_manifest(self):
        schema = self.schema()
        for owner in OWNERS:
            cfg = self.cfg(owner, "axiom-office.json")
            self.assertTrue(set(cfg) <= set(schema), set(cfg) - set(schema))
            for key, value in cfg.items():
                spec = schema[key]
                self.assertIsInstance(value, str)
                self.assertNotIn("\n", value)
                if spec["type"] == "boolean":
                    self.assertIn(value, ("true", "false"))
                elif spec["type"] == "number":
                    self.assertTrue(spec["min"] <= int(value) <= spec["max"])
                elif "options" in spec:
                    self.assertIn(value, spec["options"])

    def test_front_door_stays_closed(self):
        for owner in OWNERS:
            cfg = self.cfg(owner, "axiom-office.json")
            self.assertEqual(cfg["enforce_front_door"], "true")
            self.assertEqual(cfg["block_direct_turns"], "true")
            self.assertEqual(cfg["block_specialist_questions"], "true")
            self.assertEqual(cfg["peer_messages"], "orchestrator_only")

    def test_defaults_are_kept_and_channels_are_added(self):
        ins, gym = self.cfg("insurance", "axiom-office.json"), self.cfg("gym", "axiom-office.json")
        for word in rs.DEFAULT_SEND_WORDS:
            self.assertIn(word, ins["send_words"].split(";"))
        self.assertIn("instagram", gym["send_words"].split(";"))
        self.assertNotIn("instagram", ins["send_words"].split(";"))
        for prog in rs.DEFAULT_BASH_DENY:
            self.assertIn(prog, gym["bash_deny"].split(";"))
        self.assertIn("sendmail", ins["bash_deny"].split(";"))
        self.assertEqual(ins["protected_paths"], "~/agency/policyholders/**;~/agency/finance")
        self.assertEqual(gym["protected_paths"], "~/gym/members/**;~/gym/payroll/**;~/gym/billing")

    def test_send_allow_cannot_open_every_send(self):
        for bad in ("*", "**", "mcp__crm__note;*"):
            a = load("gym")
            a["contact"]["send_allow"] = [bad]
            with self.assertRaises(rs.AnswersError, msg=bad):
                rs.validate(a)

    def test_a_setup_that_fails_its_rule_trace_is_reported(self):
        real = rs.check_trace
        rs.check_trace = lambda out: ["R01: missing"]
        try:
            with self.assertRaises(rs.AnswersError):
                rs.render(load("gym"), os.path.join(self.tmp, "trace"), home=HOME)
        finally:
            rs.check_trace = real

    def test_send_allow_keeps_a_named_tool(self):
        a = load("gym")
        a["contact"]["send_allow"] = ["mcp__crm__post_note"]
        self.assertEqual(rs.validate(a)["contact"]["send_allow"], ["mcp__crm__post_note"])

    def test_no_protected_paths_when_none_named(self):
        a = load("gym")
        a["sensitive"] = []
        out = os.path.join(self.tmp, "nopaths")
        rs.render(a, out, home=HOME)
        self.assertNotIn("protected_paths", json.loads(read(out, "config/axiom-office.json")))
        self.assertIn("no data tier is set", read(out, "RULEBOOK.md"))


class StandingAndPolicyTests(Rendered):
    def test_standing_values(self):
        for owner in OWNERS:
            cfg = self.cfg(owner, "axiom-standing.json")
            a = load(owner)
            entries = dict(e.split("=") for e in cfg["seed"].split(";"))
            self.assertEqual(entries["main"], a["orchestrator"]["trust"])
            for s in a["specialists"]:
                self.assertEqual(entries[s["name"]], s["trust"])
            for level in entries.values():
                self.assertRegex(level, r"^L[0-2]$")  # never L3
            self.assertEqual(cfg["default_level"], "L0")
            self.assertEqual(cfg["max_auto_level"], "L1")
            self.assertEqual(cfg["require_proof_on_complete"], "true")
            levels = dict(e.split("=") for e in cfg["levels"].split(";"))
            self.assertEqual(sorted(levels), ["L0", "L1", "L2"])
            for cats in levels.values():
                for banned in ("spend", "scrub", "write", "*"):
                    self.assertNotIn(banned, cats.split(","))

    def test_standing_workspace_is_absolute(self):
        self.assertEqual(self.cfg("insurance", "axiom-standing.json")["workspace"], "/home/demo/agency/work")
        self.assertEqual(self.cfg("gym", "axiom-standing.json")["workspace"], "/srv/gym/work")

    def test_policy_matches_gatekeeper_format(self):
        """The same checks the Gatekeeper plugin's settings parser makes, so a bad file fails here."""
        for owner in OWNERS:
            pol = self.cfg(owner, "gatekeeper/policy.json")
            self.assertEqual(set(pol), {"settings", "send_tools"})
            s = pol["settings"]
            self.assertTrue(set(s) <= {"require_consent", "start", "end", "region_windows", "min_gap_seconds",
                                       "templates", "stop_keywords", "escalate_unrecognized_sends",
                                       "extra_send_tool_patterns", "allow_tools"})
            self.assertIs(s["require_consent"], True)
            self.assertIs(s["escalate_unrecognized_sends"], True)
            for k in ("start", "end"):
                self.assertRegex(s[k], r"^(?:[01][0-9]|2[0-3]):[0-5][0-9]$")
            self.assertNotEqual(s["start"], s["end"])
            self.assertIsInstance(s["min_gap_seconds"], int)
            self.assertTrue(0 <= s["min_gap_seconds"] <= 2678400)
            for t in s["templates"]:
                for m in string.Template.pattern.finditer(t):
                    self.assertIsNone(m.group("invalid"))
            for entry in pol["send_tools"]:
                self.assertTrue(entry["tool"].startswith("mcp__"))
                self.assertTrue({"tool", "channel", "recipient", "message"} <= set(entry))

    def test_quiet_hours_become_the_permitted_window(self):
        ins = self.cfg("insurance", "gatekeeper/policy.json")
        self.assertEqual((ins["settings"]["start"], ins["settings"]["end"]), ("08:00", "20:00"))
        gym = self.cfg("gym", "gatekeeper/policy.json")
        self.assertEqual((gym["settings"]["start"], gym["settings"]["end"]), ("09:00", "21:00"))
        self.assertEqual(gym["settings"]["min_gap_seconds"], 12 * 3600)
        self.assertEqual(gym["send_tools"][0]["tool"], "mcp__gymsms__send_sms")
        self.assertEqual(ins["send_tools"], [])

    def test_no_wording_means_everything_is_held(self):
        a = load("insurance")
        a["wording"]["approved"] = []
        out = os.path.join(self.tmp, "nowording")
        rs.render(a, out, home=HOME)
        pol = json.loads(read(out, "config/gatekeeper/policy.json"))
        self.assertEqual(pol["settings"]["templates"], [])
        self.assertIn("Every outside message waits for your yes", read(out, "RULEBOOK.md"))

    def test_no_quiet_hours(self):
        a = load("insurance")
        a["hours"]["quiet_start"] = a["hours"]["quiet_end"] = None
        out = os.path.join(self.tmp, "noquiet")
        rs.render(a, out, home=HOME)
        pol = json.loads(read(out, "config/gatekeeper/policy.json"))
        self.assertEqual((pol["settings"]["start"], pol["settings"]["end"]), ("00:00", "23:59"))


class AgentFileTests(Rendered):
    def parse(self, path):
        m = re.match(r"^---\n(.*?)\n---\n(.*)$", read(path), re.S)
        self.assertIsNotNone(m, path)
        fm = {}
        for line in m.group(1).splitlines():
            key, _, value = line.partition(": ")
            fm[key] = value
        return fm, m.group(2)

    def test_one_file_per_specialist_with_narrow_tools(self):
        for owner in OWNERS:
            a = load(owner)
            folder = os.path.join(self.out[owner], ".claude", "agents")
            self.assertEqual(sorted(os.listdir(folder)), sorted(s["name"] + ".md" for s in a["specialists"]))
            for s in a["specialists"]:
                fm, _body = self.parse(os.path.join(folder, s["name"] + ".md"))
                self.assertEqual(fm["name"], s["name"])
                self.assertEqual(set(fm), {"name", "description", "tools", "model"})
                json.loads(fm["description"])  # a valid quoted YAML string
                tools = [t.strip() for t in fm["tools"].split(",")]
                self.assertEqual(tools, rs.ROLES[s["role"]]["tools"])
                self.assertTrue(set(tools) <= set(rs.ALLOWED_TOOLS))
                for banned in ("Agent", "SendMessage", "PushNotification", "SendUserFile", "RemoteTrigger", "Artifact"):
                    self.assertNotIn(banned, tools)
                self.assertNotIn("*", fm["tools"])

    def test_prompt_states_the_front_door_rules(self):
        for owner in OWNERS:
            a = load(owner)
            for s in a["specialists"]:
                _fm, body = self.parse(os.path.join(self.out[owner], ".claude/agents", s["name"] + ".md"))
                self.assertIn("[R01] You talk only to the orchestrator", body)
                self.assertIn("[R02] Specialists cannot send", body)
                self.assertIn("Specialists never contact the owner, customers or each other", body)
                self.assertIn("password, card number or API key", body)
                self.assertIn(a["date"], body)
                self.assertIn("do not look for another way round it", body)

    def test_read_only_roles_get_no_edit_or_shell(self):
        for owner in OWNERS:
            for s in load(owner)["specialists"]:
                tools = set(rs.ROLES[s["role"]]["tools"])
                if s["role"] in ("codereview", "research", "custom"):
                    self.assertFalse({"Edit", "Write", "Bash"} & tools)
                if s["role"] in ("clientdesk", "marketing"):
                    self.assertNotIn("Bash", tools)

    def test_every_specialist_appears_in_the_rulebook_roster(self):
        for owner in OWNERS:
            text = self.book(owner)
            for s in load(owner)["specialists"]:
                self.assertIn(f"| {s['name']} | {s['role']} | {s['trust']} |", text)
                self.assertIn(f"{s['name']} starts at {s['trust']}", text)

    def test_orchestrator_below_l2_is_flagged(self):
        self.assertIn("Handing work to a helper counts as acting", self.book("insurance"))
        a = load("insurance")
        a["orchestrator"]["trust"] = "L2"
        out = os.path.join(self.tmp, "orch2")
        rs.render(a, out, home=HOME)
        self.assertNotIn("Handing work to a helper counts as acting", read(out, "RULEBOOK.md"))
        self.assertIn("main=L2", json.loads(read(out, "config/axiom-standing.json"))["seed"])

    def test_orchestrator_file(self):
        text = read(self.out["insurance"], "CLAUDE-orchestrator.md")
        self.assertIn("the only one that may send", text)
        self.assertIn("[R01]", text)
        self.assertIn("policy-desk (clientdesk)", text)

    def test_extra_tools_and_send_like_tools(self):
        a = load("insurance")
        a["specialists"][1]["tools_extra"] = ["mcp__crm__lookup_client", "Bash"]
        out = os.path.join(self.tmp, "extra")
        rs.render(a, out, home=HOME)
        fm, _ = self.parse(os.path.join(out, ".claude/agents/paperwork-checker.md"))
        self.assertEqual(fm["tools"], "Read, Grep, Glob, mcp__crm__lookup_client, Bash")
        a["specialists"][1]["tools_extra"] = ["mcp__crm__send_email"]
        with self.assertRaises(rs.AnswersError):
            rs.validate(a)
        a["specialists"][1]["tools_extra"] = ["mcp__crm__publishPost"]
        with self.assertRaises(rs.AnswersError):
            rs.validate(a)
        a["contact"]["send_allow"] = ["mcp__crm__publishPost"]
        out2 = os.path.join(self.tmp, "allowed")
        rs.render(a, out2, home=HOME)  # the owner opened it on purpose
        self.assertEqual(rs.check_trace(out2), [])
        self.assertIn("mcp__crm__publishPost", json.loads(read(out2, "config/axiom-office.json"))["send_allow"])
        self.assertIn("Exception you chose", read(out2, "RULEBOOK.md"))


class SetupTests(Rendered):
    def text(self, owner):
        return read(self.out[owner], "SETUP.md")

    def test_commands_are_only_the_expected_kinds(self):
        for owner in OWNERS:
            blocks = re.findall(r"```sh\n(.*?)```", self.text(owner), re.S)
            self.assertTrue(blocks)
            joined = "\n".join(blocks).replace("\\\n", " ")
            for line in joined.splitlines():
                line = line.strip()
                if not line:
                    continue
                self.assertRegex(line, r"^(claude plugin (marketplace (add|remove)|install|uninstall) |GK=|PROJECT=|mkdir |cp |cat |python3 )", line)
            for banned in ("sudo", "rm -", "sh -c", "| sh", "| bash"):
                self.assertNotIn(banned, joined)

    def test_install_commands_carry_every_config_value(self):
        for owner in OWNERS:
            flat = self.text(owner).replace("\\\n", " ")
            for fname, plugin in (("axiom-office.json", "axiom-office@deploy-axiom-office"),
                                  ("axiom-standing.json", "axiom-standing@deploy-axiom-standing")):
                m = re.search(r"claude plugin install " + re.escape(plugin) + r" (.*)", flat)
                self.assertIsNotNone(m)
                args = shlex.split(m.group(1))
                pairs = {}
                for i, tok in enumerate(args):
                    if tok == "--config":
                        k, _, v = args[i + 1].partition("=")
                        pairs[k] = v
                self.assertEqual(pairs, self.cfg(owner, fname), f"{owner} {fname}")

    def test_all_five_plugins_and_policy_step(self):
        text = self.text("gym")
        for plugin in ("axiom-office@deploy-axiom-office", "axiom-gatekeeper@deploy-axiom-gatekeeper",
                       "axiom-standing@deploy-axiom-standing", "axiom-tripwire@deploy-axiom-tripwire",
                       "axiom-run-receipts@deploy-axiom-run-receipts"):
            self.assertIn(plugin, text)
        self.assertIn("cp config/gatekeeper/policy.json", text)
        self.assertIn("check-policy", text)
        self.assertIn("Nothing here has been run", text)
        self.assertIn("you run each command yourself", text)

    def test_source_override_and_scope(self):
        out = os.path.join(self.tmp, "src")
        rs.render(load("gym"), out, home=HOME, sources={"office": "./local/office", "gatekeeper": "./local/gk"},
                  scope="project")
        text = read(out, "SETUP.md")
        self.assertIn("claude plugin marketplace add ./local/office --scope project", text)
        self.assertIn("claude plugin marketplace add ./local/gk --scope project", text)
        self.assertNotIn("repository name above is a placeholder", text)


class ValidationTests(unittest.TestCase):
    def bad(self, mutate, fragment=None):
        a = load("insurance")
        mutate(a)
        with self.assertRaises(rs.AnswersError) as ctx:
            rs.validate(a)
        if fragment:
            self.assertIn(fragment, str(ctx.exception))
        return str(ctx.exception)

    def test_refusals(self):
        self.bad(lambda a: a.pop("version"), "version")
        self.bad(lambda a: a["needs_yes"].__setitem__("money", False), "money")
        self.bad(lambda a: a["needs_yes"].__setitem__("deletes", False), "deletes")
        self.bad(lambda a: a["orchestrator"].__setitem__("trust", "L3"), "L3")
        self.bad(lambda a: a["specialists"][0].__setitem__("trust", "L3"), "L0, L1 or L2")
        self.bad(lambda a: a["hours"].__setitem__("timezone", "Mars/Olympus"), "time zone")
        self.bad(lambda a: a["hours"].__setitem__("quiet_end", "20:00"), "same time")
        self.bad(lambda a: a["hours"].__setitem__("quiet_start", "8pm"), "HH:MM")
        self.bad(lambda a: a["specialists"][1].__setitem__("name", "policy-desk"), "already used")
        self.bad(lambda a: a["specialists"][0].__setitem__("name", "main"), "reserved")
        self.bad(lambda a: a["specialists"][0].__setitem__("name", "Bad Name"), "lowercase")
        self.bad(lambda a: a["specialists"][0].__setitem__("role", "wizard"), "role")
        self.bad(lambda a: a["specialists"][0].__setitem__("jobs", [9]), "job numbers")
        self.bad(lambda a: a.__setitem__("specialists", []), "specialists")
        self.bad(lambda a: a.__setitem__("jobs", a["jobs"] * 2), "jobs")
        self.bad(lambda a: a["sensitive"].append("relative/path"), "absolute")
        self.bad(lambda a: a.__setitem__("workspace", "relative"), "workspace")
        self.bad(lambda a: a["wording"]["approved"].append("Pay $5 now"), "$")
        self.bad(lambda a: a["contact"].__setitem__("channels", ["Text Message"]), "channels")
        self.bad(lambda a: a["business"].__setitem__("team_size", "thirty"), "team_size")
        self.bad(lambda a: a["jobs"][0].__setitem__("detail", "two\nlines"), "one line")

    def test_secrets_are_refused_without_echo(self):
        samples = ["sk-abcdefghijklmnopqrstuvwx1234", "my password is hunter2hunter2", "api key: abc123",
                   "ghp_abcdefghijklmnopqrstuvwxyz0123456789", "card 4242 4242 4242 4242",
                   "AKIAABCDEFGHIJKLMNOP", "-----BEGIN RSA PRIVATE KEY-----"]
        for s in samples:
            msg = self.bad(lambda a, s=s: a["jobs"][0].__setitem__("detail", s), "password, key, token or card")
            self.assertNotIn(s, msg)
            self.assertNotIn("4242", msg)
            self.assertIn("jobs[0].detail", msg)

    def test_ordinary_numbers_are_not_secrets(self):
        a = load("insurance")
        a["jobs"][0]["detail"] = "About 40 a day, order 1234567890 and nothing else."
        rs.validate(a)  # a 10-digit run is not a card
        a["jobs"][0]["detail"] = "Ref 4111 1111 1111 1112"  # fails the card checksum, so it is just digits
        rs.validate(a)

    def test_render_refuses_a_folder_with_files(self):
        tmp = scratch_dir()
        try:
            with open(os.path.join(tmp, "keep.txt"), "w") as fh:
                fh.write("x")
            with self.assertRaises(rs.AnswersError):
                rs.render(load("gym"), tmp, home=HOME)
            self.assertEqual(os.listdir(tmp), ["keep.txt"])
            rs.render(load("gym"), tmp, home=HOME, force=True)
            self.assertTrue(os.path.isfile(os.path.join(tmp, "RULEBOOK.md")))
            self.assertEqual(read(tmp, "keep.txt"), "x")
        finally:
            shutil.rmtree(tmp, ignore_errors=True)

    def test_render_writes_only_inside_out(self):
        tmp = scratch_dir()
        try:
            os.makedirs(os.path.join(tmp, "box"))
            before = set(os.listdir(tmp))
            rs.render(load("gym"), os.path.join(tmp, "box", "setup"), home=HOME)
            self.assertEqual(set(os.listdir(tmp)), before)
            self.assertEqual(os.listdir(os.path.join(tmp, "box")), ["setup"])
        finally:
            shutil.rmtree(tmp, ignore_errors=True)

    def test_cli(self):
        tmp = scratch_dir()
        try:
            script = os.path.join(PLUGIN, "scripts", "render_setup.py")
            answers = os.path.join(FIXTURES, "insurance", "answers.json")
            run = subprocess.run([sys.executable, script, answers, "--out", os.path.join(tmp, "o"), "--home", HOME],
                                 capture_output=True, text=True)
            self.assertEqual(run.returncode, 0, run.stderr)
            self.assertIn("Wrote 10 files", run.stdout)
            again = subprocess.run([sys.executable, script, answers, "--out", os.path.join(tmp, "o")],
                                   capture_output=True, text=True)
            self.assertEqual(again.returncode, 2)
            self.assertIn("Cannot render", again.stderr)
            broken = os.path.join(tmp, "bad.json")
            with open(broken, "w") as fh:
                fh.write("{")
            r3 = subprocess.run([sys.executable, script, broken, "--out", os.path.join(tmp, "p")],
                                capture_output=True, text=True)
            self.assertEqual(r3.returncode, 2)
        finally:
            shutil.rmtree(tmp, ignore_errors=True)


class PurityAndSkillTests(unittest.TestCase):
    def test_renderer_has_no_network_or_process_calls(self):
        src = read(PLUGIN, "scripts", "render_setup.py")
        for banned in ("import socket", "import urllib", "import http", "import requests", "import subprocess",
                       "os.system", "os.popen", "import ftplib", "import smtplib", "import ssl", "eval(", "exec(",
                       "shutil.rmtree", "os.remove", "os.unlink"):
            self.assertNotIn(banned, src, banned)

    def skill(self):
        return read(PLUGIN, "skills", "discovery", "SKILL.md")

    def test_frontmatter(self):
        fm = re.match(r"^---\n(.*?)\n---\n", self.skill(), re.S).group(1)
        self.assertIn("name: discovery", fm)
        self.assertIn("disable-model-invocation: true", fm)
        allowed = re.search(r"allowed-tools: (.*)", fm).group(1)
        self.assertNotIn("claude", allowed)
        self.assertNotIn("Edit", allowed)
        self.assertIn("render_setup.py", allowed)

    def test_the_nine_questions_come_in_order(self):
        text = self.skill()
        body = text.split("## The questions, in this order", 1)[1].split("## Recap", 1)[0]
        items = re.findall(r"^(\d)\. (.+?)(?=^\d\. |\Z)", body, re.S | re.M)
        self.assertEqual([n for n, _ in items], [str(i) for i in range(1, 10)])
        keys = ["business and team size", "work", "contact", "quiet hours and time zone", "wording",
                "owner's yes", "sensitive", "helpers", "trust"]
        for (n, item), key in zip(items, keys):
            self.assertIn(key.lower(), item.lower(), f"question {n}")
        self.assertIn("One question per message", text)

    def test_it_refuses_secrets_and_does_not_install(self):
        text = self.skill()
        self.assertIn("Never ask for a password, card number, API key or token", text)
        self.assertIn("Please don't share that here", text)
        self.assertIn("Never run `claude plugin", text)
        self.assertIn("never edit any settings file", text)
        self.assertIn("Do not run them", text)
        self.assertIn("Write nothing until they say yes", text)
        self.assertIn("In a non-interactive run, put that notice in your final reply", text)
        self.assertIn("will ask before every hand-off", text)

    def test_example_answers_render(self):
        ex = os.path.join(PLUGIN, "skills", "discovery", "answers.example.json")
        self.assertEqual(read(ex), read(FIXTURES, "insurance", "answers.json"))
        tmp = scratch_dir()
        try:
            rs.render(json.loads(read(ex)), os.path.join(tmp, "x"), home=HOME)
        finally:
            shutil.rmtree(tmp, ignore_errors=True)


class HygieneTests(unittest.TestCase):
    def files(self):
        roots = [os.path.join(PLUGIN, "scripts"), os.path.join(PLUGIN, "skills"), FIXTURES]
        for root in roots:
            for base, dirs, names in os.walk(root):
                dirs[:] = [d for d in dirs if d != "__pycache__"]
                for n in names:
                    if not n.endswith(".pyc"):
                        yield os.path.join(base, n)

    def test_no_personal_data(self):
        emails_ok = {"axiom@deployaxiom.com"}
        for path in self.files():
            text = read(path)
            rel = os.path.relpath(path, HERE if path.startswith(HERE) else PLUGIN)
            self.assertNotIn("/Users/", text, rel)
            self.assertNotIn("percykeith", text.lower(), rel)
            for e in re.findall(r"[\w.+-]+@[\w-]+\.[\w.-]+", text):
                self.assertIn(e, emails_ok, f"{rel}: {e}")
            self.assertIsNone(re.search(r"\b\d{3}[-. )]\s?\d{3}[-. ]\d{4}\b", text), rel)
            self.assertIsNone(re.search(r"\+\d[\d -]{8,}\d", text), rel)


if __name__ == "__main__":
    unittest.main()
