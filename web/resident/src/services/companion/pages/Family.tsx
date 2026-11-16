import { Check, Mic, Send, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Button, Emoji, Empty, ErrorState, NavBar, Sk, Skeleton, SkText, useLoad, useToast } from '../../../components';
import { getHome, getReport, getSent, leaveMessage, MOOD_TONE, type Mood, timeText } from '../api';
import { type Clip, canRecord, useRecorder } from '../voice';

const ORDER: Mood[] = ['happy', 'calm', 'low', 'lonely'];
const WEEK = '日一二三四五六';

/** 家属看看：老人最近 7 天的情绪（看不到聊天内容）、给老人留文字或语音、我留过的话听没听。 */
export default function Family() {
  const [params, setParams] = useSearchParams();
  const [home, reloadHome, homeErr] = useLoad(getHome);
  const elders = home?.elders ?? [];
  const chosen = Number(params.get('e')) || elders[0]?.id || 0;
  const elder = elders.find((e) => e.id === chosen);

  if (homeErr)
    return (
      <div className="r-page cp-page">
        <NavBar title="家属看看" />
        <ErrorState message={homeErr} onRetry={reloadHome} />
      </div>
    );
  return (
    <div className="r-page cp-page">
      <NavBar title={elder ? `看看${elder.name}` : '家属看看'} />
      <div className="r-scroll">
        {!home ? (
          <FamilySkeleton />
        ) : !elder ? (
          <Empty>
            没有能照看的老人
            <br />
            <small>同户的家人，或者老人档案里登记、签了授权书的家属，才能在这里看</small>
          </Empty>
        ) : (
          <>
            {elders.length > 1 && (
              <div className="cp-chips">
                {elders.map((e) => (
                  <button
                    key={e.id}
                    type="button"
                    className={e.id === elder.id ? 'on' : ''}
                    onClick={() => setParams({ e: String(e.id) }, { replace: true })}
                  >
                    {e.name}
                  </button>
                ))}
              </div>
            )}
            <ReportCard elderId={elder.id} />
            <Leave elderId={elder.id} name={elder.name} max={home.voice_seconds_max} />
          </>
        )}
      </div>
    </div>
  );
}

function ReportCard({ elderId }: { elderId: number }) {
  const [r, reload, error] = useLoad(() => getReport(elderId), [elderId]);
  if (error) return <ErrorState message={error} onRetry={reload} />;
  if (!r) return <ReportSkeleton />;
  const top = Math.max(1, ...r.days.map((d) => d.talks));
  return (
    <section className="cp-card">
      <div className="cp-card-h">
        <h3>最近 7 天的情绪</h3>
        <span>聊了 {r.talks} 句</span>
      </div>
      {r.alerts > 0 && (
        <p className="cp-alert">
          <Emoji e="🔔" size={17} /> 这周提醒过您 {r.alerts} 次：连着几次聊天情绪低落或孤独，多打打电话、回家看看。
        </p>
      )}
      {r.talks === 0 ? (
        <p className="cp-muted">这周还没和陪伴聊过天，可以提醒老人点「陪我聊天」试试。</p>
      ) : (
        <>
          <div className="cp-bars">
            {r.days.map((d) => (
              <div key={d.day} className="cp-bar">
                <div className="cp-bar-col" style={{ height: `${(d.talks / top) * 100}%` }}>
                  {ORDER.map((m) =>
                    d.moods[m] ? <i key={m} style={{ flex: d.moods[m], background: MOOD_TONE[m] }} /> : null,
                  )}
                </div>
                <small>{WEEK[new Date(`${d.day}T00:00:00`).getDay()]}</small>
              </div>
            ))}
          </div>
          <div className="cp-legend">
            {ORDER.map((m) => (
              <span key={m}>
                <i style={{ background: MOOD_TONE[m] }} />
                {r.moods[m]} {r.total[m]}
              </span>
            ))}
          </div>
        </>
      )}
      <p className="cp-muted">只统计情绪，聊天内容只有老人自己看得到。</p>
    </section>
  );
}

