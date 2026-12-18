import { Trash2 } from 'lucide-react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Empty, ErrorState, Pill, Sk, Skeleton, SkText, useLoad, useToast } from '../../../components';
import { BillsHeader, BillsSlidingSeg } from '../../bills/BillsUi';
import {
  BASE,
  deleteReading,
  getPeople,
  getReadings,
  getTrend,
  KIND_NAMES,
  KIND_UNITS,
  KINDS,
  type Kind,
  TONE,
  timeText,
} from '../api';
import { usePatient } from '../patient';
import { Chart } from './Chart';

const DAY_OPTIONS = [
  { value: '7', label: '最近 7 天' },
  { value: '30', label: '最近 30 天' },
] as const;

export default function Trend() {
  const { id, amp } = usePatient();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const toast = useToast();
  const k = params.get('kind') as Kind;
  const kind: Kind = KINDS.includes(k) ? k : 'bp';
  const days = Number(params.get('days')) === 30 ? 30 : 7;
  const [people] = useLoad(getPeople, []);
  const meId = people?.find((p) => p.me)?.id;
  const [trend, reloadTrend, error] = useLoad(() => getTrend(id, kind, days), [id, kind, days]);
  const [rows, reloadRows, rowsError] = useLoad(() => getReadings(id, kind, days), [id, kind, days]);
  const go = (nk: Kind, nd: number) => navigate(`${BASE}/trend?kind=${nk}&days=${nd}${amp}`, { replace: true });

  const remove = (rid: number) => {
    if (!window.confirm('删掉这条记录？')) return;
    deleteReading(rid).then(
      () => {
        toast('删掉了');
        reloadTrend();
        reloadRows();
      },
      (e: Error) => toast(e.message, 'err'),
    );
  };

  const s = trend?.stats;
  return (
    <div className="r-page cr-page bl-page">
      <BillsHeader title="趋势" />
      <div className="r-scroll cr-scroll">
        <div className="cr-tabs" role="tablist">
          {KINDS.map((x) => (
            <button
              key={x}
              type="button"
              role="tab"
              aria-selected={x === kind}
              className={x === kind ? 'on' : ''}
              onClick={() => go(x, days)}
            >
              {KIND_NAMES[x]}
            </button>
          ))}
        </div>
        <div className="cr-seg-wrap">
          <BillsSlidingSeg
            options={DAY_OPTIONS}
            value={String(days)}
            onChange={(next) => go(kind, Number(next))}
            ariaLabel="选择统计天数"
          />
        </div>

        {error ? (
          <ErrorState message={error} onRetry={reloadTrend} />
        ) : !trend || !s ? (
          <TrendChartSkeleton kind={kind} />
        ) : s.count === 0 ? (
          <Empty>
            最近 {days} 天还没记过{KIND_NAMES[kind]}
          </Empty>
        ) : (
          <>
            <section className="r-card cr-chart-card">
              <div className="cr-chart-head">
                <b>
                  {KIND_NAMES[kind]}（{KIND_UNITS[kind]}）
                </b>
                {kind === 'bp' && (
                  <span className="cr-legend">
                    <i className="main" />
                    高压
                    <i className="second" />
                    低压
                  </span>
                )}
              </div>
              <Chart kind={kind} points={trend.points} start={trend.start} end={trend.end} />
              <p className="cr-chart-tip">
                {kind === 'bp' && '虚线是 140/90，超过就算血压偏高；'}
                {kind === 'glucose' && '虚线是 7.0，空腹超过就算偏高；'}
                {kind === 'hr' && '虚线之间（60～100）是正常范围；'}
                红点是异常，橙点要留意
              </p>
            </section>
            <div className="cr-stats">
              <div>
                <small>平均</small>
                <b>
                  {s.value?.avg}
                  {s.value2 ? `/${s.value2.avg}` : ''}
                </b>
              </div>
              <div>
                <small>最高</small>
                <b>
                  {s.value?.max}
                  {s.value2 ? `/${s.value2.max}` : ''}
                </b>
              </div>
              <div>
                <small>最低</small>
                <b>
                  {s.value?.min}
                  {s.value2 ? `/${s.value2.min}` : ''}
                </b>
              </div>
              <div>
                <small>异常</small>
                <b className={s.abnormal ? 'bad' : ''}>{s.abnormal} 次</b>
              </div>
            </div>
          </>
        )}

        <h3 className="r-sec-title">记录</h3>
        {rowsError ? (
          <ErrorState message={rowsError} onRetry={reloadRows} />
        ) : !rows ? (
          <TrendRowsSkeleton />
        ) : rows.length === 0 ? (
          <Empty>还没有记录</Empty>
        ) : (
          <ul className="cr-list">
            {rows.map((r) => (
              <li key={r.id}>
                <div className="cr-list-tx">
                  <b>{r.text}</b>
                  <small>
                    {timeText(r.measured_at)} · {r.source_name}
                    {r.note ? ` · ${r.note}` : ''}
                  </small>
                </div>
                <Pill tone={TONE[r.level]}>{r.level_name || r.level_text}</Pill>
                {meId !== undefined && r.recorded_by === meId && (
                  <button type="button" className="cr-del" aria-label="删掉这条" onClick={() => remove(r.id)}>
                    <Trash2 size={16} />
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

/** 趋势图骨架：图卡（标题「指标（单位）」照常，血压多一个图例；折线区按图的宽高比灰一块；底下一行说明）+ 平均/最高/最低/异常四格 */
function TrendChartSkeleton({ kind }: { kind: Kind }) {
  return (
    <Skeleton>
      <section className="r-card cr-chart-card">
        <div className="cr-chart-head">
          <b>
            {KIND_NAMES[kind]}（{KIND_UNITS[kind]}）
          </b>
          {kind === 'bp' && <Sk w={96} h={13} />}
        </div>
        <Sk w="100%" r={8} style={{ aspectRatio: '340 / 200' }} />
        <SkText widths={['92%', '24%']} size={13} gap={7} style={{ margin: '8px 4px 2px' }} />
      </section>
      <div className="cr-stats">
        {['平均', '最高', '最低', '异常'].map((t) => (
          <div key={t}>
            <small>{t}</small>
            <Sk w="70%" h={16} style={{ margin: '4px auto 0' }} />
          </div>
        ))}
      </div>
    </Skeleton>
  );
}

/** 记录列表骨架：白底列表 5 行（读数、时间·来源，右边状态标签） */
function TrendRowsSkeleton() {
  return (
    <Skeleton>
      <ul className="cr-list">
        {['34%', '28%', '36%', '30%', '32%'].map((w, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: 固定的占位行
          <li key={i}>
            <div className="cr-list-tx">
              <Sk w={w} h={18} style={{ margin: '3px 0' }} />
              <Sk w="50%" h={13} style={{ marginTop: 8 }} />
            </div>
            <Sk w={72} h={22} />
          </li>
        ))}
      </ul>
    </Skeleton>
  );
}
