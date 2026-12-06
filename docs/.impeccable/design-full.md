---
name: Sosho
description: Dark local workbench for AI workflows
colors:
  canvas-bg: "oklch(0.145 0.006 260)"
  surface-1: "oklch(0.18 0.007 260)"
  surface-2: "oklch(0.215 0.008 260)"
  surface-3: "oklch(0.265 0.009 260)"
  float-glass: "oklch(0.22 0.009 260 / 0.78)"
  recess: "oklch(0.08 0.006 260 / 0.45)"
  line-1: "oklch(1 0 0 / 0.07)"
  line-2: "oklch(1 0 0 / 0.12)"
  line-3: "oklch(1 0 0 / 0.22)"
  input-border: "oklch(1 0 0 / 0.14)"
  input-border-hover: "oklch(1 0 0 / 0.24)"
  specular-top: "oklch(1 0 0 / 0.07)"
  text-primary: "oklch(0.96 0.004 260)"
  text-secondary: "oklch(0.79 0.008 260)"
  text-muted: "oklch(0.68 0.01 260)"
  accent: "oklch(0.72 0.13 265)"
  accent-text: "oklch(0.82 0.1 265)"
  status-running: "oklch(0.81 0.12 235)"
  status-waiting: "oklch(0.85 0.12 80)"
  status-succeeded: "oklch(0.82 0.13 155)"
  status-failed: "oklch(0.77 0.14 25)"
  status-cancelled: "oklch(0.77 0.04 300)"
  node-green-bg: "oklch(0.185 0.032 152)"
  node-green-head: "oklch(0.22 0.042 152)"
  node-green-border: "oklch(0.72 0.14 152 / 0.36)"
  node-green-accent: "oklch(0.8 0.13 152)"
  node-blue-bg: "oklch(0.185 0.032 252)"
  node-blue-head: "oklch(0.22 0.042 252)"
  node-blue-border: "oklch(0.72 0.14 252 / 0.38)"
  node-blue-accent: "oklch(0.8 0.13 252)"
  node-black-bg: "oklch(0.09 0.004 260)"
  node-black-head: "oklch(0.125 0.005 260)"
  node-black-border: "oklch(1 0 0 / 0.16)"
  node-black-accent: "oklch(0.88 0.006 260)"
  node-red-bg: "oklch(0.185 0.036 24)"
  node-red-head: "oklch(0.22 0.046 24)"
  node-red-border: "oklch(0.72 0.15 24 / 0.38)"
  node-red-accent: "oklch(0.79 0.14 24)"
  node-grey-bg: "oklch(0.195 0.007 260)"
  node-grey-head: "oklch(0.23 0.008 260)"
  node-grey-border: "oklch(1 0 0 / 0.14)"
  node-grey-accent: "oklch(0.82 0.008 260)"
typography:
  title:
    fontFamily: "\"Inter Variable\", ui-sans-serif, system-ui, -apple-system, sans-serif"
    fontSize: "0.9375rem"
    fontWeight: 600
    lineHeight: 1.35
    letterSpacing: "-0.02em"
  body:
    fontFamily: "\"Inter Variable\", ui-sans-serif, system-ui, -apple-system, sans-serif"
    fontSize: "0.8125rem"
    fontWeight: 400
    lineHeight: 1.5
  label:
    fontFamily: "\"Inter Variable\", ui-sans-serif, system-ui, -apple-system, sans-serif"
    fontSize: "0.75rem"
    fontWeight: 500
    lineHeight: 1.4
  mono:
    fontFamily: "\"JetBrains Mono Variable\", ui-monospace, \"SF Mono\", Menlo, Consolas, monospace"
    fontSize: "0.75rem"
    fontWeight: 400
    lineHeight: 1.5
  port:
    fontFamily: "\"JetBrains Mono Variable\", ui-monospace, \"SF Mono\", Menlo, Consolas, monospace"
    fontSize: "0.6875rem"
    fontWeight: 500
    lineHeight: 1.2
  prose:
    fontFamily: "\"Source Serif 4 Variable\", Georgia, serif"
    fontSize: "0.9375rem"
    fontWeight: 400
    lineHeight: 1.65
