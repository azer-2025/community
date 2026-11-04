from ..models.storage import StoredFile
from ..timeutil import iso


def file_out(f: StoredFile) -> dict:
    return {
        "id": f.id,
        "service": f.service,
        "filename": f.filename,
        "content_type": f.content_type,
        "size": f.size,
        "status": f.status,
        "created_at": iso(f.created_at),
        "done_at": iso(f.done_at),
    }
