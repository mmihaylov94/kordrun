> Extraction note: this imported guide describes the existing Dayflow implementation. Agent definitions are inactive under `templates/dayflow/`. Generalized Kordrun setup is not implemented; see [README](../README.md) and [extraction notes](EXTRACTION.md).

# Agent and skill source review

Reviewed 2026-12-03. Inventory came from the repositories' recursive trees at the pinned commits below.
Read the definitions for discovery; examined the reusable workflow/test/review/commit guidance in
more detail. Helpers tied to web stacks were not ported. No source repositories were changed.

## Inventory

| Repository and revision | Agents | Skills |
| --- | --- | --- |
| [duenote](https://github.com/mmihaylov94/duenote/tree/7a9ae0a5d2f46b84cc284446b6b465b360efc07e/.claude) at 7a9ae0a | brand-asset, code-reviewer, documentation-reviewer, marketing-video, test-author, test-data-seeder, video-qc | batch, brand-assets, ci-check, commit, design-review, i18n-check, marketing-video, skill-review, smoke, test; nested branding skill: video-audio |
| [my-portfolio](https://github.com/mmihaylov94/my-portfolio/tree/0c3baf76ed494b1951c4de73a3866852f6d63330/.claude) at 0c3baf7 | None in .claude/agents | knowledgebase-articles |
| [mk_portfolio](https://github.com/mmihaylov94/mk_portfolio/tree/adf7f6c2ae1b796ca74a77202714c968ea3caec6/.claude) at adf7f6c | code-reviewer, content-reviewer, documentation-reviewer, test-author | ci-check, commit, content, deploy, design-review, i18n-check, seo-check, skill-review, smoke, test, theme |

## What Dayflow reuses

| Source pattern | Dayflow adaptation |
| --- | --- |
| DueNote batch stage ordering | Explicit task coordinator, adding independent plan critique and immutable task history |
| Both code-reviewers | Read-only review, evidence and prioritized findings; Kotlin/storage/UI conventions replace web conventions |
| Both test-authors | Test-only ownership, regression behavior and product-bug handoff; commonTest/Robolectric replace Node/Vitest/Playwright |
| Both documentation-reviewers | Focused documentation updates, concise guidance and truthful implementation/verification status |
| Both commit skills | Inspect first, explicit staging and reviewed changes; new feature branches and authorized PR delivery replace dev-only/no-push rules |
| Test and ci-check skills | Scope-aware checks plus freshness evidence; exact-head remote verification rather than treating local approximations as all CI |
| Design review and smoke | Native Android walkthrough with evidence and device targeting; no browser-specific tool assumptions |
| MK skill-review | Small local configuration validator and helper tests, not an automatic retrospective after every task |
| my-portfolio knowledgebase-articles | Concise, self-contained factual writing; no ingestion/vector-store skill needed for this app |

## Deliberately omitted

Web translation/SEO/content/theme/deployment, marketing media, brand generation, database seeding and
client-specific rules do not serve the current Android release. Neither portfolio's dev-branch policy,
coverage percentages, infrastructure commands nor permission allow lists belong in Dayflow.

The original commit instructions require dev and forbid pushing; copying them unchanged would directly
contradict this task. Dayflow's publication permission is explicit in the task workflow, without granting
blanket shell permissions. Fresh sessions, plan-critic and append-only task records are new additions.
