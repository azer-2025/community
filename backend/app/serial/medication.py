from ..models.medication import Medication, MedicationDose, MedicationPlan, MedicationScan
from ..rules.medication import TIMINGS
from ..timeutil import cn_iso

AI_LABEL = "AI 识别"
DISCLAIMER = "识别只帮您录入，药名、用量请对照说明书核对，以说明书和医生说的为准"
CHAT_LABEL = "管家记下的"
CHAT_DISCLAIMER = "这是对话里管家记下的，药名、用量请对照药盒和说明书核对，以说明书和医生说的为准"


def scan_out(row: MedicationScan) -> dict:
    """识别结果：页面拿它预填确认表单，标「AI 识别」（D-108）；管家对话里记下的标「管家记下的」（D-121）。"""
    chat = row.source == "chat"
    return {
        "id": row.id,
        "resident_id": row.resident_id,
        "source": row.source,
        "result": row.result,
        "label": CHAT_LABEL if chat else AI_LABEL,
        "disclaimer": CHAT_DISCLAIMER if chat else DISCLAIMER,
        "created_at": cn_iso(row.created_at),
    }


def medication_out(med: Medication, plans: list[MedicationPlan], supply: dict | None = None) -> dict:
    """supply：还剩多少、还能吃几天、要不要续药（services.medication.supply_out，A5-38），算不出来是 None。"""
    return {
        "id": med.id,
        "resident_id": med.resident_id,
        "name": med.name,
        "spec": med.spec,
        "route": med.route,
        "dose": med.dose,
        "dose_unit": med.dose_unit,
        "times_per_day": med.times_per_day,
        "timing": med.timing,
        "timing_text": TIMINGS.get(med.timing, med.timing),
        "as_needed": med.as_needed,
        "note": med.note,
        "from_scan": med.scan_id is not None,
        "times": [p.at for p in plans],
        "start_date": med.start_date.isoformat(),
        "end_date": med.end_date.isoformat() if med.end_date else None,
        "confirmed_at": cn_iso(med.confirmed_at),
        "stopped": med.stopped_at is not None,
        "supply": supply,
    }


def dose_out(d: MedicationDose) -> dict:
    """一次服药记录：几点该吃、吃没吃、怎么记的（点按钮、电话按 1、家属代记）。"""
    return {
        "due_at": cn_iso(d.due_at),
        "status": d.status,
        "method": d.method,
        "recorded_at": cn_iso(d.recorded_at),
    }
