"""登录验证码生成：Pillow 绘制随机字符图片，返回 Base64 Data URI"""
import base64
import io
import random

from PIL import Image, ImageDraw, ImageFont

# 去除易混淆字符 0/O/1/I/l
CAPTCHA_CHARS = "23456789ABCDEFGHJKMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz"

_FONT_PATHS = (
    "C:/Windows/Fonts/arial.ttf",
    "C:/Windows/Fonts/DejaVuSans-Bold.ttf",
    "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
    "arial.ttf",
)


def _load_font(size: int):
    for path in _FONT_PATHS:
        try:
            return ImageFont.truetype(path, size)
        except OSError:
            continue
    return ImageFont.load_default()


def generate_captcha_image(code: str) -> str:
    """生成验证码图片，返回 data:image/png;base64,... 字符串"""
    width, height = 132, 44
    image = Image.new("RGB", (width, height), (24, 28, 35))
    draw = ImageDraw.Draw(image)
    font = _load_font(28)

    for i, char in enumerate(code):
        x = 13 + i * 28 + random.randint(-2, 2)
        y = random.randint(4, 10)
        color = tuple(random.randint(120, 255) for _ in range(3))
        draw.text((x, y), char, font=font, fill=color)

    for _ in range(5):
        draw.line(
            [
                (random.randint(0, width), random.randint(0, height)),
                (random.randint(0, width), random.randint(0, height)),
            ],
            fill=(70, 82, 100),
            width=1,
        )
    for _ in range(70):
        draw.point(
            (random.randint(0, width), random.randint(0, height)),
            fill=(110, 120, 140),
        )

    buffer = io.BytesIO()
    image.save(buffer, format="PNG")
    return "data:image/png;base64," + base64.b64encode(buffer.getvalue()).decode("ascii")
