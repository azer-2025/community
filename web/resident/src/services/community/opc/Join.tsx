import {
  BadgeCheck,
  Camera,
  ChevronLeft,
  ChevronRight,
  Clock3,
  ImagePlus,
  Lock,
  Plus,
  RotateCw,
  Trash2,
  X,
  XCircle,
} from 'lucide-react';
import { type CSSProperties, type ReactNode, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Button, Emoji, ErrorState, NavBar, Sk, Skeleton, shrinkPhoto, useToast } from '../../../components';
import {
  addStudioPhoto,
  dropStudioPhoto,
  getOpcMeta,
  type MyStudio,
  type OpcMeta,
  type PhotoKind,
  type StudioPhoto,
  type StudioService,
  saveStudio,
} from '../opc-api';
import { CertMark, lookOf, PhotoWall, SCOPE_EMOJI, StudioMark, tint } from './look';
import { OPC } from './Pane';
import { Viewer } from './Viewer';

/**
 * 开手艺主页 / 改我的主页（D-149 起手艺人自己传信息）：分三块填——
 * ① 我是谁：本人照片（可不传，不传用分类图标）、招牌名、手艺分类、简介、从业年限；
 * ② 怎么找我：服务方式（上门 / 到店 / 线上）、有空的时间、会做的活和价格、标签；
 * ③ 作品和证书：作品照片最多 9 张（能挪先后、能删，第一张当封面），资质证书只给社区运营看、审过后主页标「已核验证书」。
 * 照片选了就直传（中台压好、先存草稿），提交时带上编号挂到主页上。底栏先「预览」看邻居看到的样子，再提交审核。
 * 已上线的只删照片、调作品顺序不用重新审核，改了别的要重新审核（docs/rules/opc.md），提交前说清楚。
 */
export default function Join() {
  const [meta, setMeta] = useState<OpcMeta>();
  const [error, setError] = useState('');
  const load = () => {
    setError('');
    getOpcMeta().then(setMeta, (e: Error) => setError(e.message));
  };
  useEffect(load, []);
  if (meta) return <Form meta={meta} />;
  return (
    <div className="r-page op-page op-join">
      <NavBar title="我的手艺主页" />
      {error ? <ErrorState message={error} onRetry={load} /> : <JoinSkeleton />}
    </div>
  );
}

/** 表单里的一张照片：选了先显示本地预览，传好了换成中台的照片；传失败的点一下重传 */
interface Slot {
  key: number;
  /** 本地预览（传好后也留着，免得闪一下） */
  local?: string;
  blob?: Blob;
  photo?: StudioPhoto;
  error?: string;
}
let seq = 0;
const fromPhoto = (photo: StudioPhoto): Slot => ({ key: ++seq, photo });
const src = (s: Slot) => s.local ?? s.photo?.thumb ?? '';

/** 照片传到哪一步：都传好了才能提交 */
function useSlots(kind: PhotoKind, initial: StudioPhoto[], onError: (m: string) => void) {
  const [slots, setSlots] = useState<Slot[]>(() => initial.map(fromPhoto));
  const patch = (key: number, p: Partial<Slot>) => setSlots((l) => l.map((s) => (s.key === key ? { ...s, ...p } : s)));
  const send = (key: number, blob: Blob) => {
    patch(key, { error: undefined });
    addStudioPhoto(blob, kind).then(
      (photo) => patch(key, { photo }),
      (e: Error) => patch(key, { error: e.message }),
    );
  };
  const add = async (files: File[], replace = false) => {
    const added: Slot[] = [];
    for (const f of files) {
      try {
        const { blob, url } = await shrinkPhoto(f);
        added.push({ key: ++seq, local: url, blob });
      } catch (e) {
        onError((e as Error).message);
      }
    }
    if (replace) for (const s of slots) drop(s);
    setSlots((l) => (replace ? added : [...l, ...added]));
    for (const s of added) if (s.blob) send(s.key, s.blob);
  };
  const drop = (s: Slot) => {
    if (s.local) URL.revokeObjectURL(s.local);
    // 传了还没提交的草稿顺手删掉；删不掉也没关系，提交主页时没带上的照片中台会一起清掉
    if (s.photo && !initial.some((p) => p.id === s.photo?.id)) dropStudioPhoto(s.photo.id).catch(() => undefined);
  };
  const remove = (key: number) => {
    const s = slots.find((x) => x.key === key);
    if (s) drop(s);
    setSlots((l) => l.filter((x) => x.key !== key));
  };
  const move = (key: number, by: -1 | 1) =>
    setSlots((l) => {
      const i = l.findIndex((x) => x.key === key);
      const j = i + by;
      if (i < 0 || j < 0 || j >= l.length) return l;
      const next = [...l];
      [next[i], next[j]] = [next[j], next[i]];
      return next;
    });
  const retry = (s: Slot) => s.blob && send(s.key, s.blob);
  const ids = slots.flatMap((s) => (s.photo ? [s.photo.id] : []));
  const pending = slots.some((s) => !s.photo && !s.error);
  const failed = slots.some((s) => s.error);
  return { slots, add, remove, move, retry, ids, pending, failed };
}

