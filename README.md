# Quality Gate Night Crew

Night Shift hackathon project: ask Tirion for a test-only repair when coverage fails, and use Omega to resume the job if the process stops. The local demo works today. The live SonarQube Cloud and GitHub workflow is still being connected. The project never merges changes.

Development tools: Tirion drafted the Omega workflow and Tirion adapter; Grok Build assisted with the sample app, integration, and tests. The local repair demo runs the real Tirion CLI.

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
