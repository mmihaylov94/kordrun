---
name: dayflow-ui-review
description: Exercise the changed Dayflow Android flow on an available emulator or authorized device, capture UI evidence and report concrete usability or accessibility issues.
---

# Android UI verification

Read the task's UX acceptance criteria and applicable DESIGN.md sections/decision IDs. Compare the selected approved target, not an exploratory alternative, and scope checks to the affected UI states. This is native Android; do not use Playwright as if the app
were a web page. Use available Android UI tools or adb, and distinguish inspection from automation.

- List devices; select a specific emulator serial. Use a personal phone only when the user authorized
  testing on it. Never clear app data or uninstall an app containing their tasks for a routine review.
- Build/install the current debug APK on that selected target. Keep the serial explicit for every
  command; set ANDROID_SERIAL for a Gradle install. Do not act on whichever device happens to be first.
- Walk through the affected interactions, not just launch. For editor/list changes cover keyboard,
  long/invalid input, category selection, save/cancel/back, completion and relevant empty states.
  Check rotation/state retention, large text, light/dark and accessibility labels when affected.
- Capture screenshots and reproducible steps. Use adb shell uiautomator dump where useful, but a
  hierarchy dump alone does not establish accessibility or visual correctness.
- Save bulky screenshots/logs under ignored .dayflow/ or mobile build reports. Include concise findings
  and evidence paths in verification.md; include selected redacted evidence in the task/PR when useful.
- Restore temporary device settings changed for the test. Do not touch unrelated apps or user tasks.

Report findings by severity with screen/state, reproduction, observed result and expected behavior.
Separate defects from design preferences. If no emulator/tool is available, mark NOT RUN and provide
the small manual checklist. Never claim UI acceptance from compilation or host tests alone.
