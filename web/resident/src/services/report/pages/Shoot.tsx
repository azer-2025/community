import { ArrowRight, Camera, Check, ImagePlus, Plus, Sparkles, X, Zap } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { type Photo, shrinkPhoto, useLoad, useToast } from '../../../components';
import { BASE, createReport, dayText, getReports, type Report, uploadPage } from '../api';
import { usePatient } from '../patient';

/** 解读时一句句换着说，几十秒里让人知道还在干活 */
const STEPS = [
  '正在识别报告上的文字…',
  '正在结构化提取各项指标…',
  '正在逐项对照参考范围…',
  '正在生成大白话解读摘要…',
  '即将完成，请稍候…',
];

/**
 * 扫描报告（1:1 遵循 scanning-a-receipt 极简暗黑 OLED + 虹彩 AI 光晕扫描 + 静态黑白高对比解析卡）：
 * 浅 2 步流程：取景拍摄/选图 → 虹彩 AI 扫描光效 → 静谧黑白结构化摘要卡 → 查看完整报告。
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
  const [activeIdx, setActiveIdx] = useState(0);
  const [autoMode, setAutoMode] = useState(true);
  const [step, setStep] = useState<'' | 'up' | 'read'>('');
  const [tick, setTick] = useState(0);
  const [parsed, setParsed] = useState<Report | null>(null);

  const camera = useRef<HTMLInputElement>(null);
  const album = useRef<HTMLInputElement>(null);
  const kept = useRef(photos);
  kept.current = photos;

  useEffect(
    () => () => {
      for (const p of kept.current) URL.revokeObjectURL(p.url);
    },
    [],
  );

  useEffect(() => {
    if (step !== 'read') return;
    setTick(0);
    const t = window.setInterval(() => setTick((n) => Math.min(n + 1, STEPS.length - 1)), 6500);
    return () => window.clearInterval(t);
  }, [step]);

  // 从「从相册选」入口进入时自动唤起相册选择器
  const openedRef = useRef(false);
  useEffect(() => {
    if (albumFirst && !openedRef.current) {
      openedRef.current = true;
      const t = window.setTimeout(() => album.current?.click(), 180);
      return () => window.clearTimeout(t);
    }
  }, [albumFirst]);

  const pick = async (input: HTMLInputElement | null) => {
    const files = Array.from(input?.files ?? []);
    if (input) input.value = '';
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
    if (added.length > 0) {
      setPhotos((prev) => {
        const next = [...prev, ...added];
        setActiveIdx(next.length - 1);
        return next;
      });
    }
  };

  const drop = (i: number) => {
    setPhotos((prev) => {
      URL.revokeObjectURL(prev[i].url);
      const next = prev.filter((_, j) => j !== i);
      setActiveIdx((cur) => Math.max(0, Math.min(cur, next.length - 1)));
      return next;
    });
  };

  const resetAll = () => {
    if (step) return;
    for (const p of photos) URL.revokeObjectURL(p.url);
    setPhotos([]);
    setActiveIdx(0);
    setParsed(null);
  };

  const startScan = async () => {
    if (!photos.length || step) return;
    setStep('up');
    try {
      const ids: number[] = [];
      for (const p of photos) ids.push(await uploadPage(p.blob, id));
      setStep('read');
      const r = await createReport(ids, id);
      setStep('');
      setParsed(r);
    } catch (e) {
      setStep('');
      toast((e as Error).message, 'err');
    }
  };

  const scanning = Boolean(step);
  const currentPhoto = photos[activeIdx] ?? photos[0];
  const headerTitle = parsed ? '识别结果' : scanning ? '正在解读' : '扫描报告';

  // 解析完成后优先展示异常项，最多 4 条作为结构化摘要预览
  const previewItems = parsed
    ? [
        ...parsed.items.filter((it) => it.flag !== 'normal'),
        ...parsed.items.filter((it) => it.flag === 'normal'),
      ].slice(0, 4)
    : [];

  return (
    <div className={`r-page rp-scan-page${scanning ? ' is-scanning' : ''}${parsed ? ' is-parsed' : ''}`}>
      {/* 顶部悬浮暗黑工具栏：左 X 关闭 / 中标题 / 右上下文胶囊（重拍 / 相册） */}
      <header className="rp-scan-top">
        <button
          type="button"
          className="rp-scan-x"
          aria-label="关闭扫描"
          onClick={() => navigate(-1)}
          disabled={scanning}
        >
          <X size={19} strokeWidth={2.2} />
        </button>

        <h1 className="rp-scan-title">{headerTitle}</h1>

        {parsed || photos.length > 0 ? (
          <button type="button" className="rp-scan-pill" onClick={resetAll} disabled={scanning}>
            重拍
          </button>
        ) : (
          <button type="button" className="rp-scan-pill" onClick={() => album.current?.click()}>
            相册
          </button>
        )}
      </header>

      {/* 主单列居中内容区 */}
      <div className="r-scroll rp-scan-scroll">
        <div className="rp-scan-stage">
          {parsed ? (
            /* ==================== Step 2：静谧黑白高对比结构化报告摘要卡 ==================== */
            <div className="rp-scan-result-wrap">
              <section className="rp-scan-receipt" aria-label="报告解析摘要">
                <div className="rp-scan-receipt-head">
                  <div className="rp-scan-receipt-title">
                    <span className="rp-scan-receipt-kicker">{parsed.kind_name}</span>
                    <h2>{parsed.title}</h2>
                  </div>
                  <div className="rp-scan-receipt-total">
                    <strong>{parsed.abnormal > 0 ? parsed.abnormal : '0'}</strong>
                    <span>{parsed.abnormal > 0 ? '项异常' : '全部正常'}</span>
                  </div>
                </div>

                <div className="rp-scan-divider" />

                <dl className="rp-scan-meta">
                  <div>
                    <dt>检查机构</dt>
                    <dd>{parsed.hospital || '已自动识别'}</dd>
                  </div>
                  <div>
                    <dt>报告日期</dt>
                    <dd>{dayText(parsed.report_date ?? parsed.created_at)}</dd>
                  </div>
                  <div>
                    <dt>识别指标</dt>
                    <dd>共 {parsed.items.length} 项</dd>
                  </div>
                  {parsed.rechecks.length > 0 && (
                    <div>
                      <dt>复查提醒</dt>
                      <dd>{parsed.rechecks.length} 项建议复查</dd>
                    </div>
                  )}
                </dl>

                {previewItems.length > 0 && (
                  <>
                    <div className="rp-scan-divider" />
                    <ul className="rp-scan-items">
                      {previewItems.map((it) => (
                        <li key={`${it.name}-${it.value}-${it.unit}`}>
                          <span className="rp-scan-item-name">
                            {it.flag !== 'normal' && <i className="rp-scan-item-dot" aria-hidden="true" />}
                            {it.name}
                          </span>
                          <span className={`rp-scan-item-val${it.flag !== 'normal' ? ' is-warn' : ''}`}>
                            {it.value}
                            {it.unit ? ` ${it.unit}` : ''}
                            {it.flag === 'high' ? ' ↑' : it.flag === 'low' ? ' ↓' : ''}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </>
                )}
              </section>

              {/* Micro Attachment Card：原图缩略图与隐私清除状态 */}
              {currentPhoto && (
                <div className="rp-scan-attach">
                  <img src={currentPhoto.url} alt="已扫描报告缩略图" />
                  <div className="rp-scan-attach-info">
                    <b>已识别 {photos.length} 页报告</b>
                    <span>原图识别后自动销毁，仅保留结构化解读</span>
                  </div>
                  <span className="rp-scan-attach-ok" aria-hidden="true">
                    <Check size={14} strokeWidth={2.6} />
                  </span>
                </div>
              )}
            </div>
          ) : (
            /* ==================== Step 1 & Scanning：取景框卡 + AI 虹彩光晕扫描态 ==================== */
            <div className={`rp-scan-card-shell${scanning ? ' is-bloom' : ''}`}>
              {/* 仅在 AI 扫描计算态浮现的弥散虹彩霓虹外光晕 */}
              <div className="rp-scan-bloom" aria-hidden="true" />

              <div className="rp-scan-viewfinder">
                {/* 四角取景细线角标 */}
                <span className="rp-vf-corner is-tl" aria-hidden="true" />
                <span className="rp-vf-corner is-tr" aria-hidden="true" />
                <span className="rp-vf-corner is-bl" aria-hidden="true" />
                <span className="rp-vf-corner is-br" aria-hidden="true" />

                {currentPhoto ? (
                  <div className="rp-scan-preview">
                    <img src={currentPhoto.url} alt={`第 ${activeIdx + 1} 页报告`} />
                    {scanning && <div className="rp-scan-beam" aria-hidden="true" />}
                    <div className="rp-scan-badge">
                      {scanning ? (
                        <>
                          <Sparkles size={13} strokeWidth={2.2} />
                          <span>{step === 'up' ? '正在上传页面…' : STEPS[tick]}</span>
                        </>
                      ) : (
                        <span>
                          第 {activeIdx + 1} / {photos.length} 页
                        </span>
                      )}
                    </div>
                    {!scanning && (
                      <button
                        type="button"
                        className="rp-scan-del"
                        aria-label="移除当前页"
                        onClick={() => drop(activeIdx)}
                      >
                        <X size={14} strokeWidth={2.4} />
                      </button>
                    )}
                  </div>
                ) : (
                  <button
                    type="button"
                    className="rp-scan-empty-trigger"
                    onClick={() => camera.current?.click()}
                    disabled={scanning}
                  >
                    <span className="rp-scan-reticle" aria-hidden="true">
                      <Camera size={26} strokeWidth={1.7} />
                    </span>
                    <strong>对准体检单或化验单</strong>
                    <span>光线均匀、文字清晰，最多连拍 {max} 页</span>
                  </button>
                )}
              </div>

              {/* 多页缩略图 Micro Attachment 条 */}
              {photos.length > 0 && !scanning && (
                <section className="rp-scan-strip" aria-label="已拍摄页面">
                  {photos.map((p, i) => (
                    <button
                      key={p.url}
                      type="button"
                      className={`rp-scan-thumb${i === activeIdx ? ' is-on' : ''}`}
                      onClick={() => setActiveIdx(i)}
                    >
                      <img src={p.url} alt={`第 ${i + 1} 页`} />
                      <span>{i + 1}</span>
                    </button>
                  ))}
                  {photos.length < max && (
                    <>
                      <button
                        type="button"
                        className="rp-scan-thumb-add"
                        aria-label="继续拍摄"
                        onClick={() => camera.current?.click()}
                      >
                        <Plus size={18} strokeWidth={2.2} />
                      </button>
                      <button
                        type="button"
                        className="rp-scan-thumb-add"
                        aria-label="从相册追加"
                        onClick={() => album.current?.click()}
                      >
                        <ImagePlus size={17} strokeWidth={2} />
                      </button>
                    </>
                  )}
                </section>
              )}

              {scanning && (
                <p className="rp-scan-wait-note" role="status">
                  AI 正在提取指标与参考区间，通常需 20～40 秒，请勿退出页面
                </p>
              )}
            </div>
          )}
        </div>

        <input
          ref={camera}
          type="file"
          accept="image/*"
          capture="environment"
          hidden
          onChange={(e) => void pick(e.target)}
        />
        <input ref={album} type="file" accept="image/*" multiple hidden onChange={(e) => void pick(e.target)} />
      </div>

      {/* 底部固定操作区：无图时相机快门栏 / 有图或解析完成时纯白高对比全宽胶囊主按钮 */}
      <footer className="rp-scan-dock">
        {parsed ? (
          <button
            type="button"
            className="rp-scan-cta"
            onClick={() => navigate(`${BASE}/r/${parsed.id}${qs}`, { replace: true })}
          >
            <span>查看完整报告解读</span>
            <ArrowRight size={18} strokeWidth={2.3} />
          </button>
        ) : photos.length === 0 ? (
          <div className="rp-scan-cam-bar">
            <button type="button" className="rp-scan-mod" onClick={() => album.current?.click()}>
              <ImagePlus size={17} strokeWidth={2} />
              <span>相册</span>
            </button>

            <button
              type="button"
              className="rp-scan-shutter"
              aria-label="拍摄报告"
              onClick={() => camera.current?.click()}
            >
              <span />
            </button>

            <button
              type="button"
              className={`rp-scan-mod${autoMode ? ' is-on' : ''}`}
              onClick={() => setAutoMode((v) => !v)}
            >
              <Zap size={16} strokeWidth={2} />
              <span>{autoMode ? '自动' : '手动'}</span>
            </button>
          </div>
        ) : (
          <button type="button" className="rp-scan-cta" disabled={scanning} onClick={() => void startScan()}>
            {step === 'up'
              ? '正在上传页面…'
              : step === 'read'
                ? 'AI 正在解读报告…'
                : `开始 AI 解读（${photos.length} 页）`}
          </button>
        )}
      </footer>
    </div>
  );
}
