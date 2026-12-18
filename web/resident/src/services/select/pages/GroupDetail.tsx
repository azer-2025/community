import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { Button, Emoji, ErrorState, Sk, Skeleton, SkText, useLoad, useToast } from '../../../components';
import { BillsHeader } from '../../bills/BillsUi';
import { type Group, getGroup, getMeta, joinGroup, withdrawGroup } from '../api';
import { Bar, leftText, Stepper, timeText, yuan } from '../parts';

const PASTEL_AV = [
  { bg: '#E7E0F6', fg: '#5B3A9E' },
  { bg: '#FBEFC8', fg: '#8A5A00' },
  { bg: '#E8DCE0', fg: '#623B46' },
  { bg: '#DCEBFA', fg: '#1D4ED8' },
  { bg: '#D6F3E7', fg: '#0F6B46' },
  { bg: '#FCE4D4', fg: '#A83F0E' },
];
function avTone(name: string) {
  let v = 0;
  for (const c of name) v = (v * 31 + (c.codePointAt(0) ?? 0)) >>> 0;
  return PASTEL_AV[v % PASTEL_AV.length];
}

/** 接龙详情：团什么、多少钱、几人成团、截止时间；完整接龙名单 1. 2. 3.；底部接龙（填份数）、改份数、撤回。 */
export default function GroupDetail() {
  const id = Number(useParams().id);
  const [meta] = useLoad(getMeta);
  const [loaded, reload, error] = useLoad(() => getGroup(id), [id]);
  const [g, setG] = useState<Group>();
  const [qty, setQty] = useState(1);
  const [busy, setBusy] = useState('');
  const toast = useToast();

  useEffect(() => {
    if (!loaded) return;
    setG(loaded);
    setQty(loaded.my_qty || 1);
  }, [loaded]);

  const act = async (kind: 'join' | 'withdraw') => {
    if (!g) return;
    if (kind === 'withdraw' && !window.confirm('确定撤回这个接龙吗？撤回后再接要排到最后。')) return;
    setBusy(kind);
    try {
      const next = kind === 'join' ? await joinGroup(g.id, qty) : await withdrawGroup(g.id);
      toast(kind === 'withdraw' ? '撤回了' : g.my_qty ? '份数改好了' : `接上了，你是第 ${next.people} 位`);
      setG(next);
      setQty(next.my_qty || 1);
    } catch (e) {
      toast((e as Error).message, 'err');
    } finally {
      setBusy('');
    }
  };

  const pct = g ? (g.people / g.target) * 100 : 0;
  const need = g ? g.target - g.people : 0;

  return (
    <div className="r-page sl-page bl-page">
      <BillsHeader title="实时接龙" />
      <div className="r-scroll sl-scroll with-bar">
        {error ? (
          <ErrorState message={error} onRetry={reload} />
        ) : !g ? (
          <Skeleton>
            <section className="sl-card sl-gd-head">
              <Sk w={64} h={64} r={20} />
              <SkText widths={['80%', '40%']} size={17} gap={10} style={{ flex: 1 }} />
            </section>
            <section className="sl-card">
              <Sk w="100%" h={8} />
              <SkText widths={['50%']} size={13} style={{ marginTop: 12 }} />
            </section>
            <section className="sl-card">
              <SkText widths={['60%', '54%', '64%', '50%']} size={15} gap={14} />
            </section>
          </Skeleton>
        ) : (
          <>
            <section className="sl-card sl-gd-head">
              <Emoji e={g.emoji} size={34} tile={64} color="#ff8a3d" />
              <div>
                <h1>{g.title}</h1>
                <p>
                  {g.starter_me ? '我' : `${g.starter.name}${g.starter.building ? ` · ${g.starter.building}` : ''}`}{' '}
                  发起 · {timeText(g.created_at)}
                </p>
              </div>
            </section>

            <section className="sl-card sl-gd-num">
              <div className="sl-gd-stats">
                <span>
                  <b>{yuan(g.price)}</b>
                  <small>每{g.unit}</small>
                </span>
                <span>
                  <b>{g.target}</b>
                  <small>人成团</small>
                </span>
                <span>
                  <b>{g.total_qty}</b>
                  <small>{g.unit}已接</small>
                </span>
              </div>
              <Bar p={pct} color={g.status === 'failed' ? '#aeaeb2' : g.status === 'formed' ? '#34c759' : '#ff8a3d'} />
              <p className={`sl-gd-state ${g.status}`}>
                {g.status === 'formed'
                  ? `已成团！${g.closed ? '' : '截止前还能接着接'}`
                  : g.status === 'failed'
                    ? '截止时没凑够人数，没成团'
                    : `已接 ${g.people} 人，还差 ${need} 人成团`}
                <span>
                  {g.closed ? '已截止' : leftText(g.deadline)} · {timeText(g.deadline)} 截止
                </span>
              </p>
            </section>

            {g.intro && (
              <section className="sl-card">
                <h2 className="sl-card-h">说明</h2>
                <p className="sl-intro">{g.intro}</p>
              </section>
            )}

            <section className="sl-card">
              <h2 className="sl-card-h">
                实时接龙
                <small>
                  {g.people} 人已接龙 · 共 {g.total_qty} {g.unit}
                </small>
              </h2>
              <ol className="sl-a-live-list">
                {[...g.joins].reverse().map((j) => {
                  const display = j.mine ? '我' : j.name;
                  const tone = avTone(display);
                  return (
                    <li key={j.no} className="sl-a-live-row">
                      <span className="sl-a-live-no">{j.no}</span>
                      <span className="sl-a-live-av" style={{ background: tone.bg, color: tone.fg }} aria-hidden="true">
                        {Array.from(display)[0] || '邻'}
                      </span>
                      <div className="sl-a-live-tx">
                        <b>
                          {display}
                          {j.building && <span>{j.building}</span>}
                          {j.starter && <i className="sl-tag orange">发起人</i>}
                        </b>
                        <small>
                          {g.title} · {timeText(j.at)}
                        </small>
                      </div>
                      <span className="sl-a-live-qty">+{j.qty}</span>
                    </li>
                  );
                })}
              </ol>
            </section>
            <p className="sl-foot">钱和货由发起人和接龙的邻居线下对接，平台不收钱</p>
          </>
        )}
      </div>
      {g && (
        <div className="sl-actbar">
          {g.closed ? (
            <Button block disabled>
              接龙已截止
            </Button>
          ) : (
            <>
              <span className="sl-actbar-qty">
                <small>接几{g.unit}</small>
                <Stepper value={qty} max={meta?.limits.join_qty ?? 20} onChange={setQty} />
              </span>
              {g.my_qty > 0 && !g.starter_me && (
                <Button kind="ghost" loading={busy === 'withdraw'} onClick={() => act('withdraw')}>
                  撤回
                </Button>
              )}
              <Button loading={busy === 'join'} disabled={g.my_qty === qty} onClick={() => act('join')}>
                {g.my_qty ? (g.my_qty === qty ? `已接 ${qty} ${g.unit}` : '改份数') : '立即接龙'}
              </Button>
            </>
          )}
        </div>
      )}
    </div>
  );
}