rounded:
  sm: "0.375rem"
  md: "0.625rem"
  lg: "0.75rem"
  full: "999px"
spacing:
  xs: "0.25rem"
  sm: "0.5rem"
  md: "0.75rem"
  lg: "1rem"
  xl: "1.5rem"
components:
  button-primary:
    backgroundColor: "{colors.text-primary}"
    textColor: "{colors.surface-1}"
    rounded: "{rounded.sm}"
    padding: "0 0.75rem"
  button-secondary:
    backgroundColor: "{colors.surface-2}"
    textColor: "{colors.text-primary}"
    rounded: "{rounded.sm}"
    padding: "0 0.75rem"
  node-card:
    backgroundColor: "{colors.surface-1}"
    textColor: "{colors.text-primary}"
    rounded: "{rounded.md}"
  sidepanel:
    backgroundColor: "{colors.float-glass}"
    textColor: "{colors.text-primary}"
    rounded: "{rounded.md}"
    width: "23rem"
  hud:
    backgroundColor: "{colors.float-glass}"
    textColor: "{colors.text-primary}"
    rounded: "{rounded.lg}"
    padding: "0.375rem"
  input-recessed:
    backgroundColor: "{colors.recess}"
    textColor: "{colors.text-primary}"
    rounded: "{rounded.sm}"
    borderColor: "{colors.input-border}"
---

# Design System: Sosho

## 1 Overview

Creative North Star: "The Quiet Workbench".

Sosho is a dark local workbench for artificial intelligence workflows. Every surface serves an Operate task where scanability, restraint, and precision outrank ornament. Surfaces stay flat and quiet so workflow structure, node roles, and run states read at a glance.

Core pillars:

- Tonal dark layers with a `1px` top specular hairline and zero decorative gradients
- Signal color reserved strictly for node types, active selection, and run status
- Frosted glass applied only to floating layers
- Translucent dark recess inside tinted panels instead of opaque neutral grey boxes
- Minimal vertical canvas nodes paired with hybrid scannable sidepanels

## 2 Colors and Material Rules

The palette pairs cool obsidian neutrals with high-contrast text and distinct Oklab Lightness Chroma Hue, or OKLCH, hues for node types and run states.

### 2.1 Primary and Neutrals

- **Workbench Indigo** (`oklch(0.72 0.13 265)`): Selection rings, active borders, wired dots, text carets, and focus indicators.
- **Obsidian Slate** (`oklch(0.145 0.006 260)`): Full-bleed canvas background with subtle dot grid.
- **Surface Steps** (`oklch(0.18 0.007 260)` to `oklch(0.265 0.009 260)`): Left panel, secondary buttons, and hover states.
- **Translucent Recess** (`oklch(0.08 0.006 260 / 0.45)`): Recessed inputs, code blocks, segmented tracks, and output previews inside tinted surfaces.

### 2.2 Node Type Roles

- **Start and End, Green** (`oklch(0.185 0.032 152)`): Entry and exit points of a workflow.
- **Agent, Blue** (`oklch(0.185 0.032 252)`): Model execution nodes.
- **Function, Black** (`oklch(0.09 0.004 260)`): Deterministic code and library function nodes.
- **Human, Red** (`oklch(0.185 0.036 24)`): Human approval and input pauses.
- **Workflow, Grey** (`oklch(0.195 0.007 260)`): Sub-workflow frames that hold inner colored nodes.

### 2.3 Color Rules

