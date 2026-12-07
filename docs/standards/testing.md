# Test Standard

Purpose: How to place, write, mark, and run tests.

Read when: You write or change a test.

The test rules are in [AGENTS.md](../../AGENTS.md) section 8.3. This file gives the method.

## 1 Toolchain

| Language | Tool |
| :--- | :--- |
| TypeScript | Vitest |
| Python | pytest |

## 2 Location and Names

2.1 Put a package test in the package. The Python package tests are in `backend/packages/workflow/tests/`.
2.2 Put a repo-wide Python test flat in `backend/tests/`. Do not create subfolders such as `backend/tests/unit` or `backend/tests/integration`.
2.3 Name a Python test file `test_<name>.py`.
2.4 Put a TypeScript test beside its source file. Name it `<name>.test.ts`, or `<name>.test.tsx` in `frontend/packages/<name>/` or `frontend/shell/`.
2.5 Vitest runs these paths only:
- `frontend/**/*.test.{ts,tsx}`
- `.pi/extensions/*/src/**/*.test.ts`

2.6 Name each test for the behavior that it proves.

## 3 Journey Tests

3.1 Write a journey test for each user flow. A journey test has ordered steps in one test function.
3.2 Put the step functions in a support module next to the test. The journey file in `backend/packages/workflow/tests/` uses this pattern.
3.3 Check the result of each step before the next step starts.
3.4 Do not write a second test that repeats the steps of another test.

## 4 Live Tests

4.1 Mark a test with `@pytest.mark.live` only when it calls a local model or needs the running stack.
4.2 Pytest runs with `--strict-markers`. An unknown marker fails the run.
4.3 A `live` test fails when a service does not answer. It does not skip.
4.4 `make test FAST=1` deselects the `live` tests with `-m "not live"`.
4.5 `make test` starts the stack with `make up RELOAD=1`. Then it runs the `live` tests.
4.6 The live journey files in `backend/packages/workflow/tests/` end with `_live.py`.

## 5 Cleanup

5.1 A test that writes to a database deletes its own rows as its last step.
5.2 Put the deletion in a `finally` block. The deletion then runs after a failure.
5.3 Use `tmp_path` for every file that the test writes.

## 6 Test Rule Checker

6.1 `bin/check-tests.py` checks the test rules. `make test` runs it. The post-edit hook runs it on each edited file.
6.2 The checker uses these rule ids: `mock`, `skip`, `fallback`, `marker`, `browser`, `cloud`, and `location`.
6.2.1 The `cloud` rule checks live Python files only.

6.3 A test that has a real need for an exception adds an entry to `.config/tests-allow.toml`.
6.4 Each entry has the keys `path`, `rule`, and `reason`. Write the reason in plain words.
6.5 The checker fails on a stale entry. Remove an entry when its test no longer needs it.
6.6 The `backend/conftest.py` file has allow-list entries for the `location` and `fallback` rules. It loads the coverage and timing report plugin.

## 7 Fixing a Defect

7.1 Write a failing regression test first.
7.2 Fix the code. Then run the test again until it passes.
7.3 If a test is wrong, fix the test. State the reason in the commit body.
7.4 Assert the behavior that the user sees. For example, assert that the camera does not move when the panel opens. A test of a helper result alone does not protect the behavior.
7.5 Do not copy the current behavior into a test as a rule. Before you keep an assertion, make sure it states the behavior that the owner wants.

## 8 Recording the pi Stream

8.1 `backend/packages/workflow/tests/record_pi_stream.py` records real pi output into `backend/packages/workflow/tests/golden/pi_stream.jsonl`.
8.2 Only the owner runs this script. Agents do not run it.
8.3 The steps in `backend/packages/workflow/tests/steps_agent.py` read the golden file as fixed input.

## 9 Commands

| Command | Purpose |
| :--- | :--- |
| `make test FAST=1` | Run all checks and all tests that are not marked `live`. No model call and no live stack. |
| `make test` | Run `make up RELOAD=1`, then all checks and all tests. Claude Code asks the owner to confirm first. |
| `make test COV=1` | Run checks and tests with coverage. |
| `uv run pytest <path>` | Run one Python test file or folder. |
| `pnpm exec vitest run <path>` | Run one Vitest file or folder. |
| `pnpm exec vitest run --coverage` | Run Vitest with coverage. It uses `@vitest/coverage-v8`. |

9.1 With `COV=1`, each test has its own coverage context. The run prints the missing lines of each file.
9.2 Pytest prints the duration of each test that takes 0.05 seconds or more. It prints a table of the slowest tests at the end.
