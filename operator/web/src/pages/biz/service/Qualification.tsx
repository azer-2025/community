import { useNavigate, useSearchParams } from 'react-router-dom';
import { api } from '../../../api/client';
import { Card, LoadError, Loading, Sheet, useLoad } from '../../../components/ui';
import { dt } from '../../../format';
import { useSession } from '../../../session';
import { KV, ListPage, Section, Status, Tag, Timeline } from '../kit';
import { CERT_STATE, type CredRow, type Ev, FormButton, type OnboardOptions, timeline, useAct } from '../live';

interface Detail extends CredRow {
  block: string;
  events: Ev[];
}

const soon = (c: CredRow) => c.state === 'ok' && c.days_left != null && c.days_left <= 30;

function Expire({ c }: { c: CredRow }) {
  if (!c.expire_on) return <span className="sub">长期</span>;
  if (c.days_left != null && c.days_left < 0) return <Tag tone="danger">已过期 {-c.days_left} 天</Tag>;
  if (soon(c)) return <Tag tone="warn">{c.days_left} 天后到期</Tag>;
  return <span className="sub">{c.expire_on}</span>;
}

function Effect({ c }: { c: CredRow }) {
  if (c.effect) return <Tag tone="danger">{c.effect}</Tag>;
  if (!c.onboarded) return <span className="sub">入驻中</span>;
  return <span className="sub">正常</span>;
}

/** 资质核验：服务商和从业人员的证照。接口能核的自动核，核不了的转人工；到期前提醒，过期自动停派 / 停岗，换新证后自动恢复。 */
export default function Qualification() {
  const [sp, setSp] = useSearchParams();
  const opts = useLoad(() => api<OnboardOptions>('/api/onboard/options'));
  const list = useLoad(() => api<CredRow[]>('/api/onboard/credentials'));
  const open = Number(sp.get('id')) || null;
  const only = Number(sp.get('provider')) || null;
  if (opts.error || list.error) return <LoadError error={opts.error || list.error} onRetry={list.reload} />;
  if (!opts.data || !list.data) return <Loading />;
  const o = opts.data;
  const all = list.data;
  const rows = only ? all.filter((c) => c.provider_id === only) : all;
  // 有问题的排前面：影响接单 → 过期 / 不通过 → 待复核 → 快到期 → 正常
  const rank = (c: CredRow) =>
    c.effect ? 0 : ['expired', 'fail'].includes(c.state) ? 1 : c.state !== 'ok' ? 2 : soon(c) ? 3 : 4;
  const sorted = [...rows].sort((a, b) => rank(a) - rank(b) || (a.days_left ?? 1e9) - (b.days_left ?? 1e9));
  const [d30, d7] = o.remind_days;
  return (
    <>
      <ListPage
        live
        title="资质核验"
        sub={
          only
            ? `只看 ${rows[0]?.provider_name ?? ''} 的证照`
            : '服务商和从业人员的证照：能走接口的自动核验（原型里是模拟接口），查不到或识别不清的转人工；到期前提醒，过期自动停派或停岗'
        }
        actions={
          only && (
            <button className="btn" onClick={() => setSp({}, { replace: true })}>
              看全部服务商
            </button>
          )
        }
        stats={[
          {
            label: '在管证照',
            value: rows.length,
            unit: '份',
            foot: `${new Set(rows.map((c) => c.provider_id)).size} 家服务商（含入驻中）`,
          },
          { label: '30 天内到期', value: rows.filter(soon).length, unit: '份', foot: '已按规则提醒换证' },
          {
            label: '影响接单',
            value: rows.filter((c) => c.effect).length,
            unit: '份',
            foot: `停派 ${new Set(rows.filter((c) => c.effect === '服务商停派').map((c) => c.provider_id)).size} 家 · 停岗 ${rows.filter((c) => c.effect === '停岗').length} 人`,
          },
          {
            label: '待处理',
            value: rows.filter((c) => ['fail', 'manual', 'wait'].includes(c.state)).length,
            unit: '份',
            foot: '核验不通过或待人工复核',
          },
        ]}
        before={
          <Card title="到期怎么处理" hint="系统每次打开页面时按当天补跑">
            <div className="grid g4">
              {[
                [`到期前 ${d30} 天`, '短信 + 门户站内信提醒服务商换证'],
                [`到期前 ${d7} 天`, '再提醒一次'],
                [
                  '过期第二天起',
                  `企业证照：整个服务商停止派单；从业人员证照：这个人停岗，在手单上限 -${o.staff_capacity}`,
                ],
                ['换新证', '核验通过后自动恢复，不用人工解除'],
              ].map(([t, d]) => (
                <div key={t}>
                  <div className="cell-title">{t}</div>
                  <div className="sub small" style={{ marginTop: 4 }}>
                    {d}
                  </div>
                </div>
              ))}
            </div>
          </Card>
        }
        tabs={[
          { value: 'all', label: '全部' },
          { value: 'effect', label: '影响接单', filter: (c) => !!c.effect },
          { value: 'soon', label: '即将到期', filter: soon },
          { value: 'expired', label: '已过期', filter: (c) => c.state === 'expired' },
          { value: 'fail', label: '核验不通过', filter: (c) => c.state === 'fail' },
          { value: 'manual', label: '待人工复核', filter: (c) => c.state === 'manual' || c.state === 'wait' },
        ]}
        search={(c) => `${c.provider} ${c.provider_name} ${c.kind} ${c.holder} ${c.no}`}
        searchHint="搜服务商、证照、持证人"
        rows={sorted}
        onRow={(c) => setSp({ ...(only ? { provider: String(only) } : {}), id: String(c.id) }, { replace: true })}
        columns={[
          {
            title: '证照',
            render: (c) => (
              <>
                <span className="cell-title">{c.kind}</span>
                <span className="cell-sub">{c.holder || '企业证照'}</span>
              </>
            ),
          },
          {
            title: '服务商',
            render: (c) => (
              <>
                <span className="sub">{c.provider}</span>
                {!c.onboarded && <span className="cell-sub">{o.stages[c.provider_stage]}</span>}
              </>
            ),
            nowrap: true,
          },
          { title: '核验方式', render: (c) => c.method, nowrap: true },
          { title: '结果', render: (c) => <Status map={CERT_STATE} value={c.state} /> },
          { title: '到期', render: (c) => <Expire c={c} />, nowrap: true },
          { title: '对接单影响', render: (c) => <Effect c={c} />, nowrap: true },
        ]}
      />
      {open && (
        <CredSheet
          id={open}
          onClose={() => setSp(only ? { provider: String(only) } : {}, { replace: true })}
          changed={list.reload}
        />
      )}
    </>
  );
}

