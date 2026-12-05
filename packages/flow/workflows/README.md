# Predefined Workflows

Each JSON file holds one workflow: `id`, `name`, `description`, `nodes`, and `wires`. The file name is the id.

`make setup` runs `bin/flow-seed.sh`. The command `python -m sosho_flow seed` creates each workflow that does not exist, through the flow API. A workflow that has a version stays as the owner left it.

The files come from the 22 `uc-*.json` templates of the old engine. The old node kinds map to the new node types:

| Old kind | New type |
| :--- | :--- |
| `trigger` | Start. The input names come from `{{input.name}}`. |
| `agent` | Agent with the same role and skills. |
| `llm` | Agent with no skills and no tools. The result of the earlier node comes in through a wire and a `{name}` placeholder. |
| `human` | Human with "allow reject". The field has a prefill from the earlier node and gives the reviewed text. |
| `tool` with `echo` or `text_join` | None. The tool only passed text on. The earlier node feeds an End output. |
| `router` | None. See below. |

Changes outside the new scope:

- `uc_myth_research`: both branches of the old router tested the same condition. The router never chose. The Agent `report` follows the Agent `investigate` directly.
- `uc_webscraper`, `uc_x_posts`, `uc_youtube`: the old cron triggers had no input values. The new Start method is manual. Set the schedule and the input value in the editor.
- Human nodes: "approve" continues the run and "reject" stops it. This replaces the old `approve` edge condition and the old wait limit with a default of reject.
- Agent settings `max_turns`, `thinking`, and the node timeouts have no new equivalent. They are not copied.
