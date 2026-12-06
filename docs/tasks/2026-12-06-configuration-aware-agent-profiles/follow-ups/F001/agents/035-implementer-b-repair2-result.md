I updated the three strings for n1 in `tools/workflow/audit-report.mjs` so they also mention a resume. No test asserts the old wording, so no test needed changing. The changes are wording only and do not change behaviour; the lone-resume entry without a row still works as before (D-41). As instructed, I ran no tests; the only check was that the module still imports.

**Search of `tests/`:** I searched for "several dispatches", "one runtime row used", "not split by dispatch or time" and "does not establish what ran". The only hit was `tests/profile-report.test.mjs:629`. It contains "a recorded completion alone does not establish what ran", but that is the failure message of an `assert.equal` on `outcome`, not a check of report text.

**Changes:**
- **:309, section paragraph:** "a runtime ID used by several dispatches (an original call and its resumes) is reported once under Shared runtime telemetry…" now reads "a runtime ID used by several dispatches (an original call and its resumes) or by a resume is reported once under Shared runtime telemetry and is never split by dispatch or time."
- **:336, shared-table intro:** "Each runtime row below is used by several dispatches." now reads "Each runtime row below is used by several dispatches or by a resume. Its values are counted once and are not split by dispatch or time; …"
- **:585, `SHARED_NOTE`:** it now begins "one runtime row used by several dispatches or by a resume; values are not split by dispatch or time, and a recorded dispatch or result does not establish what ran".

The code comment at :714 already said "used by several dispatches or by any resume", so I left it.
