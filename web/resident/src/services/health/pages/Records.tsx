import { Trash2 } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Button,
  Emoji,
  Empty,
  ErrorState,
  IosSwitch,
  NavBar,
  Sk,
  Skeleton,
  SkText,
  useLoad,
  useToast,
} from '../../../components';
import {
  agree,
  BASE,
  type Chat,
  type Doctor,
  deleteChat,
  getChat,
  getChats,
  getConsent,
  getFamilyDoctor,
  getMeta,
  getReferrals,
  LEVEL_TONE,
  makeSummary,
  revoke,
  share,
} from '../api';
import { SummaryView, stagger } from './parts';

function daysLeft(expires: string) {
  const [y, m, d] = expires.split('-').map(Number);
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  return Math.max(0, Math.round((new Date(y, m - 1, d).getTime() - today.getTime()) / 86400000));
}

/** 记录还没回来：保存开关卡（锁图标、开没开、两行说明、按钮）、家庭医生卡（图标、签约医生、三行说明）、「保存的问诊」两张记录卡（标题、日期、摘要/给医生看/删除） */
function RecordsSkeleton() {
  return (
    <Skeleton className="r-scroll hl-scroll">
      <section className="r-card hl-consent">
        <Sk w={40} h={40} r={12} />
        <div>
          <Sk w={150} h={17} r={6} style={{ margin: '3px 0 10px' }} />
          <SkText widths={['94%', '56%']} size={15} gap={9} />
        </div>
        <Sk w="100%" h={50} r={12} />
      </section>
      <section className="r-card hl-family">
        <Emoji e="👨‍⚕️" size={21} tile={40} color="var(--brand)" />
        <div style={{ flex: 1 }}>
          <Sk w={150} h={17} r={6} style={{ margin: '3px 0 10px' }} />
          <SkText widths={['96%', '90%', '20%']} size={13} gap={8} />
        </div>
      </section>
      <h3 className="hl-h3">保存的问诊</h3>
      {[54, 72].map((w) => (
        <div key={w} className="r-card hl-rec">
          <Sk w={w} h={17} r={6} style={{ margin: '3px 0' }} />
          <Sk w={120} h={12} r={4} style={{ margin: '4px 0 2px' }} />
          <div className="hl-rec-ops">
            <Sk w={60} h={15} r={5} />
            <Sk w={128} h={26} r={13} style={{ marginLeft: 'auto' }} />
            <Sk w={36} h={36} r="50%" />
          </div>
        </div>
      ))}
    </Skeleton>
  );
}

/** 问诊记录与设置：健康信息同意（可撤回，A4-45）、保存的对话（30 天删，A4-46）、授权家庭医生看摘要（A5-40）、家庭医生的回复 */
export default function Records() {
  const toast = useToast();
  const [data, reload, error] = useLoad(() =>
    Promise.all([getMeta(), getConsent(), getChats(), getFamilyDoctor(), getReferrals()]),
  );
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);
  if (error) return <ErrorState message={error} onRetry={reload} />;
  if (!data) {
    return (
      <div className="r-page hl-page">
        <NavBar title="问诊记录与设置" />
        <RecordsSkeleton />
      </div>
    );
  }
  const [meta, consent, chats, family, referrals] = data;
  const run = async (fn: () => Promise<unknown>, done: string) => {
    setBusy(true);
    try {
      await fn();
      toast(done);
      setConfirming(false);
      reload();
    } catch (e) {
      toast((e as Error).message, 'err');
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="r-page hl-page">
      <NavBar title="问诊记录与设置" />
      <div className="r-scroll hl-scroll">
        <section className={`r-card hl-consent hl-in ${consent.agreed ? 'on' : ''}`} style={stagger(0)}>
          <Emoji
            e={consent.agreed ? '🔒' : '🔓'}
            size={21}
            tile={40}
            color={consent.agreed ? 'var(--hl-ok)' : undefined}
          />
          <div>
            <b>{consent.agreed ? '已开启保存问诊记录' : '没有开启保存'}</b>
            <p>
              {consent.agreed
                ? `对话保存 ${meta.retention_days} 天后自动删除。撤回后已保存的对话和摘要会一起删掉。`
                : '现在问诊离开页面对话就没了。开启后：'}
            </p>
            {!consent.agreed && (
              <ol>
                {consent.items.map((it) => (
                  <li key={it}>{it}</li>
                ))}
              </ol>
            )}
          </div>
          {consent.agreed ? (
            confirming ? (
              <div className="hl-two">
                <Button kind="ghost" onClick={() => setConfirming(false)}>
                  先不撤回
                </Button>
                <Button kind="danger" loading={busy} onClick={() => run(revoke, '已撤回，保存的记录都删了')}>
                  撤回并删除
                </Button>
              </div>
            ) : (
              <Button kind="ghost" block onClick={() => setConfirming(true)}>
                撤回同意
              </Button>
            )
          ) : (
            <Button block loading={busy} onClick={() => run(agree, '已开启，之后的问诊会保存')}>
              同意，开启保存
            </Button>
          )}
        </section>

        <section className="r-card hl-family hl-in" style={stagger(1)}>
          <Emoji e="👨‍⚕️" size={21} tile={40} color="var(--brand)" />
          <div>
            <b>{family.doctor ? `签约家庭医生 · ${family.doctor.name}` : '还没有签约家庭医生'}</b>
            <p>
              {family.doctor
                ? '下面哪次问诊打开「给家庭医生看」，他就能看到那次的摘要，看不到完整对话。默认都是关的。'
                : '签约后可以授权家庭医生看问诊摘要。签约请到卫生服务中心办理。'}
            </p>
          </div>
        </section>

        {referrals.length > 0 && <h3 className="hl-h3">请家庭医生看的</h3>}
        {referrals.map((r, i) => (
          <article key={r.id} className="r-card hl-ref-card hl-in" style={stagger(2 + i)}>
            <p>{r.question}</p>
            {r.reply ? (
              <div className="hl-reply">
                <b>{r.doctor}医生：</b>
                {r.reply}
              </div>
            ) : (
              <small className="hl-muted">{r.status_name}</small>
            )}
          </article>
        ))}

        <h3 className="hl-h3">保存的问诊</h3>
        {chats.length === 0 ? (
          <Empty>{consent.agreed ? '还没有问诊记录' : '没有开启保存，这里不会有记录'}</Empty>
        ) : (
          chats.map((c, i) => <ChatCard key={c.id} c={c} i={i} doctor={family.doctor} onChange={reload} />)
        )}
      </div>
    </div>
  );
}

