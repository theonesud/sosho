# Design Standard

Purpose: Visual craft rules, anti-regression checks, and Playwright visual verification for all user interface, or UI, work.

Read when: You edit a `.css` file, a frontend component, or a design token.

## 1 Authority and Scope

1.1 Follow [docs/design.md](../design.md) for all tokens, surfaces, typography, and component anatomy.
1.2 Follow [frontend/README.md](../../frontend/README.md) for stack, layout, and behavior rules.
1.3 Use `@ui-sdk/react` and `@ui-sdk/core` for all interactive components. Follow the `ui-sdk` skill before you add or style a control.
1.4 Follow the `impeccable` skill for visual critique and polish passes.

## 2 Core Craft Invariants

2.1 **One Primary CTA:** Render at most one stark white `--primary` button in a viewport, which is `Run` in the heads-up display, or HUD. Style sidebar creation actions such as `New` as secondary or subtle accent-tinted buttons.
2.2 **Translucent Recess:** Inside tinted panels and colored nodes, never place opaque neutral `--bg`, `--surface-1`, or `--surface-2` boxes or bright grey `--edge` wireframes. Use `--recess` and node-hue-mixed hairline borders.
2.3 **Concentric Geometry:** Set `outerRadius = innerRadius + padding` on floating chrome. Align sibling floating clusters (`Shortcuts` and zoom bar) on the same height (`36px`), outer radius (`10px`), and baseline.
2.4 **Uniform Toolbar Chrome:** Keep all HUD icon buttons, including `Run history`, on `data-variant="ghost"`. Keep header delete icons as quiet ghost buttons at rest that shift to danger red only on hover or focus.
2.5 **Zero Dead Layout Gaps:** Never reserve empty width for invisible hover icons such as `.hud-name-pencil`.
2.6 **Fixed Node Card and Port Pills:** Draw every node card at `NODE_WIDTH`. Set the height from the fixed header and the port strips. Share the strip width between the pills, and truncate a long name with an ellipsis. Show the full name in a tooltip. Never wrap a name. Seat `.dot` anchors on the outer node border with a `2px` `--bg` halo.
2.7 **Header Symmetry and Section Rhythm:** Keep `padding-right` balanced on run-mode node headers with no trailing button. Lock `.panel-section-head` to `24px` height. Set `min-height: 4.5rem` on prompt textareas.
2.8 **Local Variable Fonts:** Bundle `Inter Variable`, `JetBrains Mono Variable`, and `Source Serif 4 Variable` locally. Never load external fonts. Apply `Source Serif 4 Variable` only to long-form prose reading blocks.
2.9 **Inspector Mode Parity:** In run mode, show the node type icon and the status badge in the panel header. Style `Rerun this node` as a secondary button or header action, never as orphaned ghost text.
2.10 **Token Hygiene:** Remove unused tokens from `frontend/shell/styles/tokens.css` and keep `tokens.css` synced with [docs/design.md](../design.md).
2.11 **Box-Model Border Reservation:** Reserve vertical border thickness (`2px` on `1px` nodes, `4px` on `2px` frames) in layout height so child strips and headers never cover outer borders. Set child corner radii to `outerRadius - borderWidth`.
2.12 **Overflow Clip on Non-Scrolling Shells:** Use `overflow: clip`, never `overflow: hidden`, on non-scrolling layout containers such as `.workspace-panel`.
2.13 **Compound Control Harmony:** Step `--recess` upward on Function panels and tint `NumberInput` steppers, `.prefix-field` tags, `SegmentedControl` thumbs, and `.code-preview` blocks from `--node-head` or `--recess`.
2.14 **Context-Scoped Textarea Height:** Apply `min-height: 4.5rem` only to primary prose prompt and message fields; keep `port-card` and list textareas at `var(--control-height)`.
2.15 **Overlay Clearance:** Center bottom toasts and `.notices` in the open canvas when the right sidepanel is open. Keep toasts above the canvas bottom bar with `--toast-bottom`. Keep `InlineRename` save buttons `secondary`, and stop wire arrowheads outside dot cutout halos.
2.16 **Focus-Visible Floor:** Keep a visible `--focus-ring` border and halo (`>= 3:1` contrast) on every interactive control, including inside `.panel[data-type]`. Use the neutral `--focus-ring` token only. Never use amber for focus.
2.17 **Camera HUD Clearance and Scroll-Safe Overlays:** Reserve `76px` top inset and `56px` bottom inset on graph fit so top nodes never sit behind the HUD. Never call `scrollIntoView` while a `[role="menu"]` is open, and scroll new summary rows into view.
2.18 **Zero Console Warnings and Pinned Card Parity:** Set `aria-label` on every port or icon tooltip trigger, and call `details.cancel()` in `Select` `onValueChange` for non-value trigger options. Give `.pinned` wire cards floating glass, a copy button, and no duplicate hover tooltip.
2.19 **Toasts Through One Hook:** Call `useToast()` from `frontend/shell/lib/toast.tsx` for every transient message. Never keep local state or a timer for a transient message.
2.20 **Tone by Table:** Pick the toast tone with the table in [docs/design.md](../design.md#toasts). Use `danger` when an action or request failed.
2.21 **No Silent Failure:** Show a `danger` toast for every failed user action. Never fail silently.
2.22 **Success After Completion:** Call `success` only after the action completes. Never show success before the result returns.
2.23 **Toast Tokens Only:** Style toasts with `--toast-*` and `--status-*` tokens. Never write a literal duration, width, or color. Keep `TOAST_MS` in `frontend/shell/lib/toast.tsx` equal to the `--toast-duration-*` tokens.
2.24 **Interaction State Sweep:** For code rules, follow [typescript.md](typescript.md) section 9. After a UI change, inspect each of these states:
- Open.
- Closing.
- Loading.
- Empty.
- Error.
- Pending.
- Double click.
- Focus after close.

2.25 **Camera stability.** Move the canvas camera only on a user action or when a version loads. A user action is a pan, a zoom, a fit, or a zoom key. Do not move the camera when a panel opens or closes, when the selection changes, or when the scene changes.
2.26 **Node stability.** Run the automatic layout only when a version loads, when a run page opens, and when the user selects Tidy layout. Do not move a node that the user did not move. Allow a partial overlap. Move a new node away when it almost fully covers another node.
2.27 **Placement at the action point.** Place a node from the context menu at the click point. Place a pasted or duplicated group at the cursor, and keep the spacing of the group. Place a node from the HUD add button below the selected node, and open its panel. With no selection, place it below the lowest node. With no node, place it at the center of the visible canvas. Never place the new node on another card. Hide Start and End in the Add node menu when the workflow has one of each.
2.28 **Color for status only.** Draw every node card in neutral surface colors. Show the node type with its icon. Use red for an error problem, amber for a missing input or a warning, and green for done in the run view. Never tint a card by node type.
2.29 **Input state dots.** Draw the `.dot` of each input port from the check `value_source`: filled for wired, filled with a ring for typed, hollow for default, amber for missing. Match the `PortState` dot in the panel. Never put a problem mark inside a port pill.
2.30 **Wire labels on demand.** Show a wire label only on hover of the wire or of either end node, and for the selected wire.

## 3 Playwright Model Context Protocol Setup Across All Agents

3.1 All four agent tools share the same `playwright` Model Context Protocol, or MCP, server (`@playwright/mcp@0.0.86 --headless`):
- Claude Code: `.mcp.json`
- pi: `.pi/mcp.json`
- OpenCode: `opencode.json`
- Antigravity: `.agents/mcp_config.json`

3.2 `bin/check-agent-docs.sh` checks parity across all four MCP configs.
3.3 Use `playwright` MCP for visual inspection and screenshots only. Never commit automated browser test files ([AGENTS.md](../../AGENTS.md) section 8.3 rule 9).
3.4 Never commit files inside `.playwright-mcp/`. That directory is gitignored.
3.5 In pi, container mode has no host loopback network. Run `pi --raw` when you inspect `http://127.0.0.1:3000`.

## 4 Mandatory Visual Verification Procedure

After any change in `frontend/` that alters layout, styles, or visible controls, run both static layout checks and interaction-state checks:

### 4.1 Static Layout Matrix

1. Confirm the local stack serves `http://127.0.0.1:3000`. If not running, start it with `make up` or `make up RELOAD=1`.
2. Call `browser_resize` to `1440` by `900`. Test `1280` by `720` also when you change the HUD, sidebar, or panel layout.
3. Call `browser_navigate` to `http://127.0.0.1:3000`, then call `browser_snapshot` to read element references.
4. Capture screenshots into `.playwright-mcp/<step>.png` with `browser_take_screenshot` (`scale: "css"`).
5. Capture this matrix for broad UI changes, or the affected subset for narrow edits:
   - `01-overview.png`: Workflows sidebar tab and default canvas
   - `02-graph.png`: Workflow with Start, Agent, Human, and End nodes
   - `03-agent-panel.png`: Agent node selected with right sidepanel open
   - `04-secondary-panel.png`: Human or Start node selected with Webhook or Schedule open
   - `05-function-workflow.png`: Function black panel, `NumberInput`, unwired inputs, and `Workflow` 0-port node
   - `06-collapsed-overlays.png`: Collapsed left rail, `Shortcuts` popover, and `Add node` menu
   - `07-runs-tab.png`: Runs sidebar tab open
   - `08-run-mode.png`: Active or completed run canvas
   - `09-run-panel.png`: Run mode right sidepanel open

### 4.2 Mandatory Interaction-State Verification Matrix

Exercise and screenshot every affected interaction category with `browser_hover`, `browser_click`, `browser_press_key`, `browser_drag`, and `browser_take_screenshot`:

- **Hover states:** Sidebar workflow and version rows (`...` reveal and quiet tint), HUD name pencil reveal, panel header delete quiet-to-red hover, and canvas node, dot, or wire hover.
- **Keyboard focus-visible:** Tab across HUD, sidebar, inspector inputs, selects, summary rows, and `Escape` dismiss.
- **Menus, popovers, and dialogs:** Row `...` overflow menu (hover and scroll safety), `Add node` menu, `Run history` popover (empty and populated), open `Select` dropdown, `Delete` AlertDialog, `StartDialog`, `ExpandableText` dialog, `CustomCodeDialog`, and `Leave with unsaved changes` AlertDialog.
- **Inline edit and dynamic rows:** HUD inline rename, sidebar inline rename, `+` summary row creation (scrolls new row into view), and dirty HUD (`Undo`, `Save`, `Save and run`).
- **Canvas gestures:** Wire selection midpoint delete badge, broken wire badge, wire drag (`data-dragging` valid target dot glow and `.wire-draft`), `Select tool` active state, `Select all` multi-node halo, expanded `Workflow` frame, `Fit graph` HUD clearance, node drag (`data-moving` grabbing cursor, no lift), selection drag, edge scroll during node or wire drag, `Tidy layout` glide (`t`), wire end reconnect and detach, invalid target dot (`data-target="invalid"`), snap dot (`data-target="snap"`), and replace warning wire (`data-replaced`).
- **Run mode interactions:** Wire chip hover vs `.pinned` value card (glass, copy, no duplicate tooltip), `RunPanel` copy feedback, and `Rerun this node` hover.

6. Run the automated DOM edge-case audit from section 6 with `browser_evaluate`.
7. Read every captured image with your file reader tool. Check every item in section 5.
8. Call `browser_close` when finished.

## 5 Visual Inspection Checklist

- Zero clipped or truncated port labels when empty strip width remains
- Zero touching buttons without gap (`New` and `Import`)
- Only one bright white `--primary` CTA (`Run`) in the viewport
- Zero opaque neutral grey inputs or bright `--edge` wireframes inside colored panels
- Balanced header padding, aligned left sidebar rail, and uniform `24px` section header height
- Matching height (`36px`), radius (`10px`), and baseline on bottom-left and bottom-right canvas controls
- Quiet ghost delete icon in panel header at rest; red highlight only on hover or focus
- Clear scroll fade masks on scrollable sidebar and inspector lists
- Crisp `:focus-visible` rings on tinted panels, zero HUD overlap after `Fit graph`, and zero `@ui-sdk` console warnings
- Readable contrast (`>= 4.5:1` body text, `>= 3:1` borders and icons) and zero console errors

## 6 Automated Playwright DOM Edge-Case Audit

Run this `browser_evaluate` check during visual verification to catch pixel-level layout defects:

```js
() => {
  const nodeOverflows = [...document.querySelectorAll(".node")].flatMap((n) => {
    const r = n.getBoundingClientRect();
    const scale = n.offsetWidth ? r.width / n.offsetWidth : 1;
    const cs = getComputedStyle(n);
    const bt = parseFloat(cs.borderTopWidth) * scale;
    const bb = parseFloat(cs.borderBottomWidth) * scale;
    const bl = parseFloat(cs.borderLeftWidth) * scale;
    const br = parseFloat(cs.borderRightWidth) * scale;
    return [...n.children]
      .filter((c) => !c.classList.contains("dot"))
      .map((c) => {
        const cr = c.getBoundingClientRect();
        return {
          node: n.getAttribute("aria-label"),
          cls: c.className,
          top: +(r.top + bt - cr.top).toFixed(2),
          bottom: +(cr.bottom - (r.bottom - bb)).toFixed(2),
          left: +(r.left + bl - cr.left).toFixed(2),
          right: +(cr.right - (r.right - br)).toFixed(2),
        };
      })
      .filter((x) => x.top > 0.5 || x.bottom > 0.5 || x.left > 0.5 || x.right > 0.5);
  });
  const hud = document.querySelector(".hud");
  const hudRect = hud ? hud.getBoundingClientRect() : null;
  const hudOverlaps = hudRect
    ? [...document.querySelectorAll(".canvas > .node")]
        .filter((n) => {
          const r = n.getBoundingClientRect();
          return r.right > hudRect.left && r.left < hudRect.right && r.bottom > hudRect.top && r.top < hudRect.bottom;
        })
        .map((n) => n.getAttribute("aria-label"))
    : [];
  const truncatedPorts = [...document.querySelectorAll(".port-name")]
    .filter((p) => p.scrollWidth > p.clientWidth)
    .map((p) => p.textContent);
  const aside = document.querySelector(".workspace-panel");
  const primaryOutsideDialog = [
    ...document.querySelectorAll('[data-variant="primary"]:not([data-slot="dialog-content"] *)'),
  ].filter((el) => getComputedStyle(el).visibility !== "hidden" && el.getBoundingClientRect().width > 0).length;
  return {
    nodeOverflows,
    hudOverlaps,
    truncatedPorts,
    asideScrollLeft: aside ? aside.scrollLeft : 0,
    primaryOutsideDialog,
  };
}
```

Pass criteria: `nodeOverflows` is empty, `hudOverlaps` is empty, `truncatedPorts` is empty, `asideScrollLeft === 0`, and `primaryOutsideDialog <= 1`.

## 7 Motion

7.1 Use only motion tokens from `frontend/shell/styles/tokens.css` for duration, easing, and transform scale.
7.2 To show an element, use the `--duration-enter` or `--duration-expand` token with `--ease-out`.
7.3 To hide an element, use the `--duration-exit` or `--duration-collapse` token with `--ease-in`.
7.4 Read camera tween timing through `tokenTiming`. The wheel and pinch glide in `frontend/shell/canvas/camera-input.ts` is the only exception.
7.5 Reduced motion removes all motion. Give every looping animation an `animation: none` rule inside `prefers-reduced-motion: reduce`.
7.6 If no token fits, add a token to `tokens.css`. Do not write a raw value.
7.7 Use darken only for press feedback. Do not scale, move, or translate a control on press.
7.8 The central press rule in `frontend/shell/styles/motion.css` is the only `:active` rule in frontend CSS.
7.9 The central press rule sets `background-image: linear-gradient(var(--press-tint), var(--press-tint))`. Define the token `--press-tint` in `frontend/shell/styles/tokens.css`.
7.10 The central press rule matches these elements:
- `button` and `a[href]`.
- Elements with a `role` of `button`, `tab`, `menuitem`, `menuitemcheckbox`, `menuitemradio`, `option`, or `link`.
- The ui-sdk control `data-slot` values listed in the rule.
- `.nav-link`, `.sort-button`, and `.node`.
7.11 Only the innermost pressed control darkens. Disabled controls do not darken.
7.12 Do not write a new `:active` rule. To cover a new kind of control, add its selector to the central press rule.
7.13 A new `button` or `a[href]` gets press feedback without more work. A control with another role gets feedback only after you add its role to the central press rule.
7.14 Use `data-press="none"` only on a background surface that is not a control. The canvas background in `frontend/shell/canvas/canvas-host.tsx` uses it.
7.15 `bin/check-motion.py` enforces this section. `make test` runs it. `bin/agent-post-edit.sh` runs it after each frontend edit. A failed check blocks the edit.
