from datetime import datetime
import re
import secrets
import time

from fastapi import APIRouter, Depends, HTTPException, Request

from app.cache import cache
from app.captcha import CAPTCHA_CHARS, generate_captcha_image
from app.config import settings
from app.database import create_user, load_user
from app.models import LoginPayload, RegisterPayload
from app.security import create_access_token, get_current_user, hash_password, verify_password

router = APIRouter(
    prefix="/api/auth",
    tags=["auth"]
)

RATE_WINDOW_SECONDS = 60
CAPTCHA_LIMIT_PER_MIN = 30
AUTH_LIMIT_PER_MIN = 10
_rate_buckets: dict[str, list[float]] = {}


def _captcha_key(captcha_id: str) -> str:
    return f"captcha:{captcha_id}"


def _client_ip(request: Request) -> str:
    return request.client.host if request.client else "unknown"


def _enforce_rate_limit(scope: str, ip: str, limit: int) -> None:
    now = time.monotonic()
    key = f"{scope}:{ip}"
    cutoff = now - RATE_WINDOW_SECONDS
    recent = [ts for ts in _rate_buckets.get(key, ()) if ts > cutoff]
    if len(recent) >= limit:
        _rate_buckets[key] = recent
        raise HTTPException(status_code=429, detail="操作过于频繁，请稍后再试")
    recent.append(now)
    _rate_buckets[key] = recent
    if len(_rate_buckets) > 2048:
        stale = [k for k, v in _rate_buckets.items() if not v or v[-1] <= cutoff]
        for k in stale:
            _rate_buckets.pop(k, None)


@router.get("/captcha")
async def get_captcha(request: Request):
    """
    获取登录验证码（图片 Base64 + 验证码 ID，答案缓存在 Redis，默认 5 分钟有效）
    """
    _enforce_rate_limit("captcha", _client_ip(request), CAPTCHA_LIMIT_PER_MIN)
    code = "".join(secrets.choice(CAPTCHA_CHARS) for _ in range(4))
    captcha_id = secrets.token_hex(16)
    await cache.set(_captcha_key(captcha_id), code, settings.captcha_ttl_seconds)
    return {
        "status": "success",
        "data": {
            "captcha_id": captcha_id,
            "image": generate_captcha_image(code),
        },
        "timestamp": datetime.now().isoformat(),
    }


@router.post("/login")
async def login(payload: LoginPayload, request: Request):
    """
    登录：校验验证码（一次性消费）与用户名密码，签发 JWT 令牌
    """
    _enforce_rate_limit("login", _client_ip(request), AUTH_LIMIT_PER_MIN)
    key = _captcha_key(payload.captcha_id)
    stored = await cache.get(key)
    if not stored or stored.lower() != payload.captcha_code.strip().lower():
        raise HTTPException(status_code=400, detail="验证码错误或已过期")
    await cache.delete(key)

    user = await load_user(payload.username.strip())
    if not user or not verify_password(payload.password, user["password_hash"]):
        raise HTTPException(status_code=401, detail="用户名或密码错误")

    return {
        "status": "success",
        "message": "登录成功",
        "data": {
            "access_token": create_access_token(user["username"]),
            "token_type": "bearer",
            "username": user["username"],
        },
        "timestamp": datetime.now().isoformat(),
    }


@router.get("/options")
async def auth_options():
    """前端据此决定是否显示注册入口"""
    return {
        "status": "success",
        "data": {"register": settings.allow_register},
        "timestamp": datetime.now().isoformat(),
    }


@router.post("/register")
async def register(payload: RegisterPayload, request: Request):
    """
    注册：校验验证码、用户名格式与密码强度，创建用户并直接签发 JWT
    """
    if not settings.allow_register:
        raise HTTPException(status_code=403, detail="注册已关闭")
    _enforce_rate_limit("register", _client_ip(request), AUTH_LIMIT_PER_MIN)
    key = _captcha_key(payload.captcha_id)
    stored = await cache.get(key)
    if not stored or stored.lower() != payload.captcha_code.strip().lower():
        raise HTTPException(status_code=400, detail="验证码错误或已过期")
    await cache.delete(key)

    username = payload.username.strip()
    if not re.fullmatch(r"[A-Za-z0-9_]{3,32}", username):
        raise HTTPException(
            status_code=400, detail="用户名需为 3-32 位字母、数字或下划线"
        )
    if len(payload.password) < 8:
        raise HTTPException(status_code=400, detail="密码长度至少 8 位")
    if len(payload.password) > 64:
        raise HTTPException(status_code=400, detail="密码长度不能超过 64 位")
    if await load_user(username):
        raise HTTPException(status_code=409, detail="用户名已存在")

    await create_user(username, hash_password(payload.password))
    return {
        "status": "success",
        "message": "注册成功",
        "data": {
            "access_token": create_access_token(username),
            "token_type": "bearer",
            "username": username,
        },
        "timestamp": datetime.now().isoformat(),
    }


@router.get("/me")
async def get_me(username: str = Depends(get_current_user)):
    """获取当前登录用户信息（需要 Bearer 令牌）"""
    return {
        "status": "success",
        "data": {"username": username},
        "timestamp": datetime.now().isoformat(),
    }
