import { useLayoutEffect, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  AppleChipGroup,
  Button,
  ErrorState,
  PhotoPicker,
  Sk,
  Skeleton,
  useLoad,
  usePhotoPicker,
  useToast,
} from '../../../components';
import '../../bills/bills.css';
import { BillsHeader } from '../../bills/BillsUi';
import { BASE, createWork, getMeta, type Kind, type Meta } from '../api';

import ProPortrait from './ProPortrait';

const TIPS = ['正脸看镜头，露出双耳和肩膀', '光线均匀，脸上别有阴影', '背景越简单越好，摘掉帽子和墨镜'];

/** 拍一张自拍生成：证件照选规格和底色，形象照选服装。生成要半分钟到一分钟，建好就跳到作品页等。 */
export default function Make() {
  const [params] = useSearchParams();
  const kind: Kind = params.get('kind') === 'pro' ? 'pro' : 'id';
  const [meta, reload, error] = useLoad(getMeta);
  const title = kind === 'id' ? '拍证件照' : '职业形象照';
  return (
    <div className="r-page bl-page ip-page">
      <BillsHeader title={title} />
      {error ? (
        <div className="r-scroll">
          <ErrorState message={error} onRetry={reload} />
        </div>
      ) : !meta ? (
        <MakeSkeleton kind={kind} />
      ) : kind === 'pro' ? (
        <ProPortrait meta={meta} />
      ) : (
        <Form meta={meta} initialSpec={params.get('spec') ?? ''} />
      )}
    </div>
  );
}