- **The Signal Color Rule:** Reserve color for node types, active selection, and run status. Keep workflow names free of background fill.
- **The Single Primary CTA Rule:** Allow only one stark white `--primary` button in a viewport, which is `Run` in the heads-up display, or HUD. Style sidebar creation actions such as `New` as secondary or subtle accent-tinted buttons.
- **The Translucent Recess Rule:** Inside tinted panels and colored nodes, never place opaque neutral `--bg`, `--surface-1`, or `--surface-2` boxes or bright grey `--edge` wireframes. Use `--recess` and node-hue-mixed hairline borders.
- **The Tinted Secondary Text Rule:** On colored node surfaces and sidepanels, tint secondary text toward `--node-accent`.
- **The Node-Tinted Selection Rule:** Highlight a selected canvas node with its own `--node-accent` border and a crisp `3px` tinted halo (`0 0 0 3px color-mix(in oklch, var(--node-accent) 22%, transparent)`).
- **The Contrast Floor Rule:** Keep body and placeholder text at or above `4.5:1` contrast. Keep large text, icons, and control borders at or above `3:1` contrast.

## 3 Typography and Font Use-Case Standard

Bundle all fonts locally with `@fontsource-variable/inter`, `@fontsource-variable/jetbrains-mono`, and `@fontsource-variable/source-serif-4`. Never load fonts from an external network.

| Role | Family | Size and Weight | OpenType Features | Allowed Surfaces | Forbidden Surfaces |
| :--- | :--- | :--- | :--- | :--- | :--- |
| Title | `Inter Variable` | `0.9375rem`, 600, `-0.02em` | `cv02`, `cv03`, `cv04`, `cv11` | Panel titles, workflow names | Long-form prose, code |
| Body | `Inter Variable` | `0.8125rem`, 400 | `cv02`, `cv03`, `cv04`, `cv11`, `tabular-nums` | Forms, hints, lists, buttons | Code, cron, webhook paths |
| Label | `Inter Variable` | `0.75rem`, 500–600 | `cv02`, `cv03`, `cv04`, `cv11` | Section headers, badges | Code blocks |
| Mono | `JetBrains Mono Variable` | `0.75rem`, 400 | `tabular-nums`; disable ligatures in inputs | Cron, webhooks, code, variable pills | Headings, buttons, nav rows |
| Port | `JetBrains Mono Variable` | `0.6875rem`, 500 | `tabular-nums` | Canvas input and output port pills | Node titles |
| Prose | `Source Serif 4 Variable` | `0.9375rem`, 400, `1.65` | Default | Long-form AI output reading blocks | Controls, buttons, sidebars |

## 4 Elevation, Specular Edges, and Concentric Shapes

- **The Flat-By-Default Rule:** Static cards, list containers, and table rows stay flat with `1px` borders and zero drop shadows.
- **The Specular Edge Rule:** Apply a `1px` top inner highlight (`inset 0 1px 0 oklch(1 0 0 / 0.07)`) on node cards and floating glass surfaces so planes separate cleanly without heavy borders.
- **The Floating Glass Rule:** Apply `backdrop-filter: blur(20px) saturate(1.3)` and `--shadow-float` only to floating layers: HUD, right sidepanel, popups, and dialogs.
- **The Concentric Radius Rule:** Set `outerRadius = innerRadius + padding`. The HUD uses `6px` buttons with `6px` padding, so its outer radius is `12px`. Both bottom canvas bars (`Shortcuts` and zoom controls) share `36px` height, `10px` outer radius, and `4px` inner padding.
- **The Box-Model Border Rule:** Reserve explicit vertical border thickness in every fixed-height bordered container (`2px` for `1px` borders, `4px` for `2px` frame borders). Set inner child corner radii to `outerRadius - borderWidth` so child strips and headers never paint over outer borders.
- **The Clip-Not-Hidden Rule:** Use `overflow: clip`, never `overflow: hidden`, on non-scrolling layout shells with transitioning children so `scrollIntoView` never scrolls rail controls off-screen.

## 5 Layout and Component Specifications

### 5.1 Container Hierarchy

