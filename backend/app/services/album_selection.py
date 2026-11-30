"""Group closely matching photos without modifying any originals."""

from io import BytesIO

from PIL import Image, ImageFilter, ImageOps, ImageStat, UnidentifiedImageError

from ..models.album import AlbumPhoto


def _hash(image: Image.Image) -> str:
    cells = list(image.resize((9, 8), Image.Resampling.LANCZOS).getdata())
    bits = "".join(
        "1" if cells[row * 9 + col] > cells[row * 9 + col + 1] else "0" for row in range(8) for col in range(8)
    )
    return f"{int(bits, 2):016x}"


def signature(data: bytes) -> dict:
    try:
        with Image.open(BytesIO(data)) as source:
            source.draft("L", (256, 256))
            image = ImageOps.exif_transpose(source).convert("L")
            width, height = image.size
            image.thumbnail((192, 192))
            w, h = image.size
            if min(w, h) < 12 or ImageStat.Stat(image).stddev[0] < 8:
                return {}
            center = image.crop((w // 12, h // 12, w - w // 12, h - h // 12))
            edges = image.filter(ImageFilter.FIND_EDGES).crop((1, 1, w - 1, h - 1))
            return {
                "hashes": [_hash(image), _hash(center)],
                "aspect": width / height,
                "detail": ImageStat.Stat(edges).mean[0],
            }
    except (OSError, UnidentifiedImageError, Image.DecompressionBombError):
        return {}


def _similar(a: dict, b: dict) -> bool:
    if a.get("digest") and a["digest"] == b.get("digest"):
        return True
    left, right = a.get("signature"), b.get("signature")
    if not left or not right or not 0.88 <= left["aspect"] / right["aspect"] <= 1.14:
        return False
    return min((int(x, 16) ^ int(y, 16)).bit_count() for x in left["hashes"] for y in right["hashes"]) <= 6


def groups(photos: list[AlbumPhoto], entries: dict) -> list[list[AlbumPhoto]]:
    ordered_groups: list[list[AlbumPhoto]] = []
    for photo in photos:
        meta = entries[str(photo.id)]
        for group in ordered_groups:
            if _similar(meta, entries[str(group[0].id)]):
                group.append(photo)
                break
        else:
            ordered_groups.append([photo])
    for group in ordered_groups:
        group.sort(
            key=lambda p: (entries[str(p.id)].get("signature", {}).get("detail", 0), p.width * p.height, -p.id),
            reverse=True,
        )
    return ordered_groups
