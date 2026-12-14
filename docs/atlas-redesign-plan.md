# Atlas Redesign Implementation Plan

This plan moves the Atlas backend tool, FastAPI bridge, and React UI to match [docs/atlas-ux.md](atlas-ux.md). Execute steps in order.

## Step 1: Atlas backend tool

Target files:

- `atlas/src/atlas/ingest/scip.py` (`document_rows`)
- `atlas/src/atlas/ingest/scip_symbol.py` (`SCIP_KINDS`, `describe`, `term_kind`)
- `atlas/src/atlas/schema_v4.sql` (`v_dead_symbols`, `v_untested`, `v_test_only`)
- `atlas/src/atlas/schema_v7.sql` (`v_untested`)
- `atlas/src/atlas/export_ui.py` (`build_ui_snapshot`, `_counts`)
- `atlas/tests/test_export_ui.py` and `atlas/tests/test_symbols.py`

Changes:

1. Index local variables inside functions with `kind = 'variable'` (or `local_variable` mapped at export) and enclosing span. Exclude local variables from `v_dead_symbols`, `v_untested`, and `v_test_only` so they do not raise false unused-code warnings.
2. In `atlas/src/atlas/export_ui.py`, map exported symbol kinds to the three canonical code kinds:
   - `class`, `interface`, `enum`, `type` -> `type`
   - `function`, `method`, callable `property` -> `function`
   - `variable`, `attribute`, non-callable `property`, local variable -> `variable`
3. In `build_ui_snapshot` and `_counts`, export four extra views into `ui.json`:
   - `env_drift` from `v_env_drift`
   - `untested` from `v_untested`
   - `test_only` from `v_test_only`
   - `hidden_coupling` from `v_hidden_coupling`
4. Remove `diagnostics` from `build_ui_snapshot` and `_counts` if no other consumer reads those keys from `ui.json`. Verify all callers before removal.
5. Update `atlas/tests/test_export_ui.py` and `atlas/tests/test_symbols.py`, then run `uv run --project atlas pytest atlas/tests/`.

## Step 2: FastAPI backend bridge

Target files:

- `backend/routes/atlas/snapshot.py`
- `backend/packages/atlas/service.py`
- `backend/packages/atlas/tests/test_snapshot.py`

Changes:

1. Verify no other route or frontend package calls `/atlas/snippet` or `read_code_snippet`.
2. Remove `/atlas/snippet` from `backend/routes/atlas/snapshot.py` and `read_code_snippet` from `backend/packages/atlas/service.py`. Keep `/atlas/snapshot` and `load_snapshot_bytes`.
3. Update `backend/packages/atlas/tests/test_snapshot.py` and run `uv run pytest backend/packages/atlas/tests/`.

## Step 3: Frontend model and API client

Target files:

- `frontend/packages/atlas/api/client.ts`
- `frontend/packages/atlas/model/schema.ts`
- `frontend/packages/atlas/model/labels.ts`
- `frontend/packages/atlas/scene/types.ts`
- `frontend/packages/atlas/model/findings-index.ts`

Changes:

1. In `api/client.ts`, remove `atlasSnippetSchema`, `AtlasSnippet`, `fetchAtlasSnippet`, and `snippetCache`.
2. In `model/schema.ts`, add Zod schemas for `env_drift`, `untested`, `test_only`, and `hidden_coupling` inside `atlasSnapshotSchema`. Remove `diagnostics` from `atlasSnapshotSchema`.
3. In `model/labels.ts`, update `ISSUE_LABELS` to canonical plain-English labels such as `Oversized file`, `Unused code`, `API data mismatch`, and `Hidden co-change`.
4. In `scene/types.ts`:
   - Set `AtlasNodeKind = "folder" | "file" | "type" | "function" | "variable"` and remove `AtlasNodeSubtype`.
   - Add `isLocal?: boolean` on `AtlasGraphNode` for local variables nested inside functions.
   - Set `AtlasZoomScale = "overview" | "mid" | "close" | "deep"`.
   - Remove `AtlasEdgeLayer`.
   - Set `AtlasWireKind = "violation" | "cycle" | "api_drift" | "duplicate" | "hidden_coupling"`.
   - In `AtlasIssueKey`, remove `api_contracts` and `diagnostics`, rename `dead_symbols` to `unused_code`, and add `env_drift`, `untested`, and `hidden_coupling`.
5. In `model/findings-index.ts`, remove `diagnostics`, add `envDrift`, `untested`, `testOnly`, and `hiddenCoupling` to `FindingsBucket`, and support problem-link lookups for `cycles` and `hiddenCoupling`.

## Step 4: Frontend graph, physics, hulls, and hit index

Target files:

- `frontend/packages/atlas/scene/layout.ts`
- `frontend/packages/atlas/scene/physics.ts`
- `frontend/packages/atlas/scene/hulls.ts`
- `frontend/packages/atlas/scene/view-graph.ts`
- `frontend/packages/atlas/scene/hit-index.ts`
- `frontend/packages/atlas/scene/blast.ts` and `frontend/packages/atlas/scene/blast.test.ts` (delete)

Changes:

