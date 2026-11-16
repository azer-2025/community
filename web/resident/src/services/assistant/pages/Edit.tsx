import { Sparkles } from 'lucide-react';
import { useState } from 'react';
import { useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { Button, ErrorState, NavBar, Sk, Skeleton, useLoad, useToast } from '../../../components';
import {
  BASE,
  cnToday,
  createItem,
  getItem,
  getMeta,
  type Item,
  type ItemForm,
  type Kind,
  type Meta,
  type Parsed,
  updateItem,
} from '../api';
import { rise } from '../parts';

const KINDS: Kind[] = ['event', 'reminder', 'todo'];
const HINT: Record<Kind, string> = {
  event: '有具体时间要去做的事，如看病、开会、聚餐',
  reminder: '到点叫您一声，如吃药、关火、交费',
  todo: '要办但不一定定几点，做完了勾掉',
};

/** 新建（一句话解析出的草稿带过来、或手动填）和修改，同一张表。 */
export default function Edit() {
  const { id } = useParams();
  const [meta, reloadMeta, metaError] = useLoad(getMeta);
  const [item, reloadItem, itemError] = useLoad(() => (id ? getItem(Number(id)) : Promise.resolve(null)), [id]);
  const error = metaError || itemError;
  const title = id ? '修改' : '确认一下';
  if (error)
    return (
      <div className="r-page as-page">
        <NavBar title={title} />
        <ErrorState
          message={error}
          onRetry={() => {
            reloadMeta();
            reloadItem();
          }}
        />
      </div>
    );
  if (!meta || item === undefined)
    return (
      <div className="r-page as-page">
        <NavBar title={title} />
        <EditSkeleton full={!!id} />
        <div className="as-bar">
          <Button kind="ghost" disabled>
            取消
          </Button>
          <Button disabled>保存</Button>
        </div>
      </div>
    );
  return <Form meta={meta} item={item} />;
}

function initial(item: Item | null, draft: Parsed | undefined, params: URLSearchParams, meta: Meta): ItemForm {
  if (item) {
    const { kind, title, note, day, time, end_time, remind_before, said } = item;
    return { kind, title, note, day, time, end_time, remind_before, said };
  }
  if (draft) return { ...draft };
  const kind = params.get('kind');
  const k = (KINDS.includes(kind as Kind) ? kind : 'event') as Kind;
  return {
    kind: k,
    title: '',
    note: '',
    day: params.get('day') || (k === 'todo' ? null : cnToday()),
    time: '',
    end_time: '',
    remind_before: meta.default_remind_before[k],
    said: '',
  };
}

function Form({ meta, item }: { meta: Meta; item: Item | null }) {
  const location = useLocation();
  const [params] = useSearchParams();
  const draft = (location.state as { draft?: Parsed } | null)?.draft;
  const [f, setF] = useState<ItemForm>(() => initial(item, draft, params, meta));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const navigate = useNavigate();
  const toast = useToast();
  const set = (patch: Partial<ItemForm>) => {
    setErr('');
    setF((x) => ({ ...x, ...patch }));
  };

  const pickKind = (kind: Kind) =>
    set({ kind, remind_before: f.time ? meta.default_remind_before[kind] : f.remind_before });

  const save = async () => {
    if (!f.title.trim()) return setErr('写个标题吧');
    if (f.kind !== 'todo' && !f.day) return setErr('选一下哪天');
    if (f.kind === 'reminder' && !f.time) return setErr('提醒要选几点');
    setBusy(true);
    try {
      const body = { ...f, remind_before: f.time ? f.remind_before : null };
      const saved = item ? await updateItem(item.id, body) : await createItem(body);
      toast(item ? '改好了' : '记下了，到点提醒您');
      navigate(`${BASE}/i/${saved.id}`, { replace: true });
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="r-page as-page">
      <NavBar title={item ? '修改' : draft ? '确认一下' : '添加'} />
      <div className="r-scroll as-scroll">
        {draft && (
          <div className="as-tip as-in" style={rise(0)}>
            <Sparkles size={15} /> AI 按「{draft.said}」整理好了，核对一下再保存
            {draft.missing.length > 0 &&
              `，还差${draft.missing.map((m) => (m === 'day' ? '日期' : '时间')).join('和')}`}
            。
          </div>
        )}
        <div className="as-seg as-in" style={rise(1)} role="tablist">
          {KINDS.map((k) => (
            <button key={k} type="button" role="tab" aria-selected={f.kind === k} onClick={() => pickKind(k)}>
              {meta.kinds[k]}
            </button>
          ))}
        </div>
        <p className="as-note as-kind-hint">{HINT[f.kind]}</p>
        <div className="as-form as-in" style={rise(2)}>
          <label className="as-field">
            <span>标题</span>
            <input
              value={f.title}
              maxLength={40}
              onChange={(e) => set({ title: e.target.value })}
              placeholder="比如：带妈妈去医院"
            />
          </label>
          <div className="as-row2">
            <label className="as-field">
              <span>哪天{f.kind === 'todo' && '（可不选）'}</span>
              <input
                type="date"
                value={f.day ?? ''}
                className={draft?.missing.includes('day') && !f.day ? 'miss' : ''}
                onChange={(e) => set({ day: e.target.value || null })}
              />
            </label>
            <label className="as-field">
              <span>几点{f.kind !== 'reminder' && '（可不选）'}</span>
              <input
                type="time"
                value={f.time}
                className={draft?.missing.includes('time') && !f.time ? 'miss' : ''}
                onChange={(e) =>
                  set({
                    time: e.target.value,
                    remind_before: f.remind_before ?? meta.default_remind_before[f.kind],
                  })
                }
              />
            </label>
          </div>
          {f.kind === 'event' && f.time && (
            <label className="as-field">
              <span>到几点结束（可不选）</span>
              <input type="time" value={f.end_time} onChange={(e) => set({ end_time: e.target.value })} />
            </label>
          )}
          {f.time && (
            <div className="as-field">
              <span>什么时候提醒</span>
              <div className="as-chips">
                {Object.entries(meta.remind_before).map(([k, name]) => (
                  <button
                    key={k}
                    type="button"
                    aria-pressed={f.remind_before === Number(k)}
                    onClick={() => set({ remind_before: Number(k) })}
                  >
                    {name}
                  </button>
                ))}
                <button
                  type="button"
                  aria-pressed={f.remind_before === null}
                  onClick={() => set({ remind_before: null })}
                >
                  不提醒
                </button>
              </div>
              <small>到点在居民端「消息」里提醒您</small>
            </div>
          )}
          <label className="as-field">
            <span>备注（可不填）</span>
            <textarea
              value={f.note}
              maxLength={200}
              onChange={(e) => set({ note: e.target.value })}
              placeholder="地点、要带的东西……"
            />
          </label>
          {err && <p className="as-err">{err}</p>}
        </div>
      </div>
      <div className="as-bar">
        <Button kind="ghost" onClick={() => navigate(-1)}>
          取消
        </Button>
        <Button onClick={save} loading={busy}>
          保存
        </Button>
      </div>
    </div>
  );
}

/**
 * 表单骨架：日程/提醒/待办三段切换、一行说明、标题框、哪天和几点两个框、备注大框（字段名照常）。
 * 修改已有事项时多半定了几点，真实表单会多出「到几点结束」和「什么时候提醒」一排胶囊，骨架也画上。
 */
function EditSkeleton({ full }: { full: boolean }) {
  return (
    <Skeleton className="r-scroll as-scroll">
      <div className="as-seg">
        {[0, 1, 2].map((k) => (
          <span key={k} className={`as-sk-seg${k === 0 ? ' on' : ''}`}>
            <Sk w={32} h={15} />
          </span>
        ))}
      </div>
      <Sk w={250} h={13} style={{ margin: '14px 20px 0' }} />
      <div className="as-form">
        <div className="as-field">
          <span>标题</span>
          <Sk w="100%" h={48} r={14} className="as-sk-soft" />
        </div>
        <div className="as-row2">
          <div className="as-field">
            <span>哪天</span>
            <Sk w="100%" h={48} r={14} className="as-sk-soft" />
          </div>
          <div className="as-field">
            <span>几点</span>
            <Sk w="100%" h={48} r={14} className="as-sk-soft" />
          </div>
        </div>
        {full && (
          <>
            <div className="as-field">
              <span>到几点结束（可不选）</span>
              <Sk w="100%" h={48} r={14} className="as-sk-soft" />
            </div>
            <div className="as-field">
              <span>什么时候提醒</span>
              <div className="as-chips">
                {[60, 108, 118, 120, 108, 94, 74].map((w, i) => (
                  // biome-ignore lint/suspicious/noArrayIndexKey: 固定的占位胶囊
                  <Sk key={i} w={w} h={38} r={19} className="as-sk-chip" />
                ))}
              </div>
              <Sk w={180} h={13} />
            </div>
          </>
        )}
        <div className="as-field">
          <span>备注（可不填）</span>
          <Sk w="100%" h={120} r={14} className="as-sk-soft" />
        </div>
      </div>
    </Skeleton>
  );
}