- **Left panel:** `15rem` wide and `3rem` collapsed rail. Lists workflows and runs only.
- **Top HUD:** Floating glass bar for document-level actions only.
- **Canvas:** Full-bleed vertical top-to-bottom graph with `96px` rank gap and `44px` sibling gap.
- **Right sidepanel:** `23rem` floating glass inspector placed at `top: 4.5rem` (`72px`) so clear gap stays below the HUD.
- **Modal dialog:** Focused multi-line work such as custom Python code, expanded prompts, or delete confirmation.

### 5.2 Left Sidebar

- Keep an `8px` (`--space-2`) gap between `New` and `Import`. Style `New` as a secondary or subtle accent-tinted button so `Run` remains the sole primary CTA.
- Render workflow rows at `28px` height with `2px` group gap and zero background fill.
- Place a `12px` chevron on each workflow row that rotates `90deg` when expanded. Scroll the opened group into view when expanded.
- Apply a `16px` bottom scroll fade mask on `.wp-list` above `.wp-footer`.
- Style active version and run rows (`[data-open]`) with a quiet tinted fill (`color-mix(in oklch, var(--accent) 11%, transparent)`) and subtle border instead of a bright wireframe outline.
- Align the brand mark, workflow labels, and footer controls on one `8px` left text rail. Use a `14px` scalable vector graphics, or SVG, two-node emblem for the brand mark.

### 5.3 Top HUD and Bottom Canvas Controls

- Collapse or omit invisible rename pencil space at rest so no permanent dead gap sits between the workflow name and the version pill.
- Use `data-variant="ghost"` for all HUD icon buttons, including `Run history`, so toolbar icons share one weight.
- Use `--line-2` vertical dividers between document identity, edit tools, and run actions.
- Unify the bottom-left `Shortcuts` control and the bottom-right zoom bar to `36px` height, `10px` radius, `4px` padding, and `--specular-top`.

### 5.4 Workflow Canvas, Nodes, Ports, and Wires

- Keep canvas node headers minimal with icon, title, and port pills only. Never add extra subtitle text on canvas headers.
- Render port labels in `11px` `JetBrains Mono Variable`. Size port pills generously (`CHAR_WIDTH >= 8.4` and `PILL_PAD >= 26` or measured width) so names never truncate when strip space exists.
- Seat `.dot` anchors cleanly on the outer node border with a `2px` `var(--bg)` cutout halo and `0.0px` alignment to `dotPoint`. Stop wire directional arrowheads outside the dot halo.
- Brighten hovered wires to `--text-2` at `2px` stroke. Show subtle directional flow on wires and highlight valid target input dots while dimming invalid dots during wire drag.
- In run mode, keep `padding-right: var(--space-3)` on `.node-head` when no rerun button renders, and use `--recess` with a `1px` hairline border on `.preview` boxes.

### 5.5 Floating Right Sidepanel

- Render header delete as a quiet ghost icon at rest. Shift to `--status-failed` text and soft red fill only on hover or focus.
- Lock `.panel-section-head` to `24px` height with `24px` action buttons so section spacing stays uniform with or without action icons.
- Reserve `min-height: 4.5rem` strictly for primary prose prompt and message textareas. Keep unwired input `port-card` and list textareas compact at `var(--control-height)`.
- Step `--recess` upward on pitch-black Function panels (`oklch(0.13 0.005 260 / 0.65)`), and style joined compound controls (`NumberInput`, `.prefix-field`, `SegmentedControl` thumbs, `.code-preview`) with hue-mixed fills from `--node-head` or `--recess`.
- Set `behavior-card` labels to `--text-1` at weight `500`.
- Format `.wired-pill` as `Node → port` with mono port text on a translucent node-tinted background.
- Apply top and bottom `12px` scroll fade masks on `.panel-body`.
- Center bottom notices inside the open canvas when the right sidepanel is open. Keep `InlineRename` save buttons `secondary` so `Run` remains the sole primary CTA.
- In `RunPanel`, pass the node type badge and status badge into `.panel-badge-slot`. Style `Rerun this node` as a clear secondary button or header action, never as floating ghost text. Right-align duration and cost in `.attempt` rows, add copy buttons on `.value-pre` blocks, and hide duplicate agent prose when `attempt.text` matches `attempt.outputs.answer`.

