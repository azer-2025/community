import { Hand, MapPin, Phone, Sparkles } from 'lucide-react';
import { useState } from 'react';
import { useParams } from 'react-router-dom';
import { Button, ErrorState, NavBar, Pill, Sk, Skeleton, SkText, useLoad, useToast } from '../../../components';
import {
  ago,
  chooseWant,
  getItem,
  type Item as ItemT,
  markSold,
  priceText,
  releaseItem,
  takeOff,
  wantItem,
  withdrawWant,
} from '../api';
import { CategoryArt } from '../parts';

const TONE = { on: 'green', reserved: 'orange', sold: 'gray', off: 'gray' } as const;

/** 闲置详情：照片、价钱、成色、自提地点。买家点「我想要」留言；卖家看到想要的人、选一个、换人、标记已出、下架。 */
export default function Item() {
  const { id = '' } = useParams();
  const [item, reload, error] = useLoad(() => getItem(id), [id]);
  const [data, setData] = useState<ItemT>();
  const cur = data?.id === Number(id) ? data : item;
  return (
    <div className="r-page sw-page">
      <NavBar title="闲置详情" />
      {error ? (
        <div className="r-scroll">
          <ErrorState message={error} onRetry={reload} />
        </div>
      ) : !cur ? (
        <ItemSkeleton />
      ) : (
        <Body item={cur} onChange={setData} />
      )}
    </div>
  );
}

