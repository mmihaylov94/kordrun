# F001 reproductions (before any fix)

Observed on the PR head `42caa7080acd73f6eab8e23be102f490e88794f1`, Windows 11 local, Node v26.13.1 , Git Bash from the Git installation.
Scripts are copied under [repro/](repro/); they run offline. The CI script uses the pure `normalize`/`evaluateReadiness` with the
existing test fixtures, and the Git Bash script runs a harmless argv-printing probe. Each script was run from the repository
root, from a scratch copy under the ignored scratch directory; the copies here are identical.

## Findings 1 and 2: `node repro-ci.mjs`

```text
F1a ruleset integration_id, StatusContext same names: {
 "decision": "ready",
 "reasons": [],
 "required": [
  {
   "context": "Workflow tooling checks (Linux)",
   "integration_id": 15368
  },
  {
   "context": "Workflow tooling checks (Windows)",
   "integration_id": 15368
  }
 ]
}
F1b legacy app_id, StatusContext same name: {
 "decision": "ready",
 "reasons": [],
 "required": []
}
F2 skipped applicable workflow, no checks, no exclusion: {
 "decision": "ready",
 "reasons": [],
 "required": []
}
F2 neutral: {"decision":"ready","reasons":[],"required":[]}
F2 something_new: {"decision":"ready","reasons":[],"required":[]}
```

- F1a: rulesets require both checks from integration 15368 (GitHub Actions). Only same-name `StatusContext` successes exist, and the result is `ready`.
- F1b: legacy protection requires `app_id` 15368 for the Linux check. A same-name `StatusContext` success gives `ready`, and the provider is lost: the printed `required` field is the ruleset list (empty here), and legacy checks are kept as names only (`statusChecksOf`).
- F2: an applicable workflow whose only run on the head is `skipped`, `neutral` or an unrecognised conclusion, with no checks, an empty `expected_checks` and no exclusion, gives `ready`.

## Finding 3: `node repro-gitbash.mjs` (the repository root is redacted as `<root>`)

```text
rendered (cwd redacted): cd -- '<root>' && 'node' '.kordrun/f001/argv-probe.mjs' '/probe-leading-slash' '--opt=/x/y' '/a:/b' '//double' '-I/inc' 'C:/kept' 'key=/v' 'plain'
CHANGED  "/probe-leading-slash" -> "C:/Program Files/Git/probe-leading-slash"
CHANGED  "--opt=/x/y" -> "--opt=X:/y"
CHANGED  "/a:/b" -> "a:/b"
CHANGED  "//double" -> "/double"
CHANGED  "-I/inc" -> "-IC:/Program Files/Git/inc"
same     "C:/kept" -> "C:/kept"
CHANGED  "key=/v" -> "key=V:/"
same     "plain" -> "plain"
```

Git Bash (MSYS) rewrote six of the eight values: the leading slash, `--opt=`, a colon path list, a doubled slash, `-I/` and `key=/`.

## Feasibility of a per-command prefix: `node feasibility-gitbash.mjs`

```text
status 0 all literal: true
exit status with prefix: 7
variable in the calling shell afterwards: after: [unset]
```

Prefixing the program with `MSYS_NO_PATHCONV=1 MSYS2_ARG_CONV_EXCL='*'` gives the following:
- All ten values, including `x;/y` and `/`, arrive literally.
- The exit status 7 is preserved.
- The assignments are scoped to that one command by bash semantics.

The last output line only shows that a separate shell does not have the variable, which is trivially true. It is not evidence about child processes, which inherit the variables.
