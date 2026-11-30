from pydantic import BaseModel, Field
from datetime import datetime
from typing import Any, Optional


class DataResponse(BaseModel):
    status: str
    message: str
    data: Optional[dict] = None
    timestamp: datetime


class StrategyItem(BaseModel):
    name: str = Field(min_length=1, max_length=64)
    description: Optional[str] = Field(default=None, max_length=255)
    total_return: Optional[float] = None
    profit: Optional[float] = None
    latest_type: Optional[str] = Field(default=None, max_length=16)
    latest_text: Optional[str] = Field(default=None, max_length=255)
    buys: list[dict[str, Any]] = Field(default_factory=list, max_length=20000)
    sells: list[dict[str, Any]] = Field(default_factory=list, max_length=20000)
    stats: list[dict[str, Any]] = Field(default_factory=list, max_length=50)


class StrategiesPayload(BaseModel):
    symbol: str
    period: str
    strategies: list[StrategyItem] = Field(max_length=200)


class LoginPayload(BaseModel):
    username: str
    password: str
    captcha_id: str
    captcha_code: str


class RegisterPayload(BaseModel):
    username: str
    password: str
    captcha_id: str
    captcha_code: str
