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

<!-- impeccable:design-map -->
Name: Sosho
Colors: canvas-bg oklch(0.145 0.006 260), surface-1 oklch(0.18 0.007 260), surface-2 oklch(0.215 0.008 260), surface-3 oklch(0.265 0.009 260), float-glass oklch(0.22 0.009 260 / 0.78), recess oklch(0.08 0.006 260 / 0.45) (+36 more in the frontmatter)
Fonts: Inter Variable (title, body, label); JetBrains Mono Variable (mono, port); Source Serif 4 Variable (prose)
Spacing: xs 0.25rem, sm 0.5rem, md 0.75rem, lg 1rem, xl 1.5rem
Radius: sm 0.375rem, md 0.625rem, lg 0.75rem, full 999px
North Star: "The Quiet Workbench".
Elevation:
- The Flat-By-Default Rule: Static cards, list containers, and table rows stay flat with 1px borders and zero drop shadows.
- The Specular Edge Rule: Apply a 1px top inner highlight (inset 0 1px 0 oklch(1 0 0 / 0.07)) on node cards and floating glass surfaces so planes separate cleanly without heavy borders.
- The Floating Glass Rule: Apply backdrop-filter: blur(20px) saturate(1.3) and --shadow-float only to floating layers: HUD, right sidepanel, popups, and dialogs.
- The Concentric Radius Rule: Set outerRadius = innerRadius + padding.
- The Box-Model Border Rule: Reserve explicit vertical border thickness in every fixed-height bordered container (2px for 1px borders, 4px for 2px frame borders).
- The Clip-Not-Hidden Rule: Use overflow: clip, never overflow: hidden, on non-scrolling layout shells with transitioning children so scrollIntoView never scrolls rail controls off-screen.
Don't:
- Never place opaque grey boxes or bright `--edge` wireframes inside colored panels.
- Never leave dead layout gaps for invisible hover icons.
- Never truncate short port labels when empty strip width remains.
- Never show a red outline box on header delete at rest or orphaned ghost action links in the run panel.
- Never display internal identifiers in the user interface. Exception: a webhook URL shows the workflow id, because the owner copies the URL.
Do:
- Color shows status only. A node type shows by its icon on a neutral card. `docs/workflow-ux.md` section 7 is the rule. The per-type `node-*` tokens describe the current CSS. Step 7 in `docs/todo.md` section "Workflow UX redesign" removes them.
- Keep workflow name rows free of background fill.
- Keep more space above section headings (`16px`) than below them (`8px`).
- Use `--recess` and hue-mixed borders inside tinted panels.
- Keep `Run` as the single `--primary` button in a viewport.
- Verify both static layouts and interactive states with Playwright MCP screenshots at `1440x900` and `1280x720`.
Full: .impeccable/design-full.md (read a section when you need its detail)

## Toasts

A toast shows a short, temporary result of a user action or a request. Call `useToast()` from `frontend/shell/lib/toast.tsx` to show a toast. Call `toast.<tone>(text, { description?, action?, duration? })`.

### Tones

| Tone | Use | Lifetime | Announcement | Example |
| :--- | :--- | :--- | :--- | :--- |
| `success` | A user action completed. | 4 seconds | Polite | "Copied 2 nodes." |
| `info` | A neutral result. Nothing failed. | 4 seconds | Polite | "Nothing to paste. The clipboard holds no nodes." |
| `warning` | The action worked, or the app refused it. The user must act. | 6 seconds | Polite | "Saved version 3." with description "2 problems. Hover the red marks." |
| `danger` | An action or request failed. | Until the user closes it | Assertive | "Copy failed. The browser blocked the clipboard." |

### Behavior

- Pause the timer on hover and focus.
- Show a countdown bar on each timed toast.
- Hide the countdown bar when reduced motion is on.
- Give every toast a close button.

### Position and limits

- Place toasts at the bottom center of the canvas, above the canvas bottom bar.
- Set the vertical offset with `--toast-bottom`.
- Recenter toasts in the open canvas when the right sidepanel is open.
- Place toasts above `.notices` with CSS anchor positioning.
- Place toasts above modal dialogs.
- Set the width with `--toast-width`.
- Show at most 3 toasts at once.

### Text

- Use one short sentence as the title. End it with a period.
- Put extra detail in `description`. Do not start a title with "Error:".

### Toast, inline Callout, or field error

- Use a toast for a result of a user action or a request that ends after a short time.
- Use an inline Callout in `.notices` for a state that stays true while the user must see it. Examples: "This workflow changed elsewhere.", "Run data did not load.", "Not saved."
- Use an inline field error with `role="alert"` for a form or field problem. Place it next to the field.
- Keep a small confirmation on its control. The copy icon swap is an example.

## Press feedback

Pressed controls darken. They do not scale or move.

- Use the `--press-tint` token as the only press color.
- The central rule in `frontend/shell/styles/motion.css` applies press feedback to every control type it lists.
- Use `data-press="none"` only on background surfaces that are not controls.
- Rules: [standards/design.md](standards/design.md#7-motion).