function ChatCard({ c, i, doctor, onChange }: { c: Chat; i: number; doctor: Doctor | null; onChange: () => void }) {
  const toast = useToast();
  const [busy, setBusy] = useState('');
  const [summary, setSummary] = useState<Chat['summary']>(null);
  const run = async (key: string, fn: () => Promise<unknown>, done?: string) => {
    setBusy(key);
    try {
      await fn();
      if (done) toast(done);
      onChange();
    } catch (e) {
      toast((e as Error).message, 'err');
    } finally {
      setBusy('');
    }
  };
  const left = daysLeft(c.expires_on);
  const toggleShare = () =>
    run(
      'share',
      async () => {
        if (!c.shared && !c.has_summary) await makeSummary(c.id, []);
        await share(c.id, !c.shared);
      },
      c.shared ? '已关掉，家庭医生看不到了' : `已授权，${doctor?.name}医生能看到这次的摘要`,
    );
  const showSummary = async () => {
    if (summary) return setSummary(null);
    setBusy('sum');
    try {
      const full = c.has_summary ? (await getChat(c.id)).summary : (await makeSummary(c.id, [])).summary;
      setSummary(full ?? null);
      if (!c.has_summary) onChange();
    } catch (e) {
      toast((e as Error).message, 'err');
    } finally {
      setBusy('');
    }
  };
  return (
    <article className="r-card hl-rec hl-in" style={stagger(3 + i)}>
      <header>
        <Link to={`${BASE}/ask?chat=${c.id}`} className="hl-rec-title">
          {c.title}
        </Link>
        <small>
          {c.created_at.slice(5, 10).replace('-', '月')}日 · {left > 0 ? `${left} 天后删除` : '今天删除'}
        </small>
      </header>
      {c.triage && (
        <p className={`hl-rec-tri ${LEVEL_TONE[c.triage.level]}`}>
          {c.triage.level_name}
          {c.triage.dept && ` · ${c.triage.dept}`}
        </p>
      )}
      {summary && <SummaryView summary={summary} />}
      <div className="hl-rec-ops">
        <button type="button" className="hl-link" disabled={busy === 'sum'} onClick={showSummary}>
          {busy === 'sum' ? '整理中…' : summary ? '收起摘要' : c.has_summary ? '看摘要' : '生成摘要'}
        </button>
        {doctor && (
          <span className="hl-switch">
            <IosSwitch
              checked={c.shared}
              disabled={busy === 'share'}
              ariaLabel="给家庭医生看"
              onChange={() => toggleShare()}
            />
            给家庭医生看
          </span>
        )}
        <button
          type="button"
          className="hl-del"
          aria-label="删除这次问诊"
          disabled={busy === 'del'}
          onClick={() => run('del', () => deleteChat(c.id), '已删除')}
        >
          <Trash2 size={16} />
        </button>
      </div>
    </article>
  );
}
