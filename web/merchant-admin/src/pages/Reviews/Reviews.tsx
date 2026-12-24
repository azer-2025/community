import { Star } from 'lucide-react';
import { useState } from 'react';
import { ApiError } from '../../api/client';
import { getReviews, type ReviewItem, replyReview } from '../../api/shop';
import { useShopLive } from '../../api/shopLive';
import { Badge, Card, Empty, Loading, Modal, PageHead, Presence, useLoad, useToast } from '../../components';
import { fmtTime } from '../../format';
import { useSession } from '../../session';
import './reviews.css';

export default function Reviews() {
  const { me } = useSession();
  const toast = useToast();
  const [lowOnly, setLowOnly] = useState(false);
  const [unreplied, setUnreplied] = useState(false);
  const [storeId, setStoreId] = useState<number | undefined>();
  const [replying, setReplying] = useState<ReviewItem | null>(null);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);

  const [data, reload, error] = useLoad(
    () => getReviews({ stars_max: lowOnly ? 3 : undefined, unreplied, store_id: storeId }),
    [lowOnly, unreplied, storeId],
  );
  useShopLive(reload);

  if (!data) {
    if (error)
      return (
        <div className="page">
          <PageHead title="售后评价" />
          <Empty>
            {error}{' '}
            <button className="btn sm" onClick={reload}>
              重试
            </button>
          </Empty>
        </div>
      );
    return <Loading />;
  }
  const { summary, items } = data;

  const openReply = (r: ReviewItem) => {
    setReplying(r);
    setText(r.reply || r.draft || '');
  };

  const submit = () => {
    if (!replying || !text.trim()) return;
    setBusy(true);
    replyReview(replying, text.trim()).then(
      () => {
        setBusy(false);
        setReplying(null);
        toast('回复已发出，居民端能看到');
        reload();
      },
      (e: unknown) => {
        setBusy(false);
        toast(e instanceof ApiError ? e.message : '回复没有发出去', 'err');
      },
    );
  };

  return (
    <div className="page">
      <PageHead
        title="售后评价"
        sub="线上下单与到店买单的真实评价都在这里，新评价会实时进来；3 星及以下是差评，回复后居民能看到。"
        actions={
          <button className="btn" onClick={reload}>
            刷新
          </button>
        }
      />

      <div className="stats">
        <ReviewStat label="评价数" value={summary.count} unit="条" />
        <ReviewStat
          label="平均分"
          value={summary.avg === null ? '—' : summary.avg}
          unit={summary.avg === null ? '' : '分'}
        />
        <ReviewStat label="差评" value={summary.low} unit="条" />
        <ReviewStat label="未回复差评" value={summary.low_unreplied} unit="条" />
      </div>

      <Card>
        <div className="toolbar reviews-toolbar">
          <label className="switch-row">
            <input
              type="checkbox"
              className="switch"
              checked={lowOnly}
              onChange={(e) => setLowOnly(e.target.checked)}
            />
            只看差评
          </label>
          <label className="switch-row">
            <input
              type="checkbox"
              className="switch"
              checked={unreplied}
              onChange={(e) => setUnreplied(e.target.checked)}
            />
            只看没回复的
          </label>
          {me.merchant.store_list.length > 1 && (
            <select
              className="input sm"
              value={storeId ?? ''}
              onChange={(e) => setStoreId(e.target.value ? Number(e.target.value) : undefined)}
            >
              <option value="">全部门店</option>
              {me.merchant.store_list.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          )}
        </div>
      </Card>

      {items.length === 0 ? (
        <Card>
          <Empty>{lowOnly || unreplied ? '没有符合条件的评价' : '还没有居民评价'}</Empty>
        </Card>
      ) : (
        <div className="review-list">
          {items.map((r) => (
            <Card key={`${r.source}-${r.id}`}>
              <div className="review-head">
                <div className="review-stars" role="img" aria-label={`${r.stars} 星`}>
                  {[1, 2, 3, 4, 5].map((n) => (
                    <Star
                      key={n}
                      size={16}
                      className={n <= r.stars ? 'on' : ''}
                      fill={n <= r.stars ? 'currentColor' : 'none'}
                    />
                  ))}
                </div>
                <Badge tone={r.low ? 'red' : 'green'}>{r.low ? '差评' : '好评'}</Badge>
                <Badge>{r.source_name}</Badge>
                <span className="muted small">
                  {r.store} · {r.who} · {fmtTime(r.created_at)}
                </span>
                {!r.reply && <Badge tone="orange">未回复</Badge>}
              </div>
              {r.text && <p className="review-text">{r.text}</p>}
              {r.items.length > 0 && <div className="sub muted">买了：{r.items.join('、')}</div>}
              {r.reply ? (
                <div className="review-reply">
                  <strong>商家回复</strong>
                  <p>{r.reply}</p>
                </div>
              ) : (
                r.draft && (
                  <div className="review-draft">
                    <strong>AI 拟的回复（还没发）</strong>
                    <p>{r.draft}</p>
                  </div>
                )
              )}
              <div className="review-actions">
                <button className="btn sm" onClick={() => openReply(r)}>
                  {r.reply ? '修改回复' : '回复'}
                </button>
              </div>
            </Card>
          ))}
        </div>
      )}

      <Presence>
        {replying && (
          <Modal
            title="回复评价"
            width={560}
            onClose={() => setReplying(null)}
            footer={
              <>
                <button className="btn" onClick={() => setReplying(null)}>
                  取消
                </button>
                <button className="btn primary" disabled={busy || !text.trim()} onClick={submit}>
                  {busy ? '发送中…' : '发出回复'}
                </button>
              </>
            }
          >
            <p className="muted">
              {replying.who} · {replying.stars} 星 · {fmtTime(replying.created_at)}
            </p>
            {replying.text && <blockquote className="review-quote">{replying.text}</blockquote>}
            <textarea
              className="input review-input"
              placeholder="写一句回复，礼貌、具体就好"
              maxLength={500}
              value={text}
              onChange={(e) => setText(e.target.value)}
            />
          </Modal>
        )}
      </Presence>
    </div>
  );
}

function ReviewStat({ label, value, unit }: { label: string; value: number | string; unit: string }) {
  return (
    <div className="stat">
      <span className="stat-label">{label}</span>
      <strong>
        {value}
        {unit && <small>{unit}</small>}
      </strong>
    </div>
  );
}
