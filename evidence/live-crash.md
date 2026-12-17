# Live repair and crash recovery — December 17, 2026

[Delivery-window draft PR](https://github.com/akash-arelli/quality-gate-night-crew/pull/1) in the public sample application. This is the interactive crash exercise, **not** the six-hour unattended shift.

- **17:29:32 UTC — Scout:** [Original CI run](https://github.com/akash-arelli/quality-gate-night-crew/actions/runs/50113304815) on `e77aeb6c137b7bc4533a11bd3a54be6480d78a7a`. Tests passed; SonarQube analysis `4973359f-52c1-420b-ace5-4d897c2e60c2` failed only `new_coverage` (47.1%, threshold 80%).
- **17:29:33 UTC — Repair:** Omega invoked Tirion once to select boundary test cases against the delivery-window contract. The resulting [candidate commit](https://github.com/akash-arelli/quality-gate-night-crew/commit/eb2333aa67e7473acc62f53d1ce6653bb1d9220f) adds one test file with ten cases.
- **After the push — Crash:** the driver sent `SIGKILL` after GitHub accepted the commit and before Omega checkpointed Publish.
- **17:30:13 UTC — Resume:** Omega resumed Publish, then reconciled `eb2333aa67e7473acc62f53d1ce6653bb1d9220f` against the remote branch. The candidate was not generated or pushed again.
- **17:31:47 UTC — Verify:** [Candidate CI run](https://github.com/akash-arelli/quality-gate-night-crew/actions/runs/50114498775) passed tests and SonarQube. Analysis `e50b6482-4153-4ab6-ab75-bd1821924a5f` reported 100.0% new-code coverage on that exact head. The PR remained a draft.

In a separate [contract review PR](https://github.com/akash-arelli/quality-gate-night-crew/pull/2), the crew recorded “Tests did not pass” and did not ask Tirion to change the application behavior.

Two earlier model proposals were rejected by local assertions and never pushed. The successful version separates the product contract (expected behavior) from the model's work (selecting test cases).

## SonarQube checked the worker itself

The [first main scan of the live worker](https://github.com/akash-arelli/quality-gate-night-crew/actions/runs/50115030687) passed tests and coverage but flagged JavaScript rule `S2871` in two input validators. Tirion proposed an explicit string comparator for both sorts. We applied the change without changing the quality gate, exclusions, or thresholds.
