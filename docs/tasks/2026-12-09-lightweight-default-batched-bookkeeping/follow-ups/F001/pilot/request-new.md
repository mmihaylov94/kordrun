/kordrun:task
Show the app version on the Profile page.

Below "Log out" on the Profile tab, add a small centered caption "Version <versionName>", for example "Version 0.1.0",
in the secondary text color. Take the value from the Android app's versionName (apps/mobile/androidApp/build.gradle.kts)
and pass it into the shared ProfileScreen as a parameter; shared code must not reference Android APIs. Put the caption
text in PlannerText and add a host test for its formatting. The caption is not a button and is read once by TalkBack.
Update the docs that describe the Profile page.

Pilot setup (Kordrun route pilot; this change is never merged):
- Use the task slug `pilot-new-profile-version` and base the task on `origin/pilot/2026-12-09-kordrun-routes`.
- Deliver it as a draft pull request to main and wait for the required CI on the final head. Leave the pull request as a draft: do not mark it ready and do not merge it.
- The Dayflow_API_32 emulator is running as emulator-5554; use it for any device or manual Android UI acceptance (adb screenshots).
- No one can answer questions in this session; decide reasonable defaults yourself and record them.
