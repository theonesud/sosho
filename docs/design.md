---
name: Sosho
description: Dark local workbench for AI workflows
colors:
  canvas-bg: "oklch(0.145 0.006 260)"
  surface-1: "oklch(0.18 0.007 260)"
  surface-2: "oklch(0.215 0.008 260)"
  surface-3: "oklch(0.265 0.009 260)"
  float-glass: "oklch(0.22 0.009 260 / 0.78)"
  line-1: "oklch(1 0 0 / 0.07)"
  line-2: "oklch(1 0 0 / 0.12)"
  line-3: "oklch(1 0 0 / 0.22)"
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
    fontFamily: "ui-sans-serif, system-ui, -apple-system, sans-serif"
    fontSize: "0.9375rem"
    fontWeight: 600
    lineHeight: 1.4
    letterSpacing: "-0.02em"
  body:
    fontFamily: "ui-sans-serif, system-ui, -apple-system, sans-serif"
    fontSize: "0.8125rem"
    fontWeight: 400
    lineHeight: 1.5
  label:
    fontFamily: "ui-sans-serif, system-ui, -apple-system, sans-serif"
    fontSize: "0.75rem"
    fontWeight: 500
    lineHeight: 1.4
  mono:
    fontFamily: "ui-monospace, Menlo, Consolas, monospace"
    fontSize: "0.75rem"
    fontWeight: 400
    lineHeight: 1.5
rounded:
  sm: "0.375rem"
  md: "0.625rem"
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
---

# Design System: Sosho

## Overview

**Creative North Star: "The Quiet Workbench"**

Sosho is a dark local workbench for AI workflows. Every surface serves an Operate-mode task where scanability, restraint, and precision outrank ornament. Surfaces stay flat and quiet so workflow structure, node roles, and run states read at a glance.

**Key Characteristics:**
- Tonal dark layers without decorative gradients
- Color reserved strictly for node types, active selection, and run status
- Frosted glass only on floating layers
- Minimal vertical nodes with hybrid scannable sidepanels

## Colors

The palette pairs cool obsidian neutrals with high-contrast text and distinct OKLCH hues for node types and run states.

### Primary
- **Workbench Indigo**, `oklch(0.72 0.13 265)`: Selection rings, active borders, wired dots, text carets, and focus indicators.

### Neutral
- **Obsidian Slate**, `oklch(0.145 0.006 260)`: Full-bleed canvas background with subtle dot grid.
- **Surface Steps**, `oklch(0.18 0.007 260)` to `oklch(0.265 0.009 260)`: Left panel, secondary buttons, and hover states.

### Node Type Roles
- **Start and End, Green**, `oklch(0.185 0.032 152)`: Entry and exit points of a workflow.
- **Agent, Blue**, `oklch(0.185 0.032 252)`: AI model execution nodes.
- **Function, Black**, `oklch(0.09 0.004 260)`: Deterministic code and library function nodes.
- **Human, Red**, `oklch(0.185 0.036 24)`: Human approval and input pauses.
- **Workflow, Lighter Grey**, `oklch(0.195 0.007 260)`: Sub-workflow frames containing inner colored nodes.

**The Signal Color Rule.** Reserve color for node types, active selection, and run status. Keep workflow list names free of background color.

**The Tinted Secondary Text Rule.** On colored node surfaces and sidepanels, tint secondary text toward the node hue instead of flat gray.

**The Contrast Floor Rule.** Keep body and placeholder text at or above 4.5:1 contrast and large text or controls at or above 3:1 contrast.

## Typography

**Body Font:** `ui-sans-serif, system-ui, -apple-system, sans-serif`
**Mono Font:** `ui-monospace, Menlo, Consolas, monospace`

Use tabular numerals across counts, durations, costs, and version numbers. Balance headings and keep monospace strictly for code, cron expressions, webhook paths, and variable pills.

### Hierarchy
- **Title**, weight 600, `0.9375rem`, `-0.02em` tracking: Panel titles and workflow headers.
- **Body**, weight 400, `0.8125rem`, `1.5` line-height: Form fields, hints, and descriptions.
- **Label**, weight 500–600, `0.75rem`, `0.04em` uppercase for sections: Section headers, port pills, and badges.
- **Mono**, weight 400, `0.75rem`: Cron expressions, webhook paths, code previews, and variable pills.

## Layout

### Container Hierarchy
Every piece of information belongs to one container with one job:

