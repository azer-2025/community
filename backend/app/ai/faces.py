"""人脸检测与特征（A3-31）：insightface 的 buffalo_s 模型（SCRFD 检测 det_500m + ArcFace 特征 w600k_mbf），
用 onnxruntime 在本机 CPU 上跑，人脸特征不出社区服务器（D-101）。

不装 insightface 的 Python 包（要现场编译），只用它的两个模型文件，前后处理照它的 scrfd.py、face_align.py 写。
模型放在 FACE_MODEL_DIR（默认 backend/data/face-models），下载和校验见 `python -m app.ai.faces download`。
"""

import argparse
import hashlib
import io
import zipfile
from dataclasses import dataclass
from functools import cache
from pathlib import Path

import httpx
import numpy as np
from PIL import Image

from ..config import FACE_MODEL_DIR, FACE_MODEL_URL

DET_FILE, REC_FILE = "det_500m.onnx", "w600k_mbf.onnx"
SHA256 = {
    DET_FILE: "5e4447f50245bbd7966bd6c0fa52938c61474a04ec7def48753668a9d8b4ea3a",
    REC_FILE: "9cc6e4a75f0e2bf0b1aed94578f144d15175f357bdc05e815e5c4a02b319eb4f",
}
DET_SIZE = 640
STRIDES = (8, 16, 32)
ANCHORS = 2
NMS_IOU = 0.4
# ArcFace 112×112 对齐模板：左眼、右眼、鼻尖、左嘴角、右嘴角
ARCFACE_DST = np.array(
    [[38.2946, 51.6963], [73.5318, 51.5014], [56.0252, 71.7366], [41.5493, 92.3655], [70.7299, 92.2041]],
    dtype=np.float32,
)


class ModelMissing(RuntimeError):
    """模型文件没装：人物识别跑不了，要先下载（这是部署问题，报出来，不当成「没有人脸」）。"""


@dataclass(frozen=True)
class Face:
    box: tuple[float, float, float, float]  # 在原图上的 x、y、宽、高，按图宽高归一到 0～1
    score: float
    embedding: np.ndarray  # 512 维、已归一，两张脸的相似度 = 点积


def installed() -> bool:
    return all((FACE_MODEL_DIR / name).exists() for name in SHA256)


def _check(path: Path) -> None:
    if not path.exists():
        raise ModelMissing(f"人脸模型 {path.name} 没装，先在 backend/ 下运行 python -m app.ai.faces download")


@cache
def _sessions():
    import onnxruntime as ort  # 只在真要识别时加载，不拖慢启动和别的测试

    det, rec = FACE_MODEL_DIR / DET_FILE, FACE_MODEL_DIR / REC_FILE
    _check(det)
    _check(rec)
    opts = ort.SessionOptions()
    opts.intra_op_num_threads = 2  # 测试服务器 2 核，别把中台接口挤住
    providers = ["CPUExecutionProvider"]
    return (
        ort.InferenceSession(str(det), opts, providers=providers),
        ort.InferenceSession(str(rec), opts, providers=providers),
    )


def _anchors(h: int, w: int, stride: int) -> np.ndarray:
    ys, xs = np.mgrid[:h, :w]
    centers = np.stack([xs, ys], axis=-1).astype(np.float32).reshape(-1, 2) * stride
    return np.repeat(centers, ANCHORS, axis=0)


def _nms(boxes: np.ndarray, scores: np.ndarray) -> list[int]:
    order = scores.argsort()[::-1]
    keep = []
    while order.size:
        i = order[0]
        keep.append(int(i))
        xx1 = np.maximum(boxes[i, 0], boxes[order[1:], 0])
        yy1 = np.maximum(boxes[i, 1], boxes[order[1:], 1])
        xx2 = np.minimum(boxes[i, 2], boxes[order[1:], 2])
        yy2 = np.minimum(boxes[i, 3], boxes[order[1:], 3])
        inter = np.maximum(0, xx2 - xx1) * np.maximum(0, yy2 - yy1)
        area = lambda b: (b[..., 2] - b[..., 0]) * (b[..., 3] - b[..., 1])  # noqa: E731
        iou = inter / (area(boxes[i]) + area(boxes[order[1:]]) - inter)
        order = order[1:][iou <= NMS_IOU]
    return keep


