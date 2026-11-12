import { useState } from 'react';
import { api } from '../../api/client';
import { type FamilyView, type Referral, SUMMARY_FIELDS, type Summary } from '../../api/health';
import { Badge, Empty, Loading, PageHead, useLoad, useToast } from '../../components';
import { fmtTime } from '../../format';
import './health-family.css';

/**
 * 签约居民（A5-40、A5-43，D-102、D-122）：签约家庭医生看签约居民授权的问诊摘要（只有摘要，没有对话），
 * 回复居民在 AI 拿不准时发来的「请家庭医生看看」。没关联家庭医生的账号打开是一句说明。
 */
export default function HealthFamily() {
  const [data, reload, error] = useLoad(() => api<FamilyView>('/api/health/desk/family'));

  if (error) {
    return (
      <div className="page">
        <PageHead title="签约居民" />
        <div className="card">
          <Empty>{error}</Empty>
        </div>
      </div>
    );
  }
  if (!data) return <Loading />;
  const open = data.referrals.filter((r) => r.status === 'open').length;
  return (
    <div className="page">
      <PageHead
        title="签约居民"
        sub={`${data.doctor.name}医生 · ${data.doctor.dept}。只显示居民自己打开了授权的问诊摘要，看不到完整对话；摘要是 AI 按居民自述整理的，仅供参考`}
      />
      <div className="hf-grid">
        <div className="card">
          <div className="card-head">
            <h2>请您看看 {open > 0 && <Badge tone="orange">{open} 条待回复</Badge>}</h2>
          </div>
          {data.referrals.length === 0 ? (
            <Empty>还没有居民请您看</Empty>
          ) : (
            <div className="hf-list">
              {data.referrals.map((r) => (
                <ReferralItem key={r.id} r={r} onDone={reload} />
              ))}
            </div>
          )}
          <div className="card-head">
            <h2>授权的问诊摘要</h2>
          </div>
          {data.summaries.length === 0 ? (
            <Empty>签约居民还没有授权您看问诊摘要</Empty>
          ) : (
            <div className="hf-list">
              {data.summaries.map((s) => (
                <div key={s.chat_id} className="hf-item">
                  <div className="hf-item-head">
                    <strong>
                      {s.resident.name} · {s.title}
                    </strong>
                    <span className="muted small">{fmtTime(s.created_at)}</span>
                  </div>
                  {s.triage && (
                    <p className="small hf-triage">
                      <Badge tone={s.triage.level === 'home' ? 'green' : s.triage.level === 'clinic' ? 'blue' : 'red'}>
                        {s.triage.level_name}
                      </Badge>{' '}
                      {s.triage.dept && `${s.triage.dept} · `}
                      {s.triage.reason}
                    </p>
                  )}
                  <SummaryList summary={s.summary} />
                  <span className="hf-ai">AI 生成</span>
                </div>
              ))}
            </div>
          )}
        </div>
        <div className="card">
          <div className="card-head">
            <h2>签约居民 {data.residents.length}</h2>
          </div>
          {data.residents.length === 0 ? (
            <Empty>还没有签约居民</Empty>
          ) : (
            <ul className="hf-people">
              {data.residents.map((r) => (
                <li key={r.id}>
                  <span>{r.name}</span>
                  <span className="muted small">{r.house}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}

function SummaryList({ summary }: { summary: Summary | null }) {
  if (!summary) return <p className="muted small">没有附摘要</p>;
  return (
    <dl className="hf-dl">
      {Object.entries(SUMMARY_FIELDS).map(([k, name]) => (
        <div key={k}>
          <dt>{name}</dt>
          <dd className={summary[k] === '未提到' ? 'muted' : ''}>{summary[k] ?? '未提到'}</dd>
        </div>
      ))}
    </dl>
  );
}

function ReferralItem({ r, onDone }: { r: Referral; onDone: () => void }) {
  const toast = useToast();
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const send = async () => {
    setBusy(true);
    try {
      await api(`/api/health/desk/referrals/${r.id}/reply`, { method: 'POST', body: JSON.stringify({ text }) });
      toast(`已回复${r.resident?.name ?? ''}，居民手机上会收到`);
      onDone();
    } catch (e) {
      toast((e as Error).message, 'err');
      setBusy(false);
    }
  };
  return (
    <div className="hf-item">
      <div className="hf-item-head">
        <strong>
          {r.resident?.name} <span className="muted small">{r.resident?.house}</span>
        </strong>
        <Badge tone={r.status === 'open' ? 'orange' : 'green'} dot>
          {r.status_name}
        </Badge>
      </div>
      <p>{r.question}</p>
      <p className="muted small">{fmtTime(r.created_at)}</p>
      {r.summary && <SummaryList summary={r.summary} />}
      {r.status === 'replied' ? (
        <div className="hf-replied">您的回复：{r.reply}</div>
      ) : (
        <div className="hf-reply">
          <textarea
            className="input"
            rows={3}
            maxLength={500}
            value={text}
            placeholder="写给居民的话，比如来中心面诊的时间、在家要注意什么"
            onChange={(e) => setText(e.target.value)}
          />
          <div>
            <button type="button" className="btn primary sm" disabled={!text.trim() || busy} onClick={send}>
              回复居民
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
