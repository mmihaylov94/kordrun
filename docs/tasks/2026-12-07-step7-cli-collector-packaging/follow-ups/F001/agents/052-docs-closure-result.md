<!-- Coordinator note: # D052 result: W-docs, closure corrections (F001), as returned. -->

D052 result: W-docs closure

Both D051 corrections are applied in `docs/USER_WORKFLOWS.md` and `docs/AGENT_AUDIT.md`. I did not read the D051 review or check the code; the text follows the D052 brief. This is the exact diff.

**1. `collector-unmanaged`**
- USER_WORKFLOWS: "one that holds `install.json` or `app` is refused as `collector-unmanaged`." became "one that holds `install.json` or an `app` folder is refused as `collector-unmanaged` (a file or link named `app` is refused as `collector-dir-not-empty`)."
- AGENT_AUDIT: "`collector-unmanaged` still applies when it holds `install.json` or `app`, and an interrupted…" became "…when it holds `install.json` or an `app` folder (a file or link named `app` is refused as `collector-dir-not-empty`), and an interrupted…"

**2. Linked install directory and `collector-dir-kept`**
- USER_WORKFLOWS: "unrelated entries are kept and the directory with them, with the warning `collector-dir-kept` (the collector is still reported removed)." became "unrelated entries are kept and the directory with them. A linked install directory (symbolic link or junction) is never removed: its owned entries go and the link stays. The warning `collector-dir-kept` is shown whenever the directory is left in place (unrelated entries remain, or it cannot be removed because it is a link or still in use); the collector is still reported removed."
- AGENT_AUDIT: "unrelated entries are kept and reported with the warning `collector-dir-kept`, and the collector is still reported removed." became "unrelated entries are kept. A linked install directory (symbolic link or junction) is never removed: its owned entries go and the link stays. The warning `collector-dir-kept` is shown whenever the directory is left in place (unrelated entries remain, or it cannot be removed because it is a link or still in use), and the collector is still reported removed."

I made no other edits, and none to the roadmap or README.
