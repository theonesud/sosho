# Shell UX

This file is the design standard for the app shell. The shell is every visible part that is not the canvas content. The owner approved each rule in this file. Do not ask the owner about these rules again.

The code does not follow these rules yet. `docs/todo.md` section "Shell redesign" lists the steps. For the node content inside a card, follow [workflow-ux.md](workflow-ux.md).

## 1 Core idea

The canvas fills the full screen. All other parts float on top of the canvas.

- The shell owns the frame: the rail, the side panel, the zones, the camera, the cards, the tours, the shortcuts, the notifications, and the settings.
- A section supplies only its content. Workflows and Atlas are sections today. More sections come later.
- A shell part never moves or resizes the canvas.
- One Atlas-style stage sits behind all sections. It is a deep teal-navy gradient with a soft teal glow. The workflow canvas adds a dot grid on the stage.
- A click on the canvas shows a short soft glow at the click point. The glow does not show when the system requests reduced motion.

Why: Each section shows different nodes on the same canvas. One frame keeps the controls in the same place in all sections.

## 2 Zones

Each zone has one job. The position of a zone is the same in all sections.

| Zone | Job | Workflows edit | Workflows run | Atlas |
| :--- | :--- | :--- | :--- | :--- |
| Rail, left edge | Where you are | Section icons. Bell, Settings, and User at the bottom. | Same | Same |
| Side panel | Pick an item | Workflow list with runs | Same | Repository switcher, Fix first, Health, History |
| Top center | What you look at | Name, version menu, unsaved dot | Workflow › run, status, elapsed time | Repository, commit, health counts |
| Top right | The main action | Run, history | One action: Stop, Resume, or Edit. Results. | Refresh |
| Below the top bar | Problems that last | Conflict, workflow problems | Run failed, run stopped | Snapshot missing |
| Bottom center | Tools | Add node, undo, redo, tidy | Follow the run. Tour of failed nodes. | Tour player |
| Bottom right | Camera | Zoom out, zoom level, zoom in, fit, minimap switch | Same | Same |
| Bottom left | Help | `?` and the command box button | Same | Same |
| Near the click | Details | Node card | Node record card, answer card | Node card, edge card, issue card |

Rules:

- The top bar answers "what is this". The bottom bar answers "what can I do here".
- A run view shows one main action. It never shows a disabled Run button.
- A card or a toast never covers the top bar, the bottom bar, or the rail.

## 3 Rail

- The rail is about 48 pixels wide and always visible.
- The rail and the open side panel form one connected card. The card has one frosted surface. With the panel hidden, the rail alone is the card.
- The top group has one icon for each section: Atlas, then Workflows. A new section adds one icon.
- Atlas is the home screen at `/`. Workflows is at `/workflows`.
- The bottom group has Bell, Settings, and User, in this order.
- When the pointer enters the rail, the side panel opens.
- A click on a section icon opens that section and its side panel.
- A click on the icon of the open section keeps the side panel open.
- Each icon has a tooltip with its name and its shortcut.

## 4 Side panel

