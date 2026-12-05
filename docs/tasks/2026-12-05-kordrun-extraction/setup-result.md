# Private setup result

Recorded 2026-12-05. Repository: https://github.com/mmihaylov94/kordrun (PRIVATE).

The tested extraction was committed and pushed privately. No npm package was published. The local
archive is `dist/kordrun-0.1.0-dev.0.tgz`; it is ignored by Git. Historical audits and the working
Dayflow collector remain in Dayflow. The selected config name is `kordrun.config.json`.

## GitHub protection

The request to create `Protect main`, requiring a PR, both tooling checks, an up-to-date branch,
resolved conversations and no deletion/force-push, returned HTTP 403:

> Upgrade to GitHub Pro or make this repository public to enable this feature.

The owner explicitly requires private distribution, so visibility remains private. No account upgrade
or public visibility change was attempted. Required merge checks are not enforced. This is a GitHub
account limitation, not an automatic approval-review rejection. Step 4's protection gate remains open;
private packaging and extraction are delivered. Do not silently represent the gate as completed.

## CI and archive evidence

The first immediate dispatch returned 404 while GitHub indexed the new workflow. After it appeared,
run [47506337296](https://github.com/mmihaylov94/kordrun/actions/runs/47506337296) started on `1475f32`.
Linux passed; Windows was still running when these final setup notes were prepared. That observation
does not certify the follow-up commit. The final source revision will receive its own dispatch;
[GitHub Actions](https://github.com/mmihaylov94/kordrun/actions/workflows/workflow-tools.yml) records
its exact SHA and final results. No repeated local full-suite run is needed for these documentation
changes and the package-only test alias; the package test is rerun for the final archive contents.

## Remaining work

- Step 4: obtain private-repository protection support or explicitly accept manual merge checks.
- Step 5: implement and integrate the reusable config loader; the contract is still design only.
- Steps 6-9: generalized Claude plugin, operational package commands, collector installation/update,
  permission settings and Windows/Linux acceptance. No generalized `kordrun` command exists yet.
- Step 10: migrate Dayflow and a second project after real acceptance. Keep the working copies meanwhile.
- F-02 through F-05 retain their recorded acceptance gates. Central database work comes later.
