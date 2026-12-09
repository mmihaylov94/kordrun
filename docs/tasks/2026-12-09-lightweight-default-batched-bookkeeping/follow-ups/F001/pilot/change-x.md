Show the app version on the Profile page.

Below "Log out" on the Profile tab, add a small centered caption "Version <versionName>", for example "Version 0.1.0",
in the secondary text color. Take the value from the Android app's versionName (apps/mobile/androidApp/build.gradle.kts)
and pass it into the shared ProfileScreen as a parameter; shared code must not reference Android APIs. Put the caption
text in PlannerText and add a host test for its formatting. The caption is not a button and is read once by TalkBack.
Update the docs that describe the Profile page.
