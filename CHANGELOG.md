# Changelog

## 0.1.1

- The shell rules now see commands behind `if`, `for`, `{ }` and `find -exec`, `curl` data flags written together or across lines, and the Monitor tool.
- `mail`, `sendmail`, `mutt` and `msmtp` are refused by default, as are tools named with `reply`, `dm` or `tweet`, and the CronCreate and ScheduleWakeup tools.
- Protected paths are also caught through `cd`, wildcards, `$PWD`, redirects, a search that names no folder, and either Unicode spelling of an accented name.
- A protected entry that cannot be resolved, or a call naming too many paths to follow, is refused instead of passing.
- A relative path from a specialist is refused when its working folder can't be read.
- A quoted wildcard is read as a plain file name, and the value of a `curl` option is not read as another option.
- Discovery refuses a `send_allow` entry that would open every send.
- The README and manifest descriptions now say what is refused. Added SECURITY.md, tests in CI and more Known limits.
