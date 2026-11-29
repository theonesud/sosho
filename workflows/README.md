# Workflow Templates

Each JSON file is a `WorkflowDraft`. Import it with `POST /workflows` and the `draft` field.

Example:

```bash
curl -X POST http://127.0.0.1:3000/workflows \
  -H "Authorization: Bearer $SOSHO_ENGINE_API_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"name": "My workflow", "draft": '"$(cat uc-web-research.json)"'}'
```