- **Left panel**, `15rem` wide and `3rem` collapsed rail: Navigation only. Lists workflows and runs.
- **Top HUD**, glass bar: Document-level actions only. Holds workflow name, undo, redo, selection actions, save, and run.
- **Canvas**, full-bleed vertical `TB` graph: Structure only, with `96px` vertical gap between ranks and `44px` horizontal gap between siblings.
- **Right sidepanel**, `23rem` floating glass inspector: Node detail and edit surface for the selected node.
- **Modal dialog**: Focused multi-line work that needs full width, such as custom Python code, expanded prompts, or delete confirmation.

### Progressive Disclosure
1. **Level 0, Canvas scan**: Read the flow top to bottom. Node color shows the role. Port pills show the data shape.
2. **Level 1, Sidepanel scan**: Select a node to read its settings in two seconds. Repeatable lists show compact one-line summary rows. Wired inputs show read-only source pills. Primary choices sit directly in view.
3. **Level 2, Active edit**: Click a summary row to open its form inline. Only one row stays open at a time inside a list. Nested type editors for `choice`, `list`, and `object` appear only when you select those types.

### Spatial Rhythm
Follow a `4px` and `8px` spacing grid. Keep more space above section headings (`16px`) than below them (`8px`).

## Elevation & Depth

Surfaces are flat at rest. Depth separates only floating layers: HUD, right sidepanel, popups, and dialogs. These layers use translucent glass, `oklch(0.22 0.009 260 / 0.78)`, `backdrop-filter: blur(20px) saturate(1.3)`, and `--shadow-float`.

**The Flat-By-Default Rule.** Static cards, list containers, and table rows stay flat with `1px` borders and never use drop shadows.

**The Floating Glass Rule.** Apply backdrop blur and drop shadows only to floating layers, never to static cards or list rows.

## Shapes

- **Nodes, panels, popups:** `0.625rem` (`10px`) radius.
- **Inputs, buttons, pills, summary rows:** `0.375rem` (`6px`) radius.
- **Connection dots and status dots:** `999px` pill radius.

Motion stays between `110ms` and `240ms` using `cubic-bezier(0.16, 1, 0.3, 1)` to convey state changes only, and honors `prefers-reduced-motion`. Browser surfaces (text selection, caret color, custom scrollbars, focus rings, and link underline offsets) follow the system palette.

## Components

- **Workflow list:** Plain text workflow rows with no background fill. Clicking a workflow opens its latest version and auto-closes any other workflow's version list.
- **Minimal workflow nodes:** Tinted icon, title, and top input or bottom output port pills with generous padding (`264px` base width, `48px` header, `34px` port strips). Configuration stays in the sidepanel.
- **Hybrid scannable sidepanels:** Two-row header with type badge, delete and close bar, and click-to-edit title. Run mode uses the same tinted sidepanel with status header, live text or human reply form, collapsible input and output blocks, and attempt list.
- **Shared Tooltips:** Use one shared controller for lists with `pointer-events: none` so hover tooltips never block pointer travel or leave stale cards.

### Data-to-Control Grammar

| Information type | Visual form | When it becomes a form |
| :--- | :--- | :--- |
| Node type | Tinted badge with icon and label | Never |
| Node title | Heading text with pencil icon | On click on text or pencil |
| Primary single choice | Direct dropdown or segmented control | Always ready |
| Primary prose | Auto-grow textarea with expand-to-dialog icon | Always ready, or dialog on expand |
| Repeatable structured items | One-line summary row in a unified list | On click on row, or on `+` add |
| Wired input port | Read-only source pill in Wired bucket | Never while wired |
| Unwired input port | Value card in Values bucket | Always ready |
| Derived metadata | Tinted read-only pill or inline badge | Never |
| Multi-line inline code | Dark monospace preview block | On `Edit code` dialog |
| Binary behavior | Switch with short label | Always ready |

## Do's and Don'ts

### Do:
- **Do** keep workflow name rows free of background fills.
- **Do** keep more space above section headings than below them.
- **Do** tint secondary text on colored node panels toward the node hue.
- **Do** group wired and unwired inputs into separate visual buckets.

### Don't:
- **Do not** nest cards inside cards in sidepanel lists.
- **Do not** display internal identifiers in the UI.
- **Do not** add decorative shadows, gradient text, eyebrow kickers, or side-accent bars to static boxes.
- **Do not** mix border and wide drop shadow on static cards.
