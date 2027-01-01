import { FileText, ImagePlus, Plus, X, Zap, ZapOff } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { type Photo, shrinkPhoto, useLoad, useToast } from '../../../components';
import { BASE, createReport, dayText, getReports, type Report, uploadPage } from '../api';
import { usePatient } from '../patient';

/**
 * 1:1 复刻 scanning-a-receipt 参考视频的暗黑 OLED 扫描报告体验：
 * - Step 1（取景拍摄）：纯黑 OLED 画布 + 顶部左 X / 中「扫描报告」/ 右闪光灯 + 「• 已检测到报告单」微胶囊 + 四角白线取景框（优先实时后置摄像头，自动降级相册/原生拍摄）+ 底部左相册方块 / 中 iOS 白色快门 / 右 Auto 切换；
 * - Step 2（虹彩棱镜扫描）：快门按下后隐藏全部相机 UI，保留报告原图居中，绚丽虹彩棱镜光带自上而下扫过并实时调用后端 OCR 与 AI 解读；
 * - Step 3（虹彩外晕绽放 → 静谧黑白解析卡）：解析完成后虹彩光晕自卡片边缘绽放并缓缓褪去，落回纯黑底上的深灰高对比结构化摘要卡 + 原图微附件卡 + 底部纯白胶囊「查看完整解读」主按钮。
 */
