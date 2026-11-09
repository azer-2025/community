from ..models.medication import Medication, MedicationPlan, MedicationScan
from ..rules.medication import TIMINGS
from ..timeutil import cn_iso

AI_LABEL = "AI 识别"
DISCLAIMER = "识别只帮您录入，药名、用量请对照说明书核对，以说明书和医生说的为准"


def scan_out(row: MedicationScan) -> dict:
    """识别结果：页面拿它预填确认表单，标「AI 识别」（D-108）。"""
    return {
        "id": row.id,
        "resident_id": row.resident_id,
        "result": row.result,
        "label": AI_LABEL,
        "disclaimer": DISCLAIMER,
        "created_at": cn_iso(row.created_at),
    }


def medication_out(med: Medication, plans: list[MedicationPlan]) -> dict:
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
        "timing_text": TIMINGS[med.timing],
        "as_needed": med.as_needed,
        "note": med.note,
        "from_scan": med.scan_id is not None,
        "times": [p.at for p in plans],
        "start_date": med.start_date.isoformat(),
        "end_date": med.end_date.isoformat() if med.end_date else None,
        "confirmed_at": cn_iso(med.confirmed_at),
    }