const sameList = (a: unknown[], b: unknown[]) => JSON.stringify(a) === JSON.stringify(b);
const within = (ids: number[], from: StudioPhoto[]) => ids.every((id) => from.some((p) => p.id === id));

function Form({ meta }: { meta: OpcMeta }) {
  const mine = meta.mine;
  const lim = meta.limits;
  const toast = useToast();
  const nav = useNavigate();
  const onError = (m: string) => toast(m, 'err');
  const [name, setName] = useState(mine?.name ?? '');
  const [field, setField] = useState(mine?.field ?? '');
  const [intro, setIntro] = useState(mine?.intro ?? '');
  const [years, setYears] = useState(mine?.years != null ? String(mine.years) : '');
  const [scopes, setScopes] = useState<string[]>(mine?.scopes ?? []);
  const [available, setAvailable] = useState(mine?.available ?? '');
  const [services, setServices] = useState<StudioService[]>(mine?.services ?? [{ name: '', price: '' }]);
  const [tags, setTags] = useState<string[]>(mine?.tags ?? []);
  const [tag, setTag] = useState('');
  const avatar = useSlots('avatar', mine?.avatar ? [mine.avatar] : [], onError);
  const works = useSlots('work', mine?.works ?? [], onError);
  const certs = useSlots('cert', mine?.certs ?? [], onError);
  const [preview, setPreview] = useState(false);
  const [busy, setBusy] = useState(false);

  const filled = services.filter((s) => s.name.trim()).map((s) => ({ name: s.name.trim(), price: s.price.trim() }));
  const yearsN = years.trim() === '' ? null : Number(years);
  const missing = !name.trim()
    ? '写个招牌名'
    : !field
      ? '选一个手艺分类'
      : !intro.trim()
        ? '写几句简介'
        : yearsN !== null && !(Number.isInteger(yearsN) && yearsN >= 0 && yearsN <= lim.years)
          ? `从业年限填 0～${lim.years} 的整数`
          : !scopes.length
            ? '选一下服务方式：上门、到店还是线上'
            : !filled.length
              ? '至少写一样会做的活'
              : avatar.pending || works.pending || certs.pending
                ? '照片还在传，等一下'
                : avatar.failed || works.failed || certs.failed
                  ? '有照片没传上去，点一下重传或删掉'
                  : '';
  const setService = (i: number, patch: Partial<StudioService>) =>
    setServices((list) => list.map((s, k) => (k === i ? { ...s, ...patch } : s)));
  const addTag = () => {
    const t = tag.trim().slice(0, lim.tag);
    if (t && !tags.includes(t) && tags.length < lim.tags) setTags([...tags, t]);
    setTag('');
  };
  const scopeOrder = Object.keys(meta.scopes);
  const toggleScope = (k: string) =>
    setScopes((l) => (l.includes(k) ? l.filter((x) => x !== k) : scopeOrder.filter((x) => x === k || l.includes(x))));

  /** 已上线的主页这次要不要重新审核：只删照片、调作品顺序不用（和后端 services/opc.py 的 save_studio 同一条判断） */
  const needsReview = (m: MyStudio) =>
    !sameList(
      [name.trim(), field, intro.trim(), available.trim(), filled, tags, yearsN, scopes],
      [m.name, m.field, m.intro, m.available, m.services, m.tags, m.years, m.scopes],
    ) ||
    !within(avatar.ids, m.avatar ? [m.avatar] : []) ||
    !within(works.ids, m.works) ||
    !within(certs.ids, m.certs);
  const review = mine?.status !== 'approved' || needsReview(mine);

  const toPreview = () => {
    if (missing) return toast(missing);
    setPreview(true);
    document.querySelector('.op-join .r-scroll')?.scrollTo({ top: 0 });
  };
  const submit = async () => {
    if (missing) return toast(missing);
    setBusy(true);
    try {
      const saved = await saveStudio({
        name,
        field,
        intro,
        available,
        services: filled,
        tags,
        years: yearsN,
        scopes,
        photos: { avatar: avatar.ids[0] ?? null, works: works.ids, certs: certs.ids },
      });
      toast(saved.status === 'approved' ? '改好了，主页一直在线' : '提交好了，社区运营审核完会发消息给你');
      nav(`${OPC}/studio/${saved.id}`, { replace: true });
    } catch (e) {
      toast((e as Error).message, 'err');
      setBusy(false);
    }
  };

  if (preview) {
    const shown = (s: Slot[]) => s.flatMap((x) => (x.photo ? [x.photo] : []));
    return (
      <div className="r-page op-page op-join">
        <NavBar title="预览我的主页" back={false} />
        <div className="r-scroll">
          <p className="op-preview-tip">
            <Emoji e="👀" size={16} />
            邻居看到的就是这样，没问题就提交
          </p>
          <PreviewCard
            name={name.trim()}
            field={field}
            fieldName={meta.fields[field]}
            intro={intro.trim()}
            years={yearsN}
            scopes={scopes.map((k) => [k, meta.scopes[k]])}
            available={available.trim()}
            services={filled}
            tags={tags}
            avatar={avatar.slots[0] ? src(avatar.slots[0]) : null}
            works={shown(works.slots)}
            certCount={certs.ids.length}
          />
          <p className="op-note">
            {review
              ? '提交后由社区运营审核，一般一个工作日内，审核完会发消息给你。'
              : '这次只删了照片或调了顺序，不用重新审核，提交后主页一直在线。'}
            {mine?.status === 'approved' && review && '审核期间主页先不展示。'}
          </p>
        </div>
        <div className="op-bar op-bar-2">
          <Button kind="ghost" onClick={() => setPreview(false)} disabled={busy}>
            <ChevronLeft size={18} />
            返回修改
          </Button>
          <Button block loading={busy} onClick={submit}>
            {review ? '提交审核' : '保存'}
          </Button>
        </div>
      </div>
    );
  }

  const { color } = lookOf(field);
  return (
    <div className="r-page op-page op-join">
      <NavBar title={mine ? '我的手艺主页' : '开个手艺主页'} />
      <div className="r-scroll">
        {mine ? (
          <Status status={mine.status} name={mine.status_name} reason={mine.reject_reason} />
        ) : (
          <section className="op-join-hero">
            <h2>把你的手艺亮出来</h2>
            <p>
              修家电、做蛋糕、教孩子、陪老人看病……楼上楼下的邻居就是你的回头客。传几张作品照片，邻居一看就知道你的手艺；审核通过后，邻居有事会直接找你。
            </p>
            <ul>
              <li>免费开</li>
              <li>私信谈，不露手机号</li>
              <li>钱线下结，平台不抽成</li>
            </ul>
          </section>
        )}

        <section className="op-card op-form">
          <Step n={1} title="我是谁" sub="邻居先看这些" />
          <div className="op-me">
            <AvatarPick
              field={field}
              slot={avatar.slots[0]}
              onPick={(f) => avatar.add([f], true)}
              onRemove={() => avatar.slots[0] && avatar.remove(avatar.slots[0].key)}
              onRetry={() => avatar.slots[0] && avatar.retry(avatar.slots[0])}
            />
            <div>
              <b>本人照片</b>
              <small>可不传。传一张清楚的正脸或干活的照片，邻居更放心；不传就用手艺分类的图标</small>
            </div>
          </div>

          <label className="op-field-in">
            <span>招牌名</span>
            <input
              value={name}
              maxLength={lim.name}
              onChange={(e) => setName(e.target.value)}
              placeholder="比如：老马家电维修、芳姐私房烘焙"
            />
            <em>
              {name.length}/{lim.name}
            </em>
          </label>

          <div className="op-field-in">
            <span>手艺分类</span>
            <div className="op-fields">
              {Object.entries(meta.fields).map(([k, label]) => {
                const look = lookOf(k);
                return (
                  <button
                    key={k}
                    type="button"
                    className={field === k ? 'on' : ''}
                    style={tint(look.color)}
                    aria-pressed={field === k}
                    onClick={() => setField(k)}
                  >
                    <Emoji e={look.emoji} size={21} />
                    {label}
                  </button>
                );
              })}
            </div>
          </div>

          <label className="op-field-in">
            <span>简介</span>
            <textarea
              value={intro}
              maxLength={lim.intro}
              rows={4}
              onChange={(e) => setIntro(e.target.value)}
              placeholder="做过什么、有什么特别的，邻居看了才放心找你"
            />
            <em>
              {intro.length}/{lim.intro}
            </em>
          </label>

          <label className="op-field-in">
            <span>干这行几年了</span>
            <div className="op-years">
              <input
                value={years}
                inputMode="numeric"
                maxLength={2}
                onChange={(e) => setYears(e.target.value.replace(/\D/g, ''))}
                placeholder="可不填"
              />
              <i>年</i>
            </div>
          </label>
        </section>

        <section className="op-card op-form">
          <Step n={2} title="怎么找我" sub="在哪做、什么时候有空、收多少" />
          <div className="op-field-in">
            <span>服务方式（可多选）</span>
            <div className="op-scope-pick">
              {Object.entries(meta.scopes).map(([k, label]) => (
                <button
                  key={k}
                  type="button"
                  className={scopes.includes(k) ? 'on' : ''}
                  aria-pressed={scopes.includes(k)}
                  onClick={() => toggleScope(k)}
                >
                  <Emoji e={SCOPE_EMOJI[k] ?? '✨'} size={18} />
                  {label}
                </button>
              ))}
            </div>
          </div>

          <label className="op-field-in">
            <span>什么时候有空</span>
            <input
              value={available}
              maxLength={lim.available}
              onChange={(e) => setAvailable(e.target.value)}
              placeholder="比如：工作日晚上、周末全天，可不填"
            />
            <em>
              {available.length}/{lim.available}
            </em>
          </label>

          <div>
            <div className="op-h-row">
              <span className="op-sub-h">会做的活和价格</span>
              <small>
                {services.length}/{lim.services}
              </small>
            </div>
            {services.map((s, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: 服务行没有编号，按位置增删
              <div key={i} className="op-svc-row">
                <input
                  value={s.name}
                  maxLength={lim.service_name}
                  onChange={(e) => setService(i, { name: e.target.value })}
                  placeholder="活儿，如：空调清洗"
                />
                <input
                  value={s.price}
                  maxLength={lim.service_price}
                  onChange={(e) => setService(i, { price: e.target.value })}
                  placeholder="价格，如：上门 50 元起"
                />
                {services.length > 1 && (
                  <button
                    type="button"
                    aria-label="删掉这项"
                    onClick={() => setServices(services.filter((_, k) => k !== i))}
                  >
                    <Trash2 size={17} />
                  </button>
                )}
              </div>
            ))}
            {services.length < lim.services && (
              <button
                type="button"
                className="op-add"
                onClick={() => setServices([...services, { name: '', price: '' }])}
              >
                <Plus size={16} />
                再加一项
              </button>
            )}
          </div>

          <div>
            <div className="op-h-row">
              <span className="op-sub-h">标签</span>
              <small>
                {tags.length}/{lim.tags}，可不填
              </small>
            </div>
            {tags.length > 0 && (
              <div className="op-tags edit">
                {tags.map((t) => (
                  <span key={t}>
                    {t}
                    <button type="button" aria-label={`去掉${t}`} onClick={() => setTags(tags.filter((x) => x !== t))}>
                      <X size={12} />
                    </button>
                  </span>
                ))}
              </div>
            )}
            {tags.length < lim.tags && (
              <div className="op-tag-in">
                <input
                  value={tag}
                  maxLength={lim.tag}
                  onChange={(e) => setTag(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key !== 'Enter') return;
                    e.preventDefault();
                    addTag();
                  }}
                  placeholder="如：老师傅、当天上门"
                  enterKeyHint="done"
                />
                <button type="button" onClick={addTag} disabled={!tag.trim()}>
                  添加
                </button>
              </div>
            )}
          </div>
        </section>

        <section className="op-card op-form" style={tint(color)}>
          <Step n={3} title="作品和证书" sub="都可以不传，有照片的邻居更愿意找" />
          <div>
            <div className="op-h-row">
              <span className="op-sub-h">作品照片</span>
              <small>
                {works.slots.length}/{lim.works}，第一张当封面
              </small>
            </div>
            <PhotoGrid
              slots={works.slots}
              max={lim.works}
              cover
              hint="做过的活、做好的东西"
              onAdd={(f) => works.add(f)}
              onRemove={works.remove}
              onMove={works.move}
              onRetry={works.retry}
              onError={onError}
            />
          </div>
          <div>
            <div className="op-h-row">
              <span className="op-sub-h">资质证书</span>
              <small>
                {certs.slots.length}/{lim.certs}，可不传
              </small>
            </div>
            <p className="op-private-tip">
              <Lock size={12} />
              证书只给社区运营审核看，邻居看不到；审过后主页上显示 <CertMark small />
            </p>
            <PhotoGrid
              slots={certs.slots}
              max={lim.certs}
              hint="上岗证、职业资格证"
              onAdd={(f) => certs.add(f)}
              onRemove={certs.remove}
              onRetry={certs.retry}
              onError={onError}
            />
          </div>
        </section>
        <p className="op-note">
          主页只显示昵称和楼栋单元，不显示门牌号和手机号。简介和照片里别留电话、微信、二维码，邻居会在私信里找你。
          {mine?.status === 'approved' &&
            '已上线的主页只删照片、调作品顺序不用重新审核；改了别的要重新审核，审核期间先不展示。'}
        </p>
      </div>
      <div className="op-bar">
        <Button block onClick={toPreview}>
          预览一下再提交
          <ChevronRight size={18} />
        </Button>
      </div>
    </div>
  );
}

