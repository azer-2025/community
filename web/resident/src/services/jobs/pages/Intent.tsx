import { useEffect, useState } from 'react';
import { Button, Emoji, ErrorState, NavBar, Sk, Skeleton, SkText, useLoad, useToast } from '../../../components';
import {
  closeIntent,
  dateText,
  getIntent,
  getMeta,
  type Intent as IntentData,
  type IntentIn,
  type Meta,
  saveIntent,
  type WorkType,
} from '../api';
import { JobCard, rise } from '../parts';

const IDEAS = ['保洁', '做饭', '看护老人', '带孩子', '食堂帮厨', '门卫保安', '理货', '家教', '网格员'];
const EMPTY: IntentIn = { wish: '', work_types: [], times: [], reach: '', note: '' };

/** 登记求职意向：想找什么活、哪种用工、什么时间有空、离家多远；登记过的看社区推荐的岗位，能改、能「不找了」。 */
export default function Intent() {
  const [data, reload, error] = useLoad(getIntent);
  const [meta] = useLoad(getMeta);
  const [intent, setIntent] = useState<IntentData>();
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const toast = useToast();

  useEffect(() => {
    if (data) {
      setIntent(data);
      setEditing(!data.registered);
    }
  }, [data]);

  const submit = async (body: IntentIn) => {
    setBusy(true);
    try {
      setIntent(await saveIntent(body));
      setEditing(false);
      toast('登记好了，社区有合适的活会推给您');
    } catch (e) {
      toast((e as Error).message, 'err');
    } finally {
      setBusy(false);
    }
  };
  const stop = async () => {
    setBusy(true);
    try {
      setIntent(await closeIntent());
      toast('好的，社区先不给您推荐了');
    } catch (e) {
      toast((e as Error).message, 'err');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="r-page jb-page">
      <NavBar title="登记求职意向" />
      <div className="r-scroll jb-scroll flat">
        {error ? (
          <ErrorState message={error} onRetry={reload} />
        ) : !intent || !meta ? (
          <IntentSkeleton />
        ) : editing ? (
          <IntentForm
            meta={meta}
            init={intent.registered ? toInput(intent) : EMPTY}
            busy={busy}
            onSubmit={submit}
            onCancel={intent.registered ? () => setEditing(false) : undefined}
          />
        ) : (
          <IntentView intent={intent} meta={meta} busy={busy} onEdit={() => setEditing(true)} onStop={stop} />
        )}
      </div>
    </div>
  );
}

function toInput(it: IntentData): IntentIn {
  return {
    wish: it.wish ?? '',
    work_types: it.work_types ?? [],
    times: it.times ?? [],
    reach: it.reach ?? '',
    note: it.note ?? '',
  };
}

function toggle<T>(list: T[], v: T): T[] {
  return list.includes(v) ? list.filter((x) => x !== v) : [...list, v];
}

function IntentForm({
  meta,
  init,
  busy,
  onSubmit,
  onCancel,
}: {
  meta: Meta;
  init: IntentIn;
  busy: boolean;
  onSubmit: (b: IntentIn) => void;
  onCancel?: () => void;
}) {
  const [f, setF] = useState<IntentIn>(init);
  const addIdea = (w: string) => {
    if (f.wish.includes(w)) return;
    setF({ ...f, wish: (f.wish ? `${f.wish}、${w}` : w).slice(0, meta.wish_max) });
  };
  return (
    <>
      <div className="jb-hero soft jb-in" style={rise(0)}>
        <div className="jb-hero-art" aria-hidden>
          <span className="a1">🙋</span>
          <span className="a2">📮</span>
        </div>
        <div className="jb-hero-tx">
          <h2>告诉社区您想找什么活</h2>
          <p>社区招聘专员会按这个帮您留意，有合适的岗位推到这里；您的电话不会给用人方。</p>
        </div>
      </div>
      <div className="jb-form jb-pad">
        <label className="jb-field jb-in" style={rise(1)}>
          <span>想找什么活</span>
          <input
            value={f.wish}
            maxLength={meta.wish_max}
            onChange={(e) => setF({ ...f, wish: e.target.value })}
            placeholder="比如：离家近的半天班，保洁、做饭都行"
          />
        </label>
        <div className="jb-chips wrap jb-in" style={rise(2)}>
          {IDEAS.map((w) => (
            <button key={w} type="button" aria-pressed={f.wish.includes(w)} onClick={() => addIdea(w)}>
              {w}
            </button>
          ))}
        </div>
        <div className="jb-field jb-in" style={rise(3)}>
          <span>想要哪种（可多选）</span>
          <div className="jb-chips wrap">
            {(Object.entries(meta.work_types) as [WorkType, string][]).map(([k, name]) => (
              <button
                key={k}
                type="button"
                aria-pressed={f.work_types.includes(k)}
                onClick={() => setF({ ...f, work_types: toggle(f.work_types, k) })}
              >
                {name}
              </button>
            ))}
          </div>
        </div>
        <div className="jb-field jb-in" style={rise(4)}>
          <span>什么时间有空（可多选）</span>
          <div className="jb-chips wrap">
            {meta.intent_times.map((t) => (
              <button
                key={t}
                type="button"
                aria-pressed={f.times.includes(t)}
                onClick={() => setF({ ...f, times: toggle(f.times, t) })}
              >
                {t}
              </button>
            ))}
          </div>
        </div>
        <div className="jb-field jb-in" style={rise(5)}>
          <span>离家多远能接受</span>
          <div className="jb-chips wrap">
            {meta.intent_ranges.map((r) => (
              <button
                key={r}
                type="button"
                aria-pressed={f.reach === r}
                onClick={() => setF({ ...f, reach: f.reach === r ? '' : r })}
              >
                {r}
              </button>
            ))}
          </div>
        </div>
        <label className="jb-field jb-in" style={rise(6)}>
          <span>还想跟社区说的（可不填）</span>
          <textarea
            value={f.note}
            rows={3}
            maxLength={meta.note_max}
            onChange={(e) => setF({ ...f, note: e.target.value })}
            placeholder="比如：下午 4 点要接孩子；做过 5 年超市收银"
          />
        </label>
        <Button block className="jb-solid" loading={busy} disabled={!f.wish.trim()} onClick={() => onSubmit(f)}>
          交给社区
        </Button>
        {onCancel && (
          <Button block kind="ghost" onClick={onCancel}>
            先不改了
          </Button>
        )}
      </div>
    </>
  );
}

function IntentView({
  intent,
  meta,
  busy,
  onEdit,
  onStop,
}: {
  intent: IntentData;
  meta: Meta;
  busy: boolean;
  onEdit: () => void;
  onStop: () => void;
}) {
  const pushed = intent.pushed ?? [];
  const types = (intent.work_types ?? []).map((w) => meta.work_types[w]).join('、');
  return (
    <>
      <div className={`jb-intent-card jb-in${intent.active ? '' : ' off'}`} style={rise(0)}>
        <div className="jb-intent-head">
          <Emoji e={intent.active ? '📮' : '💤'} size={26} tile={50} color="#ff8a3d" />
          <div>
            <b>{intent.active ? '已登记，社区帮您留意着' : '您说先不找了'}</b>
            <small>{intent.updated_at && `${dateText(intent.updated_at)}登记`}</small>
          </div>
        </div>
        <dl className="jb-dl">
          <div>
            <dt>想找</dt>
            <dd>{intent.wish}</dd>
          </div>
          {types && (
            <div>
              <dt>哪种</dt>
              <dd>{types}</dd>
            </div>
          )}
          {(intent.times ?? []).length > 0 && (
            <div>
              <dt>有空</dt>
              <dd>{intent.times?.join('、')}</dd>
            </div>
          )}
          {intent.reach && (
            <div>
              <dt>远近</dt>
              <dd>{intent.reach}</dd>
            </div>
          )}
          {intent.note && (
            <div>
              <dt>补充</dt>
              <dd>{intent.note}</dd>
            </div>
          )}
        </dl>
        <div className="jb-hero-row">
          <Button kind="ghost" onClick={onEdit}>
            {intent.active ? '修改' : '重新登记'}
          </Button>
          {intent.active && (
            <Button kind="ghost" onClick={onStop} loading={busy}>
              找到了 / 不找了
            </Button>
          )}
        </div>
      </div>

      <div className="jb-sec">
        <h3>
          社区推荐给您的<em>{pushed.length} 个</em>
        </h3>
      </div>
      {pushed.length === 0 ? (
        <div className="jb-empty small jb-in">
          <Emoji e="🔔" size={28} tile={54} color="#ff8a3d" className="jb-empty-ic" />
          <p>社区招聘专员看到合适的岗位，会推荐到这里。</p>
        </div>
      ) : (
        <div className="jb-list">
          {pushed.map((p, k) => (
            <div key={p.job.id} className="jb-push">
              {p.note && (
                <span className="jb-said">
                  <Emoji e="💬" size={14} />
                  <span className="jb-said-tx">
                    {dateText(p.at)}社区说：{p.note}
                  </span>
                </span>
              )}
              <JobCard job={p.job} i={k + 1} />
            </div>
          ))}
        </div>
      )}
    </>
  );
}

/** 意向还没回来：登记卡（emoji 方块和两行字、四行登记内容、两个按钮），「社区推荐给您的」标题和一张岗位卡 */
function IntentSkeleton() {
  return (
    <Skeleton>
      <div className="jb-intent-card">
        <div className="jb-intent-head">
          <Sk w={50} h={50} r={15} className="jb-sk-warm" />
          <div className="jb-sk-col" style={{ gap: 8 }}>
            <Sk w={170} h={17} />
            <Sk w={80} h={12} />
          </div>
        </div>
        <SkText widths={['80%', '50%', '40%', '30%']} size={15} gap={14} style={{ padding: '14px 0 6px' }} />
        <div className="jb-hero-row">
          <Sk w={84} h={44} r={22} className="jb-sk-gray" />
          <Sk w={130} h={44} r={22} className="jb-sk-gray" />
        </div>
      </div>
      <div className="jb-sec">
        <Sk w={140} h={20} style={{ margin: '1px 0' }} />
      </div>
      <div className="jb-list">
        <div className="jb-card jb-job">
          <Sk w={46} h={46} r={14} className="jb-sk-t" />
          <span className="jb-job-body">
            <Sk w={120} h={17} style={{ margin: '3px 0' }} />
            <Sk w={160} h={13} style={{ marginTop: 8 }} />
            <Sk w={200} h={13} style={{ marginTop: 8 }} />
          </span>
        </div>
      </div>
    </Skeleton>
  );
}
