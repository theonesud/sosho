# Sosho

Sosho is a local workbench for AI workflows. It runs on one graphics processing unit or GPU workstation. The owner builds, runs, inspects, and changes workflows in one user interface or UI.

## Requirements

- Docker, with the `docker compose` command.
- nvm. Node comes from nvm and the version in `.nvmrc`.
- mise. `make setup` installs it when mise is absent.

`.config/mise.toml` lists the pinned tools.

## Quick start

Run `make setup` one time on each machine. Then run the targets in this table.

| Command | Purpose |
| :--- | :--- |
| `make setup` | Install mise, the pinned tools, the dependencies, and the workflow worker. Generate the model config. Run `make up`. |
| `make up` | Build the images, start the Docker services and the workflow worker, and seed the predefined workflows. The API serves the built UI on port 3000. |
| `make up RELOAD=1` | Run the Vite dev server on port 3000 and the API on port 3001. Use it to change the UI. |
| `make down` | Stop the workflow worker and all Docker services. |
| `make logs` | Follow the Docker and workflow worker logs. |
| `make test FAST=1` | Run `make fix`, then all checks and all tests that are not marked `live`. It does not call a model. |
| `make test` | Run `make fix` and `make up RELOAD=1`, then all checks and all tests, including `live` tests. |
| `make fix` | Apply the safe format and lint fixes. |

Open the UI at http://127.0.0.1:3000. The same port serves the API.

For the services and ports, read [docs/architecture.md](docs/architecture.md).

## Doc map

| Document | Content |
| :--- | :--- |
| [AGENTS.md](AGENTS.md) | The rules for all agent tools. |
| [docs/architecture.md](docs/architecture.md) | The system architecture, services, and ports. |
| [docs/product.md](docs/product.md) | The purpose, users, use cases, and UI taste. |
| [docs/todo.md](docs/todo.md) | The open work. |
| [docs/standards/code.md](docs/standards/code.md) | The code standard. |
| [docs/standards/git.md](docs/standards/git.md) | The git standard. |
| [docs/standards/python.md](docs/standards/python.md) | The Python standard. |
| [docs/standards/testing.md](docs/standards/testing.md) | The testing standard. |
| [docs/standards/typescript.md](docs/standards/typescript.md) | The TypeScript standard. |
| [backend/packages/workflow/README.md](backend/packages/workflow/README.md) | The workflow specification. |
| [frontend/README.md](frontend/README.md) | The UI specification. |
| [packages/memory-graph/README.md](packages/memory-graph/README.md) | The memory graph specification. |
| [packages/memory/README.md](packages/memory/README.md) | The memory package. |
| [packages/yue2/README.md](packages/yue2/README.md) | The YuE2 music service. |
