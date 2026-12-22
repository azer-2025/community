import { ChevronRight } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { ApplePromptComposer, Emoji, ErrorState, NavBar, Pill, Sk, Skeleton, SkText, useLoad, useToast } from '../../../components';
import { type Answer, askPolicy, getMeta, getQuestions, type PolicyCard } from '../api';
import { agoText } from '../parts';

/**
 * 政策问答：一句话问政策，AI 结合惠民政策库回答，下面列相关政策卡片（点进 /s/policy/p/<编号>）。
 * AI 不可用或没答上来时如实说，照样列出按关键字找到的政策。
 */
export default function Policy() {
  const toast = useToast();
  const [meta] = useLoad(getMeta);
  const [history, reload, error] = useLoad(getQuestions);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [answer, setAnswer] = useState<Answer>();

  const send = (q: string) => {
    if (!q.trim()) return;
    setText(q);
    setBusy(true);
    askPolicy(q)
      .then((a) => {
        setAnswer(a);
        setText('');
        reload();
      })
      .catch((e: Error) => toast(e.message, 'err'))
      .finally(() => setBusy(false));
  };

  return (
    <div className="r-page gv-page">
      <NavBar title="政策问答" />
      <div className="r-scroll gv-scroll">
        <section className="gv-ask">
          <div className="gv-ask-h">
            <Emoji e="💬" size={24} tile={44} color="#a2653a" />
            <span>
              <b>有政策不懂，问一句</b>
              <small>从社区政策库里找，说清楚给谁、给多少、怎么办</small>
            </span>
          </div>
          <ApplePromptComposer
            value={text}
            onChange={setText}
            onSubmit={() => send(text)}
            rows={2}
            maxLength={meta?.limits.question ?? 200}
            loading={busy}
            disabled={busy}
            placeholder="如：我家老人 70 岁能领什么补贴？"
            ariaLabel="输入政策问题"
            submitLabel="问一问"
          />
          <div className="gv-chips gv-quick">
            {(meta?.quick_questions ?? []).map((q) => (
              <button key={q} type="button" disabled={busy} onClick={() => send(q)}>
                {q}
              </button>
            ))}
          </div>
        </section>

        {busy && <AnswerSkeleton />}
        {!busy && answer && <AnswerCard a={answer} />}

        <div className="gv-sec-h">
          <h2>问过的</h2>
        </div>
        {error ? (
          <ErrorState message={error} onRetry={reload} />
        ) : !history ? (
          <AnswerSkeleton />
        ) : history.filter((h) => h.id !== answer?.id).length === 0 ? (
          <p className="gv-empty">还没问过</p>
        ) : (
          history.filter((h) => h.id !== answer?.id).map((h) => <AnswerCard key={h.id} a={h} compact />)
        )}
      </div>
    </div>
  );
}

function AnswerCard({ a, compact }: { a: Answer; compact?: boolean }) {
  const [open, setOpen] = useState(!compact);
  return (
    <div className="gv-card gv-answer">
      <button type="button" className="gv-q" onClick={() => setOpen(!open)} aria-expanded={open}>
        <span>{a.question}</span>
        {compact && <small>{agoText(a.created_at)}</small>}
      </button>
      <div className={`ap-acc${open ? ' is-open' : ''}`} inert={!open}>
        <div className="ap-acc-in">
          {a.ai ? (
            <p className="gv-a">{a.answer}</p>
          ) : (
            <div className="gv-down">
              <Emoji e="🙇" size={18} />
              <span>
                {a.ai_error && <b>{a.ai_error}。</b>}
                {a.notice}
              </span>
            </div>
          )}
          {a.policies.length > 0 ? (
            <div className="gv-policies">
              {a.policies.map((p) => (
                <PolicyLink key={p.code} p={p} />
              ))}
            </div>
          ) : (
            <p className="gv-note gv-note-in">政策库里没找到相关的，可以去社区服务站问，或打 12345。</p>
          )}
          {a.ai && (
            <div className="gv-meta">
              <Pill tone="blue">AI 生成</Pill>
              <span>{a.disclaimer}</span>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function PolicyLink({ p }: { p: PolicyCard }) {
  return (
    <Link to={p.link} className="gv-pc">
      <span className="gv-pc-tx">
        <b>{p.name}</b>
        <small>{p.summary}</small>
        <span className="gv-pc-tags">
          <em>{p.topic}</em>
          <em>{p.region}</em>
          {p.payout && <em>{p.payout}</em>}
        </span>
      </span>
      <ChevronRight className="gv-chev" size={18} />
    </Link>
  );
}

/** 问答卡骨架：问题一行、回答几行、两张政策卡 */
function AnswerSkeleton() {
  return (
    <Skeleton className="gv-card gv-answer">
      <Sk w="70%" h={16} r={5} />
      <SkText widths={['96%', '92%', '98%', '50%']} size={16} gap={11} style={{ marginTop: 14 }} />
      <div className="gv-policies">
        {[0, 1].map((i) => (
          <div key={i} className="gv-pc">
            <span className="gv-pc-tx">
              <SkText widths={['60%', '90%']} size={13} gap={8} />
            </span>
          </div>
        ))}
      </div>
    </Skeleton>
  );
}