/** 分块标题：圆圈里的序号 + 标题 + 一句说明 */
function Step({ n, title, sub }: { n: number; title: string; sub: string }) {
  return (
    <div className="op-step">
      <i>{n}</i>
      <div>
        <h2>{title}</h2>
        <small>{sub}</small>
      </div>
    </div>
  );
}

/** 本人照片：一个和主页头像一样的圆角方块；没传是分类 emoji 方块加相机角标，点了选照片；传了右上角能去掉 */
function AvatarPick({
  field,
  slot,
  onPick,
  onRemove,
  onRetry,
}: {
  field: string;
  slot?: Slot;
  onPick: (f: File) => void;
  onRemove: () => void;
  onRetry: () => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <div className="op-avatar-pick">
      <button
        type="button"
        aria-label={slot ? '换一张本人照片' : '传一张本人照片'}
        onClick={() => (slot?.error ? onRetry() : input.current?.click())}
      >
        <StudioMark field={field} size={76} photo={slot ? src(slot) : null} />
        <SlotState slot={slot} />
        {!slot && (
          <span className="op-avatar-cam">
            <Camera size={14} strokeWidth={2.4} />
          </span>
        )}
      </button>
      {slot && (
        <button type="button" className="op-tile-x" aria-label="去掉本人照片" onClick={onRemove}>
          <X size={13} strokeWidth={2.6} />
        </button>
      )}
      <input
        ref={input}
        type="file"
        accept="image/*"
        hidden
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) onPick(f);
          e.target.value = '';
        }}
      />
    </div>
  );
}