1. In `scene/layout.ts`:
   - Build nodes with the five canonical kinds and nest local variables under their enclosing function with `isLocal: true`.
   - Emit only problem links into `depEdges`: `violation`, `cycle`, drifted `api_contracts`, `duplicates`, and `hidden_coupling`. Do not emit healthy `import`, `call`, or healthy `api` links as drawn edges.
   - Annotate `env_drift`, `untested`, `test_only` under `unused_code`, and `hidden_coupling`. Remove `diagnostics` and `api_contracts` issue annotations.
   - Update `collectIssueCounts` to return `errors` and `warnings` totals alongside per-category counts.
2. In `scene/physics.ts` and `scene/hulls.ts`, update container detection from `class | function` to `type | function` for any item with child items, and update `nodeRadius` for the five canonical kinds.
3. In `scene/view-graph.ts`, replace `edgeLayer` in `visibleEdgesFor` with `showAllProblemLinks: boolean` and remove `blastEdgeIds`. Delete `scene/blast.ts` and `scene/blast.test.ts`.
4. In `scene/hit-index.ts`:
   - Update `scaleForZoom` to four bands: `overview`, `mid`, `close`, and `deep`.
   - Filter `hitTestSymbol` by the active zoom band so hidden nested items and local variables do not catch clicks.
   - Update `edgesByContainerId` so every container (`folder`, `file`, `type`, `function`) returns boundary-crossing problem edges only (`fromIn !== toIn`).

## Step 5: Frontend camera and canvas

Target files:

- `frontend/shell/canvas/camera.ts`
- `frontend/packages/atlas/view/atlas-canvas.tsx`
- `frontend/packages/atlas/view/atlas-canvas-draw.ts`

Changes:

1. In `shell/canvas/camera.ts`, update `centerOn` to glide smoothly with `motion.tween` instead of `motion.jump`.
2. In `view/atlas-canvas.tsx`:
   - Change `onPointerUp` so single click selects the item or arrow only (focus only, no camera move).
   - Keep `handleDoubleClick` to select and frame the item (`fitRect` for containers, `centerOn` for leaves).
   - Remove the `blast` prop.
3. In `view/atlas-canvas-draw.ts`:
   - Draw every leaf as a uniform circle in `drawSymbolShape`; remove square and diamond branches.
   - Remove all `palette.focusRing` blue coloring from hulls, symbols, halos, and arrows.
   - Add health-matched focus glow (`ctx.shadowColor`, `ctx.shadowBlur`) and thicker border: soft glow for hover and direct matches, strong glow for selection, colored white for `ok`, amber for `warning`, and red for `danger`.
   - Remove the dashed dead-symbol border and outer halo ring.
   - Update `wireStroke` to draw uniform solid curved arrows in red or amber with no dash patterns.
   - Apply four-level zoom visibility in `drawHulls`, `drawSymbols`, and `drawScreenLabels`.

## Step 6: Frontend context, top bar, panels, and styles

Target files:

- `frontend/packages/atlas/tabs/atlas-context.tsx`
- `frontend/packages/atlas/view/atlas-hud.tsx`
- `frontend/packages/atlas/tabs/panel.tsx`
- `frontend/packages/atlas/view/atlas-inspector.tsx`
- `frontend/packages/atlas/view/atlas-screen.tsx`
- `frontend/packages/atlas/styles/atlas.css`

Changes:

1. In `tabs/atlas-context.tsx`, remove `blastEnabled` and `setBlastEnabled`, and replace `edgeLayer` with `showAllProblemLinks` defaulting to `false`.
2. In `view/atlas-hud.tsx`, replace the `Edges` dropdown with a `Show all problem links` toggle, keep `Hide tests`, add a `Refresh` button, and show error and warning counts or active match count on the right.
3. In `tabs/panel.tsx`, update the search placeholder to `Search folder, file, type, function, or variable`, split filters into `Errors` and `Warnings` groups, remove `API contracts` and `Lint diagnostics`, hide zero-count categories, and keep multi-select plus the `Prev` and `Next` tour bar.
4. In `view/atlas-inspector.tsx`:
   - Remove `CodePeekSection`, `NeighborList`, and the `Highlight impact` button.
   - Add a `Frame on map` button in the header and show the canonical kind badge and health tone.
   - Add a `Copy` button for `file:line` on item location and every issue card.
   - Fix the complexity issue badge tone to `danger` (red).
   - Add sections for `env_drift`, `untested`, `test_only` under `Unused code` with a `tests only` badge, and `hidden_coupling`.
   - Add `cycles` and `hidden_coupling` sections to `EdgeDetails`.
5. In `view/atlas-screen.tsx`, remove `blast` wiring and pass `showAllProblemLinks`, `refresh`, `focusRectFor`, and error and warning counts.
6. In `styles/atlas.css`, remove unused `.atlas-code-peek` styles and add styles for error and warning group headers and copy feedback.

## Step 7: Verification

1. Update unit tests in `atlas/tests/` and `frontend/packages/atlas/scene/*.test.ts`.
2. Run `make test FAST=1` and confirm exit code `0`.
3. Inspect the live UI at `http://127.0.0.1:3000` with the `playwright` MCP server across all four zoom levels, single-click versus double-click, health-matched focus glow, problem arrows, top bar, left panel, and right panel.
