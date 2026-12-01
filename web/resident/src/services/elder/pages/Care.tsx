import { ArrowRight, ClipboardList, HeartHandshake, ShieldCheck } from 'lucide-react';
import { type FormEvent, type ReactNode, useCallback, useEffect, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { ApiError } from '../../../api/client';
import { Button, Empty, ErrorState, NavBar, Sk, Skeleton } from '../../../components';
import { when } from '../api';
import {
  askVisit,
  CARE_PATH,
  type CareCheckin,
  type CareHomeData,
  type CarePerson,
  type CareScope,
  getCareAccess,
  getCareHome,
  getCareVisit,
  getGuarded,
  reportCareCheckin,
  setCareScope,
} from '../careApi';
import '../care.css';

const LIVE_MS = 5_000;
const NOTE_MAX = 120;
const scopes: [CareScope, string][] = [
  ['view_checkin', '查看我的报平安记录'],
  ['request_visit', '联系不上我时请物业核实'],
];

function useCareLoad<T>(load: (signal: AbortSignal) => Promise<T>, interval = 0) {
  const [data, setData] = useState<T>();
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);
  const reload = () => setRevision((value) => value + 1);
  // biome-ignore lint/correctness/useExhaustiveDependencies: revision is the explicit reload trigger.
  useEffect(() => {
    let controller: AbortController | undefined;
    let timeout: number | undefined;
    function revalidate() {
      if (controller) return;
      const active = new AbortController();
      controller = active;
      timeout = window.setTimeout(() => {
        active.abort();
        setData(undefined);
        setError('网络连接超时，请稍后重试');
      }, 20_000);
      void load(active.signal)
        .then(
          (result) => {
            if (active.signal.aborted) return;
            setData(result);
            setError('');
          },
          (reason: Error) => {
            if (active.signal.aborted) return;
            setData(undefined);
            setError(reason.message);
          },
        )
        .finally(() => {
          window.clearTimeout(timeout);
          controller = undefined;
        });
    }
    const refreshVisible = () => {
      if (document.visibilityState === 'visible') revalidate();
    };
    revalidate();
    const timer = interval ? window.setInterval(refreshVisible, interval) : undefined;
    document.addEventListener('visibilitychange', refreshVisible);
    return () => {
      controller?.abort();
      window.clearTimeout(timeout);
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', refreshVisible);
    };
  }, [load, interval, revision]);
  return { data, error, reload, setData };
}

function CareFrame({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="r-page eg-page">
      <NavBar title={title} />
      <div className="r-scroll">
        <div className="eg-care">
          <p className="eg-care-demo">家庭守护演练 · 使用虚构资料和模拟通知</p>
          {children}
        </div>
      </div>
    </div>
  );
}

function CareSkeleton() {
  return (
    <Skeleton>
      <div className="eg-care-card eg-care-skeleton">
        <Sk w="52%" h={24} />
        <Sk w="83%" h={17} />
        <Sk w="100%" h={48} />
      </div>
    </Skeleton>
  );
}

function CheckinCard({ checkin }: { checkin: CareCheckin }) {
  return (
    <>
      <strong className={checkin.state === 'reported' ? 'eg-care-ok' : undefined}>{checkin.label}</strong>
      {checkin.confirmed_at || checkin.confirmed_day ? (
        <p>最近确认 {checkin.confirmed_at ? when(checkin.confirmed_at) : checkin.confirmed_day}</p>
      ) : null}
      {checkin.source && <p>记录来源 · {checkin.source}</p>}
      {checkin.state === 'stale' && <p>上次查询 {when(checkin.updated_at)}，可稍后刷新。</p>}
    </>
  );
}

type OwnerData = NonNullable<CareHomeData['me']>;

