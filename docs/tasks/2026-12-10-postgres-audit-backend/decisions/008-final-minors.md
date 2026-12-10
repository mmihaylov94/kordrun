# Decision 008: final review minors

The final review (agents/028) closed the gate, on condition of the Windows full check and hosted CI, and listed three
optional minors and a nit. All four are accepted and applied by the coordinator, because each is a one-line test or doc
change:
- m1: retry only GET and HEAD, and correct the comment.
- m2: drop the 4 s bound, which could flake on Windows CI; the insecure-service-url assertion alone detects the regression.
- m3: state the docs-review scope in roadmap row 13.
- Nit: comment placement.
The failing request in evidence/007 was a GET, so m1 keeps the decision 007 protection. Evidence: evidence/009.
