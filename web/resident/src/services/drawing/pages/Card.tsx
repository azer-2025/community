import { RefreshCw } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { ErrorState, Loading, NavBar, useLoad, useToast } from '../../../components';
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

  if (error)
    return (
      <Shell>
        <ErrorState message={error} onRetry={reload} />
      </Shell>
    );
  if (!meta)
    return (
      <Shell>
        <Loading />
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
      <div className="dr-tpls">
        {meta.templates.map((t) => (
          <button
            key={t.key}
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

function Shell({ children, bar }: { children: ReactNode; bar?: ReactNode }) {
  return (
    <div className="r-page">
      <NavBar title="节日贺卡" />
      <div className="r-scroll dr-form">{children}</div>
      {bar}
    </div>
  );
}