## 6 Motion and Micro-interactions

Keep transitions between `110ms` and `240ms` with `cubic-bezier(0.16, 1, 0.3, 1)` to convey state changes only. Honor `prefers-reduced-motion` and `prefers-reduced-transparency`.

### 6.1 Interaction States and Micro-Craft

- **Focus-Visible Floor:** Every interactive control (`button`, `input`, `textarea`, `select-trigger`, `switch`, `.summary-row`, `.wp-link`, `.hud-name-view`) keeps a visible `--focus-ring` border and halo (`>= 3:1` contrast) even inside `.panel[data-type]` scopes. Panel border rules never overwrite focus border color.
- **Hover and Cursor Clarity:** Keep workflow list name rows flat at rest. Apply a quiet translucent fill (`color-mix(in oklch, var(--text-1) 5%, transparent)`) on hover or focus-visible. Use `cursor: pointer` on clickable triggers such as `.hud-name-view`.
- **Scroll-Safe Overlays and Dynamic Rows:** Never run `scrollIntoView` on unrelated re-renders or while a `[role="menu"]` is open. Scroll each new collapsible row into view inside `.panel-body`. Reserve `padding-bottom: var(--space-5)` on `.wp-list` so the last item clears the bottom scroll fade mask.
- **Camera HUD Clearance:** Initial fit and `Fit graph` reserve `76px` top inset for the HUD and `56px` bottom inset for canvas controls. Top nodes and expanded frames never sit behind the HUD.
- **Dialog and Run-Overlay Ergonomics:** Give `.code-dialog` textareas `min-height: 14rem` and monospace font. Give `.pinned` wire value cards floating glass (`--float`, `--backdrop-float`, `--specular-top`), a copy button, `Node · port → Node · port` header format, and no duplicate hover tooltip while pinned.
- **Zero Console Warnings:** Provide `aria-label` on every port or icon tooltip trigger. Call `details.cancel()` in `Select` `onValueChange` for non-value trigger options such as `Create custom`.

## 7 Data-to-Control Grammar

| Information type | Visual form | When it becomes a form |
| :--- | :--- | :--- |
| Node type | Tinted badge with icon and label | Never |
| Node title | Heading text with pencil icon | On click on text or pencil |
| Primary single choice | Direct dropdown or segmented control | Always ready |
| Primary prose | Auto-grow textarea with expand icon | Always ready, or dialog on expand |
| Repeatable items | One-line summary row in a unified list | On click on row, or on `+` add |
| Wired input port | Read-only source pill in Wired bucket | Never while wired |
| Unwired input port | Value card in Values bucket | Always ready |
| Multi-line inline code | Recessed monospace preview block | On `Edit code` dialog |
| Binary behavior | Switch with `--text-1` label | Always ready |

## 8 Anti-Regression Do's and Don'ts

### Do

- Keep workflow name rows free of background fill.
- Keep more space above section headings (`16px`) than below them (`8px`).
- Use `--recess` and hue-mixed borders inside tinted panels.
- Keep `Run` as the single `--primary` button in a viewport.
- Verify both static layouts and interactive states with Playwright MCP screenshots at `1440x900` and `1280x720`.

### Do not

- Never place opaque grey boxes or bright `--edge` wireframes inside colored panels.
- Never leave dead layout gaps for invisible hover icons.
- Never truncate short port labels when empty strip width remains.
- Never show a red outline box on header delete at rest or orphaned ghost action links in `RunPanel`.
- Never display internal identifiers in the user interface.
