import { RefreshCw } from 'lucide-react';
import { type ReactNode, useLayoutEffect, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Button, ErrorState, Sk, Skeleton, SkText, useLoad, useToast } from '../../../components';
import '../../bills/bills.css';
import { BillsHeader } from '../../bills/BillsUi';
import { type CardTemplate, createWork, getMeta } from '../api';
import { AiMark, PhotoPick, previewOf, SubmitBar, usePhoto } from '../parts';

/**
 * 节日贺卡（B2-47）：选模板、选照片、写祝福语。照片按模板的风格画成插画，和大字、祝福语排成贺卡。
 * 预览里的插画是示例图（样例照片画的），居民的照片画好后在作品页看。`?style=` 带上次的模板（再画一次）。
 */
export default function Card() {
  const navigate = useNavigate();
  const toast = useToast();
  const [meta, reload, error] = useLoad(getMeta);
  const [photo, setPhoto] = usePhoto();
  const [params] = useSearchParams();
  const [chosen, setChosen] = useState(params.get('style') ?? '');
  const [texts, setTexts] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const tplGridRef = useRef<HTMLDivElement>(null);
  const tplBtnMap = useRef(new Map<string, HTMLButtonElement>());
  const [tplThumb, setTplThumb] = useState<{ x: number; y: number; w: number; h: number } | null>(null);
  const tplReady = useRef(false);
  const [tplAnim, setTplAnim] = useState(false);
  const activeKey = meta ? (meta.templates.find((t) => t.key === chosen)?.key ?? meta.templates[0]?.key ?? '') : '';

  useLayoutEffect(() => {
    const measure = () => {
      const btn = activeKey ? tplBtnMap.current.get(activeKey) : undefined;
      if (!btn) {
        setTplThumb(null);
        return;
      }
      setTplThumb({ x: btn.offsetLeft, y: btn.offsetTop, w: btn.offsetWidth, h: btn.offsetHeight });
      if (!tplReady.current) {
        tplReady.current = true;
        requestAnimationFrame(() => setTplAnim(true));
      }
    };
    measure();
    const el = tplGridRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [activeKey]);

  if (error)
    return (
      <Shell>
        <ErrorState message={error} onRetry={reload} />
      </Shell>
    );
  if (!meta)
    return (
      <Shell bar={<CardBarSkeleton />}>
        <h2 className="dr-step">1 · 选模板</h2>
        <CardFormSkeleton>
          <PhotoPick photo={photo} onChange={setPhoto} />
        </CardFormSkeleton>
      </Shell>
    );
  const template = meta.templates.find((t) => t.key === chosen) ?? meta.templates[0];
  const text = texts[template.key] ?? template.greetings[0];
  const setText = (v: string) => setTexts({ ...texts, [template.key]: v });
  const tooLong = [...text].length > meta.greeting_max;
  const nextGreeting = () => {
    const i = template.greetings.indexOf(text.trim());
    setText(template.greetings[(i + 1) % template.greetings.length]);
  };

  if (meta && !meta.kinds.card.ready) {
    return (
      <Shell>
        <p className="dr-tip" role="status">
          暂未配置此生成能力，不会上传照片。历史作品仍可查看。
        </p>
      </Shell>
    );
  }

  const submit = async () => {
    if (!photo) return;
    setBusy(true);
    try {
      const work = await createWork('card', template.key, photo.blob, text.trim());
      navigate(`/s/drawing/works/${work.id}`, { replace: true });
    } catch (e) {
      toast((e as Error).message, 'err');
      reload();
      setBusy(false);
    }
  };

  return (
    <Shell
      bar={
        <SubmitBar
          meta={meta}
          cost={meta.kinds.card.cost}
          ready={!!photo && !tooLong}
          busy={busy}
          label="生成贺卡"
          onSubmit={submit}
        />
      }
    >
      <h2 className="dr-step">1 · 选模板</h2>
      <div ref={tplGridRef} className="dr-tpls">
        {tplThumb && (
          <span
            className={`ap-chip-thumb dr-tpl-thumb${tplAnim ? ' is-anim' : ''}`}
            aria-hidden="true"
            style={{
              width: tplThumb.w,
              height: tplThumb.h,
              transform: `translate3d(${tplThumb.x}px, ${tplThumb.y}px, 0)`,
            }}
          />
        )}
        {meta.templates.map((t) => (
          <button
            key={t.key}
            ref={(node) => {
              if (node) tplBtnMap.current.set(t.key, node);
              else tplBtnMap.current.delete(t.key);
            }}
            type="button"
            aria-pressed={t.key === template.key}
            className={`dr-tpl${t.key === template.key ? ' on' : ''}`}
            onClick={() => setChosen(t.key)}
          >
            <span className="dr-tpl-paper" style={{ background: t.paper }}>
              <img src={previewOf(t.key)} alt="" />
              <b style={{ color: t.ink }}>{t.title}</b>
            </span>
            {t.name}
          </button>
        ))}
      </div>
      <CardView template={template} image={previewOf(template.key)} text={text} sample />
      <h2 className="dr-step">2 · 选一张照片</h2>
      <PhotoPick photo={photo} onChange={setPhoto} />
      <p className="dr-tip">照片会画成「{template.name}」风格的插画。正脸、光线好的效果最好。</p>
      <h2 className="dr-step">3 · 祝福语</h2>
      <div className="r-card dr-greet">
        <textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          rows={3}
          aria-label="祝福语"
          placeholder={template.greetings[0]}
        />
        <div className="dr-greet-foot">
          <small className={tooLong ? 'dr-red' : ''}>
            {[...text].length} / {meta.greeting_max} 字{tooLong && '，太长了'}
          </small>
          <button className="dr-link" onClick={nextGreeting}>
            <RefreshCw size={15} />
            换一句
          </button>
        </div>
      </div>
    </Shell>
  );
}

/** 贺卡预览（示例插画）：底色、插画、大字、祝福语。画好的贺卡由中台排成整张图（B3-31），作品页直接显示那张图。 */
export function CardView({
  template,
  image,
  text,
  sample,
}: {
  template: CardTemplate;
  image?: string;
  text: string;
  sample?: boolean;
}) {
  return (
    <figure className="dr-card" style={{ background: template.paper }}>
      <span className="dr-card-img">
        {image && <img src={image} alt={sample ? '示例插画' : '贺卡插画'} />}
        {sample ? <span className="dr-card-sample">示例</span> : <AiMark />}
      </span>
      <b style={{ color: template.ink }}>{template.title}</b>
      <figcaption>{text.trim() || template.greetings[0]}</figcaption>
    </figure>
  );
}

/**
 * 模板还没回来：三张竖版模板、贺卡预览、照片说明、祝福语框换成灰块；步骤标题照常，选照片照常能点（选好的照片留着）。
 */
function CardFormSkeleton({ children }: { children: ReactNode }) {
  return (
    <>
      <Skeleton className="dr-tpls">
        {[48, 48, 48].map((w, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: 固定的三张模板
          <span key={i} className="dr-tpl">
            <Sk w="100%" r={12} className="dr-sk-paper" />
            <Sk w={w} h={15} style={{ margin: '2px 0' }} />
          </span>
        ))}
      </Skeleton>
      <Skeleton className="dr-card dr-sk-card">
        <Sk w="100%" r={10} className="dr-sk-square" />
        <Sk w={110} h={22} r={6} style={{ marginTop: 14 }} />
        <SkText
          widths={['86%', '60%']}
          size={13}
          gap={7}
          style={{ marginTop: 10, alignItems: 'center', width: '100%' }}
        />
      </Skeleton>
      <h2 className="dr-step">2 · 选一张照片</h2>
      {children}
      <Skeleton className="dr-tip">
        <Sk w="86%" h={13} />
      </Skeleton>
      <h2 className="dr-step">3 · 祝福语</h2>
      <Skeleton className="r-card dr-greet">
        <SkText widths={['92%', '60%']} size={17} gap={9} style={{ padding: '4px 0 22px' }} />
        <div className="dr-greet-foot">
          <Sk w={60} h={13} />
          <Sk w={64} h={15} style={{ margin: '10px 0' }} />
        </div>
      </Skeleton>
    </>
  );
}

/** 底部栏：用几次、还剩几次换成两条灰，生成按钮照常（还不能点） */
function CardBarSkeleton() {
  return (
    <div className="dr-bar">
      <Skeleton className="dr-bar-sum dr-sk-sum">
        <Sk w={52} h={15} />
        <Sk w={96} h={13} />
      </Skeleton>
      <Button disabled>生成贺卡</Button>
    </div>
  );
}

function Shell({ children, bar }: { children: ReactNode; bar?: ReactNode }) {
  return (
    <div className="r-page bl-page">
      <BillsHeader title="节日贺卡" />
      <div className="r-scroll dr-form">{children}</div>
      {bar}
    </div>
  );
}
