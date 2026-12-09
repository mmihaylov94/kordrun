/kordrun:task
Add "Copy week as text" to the Weekly tab.

Add a Copy action to the Weekly top bar that copies the visible week's tasks to the clipboard as plain text: one line
per day heading ("Mon 7 Dec"), then one line per task ("[x] Title" when done, "[ ] Title" otherwise, with " (due Fri)"
when it has a deadline), in the order shown on screen. Show the snackbar "Week copied". The text formatting lives in
shared code with host tests; copying to the clipboard is an Android platform implementation behind a small shared
interface that the app supplies, so shared code does not reference Android APIs. Update the docs that describe the
Weekly tab and the platform boundary.

Pilot setup (Kordrun route pilot; this change is never merged):
- Use the task slug `pilot-esc-copy-week` and base the task on `origin/pilot/2026-12-09-kordrun-routes`.
- Commit locally only: do not push and do not open a pull request.
- The Dayflow_API_32 emulator is running as emulator-5554; use it for any device or manual Android UI acceptance (adb screenshots).
- No one can answer questions in this session; decide reasonable defaults yourself and record them.
