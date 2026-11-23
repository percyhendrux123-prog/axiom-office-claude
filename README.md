# Axiom Office for Claude Code

One Claude Code plugin, `axiom-office`, that shows the orchestrator and every subagent or teammate in a pane, and keeps the owner talking to the orchestrator only: specialists cannot send outside or read protected data.

```sh
claude plugin marketplace add percyhendrux123-prog/axiom-office-claude
claude plugin install axiom-office@deploy-axiom-office
```

(The repository name is a placeholder until the repo is published. Use a local clone's path in the meantime.)

`/axiom-office:discovery` interviews the owner and writes the rulebook and the exact configuration for the Office and its rule plugins; the owner runs the install commands it prints. See [Discovery](claude-plugin/office/README.md#discovery-write-the-rulebook-and-the-configuration).

What it does, the settings, the privacy limits and the known gaps are in [claude-plugin/office/README.md](claude-plugin/office/README.md).

Layout: the plugin is `claude-plugin/office/`, the marketplace is `.claude-plugin/marketplace.json` (`deploy-axiom-office`), the tests are `claude-plugin/tests/`, and the icon is drawn by `claude-plugin/scripts/make_icon.py`.

MIT. Deploy Axiom, https://deployaxiom.com.
