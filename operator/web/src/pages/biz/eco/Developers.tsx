import { useNavigate, useSearchParams } from 'react-router-dom';
import { api } from '../../../api/client';
import { Card, LoadError, Loading, press, Sheet, useLoad } from '../../../components/ui';
import { dt } from '../../../format';
import { useSession } from '../../../session';
import { FlowStrip, KV, ListPage, Meter, Section, type Stage, Status, Tag, Timeline } from '../kit';
import { FormButton, ReasonButton, statusMap, timeline, useAct } from '../live';
import type { DevDetail, DevRow, EcoOptions } from './ecoKit';

const LISTING_TONE = {
  submit: 'soft',
  review: 'warn',
  gray: 'warn',
  live: 'ok',
  rejected: 'danger',
  off: 'dim',
} as const;

function StageTag({ d, o }: { d: DevRow; o: EcoOptions }) {
  if (d.frozen) return <Tag tone="danger">已冻结</Tag>;
  if (d.rejected) return <Tag tone="danger">认证驳回</Tag>;
  if (d.stage === 'ready') return <Tag tone="ok">已认证</Tag>;
  return <Tag tone={d.stage === 'register' ? 'soft' : 'warn'}>{o.dev_stages[d.stage]}</Tag>;
}

/** 开发者管理：注册 → 认证 → 签协议才能提交上架；违规扣信用分（现算），冻结后名下智能体暂停、分润暂停发出。 */
export default function Developers() {
  const { me } = useSession();
  const [sp, setSp] = useSearchParams();
  const opts = useLoad(() => api<EcoOptions>('/api/eco/options'));
  const list = useLoad(() => api<DevRow[]>('/api/eco/developers'));
  const { act } = useAct(list.reload);
  const open = Number(sp.get('id')) || null;
  if (opts.error || list.error) return <LoadError error={opts.error || list.error} onRetry={list.reload} />;
  if (!opts.data || !list.data) return <Loading />;
  const o = opts.data;
  const rows = list.data;
  const stages: Stage[] = Object.entries(o.dev_stages).map(([value, label]) => ({ value, label }));
  return (
    <>
      <ListPage
        live
        title="开发者管理"
        sub="第三方开发者认证通过、签了协议才能提交智能体上架；违规扣信用分，低于 60 分不能再提交，严重的冻结账号（名下智能体全部暂停、分润暂停发出）"
        actions={
          me.can_write && (
            <FormButton
              label="代录开发者"
              title="代录开发者注册"
              primary
              fields={[
                { key: 'name', label: '名称（企业全称或个人姓名）' },
                { key: 'kind', label: '类型', type: 'select', options: Object.entries(o.dev_kinds) },
                { key: 'contact', label: '联系人' },
                { key: 'phone', label: '电话' },
              ]}
              onOk={(v) =>
                act('/api/eco/developers', v, '已注册，等对方提交认证材料').then((r) => {
                  const id = (r as { id: number } | undefined)?.id;
                  if (id) setSp({ id: String(id) }, { replace: true });
                  return r;
                })
              }
            />
          )
        }
        stages={stages}
        stageOf={(d) => d.stage}
        flowTitle="开发者入驻流程"
        stats={[
          {
            label: '开发者',
            value: rows.length,
            unit: '个',
            foot: `企业 ${rows.filter((d) => d.kind === 'company').length} · 个人 ${rows.filter((d) => d.kind === 'person').length}`,
          },
          {
            label: '待认证 / 待签约',
            value: rows.filter((d) => ['verify', 'sign'].includes(d.stage)).length,
            unit: '个',
            foot: `待认证审核 ${rows.filter((d) => d.stage === 'verify').length} 个`,
          },
          {
            label: '近 30 天调用',
            value: rows.reduce((s, d) => s + d.calls_30d, 0).toLocaleString('zh-CN'),
            unit: '次',
            foot: '名下智能体合计（模拟流量）',
          },
          {
            label: '累计分给开发者',
            value: `¥${rows.reduce((s, d) => s + (d.income ?? 0), 0).toLocaleString('zh-CN', { maximumFractionDigits: 0 })}`,
            foot: '按分成规则算的分润单',
          },
        ]}
        before={
          <Card title="规则" hint="后端按这些规则算">
            <KV
              items={{
                认证: '企业查统一社会信用代码（18 位），个人查身份证号（18 位）；对不上只能驳回重交',
                信用分: `100 分起，减去近 ${o.violation_months} 个月的违规扣分：${Object.values(o.violations)
                  .map((v) => `${v.name} -${v.points}`)
                  .join('、')}`,
                等级: `L2：上架 ≥${o.level_rule.L2[0]} 个、近 30 天调用 ≥${o.level_rule.L2[1].toLocaleString('zh-CN')}；L3：上架 ≥${o.level_rule.L3[0]} 个、调用 ≥${o.level_rule.L3[1].toLocaleString('zh-CN')}、信用分 ≥${o.level_l3_credit}`,
                冻结: '运营能冻结，解冻要管理员；冻结期间名下智能体暂停、分润单发不出去',
              }}
            />
          </Card>
        }
        tabs={[
          { value: 'all', label: '全部' },
          { value: 'todo', label: '待处理', filter: (d: DevRow) => ['verify', 'sign'].includes(d.stage) },
          { value: 'ready', label: '已认证', filter: (d: DevRow) => d.stage === 'ready' && !d.frozen },
          { value: 'bad', label: '有违规 / 冻结', filter: (d: DevRow) => d.violations > 0 || d.frozen },
        ]}
        search={(d) => `${d.code} ${d.name} ${d.contact}`}
        searchHint="搜开发者、联系人"
        rows={rows}
        onRow={(d) => setSp({ id: String(d.id) }, { replace: true })}
        columns={[
          {
            title: '开发者',
            render: (d) => (
              <>
                <span className="cell-title">{d.name}</span>
                <span className="cell-sub">
                  <span className="mono">{d.code}</span> · {o.dev_kinds[d.kind]} · {d.contact}
                </span>
              </>
            ),
          },
          { title: '环节', render: (d) => <StageTag d={d} o={o} /> },
          { title: '等级', render: (d) => <Tag tone="soft">{`${d.level} ${o.levels[d.level]}`}</Tag>, nowrap: true },
          { title: '上架 / 提交', render: (d) => `${d.live} / ${d.listings}`, align: 'r', nowrap: true },
          { title: '近 30 天调用', render: (d) => d.calls_30d.toLocaleString('zh-CN'), align: 'r', nowrap: true },
          {
            title: '累计分润',
            render: (d) => (d.income ? `¥${d.income.toLocaleString('zh-CN')}` : <span className="muted">—</span>),
            align: 'r',
            nowrap: true,
          },
          {
            title: '信用分',
            render: (d) => <Meter value={d.credit} max={100} text={String(d.credit)} />,
          },
        ]}
      />
      {open && <DevSheet id={open} o={o} onClose={() => setSp({}, { replace: true })} changed={list.reload} />}
    </>
  );
}