/** 照片格子上的传输状态：传着转圈、失败点一下重传 */
function SlotState({ slot }: { slot?: Slot }) {
  if (!slot || slot.photo) return null;
  return (
    <span className={`op-tile-state${slot.error ? ' err' : ''}`}>
      {slot.error ? (
        <>
          <RotateCw size={16} />
          重传
        </>
      ) : (
        <span className="r-spinner" />
      )}
    </span>
  );
}

/** 照片格子：三列方格，每张右上角删、下面左右挪（作品排先后），最后一格「+」选照片（可多选） */
function PhotoGrid({
  slots,
  max,
  cover,
  hint,
  onAdd,
  onRemove,
  onMove,
  onRetry,
  onError,
}: {
  slots: Slot[];
  max: number;
  cover?: boolean;
  hint: string;
  onAdd: (files: File[]) => void;
  onRemove: (key: number) => void;
  onMove?: (key: number, by: -1 | 1) => void;
  onRetry: (s: Slot) => void;
  onError: (m: string) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <div className="op-grid">
      {slots.map((s, i) => (
        <div key={s.key} className="op-tile" style={{ '--i': i } as CSSProperties}>
          <button type="button" className="op-tile-img" onClick={() => s.error && onRetry(s)} tabIndex={-1}>
            <img src={src(s)} alt={`第 ${i + 1} 张`} />
          </button>
          <SlotState slot={s} />
          {cover && i === 0 && <em className="op-tile-cover">封面</em>}
          <button type="button" className="op-tile-x" aria-label="删掉这张" onClick={() => onRemove(s.key)}>
            <X size={13} strokeWidth={2.6} />
          </button>
          {onMove && slots.length > 1 && (
            <span className="op-tile-move">
              <button type="button" aria-label="往前挪" disabled={i === 0} onClick={() => onMove(s.key, -1)}>
                <ChevronLeft size={15} strokeWidth={2.6} />
              </button>
              <button
                type="button"
                aria-label="往后挪"
                disabled={i === slots.length - 1}
                onClick={() => onMove(s.key, 1)}
              >
                <ChevronRight size={15} strokeWidth={2.6} />
              </button>
            </span>
          )}
        </div>
      ))}
      {slots.length < max && (
        <button type="button" className="op-tile op-tile-add" onClick={() => input.current?.click()}>
          <ImagePlus size={24} strokeWidth={1.7} />
          <small>{slots.length ? '再加' : hint}</small>
        </button>
      )}
      <input
        ref={input}
        type="file"
        accept="image/*"
        multiple
        hidden
        onChange={(e) => {
          const files = Array.from(e.target.files ?? []);
          const room = max - slots.length;
          if (files.length > room) onError(`最多 ${max} 张，多的没加上`);
          if (files.length) onAdd(files.slice(0, room));
          e.target.value = '';
        }}
      />
    </div>
  );
}