function Body({ item, onChange }: { item: ItemT; onChange: (i: ItemT) => void }) {
  const toast = useToast();
  const [busy, setBusy] = useState('');
  const [note, setNote] = useState(item.my_want?.note ?? '');
  const [asking, setAsking] = useState(false);

  const run = async (key: string, job: () => Promise<ItemT>, ok: string) => {
    setBusy(key);
    try {
      onChange(await job());
      toast(ok);
      setAsking(false);
    } catch (e) {
      toast((e as Error).message, 'err');
    } finally {
      setBusy('');
    }
  };

  const mine = item.mine;
  const w = item.my_want;
  const open = item.status === 'on';
  return (
    <>
      <div className="r-scroll sw-scroll">
        <div className="sw-gallery">
          {item.photos.length ? (
            item.photos.map((p) => <img key={p.id} src={p.url} alt="" />)
          ) : (
            <div className="sw-gallery-empty">
              <CategoryArt category={item.category} size={64} />
            </div>
          )}
        </div>
        <section className="sw-head">
          <div className="sw-price-big">
            <b className={item.free ? 'free' : ''}>{priceText(item.price)}</b>
            <Pill tone={TONE[item.status]}>{item.status_text}</Pill>
          </div>
          <h1>{item.title}</h1>
          <div className="sw-tags">
            <span>{item.category_text}</span>
            <span>{item.condition_text}</span>
            {item.ai_assisted && (
              <span className="ai">
                <Sparkles size={12} />
                AI 识别估价
              </span>
            )}
          </div>
          {item.description && <p className="sw-desc">{item.description}</p>}
          <dl className="sw-meta">
            <div>
              <dt>卖家</dt>
              <dd>
                {item.building} · {item.seller}
                {mine && '（我）'}
              </dd>
            </div>
            {item.pickup && (
              <div>
                <dt>自提</dt>
                <dd>
                  <MapPin size={14} />
                  {item.pickup}
                </dd>
              </div>
            )}
            <div>
              <dt>发布</dt>
              <dd>{ago(item.created_at)}</dd>
            </div>
          </dl>
          <p className="sw-note left">{item.pay}，一期不在线上收钱。</p>
        </section>

        {mine ? (
          <section className="sw-section">
            <h2>
              想要的邻居 <small>{item.wants?.length ?? 0}</small>
            </h2>
            {!item.wants?.length ? (
              <p className="sw-empty-line">还没人点「我想要」，有人想要会给你发消息。</p>
            ) : (
              <ul className="sw-wants">
                {item.wants.map((x) => (
                  <li key={x.id} className={x.status}>
                    <div>
                      <b>
                        {x.building} · {x.name}
                      </b>
                      <small>{ago(x.created_at)}</small>
                      {x.note && <p>{x.note}</p>}
                      {x.phone && (
                        <a className="sw-phone" href={`tel:${x.phone}`}>
                          <Phone size={14} />
                          {x.phone}
                        </a>
                      )}
                    </div>
                    {x.status === 'chosen' ? (
                      <Pill tone="orange">已选</Pill>
                    ) : open && x.status === 'waiting' ? (
                      <Button
                        kind="ghost"
                        loading={busy === `c${x.id}`}
                        onClick={() => run(`c${x.id}`, () => chooseWant(item.id, x.id), '选好了，打电话约个时间吧')}
                      >
                        选 TA
                      </Button>
                    ) : (
                      <Pill>{x.status_text}</Pill>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </section>
        ) : (
          w &&
          w.status !== 'withdrawn' && (
            <section className="sw-section">
              <h2>我的留言</h2>
              <div className={`sw-mine ${w.status}`}>
                <Pill tone={w.status === 'chosen' ? 'green' : w.status === 'passed' ? 'gray' : 'blue'}>
                  {w.status_text}
                </Pill>
                {w.note && <p>{w.note}</p>}
                {item.seller_phone && (
                  <a className="sw-phone" href={`tel:${item.seller_phone}`}>
                    <Phone size={14} />
                    卖家电话 {item.seller_phone}
                  </a>
                )}
              </div>
            </section>
          )
        )}

        {asking && (
          <section className="sw-section">
            <h2>给卖家留个言</h2>
            <textarea
              className="sw-textarea"
              rows={3}
              value={note}
              maxLength={100}
              placeholder="什么时候方便来拿，比如：今晚七点后"
              onChange={(e) => setNote(e.target.value)}
            />
          </section>
        )}
      </div>

      <div className="sw-bar row">
        {mine ? (
          item.status === 'sold' || item.status === 'off' ? (
            <p className="sw-done">{item.status === 'sold' ? '这件已经出了' : '这件已经下架'}</p>
          ) : (
            <>
              {item.status === 'reserved' ? (
                <Button
                  kind="ghost"
                  loading={busy === 'r'}
                  onClick={() => run('r', () => releaseItem(item.id), '已回到在售，可以再选一个人')}
                >
                  换一个人
                </Button>
              ) : (
                <Button kind="ghost" loading={busy === 'o'} onClick={() => run('o', () => takeOff(item.id), '已下架')}>
                  下架
                </Button>
              )}
              <Button loading={busy === 's'} onClick={() => run('s', () => markSold(item.id), '恭喜，出掉了')}>
                标记已出
              </Button>
            </>
          )
        ) : w && (w.status === 'waiting' || w.status === 'chosen') && !asking ? (
          <>
            <Button
              kind="ghost"
              loading={busy === 'w'}
              onClick={async () => {
                setBusy('w');
                try {
                  await withdrawWant(w.id);
                  onChange(await getItem(item.id));
                  toast('撤回了');
                } catch (e) {
                  toast((e as Error).message, 'err');
                } finally {
                  setBusy('');
                }
              }}
            >
              不要了
            </Button>
            {w.status === 'waiting' && <Button onClick={() => setAsking(true)}>改留言</Button>}
          </>
        ) : open ? (
          asking ? (
            <>
              <Button kind="ghost" onClick={() => setAsking(false)}>
                取消
              </Button>
              <Button
                loading={busy === 'want'}
                onClick={() => run('want', () => wantItem(item.id, note.trim()), '告诉卖家了，等 TA 选人')}
              >
                发给卖家
              </Button>
            </>
          ) : (
            <Button block onClick={() => setAsking(true)}>
              <Hand size={18} />
              我想要
            </Button>
          )
        ) : (
          <p className="sw-done">{item.status === 'reserved' ? '卖家已经约好人了' : '这件已经不在了'}</p>
        )}
      </div>
    </>
  );
}

/** 详情：大图、白卡（价钱+状态、标题、分类成色标签、描述、卖家/自提/发布三行、付款说明），底部一个大按钮 */
function ItemSkeleton() {
  return (
    <>
      <Skeleton className="r-scroll sw-scroll">
        <div className="sw-sk-gallery">
          <Sk w="100%" h={220} r={16} />
        </div>
        <section className="sw-head">
          <div className="sw-price-big">
            <Sk w={72} h={30} r={6} />
            <Sk w={44} h={22} r={11} />
          </div>
          <Sk w="72%" h={19} r={6} style={{ marginTop: 10 }} />
          <div className="sw-tags">
            <Sk w={40} h={20} r={6} />
            <Sk w={48} h={20} r={6} />
          </div>
          <SkText widths={['94%', '40%']} size={16} gap={13} style={{ marginTop: 18 }} />
          <dl className="sw-meta">
            {['52%', '64%', '30%'].map((w) => (
              <div key={w} className="sw-sk-meta">
                <Sk w={30} h={15} />
                <Sk w={w} h={15} />
              </div>
            ))}
          </dl>
          <Sk w="66%" h={12} style={{ margin: '14px auto 0' }} />
        </section>
      </Skeleton>
      <div className="sw-bar row">
        <Sk w="100%" h={44} r={12} />
      </div>
    </>
  );
}
