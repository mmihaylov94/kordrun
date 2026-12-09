Add "Copy week as text" to the Weekly tab.

Add a Copy action to the Weekly top bar that copies the visible week's tasks to the clipboard as plain text: one line
per day heading ("Mon 7 Dec"), then one line per task ("[x] Title" when done, "[ ] Title" otherwise, with " (due Fri)"
when it has a deadline), in the order shown on screen. Show the snackbar "Week copied". The text formatting lives in
shared code with host tests; copying to the clipboard is an Android platform implementation behind a small shared
interface that the app supplies, so shared code does not reference Android APIs. Update the docs that describe the
Weekly tab and the platform boundary.
