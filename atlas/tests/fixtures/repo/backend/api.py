from fastapi import FastAPI

from backend.routes import health, workflow

app = FastAPI()
app.include_router(health.router)
app.include_router(workflow.router)