function OwnerCare({
  owner,
  onUpdate,
}: {
  owner: OwnerData;
  onUpdate: (update: (current: OwnerData) => OwnerData) => void;
}) {
  const [writing, setWriting] = useState(false);
  const [feedback, setFeedback] = useState('');
  const send = async <T,>(
    action: () => Promise<T>,
    update: (current: OwnerData, result: T) => OwnerData,
    success: string,
  ) => {
    setWriting(true);
    setFeedback('');
    try {
      const result = await action();
      onUpdate((current) => update(current, result));
      setFeedback(success);
    } catch (error) {
      setFeedback(error instanceof Error ? error.message : '操作失败，请重试');
    } finally {
      setWriting(false);
    }
  };
  return (
    <>
      <section className="eg-care-card">
        <div className="eg-care-heading">
          <HeartHandshake size={23} />
          <h2>我的报平安</h2>
        </div>
        <CheckinCard checkin={owner.checkin} />
        <Button
          block
          disabled={writing || owner.checkin.state === 'reported'}
          onClick={() =>
            void send(reportCareCheckin, (current, checkin) => ({ ...current, checkin }), '已记录今天报平安')
          }
        >
          {owner.checkin.state === 'reported' ? '今天已报平安' : '我已确认，报平安'}
        </Button>
      </section>
      <section className="eg-care-card">
        <div className="eg-care-heading">
          <ShieldCheck size={22} />
          <h2>允许家属做什么</h2>
        </div>
        {owner.contacts.length === 0 && <p>请联系物业登记并核验家属身份。</p>}
        {owner.contacts.map((person) => (
          <fieldset key={person.id} className="eg-care-grant" disabled={writing}>
            <legend>{person.name}</legend>
            {scopes.map(([scope, label]) => (
              <label key={scope}>
                <span>{label}</span>
                <input
                  type="checkbox"
                  checked={person[scope]}
                  onChange={(event) => {
                    const on = event.target.checked;
                    if (!on && !window.confirm(`撤回「${label}」？`)) return;
                    void send(
                      () => setCareScope(person.id, scope, on),
                      (current, updated) => ({
                        ...current,
                        contacts: current.contacts.map((row) => (row.id === updated.id ? updated : row)),
                      }),
                      on ? '已授权' : '已撤回授权',
                    );
                  }}
                />
              </label>
            ))}
          </fieldset>
        ))}
        <p className="eg-care-feedback" role="status">
          {feedback}
        </p>
      </section>
      <Link className="eg-care-link" to={`${CARE_PATH}/access`}>
        <ClipboardList size={20} /> 我的访问记录 <ArrowRight size={18} />
      </Link>
    </>
  );
}

function RequestVisit({ elderId }: { elderId: number }) {
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const navigate = useNavigate();
  const keyName = `hys-family-care-request-${elderId}`;
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy || !note.trim()) return;
    setBusy(true);
    setError('');
    try {
      const key =
        sessionStorage.getItem(keyName) ??
        Array.from(crypto.getRandomValues(new Uint8Array(16)), (part) => part.toString(16).padStart(2, '0')).join('');
      sessionStorage.setItem(keyName, key);
      const result = await askVisit(elderId, key, note.trim());
      sessionStorage.removeItem(keyName);
      navigate(`${CARE_PATH}/visit/${result.visit.id}`, { state: result.merged ? { merged: true } : undefined });
    } catch (reason) {
      if (reason instanceof ApiError && reason.status === 409) sessionStorage.removeItem(keyName);
      setError(reason instanceof Error ? reason.message : '提交失败，请稍后重试');
    } finally {
      setBusy(false);
    }
  };
  return (
    <form className="eg-care-card" onSubmit={submit}>
      <h2>联系不上，请物业上门核实</h2>
      <p id="eg-care-note-hint">只写联络情况，例如「打了两次电话没接」。请勿填写病历、用药或门锁密码。</p>
      <label htmlFor="eg-care-note">核实说明</label>
      <textarea
        id="eg-care-note"
        aria-describedby="eg-care-note-hint"
        maxLength={NOTE_MAX}
        required
        rows={3}
        value={note}
        onChange={(event) => setNote(event.target.value)}
      />
      {error && (
        <p role="alert" className="eg-care-error">
          {error}
        </p>
      )}
      <Button type="submit" block loading={busy} disabled={!note.trim()}>
        提交演练核实单
      </Button>
    </form>
  );
}

function GuardedCare({ elder }: { elder: CarePerson }) {
  const load = useCallback((signal: AbortSignal) => getGuarded(elder.id, signal), [elder.id]);
  const { data, error, reload } = useCareLoad(load, LIVE_MS);
  if (error) return <ErrorState message={`状态暂未更新。 ${error}`} onRetry={reload} />;
  if (!data) return <CareSkeleton />;
  const current = data.guarded.find((person) => person.id === elder.id);
  if (!current) return <Empty>这份守护授权已失效</Empty>;
  return (
    <>
      {current.view_checkin && data.checkin && (
        <section className="eg-care-card">
          <h2>今日报平安</h2>
          <CheckinCard checkin={data.checkin} />
        </section>
      )}
      {current.request_visit && (
        <>
          <RequestVisit elderId={elder.id} />
          {data.visits.length > 0 && (
            <section className="eg-care-card">
              <h2>我参与的核实</h2>
              {data.visits.map((visit) => (
                <Link className="eg-care-link muted" key={visit.id} to={`${CARE_PATH}/visit/${visit.id}`}>
                  <span>
                    {when(visit.created_at)} · {visit.outcome ?? visit.label}
                  </span>
                  <ArrowRight size={18} />
                </Link>
              ))}
            </section>
          )}
        </>
      )}
    </>
  );
}