- The side panel is part of the connected card in section 3.
- A panel that a click opened stays open until one of these actions occurs:
  - A click on the canvas.
  - Escape.
  - `Mod+\`.
- If hover opened the panel and the panel is not pinned, the panel closes a short time after the pointer leaves the rail and the panel.
- A click on the canvas hides the side panel.
- A pin button in the panel header keeps the panel open. The shell remembers the pin state.
- Escape hides an unpinned panel when no other layer is open.

### 4.1 Workflows panel

- The header has a search field and a New button. The New button has a menu with New and Import.
- A "Running" group at the top lists the live runs of all workflows. The group hides when no run is live.
- A run that waits for the owner shows first, with an amber dot.
- Each workflow row expands to show its runs, newest first. Each run has a status dot: running, done, failed, or waiting.
- A row shows its last 10 runs and a "Show more" link.
- No separate Runs tab and no "All runs" view exist.
- Versions open from the version menu in the top bar. The workflow row does not list versions.

### 4.2 Atlas panel

- A repository switcher sits at the top. It only switches. Add, scan again, and remove are in Settings.
- "Fix first" lists the issue groups, sorted by severity. A group with a count of 0 folds into one "Nothing found" line.
- "Health" lists the overview counts. Each count has its severity color.
- "History" shows the commits as a compact timeline.
- The "Copy agent fix prompt" button stays fixed at the bottom of the panel.
- All labels align left.

## 5 Cards near the click

Cards replace the right sidepanel. A card shows the same sections in the same order as the panel in [workflow-ux.md](workflow-ux.md) section 6.

Three levels of detail:

1. Hover: a tooltip shows the name, the status, and the key counts or value.
2. Click: a small card opens beside the node when the section uses cards.
3. Expand: an expand button opens the large card. The large card shows the same content at full size. Long content uses it: a prompt, code, a transcript, or results.

Card rules:

- The card opens on the side of the node with more free space.
- The card moves with the node when the owner pans or zooms.
- The camera moves a little so that the node and the card are both visible.
- A small card shows the important fields. Advanced stays closed.
- One card is open at a time. A click on another node moves the card to that node.
- A click on empty canvas closes the card.
- When a run waits for the owner, its answer card opens on the Human node.
- When the owner selects more than one node, a small card shows the actions for the group.
- In Atlas, hover shows the category counts. A click selects the node or edge. A click on a folder container zooms in. A second click on the same folder container restores the previous view. Atlas does not open a click card.
- Rerun is on the card only. It is not on the node.

## 6 Camera

The shell owns the camera for all sections.

- Actions: zoom in, zoom out, fit, move to a node, frame an area, and show a new node.
- The bottom right controls show the zoom level as a percent.
- The minimap is hidden by default. A button in the camera controls shows it. The shell remembers the choice.
- Each section remembers its own zoom and position. A switch back to a section restores them.

## 7 Tours

One tour player serves all sections.

- A tour step has an area on the canvas. A section that uses cards also shows a card.
- The player sits at the bottom center: back, "3 / 12", next, and close.
- Atlas issues use the player.
- A failed run offers a tour of its failed nodes. Each step opens the record card of one failed node.

## 8 Notifications

- Toasts appear at the bottom center, above the bottom bar.
- The Bell in the rail opens a list of past notifications. A badge shows the unread count.
- Errors and waiting runs stay in the Bell list until the owner opens them.
- A waiting run or a long run that ends also gives a desktop notice and a chime.
- The sound setting is in Settings.

## 9 Shortcuts and commands

- One command list holds all commands. Each section adds its own commands.
- The `?` help sheet and the command box show this list. No second list of shortcuts exists in the code.
- The command box opens with Mod+K. It finds commands, workflows, runs, and repositories.
- Mod means Ctrl on Linux and Windows, and Cmd on macOS.

| Shortcut | Command |
| :--- | :--- |
| Mod+1, Mod+2 | Open a section by its place in the rail |
| Mod+\ | Hide or show the side panel |
| Mod+K | Open the command box |
| ? | Open the help sheet |
| Mod+S | Save a version |
| Mod+Z, Mod+Shift+Z | Undo, redo |
| Space and drag | Pan the canvas |
| Arrow keys | Move the selected node |
| Escape | Close the top layer |

### 9.1 Escape order

One handler owns Escape. Each press closes only the top open layer, in this order:

1. Menu or dialog.
2. Large card, then small card.
3. Selection.
4. Tour.
5. Unpinned side panel.

## 10 Settings and user

- The Settings icon opens a settings dialog with these pages:
  - General: sound, and later the theme.
  - Repositories: add, scan again, and remove Atlas repositories.
  - Shortcuts: the command list, read-only.
- The User icon opens a small menu with the profile name and the avatar. Sosho has no accounts. The profile stays on this machine.

## 11 Architecture rules

- The shell has one registry of sections. Each section supplies these parts:
  - Its rail icon and its side panel.
  - The content of its top bar and its bottom bar.
  - Its nodes and wires.
  - Its card content.
  - Its commands.
  - Its tour steps.
- A section never places its own floating parts. The shell places all of them in the zones of section 2.
- The camera, the tour player, the notifications, the command list, and the Escape handler each exist once, in the shell.

## 12 Terms

| Term | Meaning |
| :--- | :--- |
| Shell | All visible parts that are not canvas content |
| Section | One area of the app with its own rail icon, for example Workflows or Atlas |
| Rail | The thin icon bar at the left edge |
| Side panel | The floating list that opens from the rail |
| Zone | A fixed place on the screen with one job |
| Small card | The detail card that opens beside a clicked node |
| Large card | The full-size form of a card |
| Bell list | The list of past notifications |