function Leave({ elderId, name, max }: { elderId: number; name: string; max: number }) {
  const toast = useToast();
  const [text, setText] = useState('');
  const [clip, setClip] = useState<Clip | null>(null);
  const [sending, setSending] = useState(false);
  const [sent, reload, error] = useLoad(() => getSent(elderId), [elderId]);
  const onErr = useCallback((m: string) => toast(m, 'err'), [toast]);
  const rec = useRecorder(max, setClip, onErr);
  const clipUrl = useMemo(() => (clip ? URL.createObjectURL(clip.blob) : ''), [clip]);
  useEffect(() => () => (clipUrl ? URL.revokeObjectURL(clipUrl) : undefined), [clipUrl]);

  const send = async () => {
    setSending(true);
    try {
      await leaveMessage(elderId, text.trim(), clip ?? undefined);
      setText('');
      setClip(null);
      toast(`留好了，${name}打开就能听到`);
      reload();
    } catch (e) {
      toast((e as Error).message, 'err');
    } finally {
      setSending(false);
    }
  };

  return (
    <section className="cp-card">
      <div className="cp-card-h">
        <h3>给{name}留句话</h3>
      </div>
      <textarea
        className="cp-input"
        rows={3}
        maxLength={200}
        value={text}
        placeholder="写几句话，老人那边会大字显示，还能念出来"
        onChange={(e) => setText(e.target.value)}
      />
      {clip ? (
        <div className="cp-clip">
          <Emoji e="🎤" size={19} /> 语音 {Math.round(clip.seconds)} 秒
          <audio src={clipUrl} controls>
            <track kind="captions" />
          </audio>
          <button type="button" onClick={() => setClip(null)} aria-label="删掉这段语音">
            <Trash2 size={18} />
          </button>
        </div>
      ) : (
        canRecord() && (
          <button
            type="button"
            className={`cp-hold small${rec.recording ? ' on' : ''}`}
            onPointerDown={(e) => {
              e.preventDefault();
              void rec.start();
            }}
            onPointerUp={rec.stop}
            onPointerLeave={rec.stop}
            onPointerCancel={rec.stop}
            onContextMenu={(e) => e.preventDefault()}
          >
            <Mic size={20} />
            {rec.recording ? `松开结束 · ${rec.elapsed} 秒` : '按住 录一段语音'}
          </button>
        )
      )}
      <Button block loading={sending} disabled={!text.trim() && !clip} onClick={() => void send()}>
        <Send size={18} /> 发给{name}
      </Button>
      <h4 className="cp-h4">我留过的话</h4>
      {error ? (
        <ErrorState message={error} onRetry={reload} />
      ) : !sent ? (
        <SentSkeleton />
      ) : sent.length === 0 ? (
        <p className="cp-muted">还没留过</p>
      ) : (
        <ul className="cp-sent">
          {sent.map((m) => (
            <li key={m.id}>
              <span>{m.text || `语音 ${m.seconds} 秒`}</span>
              <small>
                {timeText(m.created_at)} ·{' '}
                {m.played ? (
                  <b className="ok">
                    <Check size={12} /> 听过了
                  </b>
                ) : (
                  '还没听'
                )}
              </small>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

const BAR_H = ['46%', '72%', '30%', '88%', '58%', '40%', '66%'];

/** 情绪周报卡里的内容（标题行、7 根柱子 + 星期、图例 4 项、说明一行）；整页骨架和单独等周报时各用一份外框 */
function ReportBody() {
  return (
    <>
      <div className="cp-card-h">
        <Sk w={128} h={18} />
        <Sk w={64} h={14} />
      </div>
      <div className="cp-bars">
        {BAR_H.map((h, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: 固定的占位块
          <div key={i} className="cp-bar">
            <Sk w="100%" h={h} r={6} style={{ maxWidth: 28 }} />
            <Sk w={12} h={12} r={3} />
          </div>
        ))}
      </div>
      <div className="cp-legend">
        {[0, 1, 2, 3].map((i) => (
          <Sk key={i} w={52} h={14} />
        ))}
      </div>
      <SkText widths={['74%']} size={14} style={{ marginTop: 'var(--sp-2)' }} />
    </>
  );
}

/** 换老人后单独等情绪周报：一张周报卡 */
function ReportSkeleton() {
  return (
    <Skeleton className="cp-card">
      <ReportBody />
    </Skeleton>
  );
}

/** 「我留过的话」两条：一行话 + 时间·听没听 */
function SentRows() {
  return (
    <div className="cp-sent">
      {['72%', '48%'].map((w) => (
        <div key={w} className="cp-sk-sent">
          <Sk w={w} h={16} />
          <Sk w={120} h={13} />
        </div>
      ))}
    </div>
  );
}

function SentSkeleton() {
  return (
    <Skeleton>
      <SentRows />
    </Skeleton>
  );
}

/** 家属看看整页骨架：情绪周报卡 + 留言卡（输入框、录语音按钮、发送按钮、我留过的话两条） */
function FamilySkeleton() {
  return (
    <Skeleton>
      <section className="cp-card">
        <ReportBody />
      </section>
      <section className="cp-card">
        <div className="cp-card-h">
          <Sk w={120} h={18} />
        </div>
        <Sk w="100%" h={98} r={12} style={{ marginTop: 'var(--sp-2)' }} />
        <Sk w="100%" h={52} r={32} style={{ margin: 'var(--sp-3) 0' }} />
        <Sk w="100%" h={48} r={12} />
        <h4 className="cp-h4">
          <Sk w={80} h={16} />
        </h4>
        <SentRows />
      </section>
    </Skeleton>
  );
}
