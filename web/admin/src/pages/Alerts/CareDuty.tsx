import { ClipboardList } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  type CareOutcome,
  type CareState,
  type DutyDetail,
  type DutyVisit,
  getDutyDetail,
  getDutyVisits,
  setDutyState,
} from '../../api/familyCare';
import { Badge, Card, Empty, Field, Loading, PageHead } from '../../components';
import './careDuty.css';

const POLL_MS = 5_000;
const outcomes: Record<CareOutcome, string> = {
  safe: '已确认平安',
  no_answer: '无人应答／暂未核实',
  referred: '发现异常，已转应急',
};

function time(value: string | null) {
  return value ? new Date(value).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false }) : '待更新';
}

function ResultForm({ visit, refresh }: { visit: DutyDetail; refresh: () => Promise<void> }) {
  const [outcome, setOutcome] = useState<CareOutcome | ''>('');
  const [handoff, setHandoff] = useState('');
  const [localTime, setLocalTime] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const send = async (state: Exclude<CareState, 'pending'>, result?: CareOutcome, destination?: string) => {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const reportedAt = localTime ? `${localTime.length === 16 ? `${localTime}:00` : localTime}+08:00` : undefined;
      await setDutyState(visit.id, state, result, destination, reportedAt);
      setLocalTime('');
      await refresh();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '状态未同步，请检查连接后重试');
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      {visit.state !== 'done' && (
        <Field label="补录实际发生时间（选填，北京时间）">
          <input
            type="datetime-local"
            step={1}
            value={localTime}
            onChange={(event) => setLocalTime(event.target.value)}
          />
        </Field>
      )}
      {visit.state === 'pending' && (
        <button className="btn primary" type="button" disabled={busy} onClick={() => void send('assigned')}>
          接单
        </button>
      )}
      {visit.state === 'assigned' && (
        <button className="btn primary" type="button" disabled={busy} onClick={() => void send('processing')}>
          标记已到场
        </button>
      )}
      {visit.state === 'processing' && (
        <form
          className="care-duty-result"
          onSubmit={(event) => {
            event.preventDefault();
            if (outcome) void send('done', outcome, outcome === 'referred' ? handoff.trim() : undefined);
          }}
        >
          <Field label="核实结果" required>
            <select value={outcome} onChange={(event) => setOutcome(event.target.value as CareOutcome | '')}>
              <option value="">请选择核实结果</option>
              {Object.entries(outcomes).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </Field>
          {outcome === 'no_answer' && <p>保持「暂未核实」，回执按实际情况记录。</p>}
          {outcome === 'referred' && (
            <>
              <p>演练中模拟现场应急交接，填写交接去向。</p>
              <Field label="应急交接去向" required>
                <input value={handoff} maxLength={120} onChange={(event) => setHandoff(event.target.value)} />
              </Field>
            </>
          )}
          <button
            className="btn primary"
            type="submit"
            disabled={busy || !outcome || (outcome === 'referred' && !handoff.trim())}
          >
            提交回执
          </button>
        </form>
      )}
      {error && (
        <p role="alert" className="care-duty-error">
          {error}
        </p>
      )}
    </>
  );
}

function Details({ visit, refresh }: { visit: DutyDetail; refresh: () => Promise<void> }) {
  return (
    <Card>
      <div className="care-duty-detail">
        <Badge tone={visit.state === 'done' ? 'green' : 'blue'}>{visit.label}</Badge>
        <h2>{visit.elder}</h2>
        <dl>
          <dt>核实房号</dt>
          <dd>{visit.house}</dd>
          <dt>回拨联络号</dt>
          <dd>{visit.callback || '当前无可回拨的授权联络人'}</dd>
          <dt>核实说明</dt>
          <dd>{visit.explanations.join('／') || '无补充说明'}</dd>
          <dt>提交时间</dt>
          <dd>{time(visit.created_at)}</dd>
          <dt>接单时间</dt>
          <dd>{time(visit.accepted_at)}</dd>
          <dt>到场时间</dt>
          <dd>{time(visit.arrived_at)}</dd>
          <dt>回执时间</dt>
          <dd>{time(visit.replied_at)}</dd>
          {visit.outcome && (
            <>
              <dt>核实回执</dt>
              <dd>{visit.outcome}</dd>
            </>
          )}
          {visit.handoff && (
            <>
              <dt>应急交接</dt>
              <dd>{visit.handoff}</dd>
            </>
          )}
        </dl>
        <ResultForm key={visit.id} visit={visit} refresh={refresh} />
      </div>
    </Card>
  );
}

export default function CareDuty() {
  const [queue, setQueue] = useState<DutyVisit[]>();
  const [selected, setSelected] = useState<number>();
  const [visit, setVisit] = useState<DutyDetail>();
  const [queueError, setQueueError] = useState('');
  const [detailError, setDetailError] = useState('');
  const detailSequence = useRef(0);

  const reloadQueue = useCallback(async () => {
    try {
      setQueue(await getDutyVisits());
      setQueueError('');
    } catch (error) {
      setQueueError(error instanceof Error ? error.message : '无法同步待办');
    }
  }, []);
  const reloadDetail = async (id: number) => {
    const sequence = ++detailSequence.current;
    setVisit(undefined);
    setDetailError('');
    setSelected(id);
    try {
      const detail = await getDutyDetail(id);
      if (sequence === detailSequence.current) setVisit(detail);
    } catch (error) {
      if (sequence === detailSequence.current) {
        setDetailError(error instanceof Error ? error.message : '无法打开工单');
      }
    }
  };
  useEffect(() => {
    void reloadQueue();
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') void reloadQueue();
    }, POLL_MS);
    return () => window.clearInterval(timer);
  }, [reloadQueue]);

  return (
    <>
      <PageHead title="家庭守护演练值班" sub="上门核实 · 演练账号与虚构资料" />
      {queueError && (
        <p className="care-duty-error" role="alert">
          待办暂未同步。{queueError}
        </p>
      )}
      <div className="care-duty-columns">
        <Card>
          <div className="care-duty-list">
            <h2>
              <ClipboardList size={20} /> 演练核实待办
            </h2>
            <button className="btn" type="button" onClick={() => void reloadQueue()}>
              刷新待办
            </button>
            {!queue ? (
              <Loading />
            ) : queue.length === 0 ? (
              <Empty>暂无上门核实演练</Empty>
            ) : (
              <ul>
                {queue.map((item) => (
                  <li key={item.id}>
                    <button
                      className="btn care-duty-row"
                      type="button"
                      aria-pressed={item.id === selected}
                      onClick={() => void reloadDetail(item.id)}
                    >
                      <span>
                        {item.no}
                        <small>{time(item.created_at)}</small>
                      </span>
                      <Badge tone={item.waiting ? 'orange' : item.state === 'done' ? 'green' : 'blue'}>
                        {item.waiting ? '待值班确认' : item.label}
                      </Badge>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </Card>
        {detailError ? (
          <Card>
            <p className="care-duty-error" role="alert">
              {detailError}
            </p>
          </Card>
        ) : visit && visit.id === selected ? (
          <Details
            visit={visit}
            refresh={async () => {
              await reloadDetail(visit.id);
              await reloadQueue();
            }}
          />
        ) : (
          <Card>
            <Empty>{selected ? '正在读取核实单' : '选择一张核实单查看详情'}</Empty>
          </Card>
        )}
      </div>
    </>
  );
}