function DevSheet({
  id,
  o,
  onClose,
  changed,
}: {
  id: number;
  o: EcoOptions;
  onClose: () => void;
  changed: () => void;
}) {
  const { me } = useSession();
  const navigate = useNavigate();
  const d = useLoad(() => api<DevDetail>(`/api/eco/developers/${id}`), [id]);
  const { act } = useAct(() => {
    d.reload();
    changed();
  });
  const x = d.data;
  const path = (a: string) => `/api/eco/developers/${id}/${a}`;
  const stages: Stage[] = Object.entries(o.dev_stages).map(([value, label]) => ({ value, label }));
  const LS = statusMap(o.listing_status, LISTING_TONE);
  const vio = Object.entries(o.violations).map(([k, v]) => [k, `${v.name}（-${v.points}）`] as [string, string]);
  const admin = o.unfreeze_roles.includes(me.role);
  return (
    <Sheet
      title={x?.name ?? '开发者'}
      width={640}
      onClose={onClose}
      extra={x && <StageTag d={x} o={o} />}
      footer={(close) =>
        x && (
          <>
            {me.can_write && x.stage === 'ready' && !x.frozen && (
              <FormButton
                label="冻结"
                title={`冻结「${x.name}」`}
                fields={[
                  { key: 'note', label: '冻结原因', type: 'textarea' },
                  { key: 'kind', label: '同时记违规', type: 'select', options: [['', '不记'], ...vio] },
                ]}
                hint="冻结后名下智能体全部暂停，分润单发不出去；解冻要管理员。"
                onOk={(v) => act(path('freeze'), { note: v.note, kind: v.kind || null }, '已冻结')}
              />
            )}
            {me.can_write && x.stage === 'ready' && (
              <FormButton
                label="记违规"
                title={`给「${x.name}」记违规`}
                fields={[
                  { key: 'kind', label: '违规类型', type: 'select', options: vio },
                  { key: 'note', label: '经过', type: 'textarea' },
                ]}
                onOk={(v) => act(path('violate'), v, '已记违规，信用分已扣')}
              />
            )}
            <div className="grow" />
            <button className="btn" onClick={close}>
              关闭
            </button>
            {me.can_write && x.stage === 'register' && (
              <FormButton
                label="模拟提交认证材料"
                title="模拟开发者提交认证材料"
                primary
                fields={[
                  {
                    key: 'cert_no',
                    label: x.kind === 'company' ? '统一社会信用代码' : '身份证号',
                    init: x.kind === 'company' ? '91420105MA4L2P6K8C' : '420106199503124418',
                  },
                ]}
                hint="可以故意填错位数，看认证审核怎么拦。"
                onOk={(v) => act(path('cert'), v, '已收到认证材料')}
              />
            )}
            {me.can_write && x.stage === 'verify' && (
              <>
                <ReasonButton
                  label="驳回"
                  title={`驳回「${x.name}」的认证`}
                  text="驳回后对方要重新提交认证材料。"
                  need="驳回原因"
                  danger
                  onOk={(note) => act(path('review'), { ok: false, note }, '已驳回')}
                />
                <button
                  className="btn primary"
                  disabled={!!x.cert_problem}
                  title={x.cert_problem || undefined}
                  onClick={() => act(path('review'), { ok: true }, '认证通过，等对方签协议')}
                >
                  通过认证
                </button>
              </>
            )}
            {me.can_write && x.stage === 'sign' && (
              <button className="btn primary" onClick={() => act(path('sign'), {}, '已签约，开通了按量计费账户')}>
                模拟对方签协议
              </button>
            )}
            {x.frozen &&
              (admin ? (
                <ReasonButton
                  label="解冻"
                  title={`解冻「${x.name}」`}
                  text="解冻后名下智能体恢复，分润单可以发出。"
                  need="整改核实情况"
                  primary
                  onOk={(note) => act(path('unfreeze'), { note }, '已解冻')}
                />
              ) : (
                <span className="muted small">解冻要管理员</span>
              ))}
          </>
        )
      }
    >
      {d.error && <LoadError error={d.error} onRetry={d.reload} />}
      {!x && !d.error && <Loading />}
      {x && (
        <>
          <Section title="走到哪一步">
            <FlowStrip stages={stages} current={x.stage} failed={x.rejected || x.frozen} />
            {x.frozen && <div className="notice-bar danger mt">已冻结：{x.freeze_reason}</div>}
            {x.rejected && <div className="notice-bar danger mt">认证驳回：{x.opinion}</div>}
            {x.stage === 'verify' && x.cert_problem && (
              <div className="notice-bar danger mt">证件核验不通过：{x.cert_problem}</div>
            )}
            {x.stage === 'ready' && x.submit_block && !x.frozen && (
              <div className="notice-bar mt">现在不能提交上架：{x.submit_block}</div>
            )}
          </Section>
          <Section title="基本信息">
            <KV
              items={{
                编号: <span className="mono">{x.code}</span>,
                类型: o.dev_kinds[x.kind],
                联系人: `${x.contact} · ${x.phone || '—'}`,
                [x.kind === 'company' ? '统一社会信用代码' : '身份证号']: x.cert_no || '还没交',
                等级: `${x.level} ${o.levels[x.level]}`,
                信用分: x.credit,
                注册: dt(x.registered_at),
                签约: x.signed_at ? dt(x.signed_at) : '—',
                ...(x.account ? { 计费账户: `${x.account.no}（Token 按量）` } : {}),
              }}
            />
          </Section>
          <Section title={`名下智能体（${x.listing_rows.length}）`}>
            {x.listing_rows.length ? (
              <ul className="list">
                {x.listing_rows.map((l) => (
                  <li key={l.id} className="clickable" {...press(() => navigate(`/eco/listing?id=${l.id}`))}>
                    <div className="li-main">
                      <div className="li-title">
                        {l.name} <span className="muted">{l.version}</span>
                      </div>
                      <div className="li-sub mono">{l.no}</div>
                    </div>
                    {l.paused ? <Tag tone="danger">已暂停</Tag> : <Status map={LS} value={l.status} />}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="muted small">还没提交过</p>
            )}
          </Section>
          {(x.bills.length > 0 || x.tokens.length > 0) && (
            <Section title="钱">
              <table className="table">
                <thead>
                  <tr>
                    <th>账期</th>
                    <th>分润单（平台付给开发者）</th>
                    <th>Token 按量（开发者付给平台）</th>
                  </tr>
                </thead>
                <tbody>
                  {[...new Set([...x.bills.map((b) => b.period), ...x.tokens.map((t) => t.period)])]
                    .sort()
                    .reverse()
                    .map((p) => {
                      const b = x.bills.find((v) => v.period === p);
                      const t = x.tokens.find((v) => v.period === p);
                      return (
                        <tr key={p}>
                          <td>{p}</td>
                          <td>
                            {b ? (
                              <button className="link" onClick={() => navigate(`/finance/profit?id=${b.id}`)}>
                                ¥{b.amount.toLocaleString('zh-CN')}（收入 ¥{b.gross.toLocaleString('zh-CN')}）
                              </button>
                            ) : (
                              <span className="muted">—</span>
                            )}
                          </td>
                          <td>
                            {t
                              ? t.billed
                                ? `¥${t.amount}${t.settlement ? ` · ${t.settlement}` : ''}`
                                : '本月还没出账'
                              : '—'}
                          </td>
                        </tr>
                      );
                    })}
                </tbody>
              </table>
            </Section>
          )}
          <Section title={`违规记录（${x.violation_rows.length}）`}>
            {x.violation_rows.length ? (
              <ul className="list">
                {x.violation_rows.map((v) => (
                  <li key={v.at + v.kind}>
                    <div className="li-main">
                      <div className="li-title">
                        {v.name} <span className="danger-text">-{v.points}</span>
                      </div>
                      <div className="li-sub">{v.note}</div>
                    </div>
                    <span className="muted small nowrap">
                      {dt(v.at)} · {v.actor}
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="muted small">没有违规</p>
            )}
          </Section>
          <Section title="处理记录">
            <Timeline items={timeline(x.events, (v) => dt(v))} />
          </Section>
        </>
      )}
    </Sheet>
  );
}
