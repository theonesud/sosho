# Atlas UX

This file is the design standard for the Atlas map, the top bar, the left panel, and the right panel. Follow it for all new work on these parts. The companion file [docs/atlas-redesign-plan.md](atlas-redesign-plan.md) maps the code changes that move the code to this design.

## 1 Core philosophy

1. **Show only what an IDE cannot see.** Atlas is the radar, and the editor is the workbench. Atlas does not compete with an editor on code reads, direct references, or single-file lint errors. Atlas reveals whole-system structure, cross-file problems, API contract mismatches, hidden git co-change, and test blind spots.
2. **Signal over inventory.** Atlas keeps the full project layout visible in quiet neutral tones for spatial context. Atlas draws connections only when a problem or risk exists.
3. **One vocabulary from scanner to screen.** Every concept has one name across the backend tool, the database, the canvas, and both side panels.
4. **One visual channel, one job.** Shape, size, color, light, and label each carry one job and never collide.
5. **Calm by default, detail on demand.** Focus and camera stay separate. A single click lights up context without a camera jump. Detail appears step by step as you zoom closer.

## 2 Canonical vocabulary

Every item in the codebase is one of five kinds:

| Canonical kind | What it combines from backend and UI |
| :--- | :--- |
| `Folder` | Repository root, code unit, and directory. |
| `File` | Source module, markdown document, and config file. |
| `Type` | Class, interface, enum, and type alias. |
| `Function` | Standalone function, class method, and arrow function on an object property. |
| `Variable` | Module variable, constant, class field, class attribute, non-callable property, and local variable inside a function. |

Containment is a structural role, not a separate kind:

- **Container**: Any item that holds child items inside it.
- **Leaf**: Any item that holds no child items inside it.

## 3 Primitives and visual channels

Atlas uses five visual channels. Each channel maps to one primitive:

| Visual channel | Primitive | Values and rules |
| :--- | :--- | :--- |
| **Shape** | Containment | Smooth translucent blob for a container. Simple dot for a leaf. |
| **Size and thickness** | Volume | Larger leaf dot or thicker arrow means more connections. |
| **Color** | Health | Neutral for healthy, amber for warning, and red for error. Containers inherit the worst health of their children. Merged arrows inherit the worst health of their links. |
| **Light and glow** | Focus | Dim at low opacity outside the spotlight. Normal at default brightness. Soft glow on hover or direct match. Strong glow with a thicker border on selection. Glow uses white on healthy items, amber on warning items, and red on error items. Focus never overwrites health color. |
| **Text tag** | Label | Dark rounded name tag shown by zoom level and focus. |

## 4 Automatic issues

Atlas shows only zero-setup automatic issues that an editor cannot easily show.

### Errors in red

- **API data mismatch**: Serious frontend and backend field or type mismatches.
- **Broken API call**: Frontend request that calls an absent backend route.
- **Architecture violation**: Import that breaks a layer rule.
- **Dependency cycle**: Circular import loop between files.
- **Oversized file**: God file with excessive inbound and outbound links.
- **High complexity**: Long function, complex function, deep block depth, excessive parameters, or large file.

### Warnings in amber

- **Minor API data hint**: Non-breaking optionality or ignored-field mismatch between frontend and backend.
- **Unused endpoint**: Backend route with no frontend caller.
- **Hotspot**: File with high git churn, many links, and low test coverage.
- **Duplicate code**: Cloned code blocks across files.
- **Unused code**: Dead code and test-only code. Test-only code carries a `tests only` tag.
- **Configuration drift**: Broken reference inside a configuration file.
- **Documentation drift**: Broken reference inside a markdown document.
- **Environment variable drift**: Variable read in code without definition, defined without readers, or leaked to browser code.
- **Untested code**: Function or type with zero test reach and zero coverage hits.
- **Hidden git co-change**: Two unlinked files that change together often in git history.

### Excluded items

Atlas excludes these items from the UI:

- Lint diagnostics.
- Stale intent notes that require manual YAML or ADR upkeep.
- Healthy API contracts in the issue filter list.
- Caller, callee, `Used by`, and `Uses` lists.
- Multi-hop impact radius mode.
- Live source code preview.

## 5 Map canvas and problem links

- **Default view**: Show all folders and files at normal neutral contrast with red and amber problem borders. Keep problem arrows hidden until the user selects an item, activates a filter, or turns on the global link toggle.
- **Uniform problem arrows**: Draw every visible problem link as one solid curved arrow with a filled arrowhead. Use red for errors and amber for warnings. Scale thickness with the count of merged links between those two endpoints. Do not draw healthy gray arrows. Do not split solid and dashed strokes.
- **Container boundary rule**: When the user selects a container, show only problem arrows that cross the boundary of that container. Hide internal problem arrows inside that container.
- **Hover tooltip**: Show item title, canonical kind, and issue count for an item. Show problem summary and endpoint names for an arrow.

## 6 Camera and zoom

Focus and camera stay separate:

- **Single click**: Change focus only. Keep the camera still.
- **Double click**: Change focus and glide the camera smoothly to frame the container or center on the leaf.
- **Sidebar or panel jump**: Change focus and glide the camera smoothly to frame the target.
- **Wheel or trackpad pinch**: Pan or zoom smoothly toward the pointer.
- **Shortcuts**: Press `T` to tidy layout and fit the repository. Press `Escape` to clear focus. Press `J` or `K` to step across active matches.

Atlas reveals detail across four zoom levels:

| Zoom level | Visible items and labels |
| :--- | :--- |
| **Overview** | Folders, files, and top-level folder labels only. |
| **Mid zoom** | File labels, types, and functions. |
| **Close zoom** | Nested functions and type variables. |
| **Deep zoom** | Local variables inside functions. |

## 7 Surfaces

### Top bar

- **Left**: `Atlas` title.
- **Center**: `Show all problem links` toggle, `Hide tests` toggle, and `Refresh` button.
- **Right**: Red error count and amber warning count, or active match count when a filter or search is active.

### Left panel

- **Search**: Text input with placeholder `Search folder, file, type, function, or variable`.
- **Freshness**: Scan mode and timestamp.
- **Match tour**: `Prev` and `Next` buttons with match index when search or a filter is active.
- **Issue filters**: Two multi-select groups named `Errors` in red and `Warnings` in amber. Hide categories with zero issues. Provide a `Clear` button when any filter is active.

### Right panel

For a selected item:

- **Header**: Item title, single canonical kind badge, health tone, `Frame on map` button, and close button.
- **Location**: Parent jump button, file path with line range, and `Copy` button.
- **Metrics**: Show non-IDE metrics only when relevant, such as line count for an oversized file or commit count for a hotspot.
- **Issues**: One unified list with red errors first and amber warnings second. Each card shows issue type, plain explanation, file and line, a `Copy` button, and a jump button to the other file when two files apply.

For a selected problem arrow:

- **Header**: Problem summary, `Link` badge, health tone, and close button.
- **Endpoints**: Clickable `From` and `To` buttons to focus either item.
- **Issues**: Cards for architecture violations, dependency cycles, API data mismatches, duplicates, and hidden git co-change, each with a `Copy` button.