/** 提交前预览：和手艺人主页（Studio.tsx）同一套样式——头图、身份卡、关于我、作品墙、会做的活 */
function PreviewCard(p: {
  name: string;
  field: string;
  fieldName: string;
  intro: string;
  years: number | null;
  scopes: [string, string][];
  available: string;
  services: StudioService[];
  tags: string[];
  avatar: string | null;
  works: StudioPhoto[];
  certCount: number;
}) {
  const { emoji, color } = lookOf(p.field);
  const [at, setAt] = useState<number>();
  return (
    <div className="op-detail op-preview" style={tint(color)}>
      <header className="op-cover">
        <span className="op-field on-cover">
          <Emoji e={emoji} size={14} />
          {p.fieldName}
        </span>
      </header>
      <section className="op-card op-id">
        <StudioMark field={p.field} size={76} card photo={p.avatar} />
        <h1>{p.name}</h1>
        {(p.tags.length > 0 || p.certCount > 0) && (
          <div className="op-tags center">
            {p.certCount > 0 && <CertMark />}
            {p.tags.map((t) => (
              <span key={t}>{t}</span>
            ))}
          </div>
        )}
        {p.certCount > 0 && <small className="op-preview-cert">「已核验证书」在社区运营审过证书后才显示</small>}
        <div className="op-id-stats">
          <div>
            <b>0</b>
            <span>帮过邻居</span>
          </div>
          <div>
            <b>{p.years || '–'}</b>
            <span>年从业</span>
          </div>
          <div>
            <b>{p.services.length}</b>
            <span>样拿手活</span>
          </div>
        </div>
      </section>
      <PreviewBlock title="关于我">
        <p className="op-intro">{p.intro}</p>
        {p.scopes.length > 0 && (
          <div className="op-scopes">
            <span>服务方式</span>
            {p.scopes.map(([k, label]) => (
              <b key={k}>
                <Emoji e={SCOPE_EMOJI[k] ?? '✨'} size={14} />
                {label}
              </b>
            ))}
          </div>
        )}
        {p.available && (
          <p className="op-when">
            <Clock3 size={15} />
            有空的时间：{p.available}
          </p>
        )}
      </PreviewBlock>
      {p.works.length > 0 && (
        <PreviewBlock title="作品">
          <PhotoWall photos={p.works} onOpen={setAt} />
        </PreviewBlock>
      )}
      <PreviewBlock title="会做的活">
        <ul className="op-services">
          {p.services.map((sv) => (
            <li key={sv.name}>
              <div>
                <b>{sv.name}</b>
                <span>{sv.price || '价格面议'}</span>
              </div>
            </li>
          ))}
        </ul>
      </PreviewBlock>
      {at !== undefined && <Viewer photos={p.works} start={at} onClose={() => setAt(undefined)} />}
    </div>
  );
}

