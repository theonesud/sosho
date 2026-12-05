# Browser checks

Run `make up` first. The scripts open `http://127.0.0.1:3000`. Set `FLOW_WEB_URL` to change it. The scripts are not part of `make test`. They need `playwright-core` and Google Chrome.

- `pnpm --filter @sosho/flow-web exec tsx e2e/run-view.ts` serves synthetic runs through `page.route` and a local event stream. It checks labels, live Agent progress, and live Agent progress inside a frame. It writes `/tmp/flow-web/step9-fix-*.png` and `/tmp/flow-web/step10-frame-live-*.png`.
- `pnpm --filter @sosho/flow-web exec tsx e2e/sub-workflow.ts` runs on the live `flow-api` through the UI. It makes workflows with the prefix `pw10_` and starts runs. It starts no model call. It writes `/tmp/flow-web/step10-*.png`.
- `pnpm --filter @sosho/flow-web exec tsx e2e/shell.ts` runs on the live `flow-api` through the UI. It makes workflows with the prefix `pw14_`, then checks routes, controls, shortcuts, and workflow management.
- Each live script deletes the workflows it made when it ends, also after a failure. It cancels an active run first. `cleanup.ts` does this.
- `pnpm --filter @sosho/flow-web exec tsx e2e/wire-drags.ts` runs on the live `flow-api` through the UI. It makes one workflow with the prefix `pw13_` and drags 5 wires in a row with no wait. It starts no run and makes no model call.