function CredSheet({ id, onClose, changed }: { id: number; onClose: () => void; changed: () => void }) {
  const { me } = useSession();
  const navigate = useNavigate();
  const d = useLoad(() => api<Detail>(`/api/onboard/credentials/${id}`), [id]);
  const { act } = useAct(() => {
    d.reload();
    changed();
  });
  const x = d.data;
  const path = (a: string) => `/api/onboard/credentials/${id}/${a}`;
  const can = me.can_write;
  return (
    <Sheet
      title={x ? `${x.kind} · ${x.holder || x.provider}` : '证照'}
      width={580}
      onClose={onClose}
      extra={x && <Status map={CERT_STATE} value={x.state} />}
      footer={(close) =>
        x && (
          <>
            <button className="btn" onClick={() => navigate(`/service/onboarding?id=${x.provider_id}`)}>
              看服务商
            </button>
            <div className="grow" />
            <button className="btn" onClick={close}>
              关闭
            </button>
            {can && x.state !== 'ok' && (
              <button className="btn" onClick={() => act(path('notify'), {}, '已通知服务商补交')}>
                通知补交
              </button>
            )}
            {can && (x.state !== 'ok' || soon(x)) && (
              <FormButton
                label="模拟：服务商上传新证"
                title="服务商上传新证（模拟）"
                hint="上传后自动重新核验；核验通过，停派 / 停岗自动解除。"
                fields={[
                  { key: 'no', label: '新证编号', init: `${x.no.slice(0, 4)}NEW${String(x.id).padStart(4, '0')}` },
                  { key: 'expire_on', label: '有效期至（长期有效留空）', type: 'date', init: '' },
                ]}
                onOk={(v) => act(path('renew'), { no: v.no, expire_on: v.expire_on || null }, '新证已上传并核验')}
              />
            )}
            {can && ['manual', 'wait', 'fail'].includes(x.state) && (
              <FormButton
                label="人工复核"
                title="人工复核"
                primary
                hint="核对原件 / 打电话给发证机关后判定。判不通过要写原因，会发给服务商；过期的证人工也不能判通过。"
                fields={[
                  {
                    key: 'ok',
                    label: '结论',
                    type: 'select',
                    options: [
                      ['1', '通过'],
                      ['0', '不通过'],
                    ],
                  },
                  { key: 'note', label: '复核说明', type: 'textarea' },
                ]}
                onOk={(v) => act(path('review'), { ok: v.ok === '1', note: v.note }, '复核完成')}
              />
            )}
          </>
        )
      }
    >
      {!x ? (
        <Loading />
      ) : (
        <>
          {(x.state === 'expired' || x.state === 'fail') && (
            <div className="notice-bar danger" style={{ marginBottom: 18 }}>
              {x.state === 'expired' ? `已于 ${x.expire_on} 过期。` : `核验不通过：${x.note}。`}
              {x.effect === '停岗' && `${x.holder} 已停岗，${x.provider} 在手单上限相应减少。`}
              {x.effect === '服务商停派' && `${x.provider} 已停止派单：${x.block}`}
            </div>
          )}
          {x.state === 'manual' && (
            <div className="notice-bar" style={{ marginBottom: 18 }}>
              {x.note || '接口核验不了'}，要人工核对原件。
            </div>
          )}
          <Section title="证照信息">
            <KV
              items={{
                编号: <span className="mono">{x.no}</span>,
                证照类型: x.kind,
                持证人: x.holder || '企业证照',
                所属服务商: x.provider_name,
                核验方式: x.method,
                有效期至: <Expire c={x} />,
                上传时间: dt(x.uploaded_at),
                对接单影响: <Effect c={x} />,
              }}
            />
          </Section>
          <Section title="核验记录">
            <Timeline items={timeline(x.events, dt)} />
          </Section>
        </>
      )}
    </Sheet>
  );
}
