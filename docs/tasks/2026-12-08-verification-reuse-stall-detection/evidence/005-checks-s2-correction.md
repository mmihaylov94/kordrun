# Correction to evidence/004-checks-s2.md (D024)

The step 4 section of 004 lists its standalone-run test lines in an empty code block: my report script matched only unindented lines, and the lines are indented under the suite. The facts in 004 are unchanged (exit 0, 17 tests, 17 pass, 0 fail, 0 skipped, node duration_ms 84948, elapsed 89 s, same snapshot). The AC-13 tests as printed by that single standalone run of `node --test tests/kordrun-recovery.test.mjs`:

```
  ✔ AC-13: an update that dies after plugin-retired is restored by kordrun recover, whole release and nothing left behind (9118 ms)
  ✔ AC-13: an update that dies after plugin-published is restored by kordrun recover, whole release and nothing left behind (10892 ms)
  ✔ AC-13: an update that dies after collector-stopped is restored by kordrun recover, whole release and nothing left behind (8931 ms)
  ✔ AC-13: an update that dies after app-renamed is restored by kordrun recover, whole release and nothing left behind (9050 ms)
  ✔ AC-13: an update that dies after install-json-replaced is finished by kordrun recover, whole release and nothing left behind (8577 ms)
  ✔ AC-13: an update that dies after collector-started is finished by kordrun recover, whole release and nothing left behind (8616 ms)
  ✔ AC-13: any other mutating command first recovers an interrupted update, then stops with exit 1 and names the command to run again (11479 ms)
  ✔ AC-13: an update that dies once the old collector has stopped does not leave the service dead: recover starts the previous collector again (8913 ms)
  ✔ AC-13: an init that dies after plugin-published is finished by kordrun recover (4179 ms)
  ✔ AC-13: an init that dies after app-renamed is finished by kordrun recover (4153 ms)
  ✔ AC-13: an init that dies after install-json-replaced is finished by kordrun recover (4119 ms)
  ✔ AC-13: an init that dies after collector-started is finished by kordrun recover (5911 ms)
  ✔ AC-13: recover with nothing to recover changes nothing and exits 0 (4671 ms)
```
