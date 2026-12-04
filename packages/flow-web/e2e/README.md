# Run view check

`pnpm --filter @sosho/flow-web exec tsx e2e/run-view.ts` serves synthetic runs through `page.route` and a local event stream. Start `bin/flow-web.sh` first. It writes screenshots to `/tmp/flow-web/step9-fix-*.png`. It is not part of `make test`.
