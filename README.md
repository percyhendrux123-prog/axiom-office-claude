# Axiom Office for Claude Code

One Claude Code plugin, `axiom-office`, that shows the orchestrator and every subagent or teammate in a pane, and keeps the owner talking to the orchestrator only: specialists are refused send tools, send commands and the paths you protect. It reads tool names and command lines; it is not a sandbox.

```sh
claude plugin marketplace add percyhendrux123-prog/axiom-office-claude
claude plugin install axiom-office@deploy-axiom-office
```

`/axiom-office:discovery` interviews the owner and writes the rulebook and the exact configuration for the Office and its rule plugins; the owner runs the install commands it prints. See [Discovery](claude-plugin/office/README.md#discovery-write-the-rulebook-and-the-configuration).

Example: with `protected_paths` set to `~/clients`, a subagent that tries to read `~/clients/list.csv` is refused and told to ask the orchestrator, while the orchestrator can read it.

What it does, the settings, the privacy limits and the known limits are in [claude-plugin/office/README.md](claude-plugin/office/README.md).

Layout: the plugin is `claude-plugin/office/`, the marketplace is `.claude-plugin/marketplace.json` (`deploy-axiom-office`), the tests are `claude-plugin/tests/`, and the icon is drawn by `claude-plugin/scripts/make_icon.py`.

## Known limits

The rules judge tool names and command lines. A script, another language, a web fetch or a tool with an unusual name can get past them, and split-pane teammates are not covered. The full list is in [the plugin README](claude-plugin/office/README.md#known-limits).

MIT, see [LICENSE](LICENSE). Deploy Axiom, https://deployaxiom.com.
