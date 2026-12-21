import { Check, Image as PhotoIcon, Loader2, PenLine, RotateCcw, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useResidentToken } from '../../../api/client';
import { ErrorState, NavBar, type Photo, shrinkPhoto, useLoad } from '../../../components';
import { BASE, scanReceipt, uploadPhoto } from '../api';
import { getMealContext, type MealContext, type MealDraft, readMealPhoto } from '../meal-api';
import '../scan-apple.css';
import MealReview from './MealReview';

type Stage = 'prepare' | 'upload' | 'scan';
const progress = { prepare: '正在处理照片…', upload: '正在上传小票…', scan: '正在逐行识别小票…' };

/** 苹果极简风拍小票扫描页：暗色取景框 + 四角取景括号 + 珊瑚橙激光扫描线 + 居中黑环快门。 */
export default function Scan() {
  const [params] = useSearchParams();
  const id = params.get('meal');
  const token = useResidentToken();
  return id === null ? <Capture /> : <MealCapture key={`${token}:${id}`} id={id} />;
}

function MealCapture({ id }: { id: string }) {
  const [meal, retry, error] = useLoad(() => getMealContext(id), [id]);
  const [draft, setDraft] = useState<MealDraft | null>();
  if (!meal || error)
    return (
      <div className="r-page lg-page">
        <NavBar title="本餐采购" />
        {error ? <ErrorState message={error} onRetry={retry} /> : <p className="lg-capture-note">正在核对本餐清单…</p>}
      </div>
    );
  return draft === undefined ? (
    <Capture link={{ meal, review: setDraft }} />
  ) : (
    <MealReview meal={meal} draft={draft} retake={() => setDraft(undefined)} />
  );
}

