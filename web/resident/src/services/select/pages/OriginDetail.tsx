import { useNavigate, useParams } from 'react-router-dom';
import { Button, Emoji, ErrorState, Sk, Skeleton, SkText, useLoad } from '../../../components';
import { BillsHeader } from '../../bills/BillsUi';
import { BASE, getOrigin } from '../api';
import { Art, dateText, timeText } from '../parts';

/** 一样商品的溯源：产地和基地、采摘日期、检测报告（每项结果和结论）、采摘 → 冷链 → 到站 → 上架的时间轴。 */
export default function OriginDetail() {
  const id = Number(useParams().id);
  const [p, reload, error] = useLoad(() => getOrigin(id), [id]);
  const o = p?.origin;
  const nav = useNavigate();

  return (
    <div className="r-page sl-page bl-page">
      <BillsHeader title="产地溯源" />
      <div className="r-scroll sl-scroll with-bar">
        {error ? (
          <ErrorState message={error} onRetry={reload} />
        ) : !p || !o ? (
          <Skeleton>
            <section className="sl-card sl-od-head">
              <Sk w={72} h={72} r={23} />
              <span className="sl-or-tx">
                <SkText widths={['50%', '76%']} size={15} gap={9} />
              </span>
            </section>
            <section className="sl-card">
              <SkText widths={['40%', '86%', '70%', '60%']} size={14} gap={14} />
            </section>
            <section className="sl-card">
              <SkText widths={['36%', '90%', '90%', '90%']} size={14} gap={14} />
            </section>
          </Skeleton>
        ) : (
          <>
            <section className="sl-card sl-od-head">
              <Art e={p.emoji} color={p.color} size={72} />
              <span className="sl-or-tx">
                <b>{p.name}</b>
                <small>{p.spec}</small>
                <em>
                  <Emoji e="✅" size={13} />
                  {o.verdict}
                </em>
              </span>
            </section>

            <section className="sl-card">
              <h2 className="sl-card-h">从哪来</h2>
              <dl className="sl-facts">
                <div>
                  <Emoji e="📍" size={18} tile={34} color="#34c759" />
                  <dt>产地</dt>
                  <dd>{o.place}</dd>
                </div>
                <div>
                  <Emoji e="🏡" size={18} tile={34} color="#ff9500" />
                  <dt>基地</dt>
                  <dd>
                    {o.farm}
                    {o.farmer && ` · ${o.farmer}`}
                  </dd>
                </div>
                <div>
                  <Emoji e="📅" size={18} tile={34} color="#3370ff" />
                  <dt>{o.made_kind}日期</dt>
                  <dd>{dateText(o.made_on)}</dd>
                </div>
              </dl>
              {o.story && <p className="sl-intro">{o.story}</p>}
            </section>

            <section className="sl-card">
              <h2 className="sl-card-h">
                检测报告
                <small>{o.report_no}</small>
              </h2>
              <table className="sl-checks">
                <thead>
                  <tr>
                    <th>检测项</th>
                    <th>结果</th>
                  </tr>
                </thead>
                <tbody>
                  {o.checks.map((c) => (
                    <tr key={c.item}>
                      <td>{c.item}</td>
                      <td>
                        <Emoji e="✅" size={13} /> {c.result}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <p className="sl-verdict">
                <Emoji e="🧪" size={16} />
                <span>
                  {o.lab}：{o.verdict}
                </span>
              </p>
            </section>

            <section className="sl-card">
              <h2 className="sl-card-h">一路过来</h2>
              <ol className="sl-steps">
                {o.steps.map((s, i) => (
                  <li key={s.step} className={i === o.steps.length - 1 ? 'last' : ''}>
                    <i />
                    <div>
                      <b>{s.step}</b>
                      <small>{timeText(s.at)}</small>
                      <p>{s.text}</p>
                    </div>
                  </li>
                ))}
              </ol>
            </section>
            <p className="sl-foot">溯源和检测信息由社区运营上架时填写，有疑问可以到东门社区服务站问</p>
          </>
        )}
      </div>
      {p && (
        <div className="sl-actbar">
          <Button block onClick={() => nav(`${BASE}/product/${p.id}`)}>
            {p.kind === 'gift' ? '去订这个礼盒' : '去订这样'}
          </Button>
        </div>
      )}
    </div>
  );
}
