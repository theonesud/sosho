# Flow Build Log

Date: 2026-12-04. Branch: `refactor`. Nothing is pushed.

The build follows `docs/node-design.md` and AGENTS.md rule 4.6. After each step, the coordinator evaluates the diff and runs the checks again.

## Step 1: Model and Check

Commits:

- `e1f68eb` docs: the design and the AGENTS.md index row.
- `1698562` build(strata): RustingStrata `db324c5`. The JSON schema output is enforced.
- `3bbd2e5` fix(config): the comment check passes. The generator writes the strata image line.
- `a541d73` feat(flow): types, model, port derivation, `check_workflow`.
- `765047d` fix(flow): template settings for Function nodes, and the `wired_and_fixed` check.
- `bc0443f` docs(agents): rule 4.6.
- `920baad` docs(flow): rule 3.9.

Evaluation findings, all fixed:

- A subagent removed `{name}` support for Function settings. It was restored in `765047d`.
- An input with a wire and a fixed value was not reported. Fixed in `765047d`.

Checks: `make test FAST=1` exit 0. The flow tests pass: 32 passed.

## Step 2: Runner

Commits:

- `674fe28` feat(flow): the dataflow runner, run records, rerun, `make_list`, `convert_type`.
- `b8ab54b` fix(flow): the review fixes below.

Evaluation findings, all fixed in `b8ab54b`:

- Ready nodes ran in waves. A slow node delayed the successors of a fast node. Now each node runs as a child DBOS workflow. The child sends its result to the run, and the run receives one result at a time. The receive results are recorded, so a replay follows the same path.
- An optional Start input with no value made the run fail.
- A rerun was accepted while the run was still in progress.
- Postgres was not tested. An `integration` test now runs the runner scenario on the live Postgres. It passed once: exit 0.

- A 24-hour limit on the wait for node results would fail a long Human wait. Fixed in `57a3467`: the run waits again until a result arrives.

Checks after `57a3467`: `make test FAST=1` exit 0. Flow tests: 44 passed.
