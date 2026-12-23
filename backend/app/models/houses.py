"""房屋与居民档案（B）。"""

from sqlalchemy import Boolean, ForeignKey, String, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column, relationship

from ..db import Base


class Building(Base):
    __tablename__ = "building"
    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(40), unique=True)


class House(Base):
    __tablename__ = "house"
    __table_args__ = (UniqueConstraint("building_id", "unit", "room"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    building_id: Mapped[int] = mapped_column(ForeignKey("building.id"))
    unit: Mapped[str] = mapped_column(String(10))
    room: Mapped[str] = mapped_column(String(10))
    area: Mapped[float] = mapped_column(default=0)
    building: Mapped[Building] = relationship()
    residents: Mapped[list["Resident"]] = relationship(back_populates="house")

    @property
    def label(self) -> str:
        return f"{self.building.name}{self.unit}单元{self.room}"


class Resident(Base):
    __tablename__ = "resident"
    id: Mapped[int] = mapped_column(primary_key=True)
    house_id: Mapped[int] = mapped_column(ForeignKey("house.id"))
    name: Mapped[str] = mapped_column(String(40))
    phone: Mapped[str] = mapped_column(String(20), index=True)
    relation: Mapped[str] = mapped_column(String(10), default="业主")  # 业主 / 家属 / 租户
    activated: Mapped[bool] = mapped_column(Boolean, default=False)  # 是否已在居民端登录绑定
    password_hash: Mapped[str] = mapped_column(String(200), default="", server_default="")
    house: Mapped[House] = relationship(back_populates="residents")
