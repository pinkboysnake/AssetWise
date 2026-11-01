"""设置账号密码（账号不存在则创建）：python set_password.py <用户名>"""
import asyncio
import getpass
import sys

from app.database import close_db, init_db, set_user_password
from app.security import hash_password


async def main(username: str) -> None:
    password = getpass.getpass("新密码（至少 8 位）: ")
    if len(password) < 8 or len(password) > 64:
        sys.exit("密码长度需为 8-64 位")
    if getpass.getpass("再次输入: ") != password:
        sys.exit("两次输入不一致")
    await init_db()
    try:
        created = await set_user_password(username, hash_password(password))
    finally:
        await close_db()
    print(f"已{'创建账号' if created else '更新密码'}：{username}")


if __name__ == "__main__":
    if len(sys.argv) != 2 or not sys.argv[1].strip():
        sys.exit("用法：python set_password.py <用户名>")
    asyncio.run(main(sys.argv[1].strip()))
