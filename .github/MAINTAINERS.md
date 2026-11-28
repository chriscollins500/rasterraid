# Maintaining RasterRaid on GitHub

## Merge and deploy

Use pull requests with separate changes for the app, Pages, and release administration when their verification differs. Link the issue, describe the public example, and retain the test result. Route user questions to Discussions, reproducible work to Issues, and vulnerability reports to the private advisory form. Use the Wiki for task guidance and the Pages release page for the current Civitai status.

The [main ruleset](rasterraid-main-ruleset.json) requires squash pull requests, an up-to-date base, resolved review threads, both Node checks, dependency review, and the aggregate CodeQL result. It binds each check to the GitHub integration observed for the repository. The code scanning rule also waits for CodeQL analysis and blocks new high or critical security findings. The single-maintainer workflow requires zero approving reviewers. Keep the two Node versions and the GitHub check names aligned with the workflow. GitHub deletes eligible head branches after merge.

Use an authorized admin session to recheck effective rules, check names, the source branch, and the affected actor before updating the live ruleset. The rule targets `refs/heads/main` with an empty bypass list. Verify the result with a passing pull request and inspect rule evaluations for a blocked merge. [Repository rules API](https://docs.github.com/en/rest/repos/rules) · [Code scanning merge protection](https://docs.github.com/en/code-security/concepts/code-scanning/merge-protection)

The `github-pages` environment accepts deployments from `main` only. The staging step checks the pinned model package sizes and hashes. After deployment, a separate read-only job verifies the manifest and payload from the normal public URL, with a short bounded wait for the CDN.

## Workflow dependencies

When adding or updating a workflow action, generate and verify the shared lockfile with GitHub's `gh actions-lock` extension. Commit the workflow and generated `.github/workflows/actions.lock` together. Dependabot can update lockfile entries in its existing GitHub Actions version-update pull requests.

```sh
gh actions-lock
gh actions-lock --verify
```

The repository Actions policy requires a lockfile for repository-authored workflows. Verify changes to Pages or release-attestation action dependencies with the corresponding approved manual workflow on `main`. [GitHub workflow lockfiles](https://docs.github.com/en/actions/how-tos/secure-your-work/lock-workflow-dependencies)

## Releases and provenance

Build the versioned Civitai source ZIP locally and verify the exact archive against the published digest and the pinned source revision. Use a GitHub draft release to upload the ZIP, checksum file, and SBOM together. Verify every staged asset and tag before publishing. The existing release workflow reproduces the ZIP independently and attests the archive and its runtime SBOM after comparing the published ZIP digest.

Enable GitHub release immutability before publishing a future release, after authorizing and testing the admin change. GitHub locks the tag and assets when an immutable release is published. Earlier releases retain their historical status. Verify the new release's immutable flag, GitHub attestation signer, repository, tag, commit and archive digest. Verify Civitai approval and the served build independently, then update the Pages live-release record with that evidence. The existing model-pack tags continue to supply their pinned files. [Immutable releases](https://docs.github.com/en/code-security/how-tos/secure-your-supply-chain/establish-provenance-and-integrity/prevent-release-changes) · [Artifact attestations](https://docs.github.com/en/actions/how-tos/secure-your-work/use-artifact-attestations/use-artifact-attestations)

## Triage and administration

The [public roadmap](../ROADMAP.md) links to the owner-managed GitHub Project. Its Roadmap view groups issues by milestone, and its Work board shows status. Attach an issue to a milestone when its scope and acceptance checks are defined. Keep delivery dates on the milestone.

The built-in auto-add workflow includes open issues from the RasterRaid repository. New items start in Todo. Link an implementation pull request to its issue to move the issue into In Progress. Closing an issue or merging a tracked pull request marks its item Done. Close issues from their own page or from a linked pull request that completes the work.

Use the repo topics, homepage, and README for discovery. Review public Insights for merged work and contributor activity. Verify administrator-only Insights and security settings from the authorized account.

Check effective secret scanning and push protection separately from the CodeQL and Dependabot results. Verify that alerts can be handled privately and that push protection covers supported secret types. Keep the existing private vulnerability reporting route under regular read-only checks.

Use standard public-repository GitHub-hosted runners and minimal job permissions. Read the applicable GitHub billing rules before adding an artifact storage surface or a metered product. Require an effective spending stop at $0 for the product and scope before using metered capacity. Public Packages and GHCR qualify for free public use when an installable artifact warrants them. RasterRaid currently installs through Civitai and verifies a source ZIP and two pinned model packs, so a second registry has no release role. Node runs the contributor workflow locally. A container or Codespace would add a second environment to maintain without replacing either tested installation path. [Actions billing](https://docs.github.com/en/actions/concepts/billing-and-usage) · [Packages billing](https://docs.github.com/en/packages/learn-github-packages/introduction-to-github-packages#about-billing-for-github-packages) · [Spending controls](https://docs.github.com/en/billing/how-tos/set-up-budgets)
