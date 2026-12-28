import { Sparkles } from 'lucide-react';
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  AppleChipGroup,
  Button,
  Emoji,
  ErrorState,
  NavBar,
  PhotoPicker,
  Sk,
  Skeleton,
  useLoad,
  usePhotoPicker,
  useToast,
} from '../../../components';
import {
  BASE,
  type Draft,
  errText,
  getMeta,
  type Meta,
  type PhotoLink,
  publish,
  type Recognized,
  recognize,
} from '../api';

/**
 * 拍照发闲置：拍 1～6 张 → 识图估价（十几秒，给物品名、分类、成色、参考价、标题和描述）→ 改一改 → 发布。
 * 识别不出来也能手动填；违禁物品（药品、管制刀具……）发布时会被拦下。
 */
export default function Publish() {
  const [meta, reload, error] = useLoad(getMeta);
  const [result, setResult] = useState<Recognized>();
  if (error) return <Shell>{<ErrorState message={error} onRetry={reload} />}</Shell>;
  if (!meta) return <PublishSkeleton />;
  return result ? <Form meta={meta} result={result} /> : <Shoot meta={meta} onDone={setResult} />;
}

function Shell({ children, bar }: { children: React.ReactNode; bar?: React.ReactNode }) {
  return (
    <div className="r-page sw-page">
      <NavBar title="发闲置" />
      <div className="r-scroll sw-scroll">{children}</div>
      {bar}
    </div>
  );
}

function Shoot({ meta, onDone }: { meta: Meta; onDone: (r: Recognized) => void }) {
  const picker = usePhotoPicker(meta.limits.photos_max);
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const go = async () => {
    if (picker.busy) return toast('照片还在传，稍等一下');
    if (picker.failed) return toast('有照片没传上去，点那张重传或删掉', 'err');
    if (picker.ids.length < meta.limits.photos_min) return toast('先拍一张', 'err');
    setBusy(true);
    try {
      onDone(await recognize(picker.ids));
    } catch (e) {
      toast(errText(e), 'err');
      setBusy(false);
    }
  };
  return (
    <Shell
      bar={
        <div className="sw-bar">
          <Button block loading={busy} disabled={!picker.ids.length} onClick={go}>
            {busy ? '正在识别估价…' : '识别估价'}
          </Button>
        </div>
      }
    >
      <div className="sw-hero">
        <Emoji e="📸" size={24} tile={44} color="var(--sw-free)" />
        <div>
          <h2>拍几张，AI 帮你写好</h2>
          <p>认出是什么、几成新、大概值多少钱，标题描述也写好，你改改就能发。</p>
        </div>
      </div>
      <div className="sw-card-block">
        <PhotoPicker
          picker={picker}
          hint={`正面、细节、瑕疵各拍一张，最多 ${meta.limits.photos_max} 张，第一张当封面`}
        />
      </div>
      <p className="sw-note left">不能发：{meta.banned.join('、')}。</p>
    </Shell>
  );
}

