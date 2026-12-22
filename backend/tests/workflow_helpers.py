from sqlalchemy import select

from app.db import SessionLocal
from app.models.staff import Staff
from app.security import create_token


def manager():
    with SessionLocal() as db:
        staff = db.scalar(select(Staff).where(Staff.username == "property-workflows-test"))
        if not staff:
            staff = Staff(username="property-workflows-test", name="物业审核", role="manager", password_hash="x")
            db.add(staff)
            db.commit()
        return {"Authorization": f"Bearer {create_token(staff.id, staff.token_version)}"}


def approve_item(c, key, version=1):
    r = c.post(f"/api/property/items/{key}", headers=manager(), json={"ok": True, "version": version})
    assert r.status_code == 200, r.text
    assert r.json()["status"] == "available"
