from fastapi import FastAPI

from backend.runtime import context
from backend.runtime.api import create_app
from backend.runtime.settings import Settings


def create() -> FastAPI:
    return create_app(context.build(Settings()))