export default function Shoot() {
  const { id, qs } = usePatient();
  const [params] = useSearchParams();
  const albumFirst = params.get('mode') === 'album';
  const navigate = useNavigate();
  const toast = useToast();
  const [list] = useLoad(() => getReports(id), [id]);
  const max = list?.pages_max ?? 6;

  const [photos, setPhotos] = useState<Photo[]>([]);
  const [autoMode, setAutoMode] = useState(true);
  const [flashOn, setFlashOn] = useState(false);
  const [camReady, setCamReady] = useState(false);
  const [step, setStep] = useState<'' | 'up' | 'read'>('');
  const [parsed, setParsed] = useState<Report | null>(null);
  const [bloomSettled, setBloomSettled] = useState(false);

  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const cameraInputRef = useRef<HTMLInputElement>(null);
  const albumInputRef = useRef<HTMLInputElement>(null);
  const keptRef = useRef(photos);
  keptRef.current = photos;

  const stopCamera = useCallback(() => {
    const s = streamRef.current;
    if (s) {
      for (const t of s.getTracks()) t.stop();
      streamRef.current = null;
    }
    setCamReady(false);
  }, []);

  // 尝试开启后置实时相机预览；如无权限或桌面端则静默降级为原生拍摄/相册
  useEffect(() => {
    if (step || parsed) {
      stopCamera();
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia) return;
    let alive = true;
    navigator.mediaDevices
      .getUserMedia({
        video: { facingMode: { ideal: 'environment' }, width: { ideal: 1440 }, height: { ideal: 1920 } },
        audio: false,
      })
      .then((stream) => {
        if (!alive) {
          for (const t of stream.getTracks()) t.stop();
          return;
        }
        streamRef.current = stream;
        setCamReady(true);
      })
      .catch(() => {
        if (alive) setCamReady(false);
      });
    return () => {
      alive = false;
      stopCamera();
    };
  }, [step, parsed, stopCamera]);

  // video 元素在 camReady 变 true 且无待处理图时挂载，必须在此 effect 中绑定 srcObject 并触发播放（修复 iOS Safari 黑屏）
  useEffect(() => {
    if (!camReady || photos.length > 0) return;
    const video = videoRef.current;
    const stream = streamRef.current;
    if (!video || !stream) return;
    if (video.srcObject !== stream) {
      video.srcObject = stream;
    }
    void video.play().catch(() => {});
  }, [camReady, photos.length]);

  useEffect(
    () => () => {
      stopCamera();
      for (const p of keptRef.current) URL.revokeObjectURL(p.url);
    },
    [stopCamera],
  );

  // 从「从相册选」进入时自动弹出相册
  const openedAlbumRef = useRef(false);
  useEffect(() => {
    if (albumFirst && !openedAlbumRef.current) {
      openedAlbumRef.current = true;
      const t = window.setTimeout(() => albumInputRef.current?.click(), 180);
      return () => window.clearTimeout(t);
    }
  }, [albumFirst]);

  // 解析完成后 750ms 让虹彩光晕自然褪去并点亮底部纯白 CTA（1:1 复刻视频 00:05.0 -> 00:06.5）
  useEffect(() => {
    if (!parsed) {
      setBloomSettled(false);
      return;
    }
    const t = window.setTimeout(() => setBloomSettled(true), 780);
    return () => window.clearTimeout(t);
  }, [parsed]);

  const runScan = useCallback(
    async (targetPhotos: Photo[]) => {
      if (!targetPhotos.length) return;
      stopCamera();
      setStep('up');
      try {
        const ids: number[] = [];
        for (const p of targetPhotos) ids.push(await uploadPage(p.blob, id));
        setStep('read');
        const r = await createReport(ids, id);
        setStep('');
        setParsed(r);
      } catch (e) {
        setStep('');
        // 识别失败时清理当前临时图，自动恢复实时取景便于立刻重拍
        for (const p of targetPhotos) URL.revokeObjectURL(p.url);
        setPhotos([]);
        toast((e as Error).message, 'err');
      }
    },
    [id, stopCamera, toast],
  );

  const pickFiles = async (input: HTMLInputElement | null) => {
    const files = Array.from(input?.files ?? []);
    if (input) input.value = '';
    if (!files.length) return;
    const room = max - photos.length;
    if (files.length > room) toast(`最多 ${max} 页，超出部分未添加`, 'err');
    const added: Photo[] = [];
    for (const f of files.slice(0, room)) {
      try {
        added.push(await shrinkPhoto(f));
      } catch (e) {
        toast((e as Error).message, 'err');
      }
    }
    if (!added.length) return;
    const next = [...photos, ...added];
    setPhotos(next);
    // 自动模式下选完直接进入 1:1 虹彩扫描流程
    if (autoMode) {
      void runScan(next);
    }
  };

  const handleShutter = async () => {
    if (step) return;
    const video = videoRef.current;
    if (camReady && video && video.videoWidth > 0 && video.videoHeight > 0) {
      const canvas = document.createElement('canvas');
      canvas.width = video.videoWidth;
      canvas.height = video.videoHeight;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
        const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.92));
        if (blob) {
          try {
            const p = await shrinkPhoto(new File([blob], 'report.jpg', { type: 'image/jpeg' }));
            const next = [...photos, p].slice(0, max);
            setPhotos(next);
            if (autoMode) {
              void runScan(next);
            }
            return;
          } catch (e) {
            toast((e as Error).message, 'err');
            return;
          }
        }
      }
    }
    // 无实时视频流时唤起原生相机
    cameraInputRef.current?.click();
  };

  const toggleFlash = async () => {
    const next = !flashOn;
    setFlashOn(next);
    const track = streamRef.current?.getVideoTracks()[0];
    if (track && 'applyConstraints' in track) {
      try {
        await track.applyConstraints({ advanced: [{ torch: next } as MediaTrackConstraintSet] });
      } catch {
        // 部分设备不支持手电筒约束，仅保留状态反馈
      }
    }
  };

  const retake = () => {
    if (step) return;
    for (const p of photos) URL.revokeObjectURL(p.url);
    setPhotos([]);
    setParsed(null);
    setBloomSettled(false);
  };

  const scanning = Boolean(step);
  const coverPhoto = photos[photos.length - 1];
  const previewItems = parsed
    ? [
        ...parsed.items.filter((it) => it.flag !== 'normal'),
        ...parsed.items.filter((it) => it.flag === 'normal'),
      ].slice(0, 4)
    : [];

  /* ==================== Step 3：虹彩外晕绽放 → 静谧黑白高对比解析结果页 ==================== */
  if (parsed) {
    return (
      <div className={`r-page rp-scan-page is-result${bloomSettled ? ' is-settled' : ''}`}>
        <header className="rp-scan-res-top">
          <button type="button" className="rp-scan-circle" aria-label="关闭" onClick={() => navigate(-1)}>
            <X size={18} strokeWidth={2.2} />
          </button>
          <button type="button" className="rp-scan-retake" onClick={retake}>
            重拍
          </button>
        </header>

        <div className="r-scroll rp-scan-res-scroll">
          <div className="rp-scan-res-inner">
            <h1 className="rp-scan-res-h1">新报告解读</h1>

            <div className="rp-scan-card-bloom-wrap">
              {/* 卡片显现瞬间的绚丽虹彩外光晕（780ms 后优雅淡出归于静谧纯黑） */}
              <div className="rp-scan-res-bloom" aria-hidden="true" />

              <section className="rp-scan-receipt" aria-label="报告解读摘要">
                <div className="rp-scan-rc-head">
                  <span className="rp-scan-rc-ic" aria-hidden="true">
                    <FileText size={17} strokeWidth={1.9} />
                  </span>
                  <div className="rp-scan-rc-hmeta">
                    <strong>{parsed.title}</strong>
                    <span>{parsed.hospital || parsed.kind_name}</span>
                  </div>
                </div>

                <div className="rp-scan-rc-two">
                  <div>
                    <b>{dayText(parsed.report_date ?? parsed.created_at)}</b>
                    <small>共 {parsed.items.length} 项指标</small>
                  </div>
                  <div className="is-r">
                    <b>{parsed.kind_name}</b>
                    <small>{photos.length || 1} 页原图</small>
                  </div>
                </div>

                {previewItems.length > 0 && (
                  <ul className="rp-scan-rc-list">
                    {previewItems.map((it) => (
                      <li key={`${it.name}-${it.value}-${it.unit}`}>
                        <span className="rp-scan-rc-name">{it.name}</span>
                        <span className="rp-scan-rc-val">
                          {it.value}
                          {it.unit ? ` ${it.unit}` : ''}
                          {it.flag === 'high' ? ' ↑' : it.flag === 'low' ? ' ↓' : ''}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}

                <div className="rp-scan-rc-div" />

                <div className="rp-scan-rc-sub">
                  <div>
                    <span>识别指标</span>
                    <span>{parsed.items.length} 项</span>
                  </div>
                  <div>
                    <span>建议复查</span>
                    <span>{parsed.rechecks.length} 项</span>
                  </div>
                </div>

                <div className="rp-scan-rc-total">
                  <span>异常项</span>
                  <strong>{parsed.abnormal > 0 ? `${parsed.abnormal} 项` : '全部正常'}</strong>
                </div>

                <div className="rp-scan-rc-foot">
                  <span>AI 解读仅供参考</span>
                  <span>原图自动销毁</span>
                </div>
              </section>
            </div>

            {/* 原图微附件卡（错峰淡入，1:1 复刻 Original photo 卡片） */}
            {coverPhoto && (
              <div className="rp-scan-attach">
                <img src={coverPhoto.url} alt="原始报告缩略图" />
                <div className="rp-scan-attach-meta">
                  <b>原始报告照片</b>
                  <span>已关联本次解读 · 共 {photos.length} 页</span>
                </div>
              </div>
            )}
          </div>
        </div>

        <footer className="rp-scan-res-dock">
          <button
            type="button"
            className={`rp-scan-cta${bloomSettled ? ' is-lit' : ''}`}
            onClick={() => navigate(`${BASE}/r/${parsed.id}${qs}`, { replace: true })}
          >
            查看完整解读
          </button>
        </footer>
      </div>
    );
  }

  /* ==================== Step 1 & Step 2：纯黑 OLED 相机取景 → 虹彩棱镜光带扫描 ==================== */
  return (
    <div className={`r-page rp-scan-page${scanning ? ' is-scanning' : ''}`}>
      {/* 顶部相机工具栏（扫描中自动淡出，1:1 复刻视频 00:02.5） */}
      <header className="rp-scan-cam-top">
        <button type="button" className="rp-scan-circle" aria-label="关闭扫描" onClick={() => navigate(-1)}>
          <X size={18} strokeWidth={2.2} />
        </button>

        <div className="rp-scan-cam-mid">
          <h1>扫描报告</h1>
          <span className="rp-scan-detect-pill">
            <i aria-hidden="true" />
            {photos.length > 0
              ? `已拍 ${photos.length} / ${max} 页`
              : camReady
                ? '已检测到报告单'
                : '对准体检单或化验单'}
          </span>
        </div>

        <button
          type="button"
          className={`rp-scan-circle${flashOn ? ' is-on' : ''}`}
          aria-label={flashOn ? '关闭闪光灯' : '打开闪光灯'}
          onClick={() => void toggleFlash()}
        >
          {flashOn ? <Zap size={17} strokeWidth={2.2} /> : <ZapOff size={17} strokeWidth={2} />}
        </button>
      </header>

      {/* 中央无边框纯黑取景舞台 + 四角白线框 + 虹彩棱镜扫描光带 */}
      <div className="rp-scan-cam-stage">
        <div className={`rp-scan-doc-frame${scanning ? ' is-active' : ''}`}>
          {/* 四角纯白取景角标（扫描启动时丝滑隐藏） */}
          <span className="rp-vf-c is-tl" aria-hidden="true" />
          <span className="rp-vf-c is-tr" aria-hidden="true" />
          <span className="rp-vf-c is-bl" aria-hidden="true" />
          <span className="rp-vf-c is-br" aria-hidden="true" />

          {coverPhoto ? (
            <div className="rp-scan-doc-img-wrap">
              <img src={coverPhoto.url} alt="待识别报告" className="rp-scan-doc-img" />
              {scanning && <div className="rp-scan-prism-band" aria-hidden="true" />}
            </div>
          ) : camReady ? (
            <video ref={videoRef} className="rp-scan-video" playsInline muted autoPlay />
          ) : (
            <button
              type="button"
              className="rp-scan-paper-guide"
              onClick={() => cameraInputRef.current?.click()}
              aria-label="点击拍摄报告"
            >
              <div className="rp-scan-guide-lines" aria-hidden="true">
                <i style={{ width: '58%' }} />
                <i style={{ width: '82%' }} />
                <i style={{ width: '74%' }} />
                <i style={{ width: '88%' }} />
                <i style={{ width: '64%' }} />
              </div>
              <span>轻触快门或此处拍摄体检单</span>
            </button>
          )}
        </div>

        {/* 手动多页模式下支持继续添加并手动点击开始 */}
        {!scanning && !autoMode && photos.length > 0 && (
          <div className="rp-scan-manual-bar">
            <button type="button" className="rp-scan-mini-add" onClick={() => cameraInputRef.current?.click()}>
              <Plus size={15} strokeWidth={2.3} />
              再拍一页
            </button>
            <button type="button" className="rp-scan-mini-go" onClick={() => void runScan(photos)}>
              开始扫描解读（{photos.length} 页）
            </button>
          </div>
        )}
      </div>

      {/* 底部 iOS 相机快门栏（扫描中自动淡出） */}
      <footer className="rp-scan-cam-dock">
        <button
          type="button"
          className="rp-scan-gallery-btn"
          aria-label="从相册选择报告"
          onClick={() => albumInputRef.current?.click()}
        >
          {coverPhoto ? <img src={coverPhoto.url} alt="" /> : <ImagePlus size={20} strokeWidth={1.9} />}
        </button>

        <button type="button" className="rp-scan-shutter" aria-label="拍摄报告" onClick={() => void handleShutter()}>
          <span />
        </button>

        <button
          type="button"
          className={`rp-scan-auto-btn${autoMode ? ' is-on' : ''}`}
          onClick={() => setAutoMode((v) => !v)}
        >
          {autoMode ? '自动' : '多页'}
        </button>
      </footer>

      <input
        ref={cameraInputRef}
        type="file"
        accept="image/*"
        capture="environment"
        hidden
        onChange={(e) => void pickFiles(e.target)}
      />
      <input
        ref={albumInputRef}
        type="file"
        accept="image/*"
        multiple
        hidden
        onChange={(e) => void pickFiles(e.target)}
      />
    </div>
  );
}