function PreviewBlock({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="op-card">
      <h2 className="op-h">{title}</h2>
      {children}
    </section>
  );
}

function Status({ status, name, reason }: { status: string; name: string; reason: string }) {
  const Icon = status === 'approved' ? BadgeCheck : status === 'pending' ? Clock3 : XCircle;
  return (
    <section className={`op-card op-mine st-${status}`}>
      <Icon size={20} />
      <p>
        {name}
        {status === 'rejected' && `：${reason}。照着改好再提交`}
        {status === 'pending' && '，社区运营看过后会发消息给你；还可以继续改，改完再提交'}
        {status === 'approved' && '，邻居能看到你的主页'}
      </p>
    </section>
  );
}

/** 开主页的骨架：还不知道开没开过，按最常见的「没开过」画——顶上蓝色说明卡、
 * 「我是谁」卡（序号标题、头像方块和说明、招牌名、手艺分类九格、简介）；底栏按钮先占位 */
function JoinSkeleton() {
  return (
    <>
      <Skeleton className="r-scroll op-skel">
        <Sk w="calc(100% - 32px)" h={232} r={24} style={{ margin: '14px 16px 0' }} />
        <section className="op-card op-form">
          <div className="op-step">
            <i>1</i>
            <div>
              <h2>我是谁</h2>
              <small>邻居先看这些</small>
            </div>
          </div>
          <div className="op-me">
            <Sk w={76} h={76} r={24} />
            <span className="op-sk-col">
              <Sk w={64} h={15} />
              <Sk w="92%" h={12} />
              <Sk w="70%" h={12} />
            </span>
          </div>
          <div className="op-field-in">
            <span>招牌名</span>
            <Sk w="100%" h={46} r={12} />
          </div>
          <div className="op-field-in">
            <span>手艺分类</span>
            <div className="op-fields sk-fields">
              {[0, 1, 2, 3, 4, 5, 6, 7, 8].map((i) => (
                <Sk key={i} w="100%" r={14} />
              ))}
            </div>
          </div>
          <div className="op-field-in">
            <span>简介</span>
            <Sk w="100%" h={112} r={12} />
          </div>
        </section>
      </Skeleton>
      <div className="op-bar">
        <Sk w="100%" h={50} r={12} />
      </div>
    </>
  );
}
