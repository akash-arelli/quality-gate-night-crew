# Quality Gate Night Crew

Night Shift hackathon project: ask Tirion for a test-only repair when coverage fails, and use Omega to resume the job if the process stops. The project never merges changes.

Development tools: Tirion drafted the Omega workflow, headless adapter, live gate policy, and the delivery-window demo feature. Grok Build assisted with implementation, corrections, and tests. The repair worker invokes the real Tirion CLI.

[Live crash recovery evidence](evidence/live-crash.md): SonarQube new-code coverage went from 47.1% to 100.0%, with one Tirion invocation in the successful workflow and a restart after the push.

## Local baseline

With Node.js 22.18 or later:

```sh
npm ci
npm test
npm run coverage
```

The tests cover a small synthetic parcel app and the SonarQube evidence reader. The reader's tests use fixture API responses, not a live Cloud project.

## Run the local Tirion + Omega demo

With Tirion on `PATH` and configured for a local model:

```sh
npm run demo:local
```

Set `TIRION_BIN` if Tirion isn't on `PATH`. If you configured the model in an isolated Tirion home, also set `TIRION_HOME` and `TIRION_SETTINGS_PATH`. The worker runs Tirion in offline mode, asks it for test cases, validates its JSON, and renders a test file from those cases. It doesn't execute model-generated code directly.

The demo measures a real red Node coverage gate, runs Tirion once, then kills the Omega process after its repair checkpoint. A fresh process resumes verification and must pass both line and branch coverage on the same candidate revision. It prints the evidence directory under `runs/`. This is a local coverage gate, **not** a SonarQube Cloud result. For a fast, model-free regression run, use `npm run demo:local -- --fixture`.

## Connect a personal SonarQube Cloud project

1. Publish the repo under a personal GitHub account and import it into SonarQube Cloud. Use CI-based analysis rather than automatic analysis so the scanner can import LCOV.
2. Set GitHub Actions repository variables `SONAR_ORGANIZATION` and `SONAR_PROJECT_KEY`, and set the repository secret `SONAR_TOKEN`. Do not put the token in source or logs.
3. Run the Quality workflow on `main` before creating the demo PR. Confirm the green gate in the SonarQube Cloud project. The workflow scans same-repository demo PRs, checks out their exact head, and uploads a `sonar-evidence` artifact containing the scanner task ID tied to that head.
4. In Tirion, connect this workspace to the same personal SonarQube Cloud project with `/config vortex`.

The local demo proves recovery on local evidence. It does not replace the live SonarQube quality gate or the six-hour unattended run required for submission.

## Live Night Crew

The live worker can act only on a same-repo PR into `main` whose head branch is named `nightshift/demo-*`. Use that prefix only for a personal demo branch you want the crew to modify. The worker requires the personal GitHub CLI profile and the local Tirion setup above. No SonarQube token is needed on the worker: trusted CI produces a PR/SHA/analysis receipt, and the worker asks SonarQube for that analysis's gate.

```sh
# One pass for a specific opt-in PR
NIGHTSHIFT_PR=1 npm run shift
# Start a separate six-hour campaign over all opt-in PRs
NIGHTSHIFT_CAMPAIGN=overnight NIGHTSHIFT_HOURS=6 npm run shift
```

Scout checks that the original commit's tests passed and the only red SonarQube condition was `new_coverage`. Tirion's repair is saved as an input/output receipt and rendered into one test file. The worker runs the tests, publishes a normal fast-forward commit on the opt-in PR branch, and waits for tests and the `new_coverage` gate on the exact candidate. If the branch moves, the verdict is unsupported, or evidence is stale or missing, no green verdict is issued.

For the live pull-the-plug demo, use `NIGHTSHIFT_PR=1 NIGHTSHIFT_CAMPAIGN=crash-demo npm run demo:live` on an eligible red PR, with a fresh campaign name. The driver kills Omega after GitHub accepts the push but before the Publish checkpoint, then starts it again. It checks that Omega reconciles the existing candidate without re-running Tirion or pushing again. Run this separately from the unattended shift. `runs/<campaign>/` holds checkpoints, the timestamped shift log, per-job evidence and the morning report. Run one worker per campaign.
