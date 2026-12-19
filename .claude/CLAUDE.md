@../AGENTS.md

# Claude Code Adapter

1. Hooks in `.claude/settings.json` call the shared scripts. The guard runs before each Read, Edit, Write, or Bash call. The post-edit scripts run after each edit or write.
2. If a hook blocks an action, read the reason. Do not try to bypass the hook.
3. `.mcp.json` at the repository root defines the MCP servers.
4. Skills come from `.claude/skills`. This path is a symlink to `.agents/skills`.
5. Subagent models for `AGENTS.md` 4.7: use `sonnet` for code, tests, and configs. Use `haiku` for all other subagent work.
6. To find a live subagent, run `ListAgents`. To continue it, use `SendMessage`.
7. If a task needs the main session context, use a `fork` subagent. A fork runs on the main model.
8. To start subagents at the same time, put all `Agent` calls in one message.