function Form({ meta, initialSpec }: { meta: Meta; initialSpec: string }) {
  const toast = useToast();
  const nav = useNavigate();
  const picker = usePhotoPicker(1);
  const [spec, setSpec] = useState(meta.specs.some((s) => s.key === initialSpec) ? initialSpec : meta.specs[0].key);
  const current = meta.specs.find((s) => s.key === spec) ?? meta.specs[0];
  const [bg, setBg] = useState(current.backgrounds[0]);
  const background = current.backgrounds.includes(bg) ? bg : current.backgrounds[0];
  const [busy, setBusy] = useState(false);
  const specGridRef = useRef<HTMLDivElement>(null);
  const specBtnMap = useRef(new Map<string, HTMLButtonElement>());
  const [specThumb, setSpecThumb] = useState<{ x: number; y: number; w: number; h: number } | null>(null);
  const specReady = useRef(false);
  const [specAnim, setSpecAnim] = useState(false);

  useLayoutEffect(() => {
    const measure = () => {
      const btn = specBtnMap.current.get(spec);
      if (!btn) {
        setSpecThumb(null);
        return;
      }
      setSpecThumb({ x: btn.offsetLeft, y: btn.offsetTop, w: btn.offsetWidth, h: btn.offsetHeight });
      if (!specReady.current) {
        specReady.current = true;
        requestAnimationFrame(() => setSpecAnim(true));
      }
    };
    measure();
    const el = specGridRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [spec]);

  // 选图后会立即直传自拍。服务或额度不可用时，不挂载拍照、选图入口。
  const unavailable = !meta.ready ? '服务还没开通' : meta.left_today > 0 ? '' : '今天的次数用完了';
  const go = async () => {
    if (unavailable || busy) return;
    if (picker.busy) return toast('照片还在传，稍等一下');
    if (!picker.ids.length) return toast('先拍一张自拍', 'err');
    setBusy(true);
    try {
      const w = await createWork({ file_id: picker.ids[0], kind: 'id', spec, background });
      nav(`${BASE}/work/${w.id}`, { replace: true });
    } catch (e) {
      toast((e as Error).message, 'err');
      setBusy(false);
    }
  };

  return (
    <>
      <div className="r-scroll ip-scroll">
        <h2 className="ip-h2">规格</h2>
        <div ref={specGridRef} className="ip-spec-grid">
          {specThumb && (
            <span
              className={`ap-chip-thumb ip-spec-thumb${specAnim ? ' is-anim' : ''}`}
              aria-hidden="true"
              style={{
                width: specThumb.w,
                height: specThumb.h,
                transform: `translate3d(${specThumb.x}px, ${specThumb.y}px, 0)`,
              }}
            />
          )}
          {meta.specs.map((s) => (
            <button
              key={s.key}
              ref={(node) => {
                if (node) specBtnMap.current.set(s.key, node);
                else specBtnMap.current.delete(s.key);
              }}
              type="button"
              aria-pressed={spec === s.key}
              onClick={() => setSpec(s.key)}
            >
              <span className="ip-shape" style={{ aspectRatio: `${s.width} / ${s.height}` }} />
              <b>{s.name}</b>
              <small>{s.mm} mm</small>
            </button>
          ))}
        </div>
        <h2 className="ip-h2">底色</h2>
        <AppleChipGroup
          className="ip-bg-chips"
          ariaLabel="底色"
          variant="chips"
          layout="wrap"
          options={current.backgrounds.map((b) => ({
            value: b,
            icon: (
              <span
                style={{
                  display: 'inline-block',
                  width: 14,
                  height: 14,
                  borderRadius: '50%',
                  background: meta.backgrounds[b].color,
                  border: '1px solid rgba(0, 0, 0, 0.14)',
                }}
              />
            ),
            label: meta.backgrounds[b].name,
          }))}
          value={background}
          onChange={setBg}
        />
        <p className="ip-note left">
          {current.name}：{current.width}×{current.height} 像素，{current.mm} 毫米，生成后还会排一张 6 寸冲印版。
        </p>

        <h2 className="ip-h2">自拍</h2>
        <div className="ip-card">
          {unavailable ? (
            <p role="status">{meta.ready ? '今天的次数已用完，请明天再来。' : '服务尚未开通，暂时不能上传自拍。'}</p>
          ) : (
            <div className="ip-selfie-row">
              <div className="ip-selfie-pick">
                <PhotoPicker picker={picker} hint="点击拍照或选图" />
              </div>
              <ul className="ip-tips">
                {TIPS.map((t) => (
                  <li key={t}>{t}</li>
                ))}
              </ul>
            </div>
          )}
        </div>
        <div className="ip-bar">
          <Button block loading={busy} disabled={!!unavailable} onClick={go}>
            {unavailable || '开始生成'}
          </Button>
        </div>
      </div>
    </>
  );
}

/** 拍照生成：证件照是九格规格、三个底色、规格说明；形象照是三种服装；下面自拍卡（拍照格 + 三条要领）、次数说明、底部生成按钮 */
function MakeSkeleton({ kind }: { kind: Kind }) {
  return (
    <>
      <Skeleton className="r-scroll ip-scroll">
        {kind === 'id' ? (
          <>
            <h2 className="ip-h2">规格</h2>
            <div className="ip-spec-grid">
              {[26, 34, 26, 34, 40, 26, 44, 44, 34].map((w, i) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: 固定的占位
                <div key={i} className="ip-sk-spec-cell">
                  <Sk w={26} h={34} r={3} />
                  <Sk w={w} h={16} r={5} style={{ marginTop: 9 }} />
                  <Sk w={58} h={12} style={{ marginTop: 8 }} />
                </div>
              ))}
            </div>
            <h2 className="ip-h2">底色</h2>
            <div className="ip-bgs">
              {[1, 2, 3].map((k) => (
                <Sk key={k} w={90} h={44} r={22} />
              ))}
            </div>
            <Sk w="88%" h={12} style={{ margin: '16px 16px 0' }} />
          </>
        ) : (
          <>
            <h2 className="ip-h2">换一身</h2>
            <div className="ip-bgs">
              {[1, 2, 3].map((k) => (
                <Sk key={k} w={100} h={44} r={22} />
              ))}
            </div>
            <p className="ip-note left">浅灰色背景、柔和打光，长相不变，适合简历和职场头像。</p>
          </>
        )}
        <h2 className="ip-h2">自拍</h2>
        <div className="ip-card">
          <div className="pp-grid">
            <Sk w="100%" r={12} style={{ aspectRatio: '1' }} />
          </div>
          <p className="pp-hint">拍一张正脸照，或从相册选</p>
          <ul className="ip-tips">
            {TIPS.map((t) => (
              <li key={t}>{t}</li>
            ))}
          </ul>
        </div>
        <div className="ip-bar">
          <Sk w="100%" h={48} r={999} />
        </div>
      </Skeleton>
    </>
  );
}