function Capture({ link }: { link?: { meal: MealContext; review: (draft: MealDraft | null) => void } }) {
  const navigate = useNavigate();
  const [photo, setPhoto] = useState<Photo | null>(null);
  const [stage, setStage] = useState<Stage | null>(null);
  const [error, setError] = useState('');
  const active = useRef<AbortController | null>(null);
  const busy = !!stage;

  useEffect(() => () => active.current?.abort(), []);
  useEffect(
    () => () => {
      if (photo) URL.revokeObjectURL(photo.url);
    },
    [photo],
  );

  const pick = async (file?: File) => {
    if (!file || active.current) return;
    const op = new AbortController();
    active.current = op;
    setStage('prepare');
    setPhoto(null);
    setError('');
    try {
      const next = await shrinkPhoto(file);
      if (op.signal.aborted) URL.revokeObjectURL(next.url);
      else setPhoto(next);
    } catch {
      if (!op.signal.aborted) setError('照片打不开，请重新拍摄或选择 JPG、PNG 图片。');
    } finally {
      active.current = null;
      if (!op.signal.aborted) setStage(null);
    }
  };

  const recognize = async () => {
    if (!photo || active.current) return;
    const op = new AbortController();
    active.current = op;
    setError('');
    setStage('upload');
    let timedOut = false;
    const timer = window.setTimeout(() => {
      timedOut = true;
      op.abort();
    }, 120_000);
    try {
      const fileId = await uploadPhoto(photo.blob, op.signal);
      if (op.signal.aborted) return;
      setStage('scan');
      if (link) {
        const draft = await readMealPhoto(link.meal, fileId, op.signal);
        if (op.signal.aborted) return;
        if (!draft?.id || !draft.result?.readable || !Array.isArray(draft.result.lines)) {
          setError('小票没有看清，请重拍或手动分摊。');
          return;
        }
        link.review(draft);
        return;
      }
      const receipt = await scanReceipt(fileId, op.signal);
      if (op.signal.aborted) return;
      if (!receipt?.id || !receipt.result?.readable || !Array.isArray(receipt.result.items)) {
        setError('没看清这张小票。请拍清商家和实付金额，或手动记一笔。');
        return;
      }
      navigate(`${BASE}/add`, { replace: true, state: { receipt } });
    } catch (e) {
      if (!op.signal.aborted) setError(e instanceof Error && e.message ? e.message : '识别失败，请重试或手动记一笔。');
    } finally {
      window.clearTimeout(timer);
      active.current = null;
      if (timedOut) setError('识别超时，还没有入账。请稍后重试或手动记一笔。');
      if (!op.signal.aborted || timedOut) setStage(null);
    }
  };

  return (
    <div className="r-page lg-scan-page">
      <header className="lg-scan-topbar">
        <button
          type="button"
          className="lg-scan-close"
          aria-label="关闭"
          disabled={busy}
          onClick={() => navigate(-1)}
        >
          <X size={18} strokeWidth={2.2} />
        </button>
        <h1 className="lg-scan-title">{link ? '本餐采购' : '拍小票'}</h1>
        <span aria-hidden="true" />
      </header>

      <main className="lg-scan-body">
        {link && <p className="lg-scan-meal-pill">{link.meal.title} · 仅将核对食材计入本餐</p>}

        <section className="lg-scan-frame" aria-label="小票扫描取景框">
          <span className="lg-scan-corner tl" aria-hidden="true" />
          <span className="lg-scan-corner tr" aria-hidden="true" />
          <span className="lg-scan-corner bl" aria-hidden="true" />
          <span className="lg-scan-corner br" aria-hidden="true" />

          {photo ? (
            <>
              <img className="lg-scan-photo" src={photo.url} alt="已选小票预览" />
              <button
                type="button"
                className="lg-scan-clear"
                disabled={busy}
                onClick={() => {
                  setPhoto(null);
                  setError('');
                }}
              >
                <RotateCcw size={13} />
                重拍
              </button>
            </>
          ) : (
            <div className="lg-scan-mock-receipt" aria-hidden="true">
              <div className="lg-mock-store">汉阳澍生鲜集市</div>
              <div className="lg-mock-date">武汉 · 2026年12月21日</div>
              <div className="lg-mock-rows">
                <div className="lg-mock-row">
                  <span>现摘有机上海青</span>
                  <span>18.50</span>
                </div>
                <div className="lg-mock-row">
                  <span>洪湖莲藕排骨套餐</span>
                  <span>36.00</span>
                </div>
                <div className="lg-mock-row">
                  <span>手工饺子皮 × 2</span>
                  <span>9.60</span>
                </div>
                <div className="lg-mock-row">
                  <span>秭归九月红脐橙</span>
                  <span>29.90</span>
                </div>
                <div className="lg-mock-row">
                  <span>鲜榨花生油 500ml</span>
                  <span>18.00</span>
                </div>
                <div className="lg-mock-divider" />
                <div className="lg-mock-row muted">
                  <span>小计</span>
                  <span>112.00</span>
                </div>
                <div className="lg-mock-row muted">
                  <span>邻里满减</span>
                  <span>-10.00</span>
                </div>
                <div className="lg-mock-row total">
                  <span>合计</span>
                  <span>¥102.00</span>
                </div>
              </div>
            </div>
          )}

          <div className={busy ? 'lg-scan-laser is-busy' : 'lg-scan-laser'} aria-hidden="true" />
        </section>

        <div className="lg-scan-copy">
          <p className="lg-scan-headline" role="status">
            {stage
              ? progress[stage]
              : photo
                ? '小票已就绪，点击下方按钮开始识别'
                : '请保持稳定，我们将逐行识别'}
          </p>
          <p className="lg-scan-sub">
            {stage
              ? '请保持页面打开，识别后由你核对入账'
              : photo
                ? '点击识别才上传，核对无误后再记账'
                : '支持纸质小票与电子账单截图'}
          </p>
          {error && (
            <p className="lg-scan-err" role="alert">
              {error}
            </p>
          )}
        </div>

        <footer className="lg-scan-dock">
          <div className="lg-scan-side">
            <label className="lg-scan-side-btn" aria-disabled={busy}>
              <span className="lg-scan-side-circle">
                <PhotoIcon size={20} strokeWidth={1.9} />
              </span>
              <span>相册</span>
              <input
                type="file"
                accept="image/*"
                aria-label="从相册选取小票"
                disabled={busy}
                onChange={(e) => {
                  const file = e.currentTarget.files?.[0];
                  e.currentTarget.value = '';
                  void pick(file);
                }}
              />
            </label>
          </div>

          {photo ? (
            <button
              type="button"
              className="lg-scan-shutter"
              aria-label={busy ? '正在识别' : '开始识别'}
              disabled={busy}
              onClick={recognize}
            >
              <span className="lg-scan-shutter-core">
                {busy ? <Loader2 size={24} className="lg-scan-spin" /> : <Check size={26} strokeWidth={2.5} />}
              </span>
            </button>
          ) : (
            <label className="lg-scan-shutter" aria-label="拍摄小票" aria-disabled={busy}>
              <span className="lg-scan-shutter-core" />
              <input
                type="file"
                accept="image/*"
                capture="environment"
                disabled={busy}
                onChange={(e) => {
                  const file = e.currentTarget.files?.[0];
                  e.currentTarget.value = '';
                  void pick(file);
                }}
              />
            </label>
          )}

          <div className="lg-scan-side">
            <button
              type="button"
              className="lg-scan-side-btn"
              disabled={busy}
              onClick={() => (link ? link.review(null) : navigate(`${BASE}/add`, { replace: true }))}
            >
              <span className="lg-scan-side-circle">
                <PenLine size={19} strokeWidth={1.9} />
              </span>
              <span>手动记</span>
            </button>
          </div>
        </footer>
      </main>
    </div>
  );
}
