import { Check, ThumbsUp } from 'lucide-react';
import { useState } from 'react';
import { useParams } from 'react-router-dom';
import { Emoji, ErrorState, NavBar, Sk, Skeleton, SkText, useLoad, useToast } from '../../../components';
import { type ReportDetail as Detail, getReport, setMetoo } from '../api';
import { CATEGORY_LOOK, lookOf, STATUS_TONE, STEPS, whenText } from '../parts';

/** 一条报事：分类、一句话、照片、在哪；进度条（待受理 → 已受理 → 处理中 → 已办结）；每一步的处理说明和办结照片。 */
export default function ReportDetail() {
  const { id = '' } = useParams();
  const [r, reload, error] = useLoad(() => getReport(id), [id]);
  return (
    <div className="r-page gv-page">
      <NavBar title="报事详情" />
      <div className="r-scroll gv-scroll">
        {error ? <ErrorState message={error} onRetry={reload} /> : !r ? <DetailSkeleton /> : <Body r={r} />}
      </div>
    </div>
  );
}

function Body({ r }: { r: Detail }) {
  const toast = useToast();
  const [me, setMe] = useState({ on: r.metoo, n: r.metoo_count });
  const [busy, setBusy] = useState(false);
  const look = lookOf(CATEGORY_LOOK, r.category);
  const reached = new Set(r.events.map((e) => e.status));
  const at = STEPS.indexOf(r.status);
  const toggle = () => {
    setBusy(true);
    setMetoo(r.id, !me.on)
      .then((x) => setMe({ on: x.metoo, n: x.metoo_count }))
      .catch((e: Error) => toast(e.message, 'err'))
      .finally(() => setBusy(false));
  };
  return (
    <>
      <div className="gv-card">
        <div className="gv-dt-head">
          <Emoji e={look.emoji} size={26} tile={50} color={look.color} />
          <span>
            <small>
              {r.category_name}
              {r.category_by === 'ai' && ' · AI 判断'}
            </small>
            <b>{r.where}</b>
          </span>
          <em className={`gv-tag ${STATUS_TONE[r.status]}`}>{r.status_name}</em>
        </div>
        <p className="gv-dt-text">{r.text}</p>
        {r.photos.length > 0 && (
          <div className="gv-photos">
            {r.photos.map((p) => (
              <a key={p.id} href={p.url} target="_blank" rel="noreferrer">
                <img src={p.thumb} alt="报事照片" />
              </a>
            ))}
          </div>
        )}
        <div className="gv-dt-meta">
          <span>{r.mine ? '我报的' : r.who}</span>
          <span>{whenText(r.created_at)}</span>
          {r.mine && <span>{r.public ? '公开' : '不公开'}</span>}
        </div>
        {!r.mine && r.status !== 'done' && (
          <button type="button" className={`gv-metoo big${me.on ? ' on' : ''}`} disabled={busy} onClick={toggle}>
            <ThumbsUp size={16} />
            {me.on ? '我也遇到了（再点取消）' : '我也遇到了'}
            {me.n > 0 && <small>{me.n} 人</small>}
          </button>
        )}
        {r.mine && me.n > 0 && <p className="gv-dt-fans">👥 {me.n} 位邻居也遇到了这个问题</p>}
      </div>

      <div className="gv-card">
        <div className="gv-steps">
          {STEPS.map((s, i) => {
            const done = i <= at && (reached.has(s) || i < at);
            const skipped = !reached.has(s) && i < at;
            return (
              <div key={s} className={`gv-step${done ? ' on' : ''}${i === at ? ' now' : ''}${skipped ? ' skip' : ''}`}>
                <i>{done ? <Check size={12} strokeWidth={3} /> : i + 1}</i>
                <span>{['待受理', '已受理', '处理中', '已办结'][i]}</span>
              </div>
            );
          })}
        </div>
        <ol className="gv-timeline">
          {[...r.events].reverse().map((e) => (
            <li key={e.id} className={e.status === 'done' ? 'done' : ''}>
              <b>
                {e.status_name}
                <small>
                  {e.by} · {whenText(e.at)}
                </small>
              </b>
              {e.note ? <p>{e.note}</p> : e.status === 'submitted' && <p>报上来了，等社区工作人员受理</p>}
              {e.photos.length > 0 && (
                <div className="gv-photos">
                  {e.photos.map((p) => (
                    <a key={p.id} href={p.url} target="_blank" rel="noreferrer">
                      <img src={p.thumb} alt="办结照片" />
                    </a>
                  ))}
                </div>
              )}
            </li>
          ))}
        </ol>
      </div>
      {r.mine && r.status !== 'done' && <p className="gv-note">有进展会发到「消息」里，您不用一直盯着。</p>}
    </>
  );
}

/** 详情骨架：头部方块和两行字、一句话三行、进度四格、两条记录 */
function DetailSkeleton() {
  return (
    <Skeleton>
      <div className="gv-card">
        <div className="gv-dt-head">
          <Sk w={50} h={50} r={15} />
          <span>
            <SkText widths={[70, 130]} size={14} gap={8} />
          </span>
          <Sk w={52} h={22} r={11} />
        </div>
        <SkText widths={['96%', '88%', '40%']} size={17} gap={10} style={{ marginTop: 14 }} />
        <Sk w={180} h={12} style={{ marginTop: 14 }} />
      </div>
      <div className="gv-card">
        <div className="gv-steps">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="gv-step">
              <Sk w={22} h={22} r={11} />
              <Sk w={40} h={11} />
            </div>
          ))}
        </div>
        <SkText widths={['50%', '86%', '40%', '70%']} size={14} gap={12} style={{ marginTop: 16 }} />
      </div>
    </Skeleton>
  );
}