def detect(image: Image.Image, min_score: float) -> list[tuple[np.ndarray, np.ndarray, float]]:
    """找人脸：返回 [(框 x1,y1,x2,y2, 五个关键点, 置信度)]，坐标是传进来这张图的像素。"""
    det, _ = _sessions()
    scale = DET_SIZE / max(image.size)
    w, h = round(image.width * scale), round(image.height * scale)
    canvas = Image.new("RGB", (DET_SIZE, DET_SIZE))
    canvas.paste(image.convert("RGB").resize((w, h), Image.Resampling.BILINEAR))
    blob = ((np.asarray(canvas, dtype=np.float32) - 127.5) / 128.0).transpose(2, 0, 1)[None]
    outs = det.run(None, {det.get_inputs()[0].name: blob})
    boxes, points, scores = [], [], []
    for i, stride in enumerate(STRIDES):
        s = outs[i].reshape(-1)
        b = outs[i + 3].reshape(-1, 4) * stride
        k = outs[i + 6].reshape(-1, 10) * stride
        centers = _anchors(DET_SIZE // stride, DET_SIZE // stride, stride)
        hit = s >= min_score
        c = centers[hit]
        boxes.append(np.hstack([c - b[hit][:, :2], c + b[hit][:, 2:]]))
        points.append((np.tile(c, 5) + k[hit]).reshape(-1, 5, 2))
        scores.append(s[hit])
    all_boxes, all_points, all_scores = np.vstack(boxes), np.vstack(points), np.concatenate(scores)
    return [(all_boxes[i] / scale, all_points[i] / scale, float(all_scores[i])) for i in _nms(all_boxes, all_scores)]


def _similarity(src: np.ndarray, dst: np.ndarray) -> np.ndarray:
    """五点到模板的相似变换（旋转、等比缩放、平移，Umeyama），返回 2×3 矩阵。"""
    mu_s, mu_d = src.mean(0), dst.mean(0)
    s, d = src - mu_s, dst - mu_d
    u, sig, vt = np.linalg.svd(d.T @ s / len(src))
    sign = np.diag([1.0, np.sign(np.linalg.det(u @ vt))])
    rot = u @ sign @ vt
    scale = np.trace(np.diag(sig) @ sign) / s.var(0).sum()
    m = np.zeros((2, 3))
    m[:, :2] = scale * rot
    m[:, 2] = mu_d - m[:, :2] @ mu_s
    return m


def _aligned(image: Image.Image, kps: np.ndarray) -> Image.Image:
    m = np.vstack([_similarity(kps, ARCFACE_DST), [0, 0, 1]])
    inv = np.linalg.inv(m)[:2].reshape(-1)  # PIL 要的是输出像素 → 原图像素
    return image.convert("RGB").transform((112, 112), Image.Transform.AFFINE, tuple(inv), Image.Resampling.BILINEAR)


def embed(face: Image.Image) -> np.ndarray:
    _, rec = _sessions()
    blob = ((np.asarray(face, dtype=np.float32) - 127.5) / 127.5).transpose(2, 0, 1)[None]
    vec = rec.run(None, {rec.get_inputs()[0].name: blob})[0][0]
    return (vec / np.linalg.norm(vec)).astype(np.float32)


def faces_in(image: Image.Image, *, min_score: float, min_px: int) -> list[Face]:
    """一张（已转正的）照片里的人脸和特征。太小（短边不到 min_px 像素）的脸认不准，跳过。"""
    found = []
    for box, kps, score in detect(image, min_score):
        x1, y1, x2, y2 = box
        if min(x2 - x1, y2 - y1) < min_px:
            continue
        rel = (x1 / image.width, y1 / image.height, (x2 - x1) / image.width, (y2 - y1) / image.height)
        clipped = tuple(round(min(max(v, 0.0), 1.0), 4) for v in rel)
        found.append(Face(clipped, round(score, 3), embed(_aligned(image, kps))))  # type: ignore[arg-type]
    return found


def download(out: Path = FACE_MODEL_DIR, url: str = FACE_MODEL_URL) -> None:
    """下载 buffalo_s.zip，只取检测和特征两个模型，核对 sha256 后放进 FACE_MODEL_DIR。"""
    out.mkdir(parents=True, exist_ok=True)
    with httpx.Client(timeout=600, follow_redirects=True) as http:
        data = http.get(url).raise_for_status().content
    with zipfile.ZipFile(io.BytesIO(data)) as z:
        for name, digest in SHA256.items():
            body = z.read(name)
            if hashlib.sha256(body).hexdigest() != digest:
                raise RuntimeError(f"{name} 校验不对，下载的文件可能不完整")
            (out / name).write_bytes(body)
    print(f"已装到 {out}")


def main() -> None:
    parser = argparse.ArgumentParser(prog="python -m app.ai.faces", description="人脸模型")
    sub = parser.add_subparsers(dest="command", required=True)
    get = sub.add_parser("download", help="下载 insightface buffalo_s 的检测和特征模型")
    get.add_argument("--if-missing", action="store_true", help="已经装好就不下（部署时用）")
    find = sub.add_parser("detect", help="看一张照片里找到几张脸")
    find.add_argument("photo", type=Path)
    args = parser.parse_args()
    if args.command == "download":
        if args.if_missing and installed():
            print(f"人脸模型已在 {FACE_MODEL_DIR}")
            return
        download()
    else:
        with Image.open(args.photo) as image:
            for f in faces_in(image, min_score=0.5, min_px=20):
                print(f.score, f.box)


if __name__ == "__main__":
    main()