function Form({ meta, result }: { meta: Meta; result: Recognized }) {
  const d: Draft | null = result.draft;
  const toast = useToast();
  const nav = useNavigate();
  const [title, setTitle] = useState(d?.title ?? '');
  const [desc, setDesc] = useState(d?.description ?? '');
  const [category, setCategory] = useState(d?.category ?? '');
  const [condition, setCondition] = useState(d?.condition ?? '');
  const [price, setPrice] = useState(d ? String(d.price) : '');
  const [pickup, setPickup] = useState('');
  const [busy, setBusy] = useState(false);
  const photos: PhotoLink[] = result.photos;

  const submit = async () => {
    const yuan = Number(price || '0');
    if (!title.trim()) return toast('写个标题', 'err');
    if (!category || !condition) return toast('选一下分类和成色', 'err');
    if (!Number.isFinite(yuan) || yuan < 0 || yuan > meta.limits.price_max)
      return toast(`标价在 0～${meta.limits.price_max} 元之间`, 'err');
    setBusy(true);
    try {
      const item = await publish({
        photo_ids: photos.map((p) => p.id),
        title: title.trim(),
        description: desc.trim(),
        category,
        condition,
        price: yuan,
        pickup: pickup.trim(),
        ai: d,
      });
      toast('发好了，邻居们看得到了');
      nav(`${BASE}/item/${item.id}`, { replace: true });
    } catch (e) {
      toast((e as Error).message, 'err');
      setBusy(false);
    }
  };

  return (
    <Shell
      bar={
        <div className="sw-bar">
          <Button block loading={busy} onClick={submit}>
            发布到社区闲置
          </Button>
        </div>
      }
    >
      <div className="sw-strip">
        {photos.map((p) => (
          <img key={p.id} src={p.thumb} alt="" />
        ))}
      </div>
      {d ? (
        <div className="sw-ai">
          <span className="sw-ai-tag">
            <Sparkles size={14} />
            {result.label}
          </span>
          <p>
            看起来是 <b>{d.name || '一件闲置'}</b>，参考价 <b>{d.price === 0 ? '免费送' : `¥${d.price}`}</b>。
            {result.price_hint}。
          </p>
          {d.banned && <p className="warn">这件像是「{d.banned}」，社区闲置里不能发。</p>}
        </div>
      ) : (
        <div className="sw-ai warn">
          <p>{result.error || '这次没认出来'}，手动填一下也很快。</p>
        </div>
      )}
      <div className="sw-form">
        <label className="sw-field">
          <span>标题</span>
          <input value={title} maxLength={meta.limits.title} onChange={(e) => setTitle(e.target.value)} />
        </label>
        <label className="sw-field">
          <span>描述</span>
          <textarea
            rows={4}
            value={desc}
            maxLength={meta.limits.description}
            placeholder="品牌、尺寸、用了多久、有没有瑕疵"
            onChange={(e) => setDesc(e.target.value)}
          />
        </label>
        <div className="sw-field">
          <span>分类</span>
          <AppleChipGroup
            ariaLabel="选择闲置分类"
            variant="chips"
            layout="wrap"
            value={category}
            onChange={setCategory}
            options={Object.entries(meta.categories).map(([k, v]) => ({ value: k, label: v }))}
          />
        </div>
        <div className="sw-field">
          <span>成色</span>
          <AppleChipGroup
            ariaLabel="选择成色"
            variant="chips"
            layout="wrap"
            value={condition}
            onChange={setCondition}
            options={Object.entries(meta.conditions).map(([k, v]) => ({ value: k, label: v }))}
          />
        </div>
        <label className="sw-field inline">
          <span>标价</span>
          <div className="sw-price">
            <i>¥</i>
            <input
              inputMode="decimal"
              value={price}
              placeholder="0 就是免费送"
              onChange={(e) => setPrice(e.target.value.replace(/[^\d.]/g, ''))}
            />
            <button type="button" className={price === '0' ? 'on' : ''} onClick={() => setPrice('0')}>
              免费送
            </button>
          </div>
        </label>
        <label className="sw-field">
          <span>自提地点</span>
          <input
            value={pickup}
            maxLength={meta.limits.pickup}
            placeholder="如：3栋楼下、小区东门"
            onChange={(e) => setPickup(e.target.value)}
          />
        </label>
      </div>
      <p className="sw-note left">
        {meta.pay}。不能发：{meta.banned.join('、')}。
      </p>
    </Shell>
  );
}

/** 发闲置第一步：说明卡照常显示，照片区画「添加照片」格 + 提示一行，下面违禁说明，底部按钮 */
function PublishSkeleton() {
  return (
    <Shell
      bar={
        <div className="sw-bar">
          <Sk w="100%" h={44} r={12} />
        </div>
      }
    >
      <div className="sw-hero">
        <Emoji e="📸" size={24} tile={44} color="var(--sw-free)" />
        <div>
          <h2>拍几张，AI 帮你写好</h2>
          <p>认出是什么、几成新、大概值多少钱，标题描述也写好，你改改就能发。</p>
        </div>
      </div>
      <Skeleton>
        <div className="sw-card-block">
          <div className="pp-grid">
            <Sk w="100%" r={12} style={{ aspectRatio: '1' }} />
          </div>
          <Sk w="86%" h={12} style={{ marginTop: 10 }} />
        </div>
        <div className="sw-note left">
          <Sk w="94%" h={12} style={{ margin: '4px 0 9px' }} />
          <Sk w="44%" h={12} />
        </div>
      </Skeleton>
    </Shell>
  );
}
