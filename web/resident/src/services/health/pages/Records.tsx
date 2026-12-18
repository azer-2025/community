import { Copy, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Button, Emoji, Empty, ErrorState, Sk, Skeleton, SkText, useLoad, useToast } from '../../../components';
import { BillsHeader } from '../../bills/BillsUi';
import {
  agree,
  BASE,
  type Chat,
  deleteChat,
  getChat,
  getChats,
  getConsent,
  getMeta,
  LEVEL_TONE,
  makeSummary,
  revoke,
  SUMMARY_FIELDS,
  type Summary,
} from '../api';
import { SummaryView, stagger } from './parts';

function daysLeft(expires: string) {
  const [y, m, d] = expires.split('-').map(Number);
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  return Math.max(0, Math.round((new Date(y, m - 1, d).getTime() - today.getTime()) / 86400000));
}

function formatSummary(summary: Summary) {
  return Object.entries(SUMMARY_FIELDS)
    .map(([k, name]) => `${name}：${summary[k] ?? '未提到'}`)
    .join('\n');
}

function RecordsSkeleton() {
  return (
    <Skeleton className="r-scroll hl-scroll">
      <section className="r-card hl-consent">
        <Sk w={40} h={40} r={12} />
        <div>
          <Sk w={150} h={17} r={6} style={{ margin: '3px 0 10px' }} />
          <SkText widths={['94%', '56%']} size={15} gap={9} />
        </div>
        <Sk w="100%" h={48} r={24} />
      </section>
      <h3 className="hl-h3">保存的自查记录</h3>
      {[54, 72].map((w) => (
        <div key={w} className="r-card hl-rec">
          <Sk w={w} h={17} r={6} style={{ margin: '3px 0' }} />
          <Sk w={120} h={12} r={4} style={{ margin: '4px 0 2px' }} />
          <div className="hl-rec-ops">
            <Sk w={60} h={15} r={5} />
            <Sk w={36} h={36} r="50%" style={{ marginLeft: 'auto' }} />
          </div>
        </div>
      ))}
    </Skeleton>
  );
}

/** 记录与隐私设置：健康信息同意（可撤回）、保存的纯 AI 自查对话与就医自述卡摘要（不接入医院或家庭医生）。 */
export default function Records() {
  const toast = useToast();
  const [data, reload, error] = useLoad(() => Promise.all([getMeta(), getConsent(), getChats()]));
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);

  if (error) {
    return (
      <div className="r-page hl-page bl-page">
        <BillsHeader title="记录与隐私设置" />
        <ErrorState message={error} onRetry={reload} />
      </div>
    );
  }
  if (!data) {
    return (
      <div className="r-page hl-page bl-page">
        <BillsHeader title="记录与隐私设置" />
        <RecordsSkeleton />
      </div>
    );
  }

  const [meta, consent, chats] = data;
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
    <div className="r-page hl-page bl-page">
      <BillsHeader title="记录与隐私设置" />
      <div className="r-scroll hl-scroll">
        <section className={`r-card hl-consent hl-in ${consent.agreed ? 'on' : ''}`} style={stagger(0)}>
          <Emoji
            e={consent.agreed ? '🔒' : '🔓'}
            size={21}
            tile={40}
            color={consent.agreed ? 'var(--hl-ok)' : undefined}
          />
          <div>
            <b>{consent.agreed ? '已开启保存自查记录' : '没有开启保存'}</b>
            <p>
              {consent.agreed
                ? `对话保存 ${meta.retention_days} 天后自动删除。撤回后已保存的对话和摘要会一起删掉。`
                : '现在离开页面对话就不会保留。开启后：'}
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
            <Button block loading={busy} onClick={() => run(agree, '已开启，之后的自查会保存')}>
              同意，开启保存
            </Button>
          )}
        </section>

        <h3 className="hl-h3">保存的自查记录</h3>
        {chats.length === 0 ? (
          <Empty>{consent.agreed ? '还没有自查记录' : '没有开启保存，这里不会有记录'}</Empty>
        ) : (
          chats.map((c, i) => <ChatCard key={c.id} c={c} i={i} onChange={reload} />)
        )}
      </div>
    </div>
  );
}

function ChatCard({ c, i, onChange }: { c: Chat; i: number; onChange: () => void }) {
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

  const copySummary = async () => {
    if (!summary) return;
    try {
      await navigator.clipboard.writeText(formatSummary(summary));
      toast('已复制摘要');
    } catch {
      toast('复制失败，请手动长按复制', 'err');
    }
  };

  return (
    <article className="r-card hl-rec hl-in" style={stagger(1 + i)}>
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
          {c.triage.dept && ` · 参考 ${c.triage.dept}`}
        </p>
      )}
      {summary && <SummaryView summary={summary} />}
      <div className="hl-rec-ops">
        <button type="button" className="hl-link" disabled={busy === 'sum'} onClick={showSummary}>
          {busy === 'sum' ? '整理中…' : summary ? '收起摘要' : c.has_summary ? '看摘要' : '生成摘要'}
        </button>
        {summary && (
          <button
            type="button"
            className="hl-link"
            style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}
            onClick={() => void copySummary()}
          >
            <Copy size={13} />
            复制摘要
          </button>
        )}
        <button
          type="button"
          className="hl-del"
          style={{ marginLeft: 'auto' }}
          aria-label="删除这次自查"
          disabled={busy === 'del'}
          onClick={() => run('del', () => deleteChat(c.id), '已删除')}
        >
          <Trash2 size={16} />
        </button>
      </div>
    </article>
  );
}
