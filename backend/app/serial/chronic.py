from ..models.chronic import ChronicDevice, ChronicFollowup, ChronicReading
from ..rules import chronic as rules
from ..services.chronic import value_text
from ..timeutil import cn_iso

DISCLAIMER = "分级只用来提醒您留意和复测，仅供参考，不替代医生诊断；身体不舒服请及时就医"
SCAN_LABEL = "AI 识别"


def reading_out(row: ChronicReading) -> dict:
    kind_info = rules.KINDS.get(row.kind, (row.kind, ""))
    return {
        "id": row.id,
        "kind": row.kind,
        "kind_name": kind_info[0],
        "unit": kind_info[1],
        "value": row.value,
        "value2": row.value2,
        "pulse": row.pulse,
        "context": row.context,
        "context_name": rules.GLUCOSE_CONTEXTS.get(row.context, ""),
        "text": value_text(row),
        "measured_at": cn_iso(row.measured_at),
        "source": row.source,
        "source_name": rules.SOURCES.get(row.source, row.source),
        "level": row.level,
        "level_text": rules.LEVELS.get(row.level, row.level),
        "level_name": row.level_name,
        "advice": rules.LEVEL_ADVICE.get(row.level, ""),
        "note": row.note,
        "notified": row.notified,
        "recorded_by": row.recorded_by,
    }


def point_out(row: ChronicReading) -> dict:
    return {"at": cn_iso(row.measured_at), "value": row.value, "value2": row.value2, "level": row.level}


def device_out(row: ChronicDevice) -> dict:
    return {
        "id": row.id,
        "kind": row.kind,
        "kind_name": rules.DEVICE_KINDS.get(row.kind, row.kind),
        "sn": row.sn,
        "name": row.name,
        "bound_at": cn_iso(row.bound_at),
        "last_seen_at": cn_iso(row.last_seen_at),
    }


def followup_out(row: ChronicFollowup, full: bool = False) -> dict:
    out = {
        "id": row.id,
        "doctor": row.doctor,
        "team": row.team,
        "way": row.way,
        "way_name": rules.FOLLOWUP_WAYS.get(row.way, "上门随访" if row.way == "home" else row.way),
        "visited_on": row.visited_on.isoformat(),
        "next_on": row.next_on.isoformat() if row.next_on else None,
        "brief": row.findings[:40],
    }
    if full:
        out |= {"findings": row.findings, "advice": row.advice}
    return out