export default function CareHome() {
  const { data, error, reload, setData } = useCareLoad(getCareHome, LIVE_MS);
  const updateOwner = (update: (current: OwnerData) => OwnerData) => {
    setData((current) => (current?.me ? { ...current, me: update(current.me) } : current));
    reload();
  };
  const [selected, setSelected] = useState<number>();
  const elder = data?.guarded.find((person) => person.id === selected) ?? data?.guarded[0];
  return (
    <CareFrame title="家庭守护">
      {error ? (
        <ErrorState message={`状态暂未更新。 ${error}`} onRetry={reload} />
      ) : !data ? (
        <CareSkeleton />
      ) : (
        <>
          {data.me && <OwnerCare owner={data.me} onUpdate={updateOwner} />}
          {elder && (
            <>
              <section className="eg-care-card">
                <h2>我守护的家人</h2>
                <div className="eg-care-people">
                  {data.guarded.map((person) => (
                    <Button
                      key={person.id}
                      kind={person.id === elder.id ? 'primary' : 'ghost'}
                      aria-pressed={person.id === elder.id}
                      onClick={() => setSelected(person.id)}
                    >
                      {person.name}
                    </Button>
                  ))}
                </div>
              </section>
              <GuardedCare key={elder.id} elder={elder} />
            </>
          )}
          {!data.me && !elder && <Empty>暂无授权家庭成员。请由老人本人在家庭守护里授权。</Empty>}
        </>
      )}
    </CareFrame>
  );
}

const accessKind: Record<string, string> = {
  checkin_on: '开启报平安查看',
  checkin_off: '撤回报平安查看',
  visit_on: '允许请求上门核实',
  visit_off: '撤回请求上门核实',
  family_checkin: '家属查看报平安状态',
  duty_read: '值班员查看核实工单',
  duty_assigned: '值班员接单',
  duty_processing: '值班员标记到场',
  duty_done: '值班员提交核实回执',
};

export function CareAccessPage() {
  const [before, setBefore] = useState<number | null>(null);
  const load = useCallback((signal: AbortSignal) => getCareAccess(before, signal), [before]);
  const { data, error, reload } = useCareLoad(load);
  return (
    <CareFrame title="我的访问记录">
      {error ? (
        <ErrorState message={error} onRetry={reload} />
      ) : !data ? (
        <CareSkeleton />
      ) : (
        <>
          {data.items.length === 0 ? (
            <Empty>暂无访问记录</Empty>
          ) : (
            <ul className="eg-care-card eg-care-log">
              {data.items.map((item) => (
                <li key={item.id}>
                  <strong>{accessKind[item.kind] ?? '访问记录'}</strong>
                  <span>
                    {item.actor} · {when(item.at)}
                  </span>
                  {item.reference && <span>{item.reference}</span>}
                </li>
              ))}
            </ul>
          )}
          <div className="eg-care-people">
            {before && (
              <Button kind="ghost" onClick={() => setBefore(null)}>
                回到最新
              </Button>
            )}
            {data.next !== null && (
              <Button kind="ghost" onClick={() => setBefore(data.next)}>
                更早记录
              </Button>
            )}
          </div>
        </>
      )}
    </CareFrame>
  );
}

export function CareVisitPage() {
  const { id = '' } = useParams();
  const { state } = useLocation();
  const merged = Boolean((state as { merged?: boolean } | null)?.merged);
  const load = useCallback((signal: AbortSignal) => getCareVisit(id, signal), [id]);
  const { data, error, reload } = useCareLoad(load, LIVE_MS);
  return (
    <CareFrame title="上门核实进度">
      {error ? (
        <ErrorState message={error} onRetry={reload} />
      ) : !data ? (
        <CareSkeleton />
      ) : (
        <section className="eg-care-card">
          <h2>{data.outcome ?? data.label}</h2>
          <p>演练单 {data.no}</p>
          {merged && <p role="status">已并入原核实单，值班员会在同一张工单跟进。</p>}
          {data.waiting && <p role="status">超过演练接单等待时间，仍待值班确认。</p>}
          <ol className="eg-care-log">
            {(
              [
                ['已提交', data.created_at],
                ['已接单', data.accepted_at],
                ['已到场', data.arrived_at],
                ['已回执', data.replied_at],
              ] as const
            ).map(([label, at]) => (
              <li key={label}>
                <strong>{label}</strong>
                <span>{at ? when(at) : '待更新'}</span>
              </li>
            ))}
          </ol>
          <Link className="eg-care-link muted" to={CARE_PATH}>
            返回家庭守护 <ArrowRight size={18} />
          </Link>
        </section>
      )}
    </CareFrame>
  );
}
