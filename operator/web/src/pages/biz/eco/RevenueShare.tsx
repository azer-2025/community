import { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { api } from '../../../api/client';
import { Card, Field, LoadError, Loading, Modal, Sheet, useLoad } from '../../../components/ui';
import { dt } from '../../../format';
import { useSession } from '../../../session';
import { FlowStrip, KV, ListPage, Section, type Stage, Status, type StatusMap, Timeline } from '../kit';
import { ReasonButton, statusMap, timeline, useAct } from '../live';
import type { EcoOptions, RuleRow } from './ecoKit';

const TONE = { draft: 'soft', legal: 'warn', notice: 'solid', effective: 'ok', retired: 'dim' } as const;
const PARTY_KEYS = ['platform', 'dev', 'property', 'channel'] as const;

interface RulesResp {
  rows: RuleRow[];
  revenue: Record<string, number>;
  current: Record<string, number | null>;
  last_period: string;
  dev_paid: number;
}

const yuan = (v: number) => `¥${v.toLocaleString('zh-CN', { maximumFractionDigits: 2 })}`;

/** 分成规则：付费智能体等收入在平台、开发者、物业、渠道之间怎么分；按版本走 起草 → 法务 → 公示 15 天 → 从某个账期起生效。 */
export default function RevenueShare() {
  const [sp, setSp] = useSearchParams();
  const opts = useLoad(() => api<EcoOptions>('/api/eco/options'));
  const list = useLoad(() => api<RulesResp>('/api/eco/rules'));
  const open = Number(sp.get('id')) || null;
  if (opts.error || list.error) return <LoadError error={opts.error || list.error} onRetry={list.reload} />;
  if (!opts.data || !list.data) return <Loading />;
  const o = opts.data;
  const { rows, revenue, current, last_period: last, dev_paid } = list.data;
  const S = statusMap(o.rule_status, TONE);
  const stages: Stage[] = o.rule_stages.map((k) => ({ value: k, label: o.rule_status[k] }));
  const flowing = rows.filter((r) => ['draft', 'legal', 'notice'].includes(r.status));
  return (
    <>
      <ListPage
        live
        title="分成规则"
        sub={`第三方智能体的收入按规则在平台、开发者、小区物业、推广渠道之间分；改规则要法务审核、公示 ${o.rule_notice_days} 天，从公示期满后的下一个账期起生效，不能当月改当月用`}
        stages={stages}
        stageOf={(r) => (r.status === 'retired' ? 'effective' : r.status)}
        flowTitle="规则变更流程"
        stats={[
          { label: '生效中的规则', value: rows.filter((r) => r.status === 'effective').length, unit: '条' },
          {
            label: '变更中',
            value: flowing.length,
            unit: '条',
            foot:
              flowing
                .filter((r) => r.status === 'notice')
                .map((r) => `${o.classes[r.cls]} v${r.version} ${r.effective_from} 起`)
                .join('；') || '没有在公示的',
          },
          {
            label: `${Number(last.slice(5))} 月付费智能体收入`,
            value: yuan(Object.values(revenue).reduce((s, v) => s + v, 0)),
            foot: Object.entries(revenue)
              .filter(([, v]) => v)
              .map(([k, v]) => `${o.classes[k]} ${yuan(v)}`)
              .join(' · '),
          },
          { label: `${Number(last.slice(5))} 月分给开发者`, value: yuan(dev_paid), foot: '开发者分润单合计' },
        ]}
        before={<Trial rows={rows} o={o} revenue={revenue} current={current} />}
        tabs={[
          { value: 'all', label: '全部' },
          { value: 'live', label: '生效中', filter: (r: RuleRow) => r.status === 'effective' },
          { value: 'flow', label: '变更中', filter: (r: RuleRow) => ['draft', 'legal', 'notice'].includes(r.status) },
          { value: 'old', label: '历史版本', filter: (r: RuleRow) => r.status === 'retired' },
        ]}
        search={(r) => `${o.classes[r.cls]} v${r.version} ${r.note}`}
        searchHint="搜规则"
        rows={rows}
        onRow={(r) => setSp({ id: String(r.id) }, { replace: true })}
        columns={[
          {
            title: '收入类别',
            render: (r) => (
              <>
                <span className="cell-title">
                  {o.classes[r.cls]} <span className="muted">v{r.version}</span>
                </span>
                <span className="cell-sub">{r.note}</span>
              </>
            ),
          },
          { title: '平台', render: (r) => `${r.split.platform}%`, align: 'r' },
          { title: '开发者', render: (r) => <b>{r.split.dev}%</b>, align: 'r' },
          { title: '小区物业', render: (r) => `${r.split.property}%`, align: 'r' },
          { title: '推广渠道', render: (r) => `${r.split.channel}%`, align: 'r' },
          {
            title: '阶梯',
            render: (r) =>
              r.tier_plus ? `超 ${yuan(r.tier_over)} +${r.tier_plus}%` : <span className="muted">无</span>,
            nowrap: true,
          },
          { title: '生效账期', render: (r) => r.effective_from || <span className="muted">—</span>, nowrap: true },
          { title: '状态', render: (r) => <Status map={S} value={r.status} /> },
        ]}
      />
      {open && (
        <RuleSheet
          id={open}
          o={o}
          S={S}
          rows={rows}
          onClose={() => setSp({}, { replace: true })}
          changed={list.reload}
          go={(id) => setSp({ id: String(id) }, { replace: true })}
        />
      )}
    </>
  );
}

/** 试算：选一条规则、输入一个开发者当月这类收入，后端按规则（含阶梯）算各方分多少；默认金额是上个月这类的真实收入 */
function Trial({
  rows,
  o,
  revenue,
  current,
}: {
  rows: RuleRow[];
  o: EcoOptions;
  revenue: Record<string, number>;
  current: Record<string, number | null>;
}) {
  const usable = rows.filter((r) => r.status !== 'retired');
  const [rid, setRid] = useState(current.paid ?? usable[0]?.id ?? 0);
  const rule = rows.find((r) => r.id === rid);
  const [amount, setAmount] = useState(String(Math.round(revenue[rule?.cls ?? 'paid'] ?? 0)));
  const [res, setRes] = useState<Record<string, number> | null>(null);
  useEffect(() => {
    if (!rid) return;
    api<Record<string, number>>('/api/eco/rules/trial', {
      method: 'POST',
      json: { rule_id: rid, amount: Number(amount) || 0 },
    })
      .then(setRes)
      .catch(() => setRes(null));
  }, [rid, amount]);
  return (
    <Card title="试算" hint="选一条规则，输入一个开发者当月这类收入，看各方分多少（后端按规则算，含阶梯）">
      <div className="row wrap" style={{ gap: 12, alignItems: 'flex-end' }}>
        <Field label="规则">
          <select
            className="select"
            value={rid}
            onChange={(e) => {
              const r = rows.find((x) => x.id === Number(e.target.value));
              setRid(Number(e.target.value));
              if (r) setAmount(String(Math.round(revenue[r.cls] ?? 0)));
            }}
          >
            {usable.map((r) => (
              <option key={r.id} value={r.id}>
                {o.classes[r.cls]} v{r.version}（{o.rule_status[r.status]}）
              </option>
            ))}
          </select>
        </Field>
        <Field label="当月收入（元）">
          <input
            className="input"
            inputMode="numeric"
            value={amount}
            onChange={(e) => setAmount(e.target.value.replace(/[^\d.]/g, ''))}
          />
        </Field>
        <span className="muted small" style={{ paddingBottom: 8 }}>
          默认填的是 {o.last_period} 这类的真实收入
        </span>
      </div>
      {res && rule && (
        <div className="mt">
          <KV
            items={Object.fromEntries(
              PARTY_KEYS.map((k) => [`${o.parties[k]}（${rule.split[k]}%）`, <b key={k}>{yuan(res[k])}</b>]),
            )}
          />
          {rule.tier_plus > 0 && (
            <p className="muted small mt">
              阶梯：开发者当月超过 {yuan(rule.tier_over)} 的部分多拿 {rule.tier_plus} 个点（从平台那份出）
              {(Number(amount) || 0) > rule.tier_over ? '，本次已触发' : '，本次没触发'}
            </p>
          )}
          {rule.split.channel > 0 && <p className="muted small">推广渠道那份：推广渠道（P2）还没做，目前由平台代收</p>}
        </div>
      )}
    </Card>
  );
}

function RuleSheet({
  id,
  o,
  S,
  rows,
  onClose,
  changed,
  go,
}: {
  id: number;
  o: EcoOptions;
  S: StatusMap;
  rows: RuleRow[];
  onClose: () => void;
  changed: () => void;
  go: (id: number) => void;
}) {
  const { me } = useSession();
  const navigate = useNavigate();
  const d = useLoad(
    () =>
      api<RuleRow & { events: { at: string; actor: string; action: string; note: string }[] }>(`/api/eco/rules/${id}`),
    [id],
  );
  const { act, busy } = useAct(() => {
    d.reload();
    changed();
  });
  const [drafting, setDrafting] = useState(false);
  const r = d.data;
  const path = (a: string) => `/api/eco/rules/${id}/${a}`;
  const stages: Stage[] = o.rule_stages.map((k) => ({ value: k, label: o.rule_status[k] }));
  const busyCls = r && rows.some((x) => x.cls === r.cls && ['draft', 'legal', 'notice'].includes(x.status));
  return (
    <Sheet
      title={r ? `${o.classes[r.cls]} v${r.version}` : '分成规则'}
      width={600}
      onClose={onClose}
      extra={r && <Status map={S} value={r.status} />}
      footer={(close) =>
        r && (
          <>
            <button className="btn" onClick={() => navigate('/finance/profit')}>
              看分润单
            </button>
            <div className="grow" />
            <button className="btn" onClick={close}>
              关闭
            </button>
            {me.can_write && r.status !== 'retired' && !busyCls && (
              <button className="btn" onClick={() => setDrafting(true)}>
                起草新版本
              </button>
            )}
            {me.can_write && r.status === 'draft' && (
              <button className="btn primary" disabled={busy} onClick={() => act(path('legal'), {}, '已提交法务审核')}>
                提交法务审核
              </button>
            )}
            {me.can_write && r.status === 'legal' && (
              <>
                <ReasonButton
                  label="模拟法务退回"
                  title="模拟法务退回修改"
                  text="退回后回到草稿，改完再提交。"
                  need="退回原因"
                  onOk={(note) => act(path('review'), { ok: false, note }, '已退回草稿')}
                />
                <button
                  className="btn primary"
                  disabled={busy}
                  onClick={() => act(path('review'), { ok: true }, '法务通过，开始公示，已通知全部开发者')}
                >
                  模拟法务通过
                </button>
              </>
            )}
          </>
        )
      }
    >
      {d.error && <LoadError error={d.error} onRetry={d.reload} />}
      {!r && !d.error && <Loading />}
      {r && (
        <>
          <Section title="走到哪一步">
            <FlowStrip stages={stages} current={r.status === 'retired' ? 'effective' : r.status} />
            {r.status === 'notice' && (
              <div className="notice-bar mt">公示中，{r.effective_from} 账期起自动生效；之前的账期还按旧版本算。</div>
            )}
            {r.status === 'draft' && r.opinion && <div className="notice-bar danger mt">法务退回：{r.opinion}</div>}
            {r.status === 'retired' && (
              <div className="notice-bar mt">已被新版本替代；它生效那几个月的分润仍按这一版算。</div>
            )}
          </Section>
          <Section title="分成比例">
            <KV
              items={{
                ...Object.fromEntries(PARTY_KEYS.map((k) => [o.parties[k], `${r.split[k]}%`])),
                阶梯: r.tier_plus
                  ? `开发者当月这类收入超 ${yuan(r.tier_over)} 的部分 +${r.tier_plus}%（从平台出）`
                  : '无',
                生效账期: r.effective_from || '—',
                说明: r.note,
                起草: `${r.created_by} · ${dt(r.created_at)}`,
              }}
            />
          </Section>
          <Section title="变更记录">
            <Timeline items={timeline(r.events, (v) => dt(v))} />
          </Section>
        </>
      )}
      {r && drafting && (
        <DraftModal
          base={r}
          o={o}
          onClose={() => setDrafting(false)}
          onOk={async (body) => {
            const res = await act<{ id: number }>('/api/eco/rules', body, '已起草新版本，提交法务后公示');
            if (res) go(res.id);
            return res;
          }}
        />
      )}
    </Sheet>
  );
}

function DraftModal({
  base,
  o,
  onClose,
  onOk,
}: {
  base: RuleRow;
  o: EcoOptions;
  onClose: () => void;
  onOk: (body: object) => Promise<unknown>;
}) {
  const [split, setSplit] = useState({ ...base.split });
  const [over, setOver] = useState(base.tier_over ? String(base.tier_over) : '');
  const [plus, setPlus] = useState(base.tier_plus ? String(base.tier_plus) : '');
  const [note, setNote] = useState('');
  const sum = PARTY_KEYS.reduce((s, k) => s + (split[k] || 0), 0);
  const [lo, hi] = o.dev_range;
  return (
    <Modal
      title={`起草「${o.classes[base.cls]}」新版本`}
      width={520}
      onClose={onClose}
      footer={(close) => (
        <>
          <span className={sum === 100 ? 'muted small' : 'danger-text small'}>合计 {sum}%</span>
          <div className="grow" />
          <button className="btn" onClick={close}>
            取消
          </button>
          <button
            className="btn primary"
            disabled={sum !== 100 || !note.trim()}
            onClick={async () => {
              const r = await onOk({
                cls: base.cls,
                split,
                tier_over: Number(over) || 0,
                tier_plus: Number(plus) || 0,
                note,
              });
              if (r !== undefined) close();
            }}
          >
            保存草稿
          </button>
        </>
      )}
    >
      <div className="form-grid">
        {PARTY_KEYS.map((k) => (
          <Field key={k} label={`${o.parties[k]}（%）`} help={k === 'dev' ? `${lo}%～${hi}%` : undefined}>
            <input
              className="input"
              inputMode="numeric"
              value={split[k]}
              onChange={(e) => setSplit({ ...split, [k]: Number(e.target.value.replace(/\D/g, '')) || 0 })}
            />
          </Field>
        ))}
        <Field label="阶梯门槛（元 / 月）" help="不设阶梯就都留空">
          <input
            className="input"
            inputMode="numeric"
            value={over}
            onChange={(e) => setOver(e.target.value.replace(/\D/g, ''))}
          />
        </Field>
        <Field label="超出部分开发者加几个点">
          <input
            className="input"
            inputMode="numeric"
            value={plus}
            onChange={(e) => setPlus(e.target.value.replace(/\D/g, ''))}
          />
        </Field>
        <Field label="这版改了什么" required full>
          <textarea className="textarea" rows={2} value={note} onChange={(e) => setNote(e.target.value)} />
        </Field>
      </div>
    </Modal>
  );
}
