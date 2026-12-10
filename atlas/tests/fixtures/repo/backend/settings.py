import os

from pydantic import AliasChoices, BaseModel, Field, field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_prefix="app_")

    db_url: str = "sqlite://"
    poll: float = Field(default=1.0, validation_alias=AliasChoices("APP_POLL"))
    token: str = Field(default="", alias="APP_TOKEN")


SECRET = os.environ["APP_SECRET_KEY"]
MODE = os.getenv("APP_MODE")
REGION = os.environ.get("APP_REGION")


class Credentials(BaseModel):
    token: str

    @field_validator("token")
    @classmethod
    def clean_token(cls, value: str) -> str:
        return value.strip()
