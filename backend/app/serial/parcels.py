"""包裹、尾号匹配结果转 JSON（快递驿站，B）。"""

from ..models.houses import House, Resident
from ..models.parcels import Parcel
from ..rules.parcels import STATUS
from ..timeutil import iso


def mask_name(name: str) -> str:
    """驿站员只需要认出是哪一户：留姓，名字打码（李**）。"""
    return name[:1] + "*" * max(len(name) - 1, 1)


def house_match_out(house: House, residents: list[Resident]) -> dict:
    return {"house_id": house.id, "house": house.label, "residents": [mask_name(r.name) for r in residents]}


def parcel_out(p: Parcel, house: House | None) -> dict:
    return {
        "id": p.id,
        "tracking_no": p.tracking_no,
        "carrier": p.carrier,
        "phone_tail": p.phone_tail,
        "house": house.label if house else "",
        "pickup_code": p.pickup_code,
        "status": p.status,
        "status_name": STATUS.get(p.status, p.status),
        "source": p.source,
        "in_at": iso(p.in_at),
        "out_at": iso(p.out_at),
    }
