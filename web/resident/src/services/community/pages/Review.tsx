import { Star } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { Button, ErrorState, NavBar, Sk, Skeleton, SkText, useToast } from '../../../components';
import { yuan } from '../../../pay/api';
import { addReview, type BillOrder, getNearbyMeta, getOrder, NEARBY, type NearbyMeta, uploadPhoto } from '../api';
import { ROOT } from '../Hub';
import { PhotoPicker, type PickedPhoto } from '../ui';

const WORDS = ['', '很差', '一般', '还行', '不错', '超赞'];

/** 写评价：只有付过款的买单能评（店铺页、买单成功页、我的社区「买单」进来） */
export default function Review() {
  const id = Number(useParams().orderId);
  const [order, setOrder] = useState<BillOrder>();
  const [meta, setMeta] = useState<NearbyMeta>();
  const [error, setError] = useState('');
  const [rating, setRating] = useState(0);
  const [body, setBody] = useState('');
  const [photos, setPhotos] = useState<PickedPhoto[]>([]);
  const [busy, setBusy] = useState('');
  const kept = useRef(photos);
  kept.current = photos;
  const toast = useToast();
  const nav = useNavigate();
  useEffect(() => {
    Promise.all([getOrder(id), getNearbyMeta()]).then(
      ([o, m]) => {
        setOrder(o);
        setMeta(m);
      },
      (e: Error) => setError(e.message),
    );
    return () => {
      for (const p of kept.current) URL.revokeObjectURL(p.url);
    };
  }, [id]);

  const frame = (child: React.ReactNode, bar?: React.ReactNode) => (
    <div className="r-page cm-compose">
      <NavBar title="写评价" />
      <div className="r-scroll">{child}</div>
      {bar}
    </div>
  );
  if (error) return frame(<ErrorState message={error} />);
  if (!order || !meta)
    return frame(
      // 骨架：店名和消费那张小卡、五颗星 + 提示、写评价的框、加照片的格、最底一行说明
      <Skeleton>
        <div className="cm-card cm-rv-shop">
          <Sk w={130} h={15} style={{ margin: '3px 0' }} />
          <Sk w={150} h={11} style={{ marginTop: 8 }} />
        </div>
        <div className="cm-card">
          <div className="cm-rate-pick">
            {[1, 2, 3, 4, 5].map((i) => (
              <Sk key={i} w={34} h={34} r={9} />
            ))}
            <Sk w={64} h={13} />
          </div>
          <SkText widths={['78%', '52%']} size={15} gap={12} style={{ marginTop: 18, minHeight: 168 }} />
          <div className="cm-picks">
            <Sk w="100%" r={10} style={{ aspectRatio: '1', height: 'auto' }} />
          </div>
        </div>
        <SkText widths={['84%', '30%']} size={11} gap={8} style={{ margin: '14px 20px 0' }} />
      </Skeleton>,
      <div className="cm-cbar">
        <Button block disabled>
          发布评价
        </Button>
      </div>,
    );
  const block = order.reviewed ? '这笔已经评价过了' : order.review_block;
  if (block) return frame(<p className="cm-empty">{block}</p>);

  const submit = async () => {
    if (!rating) return toast('先打个星', 'err');
    if (!body.trim()) return toast('说说这家店怎么样', 'err');
    try {
      const ids: number[] = [];
      for (const [i, p] of photos.entries()) {
        setBusy(`传照片 ${i + 1}/${photos.length}`);
        ids.push(await uploadPhoto(NEARBY, p.blob));
      }
      setBusy('提交中');
      await addReview(order.id, { rating, body: body.trim(), file_ids: ids });
      toast('评价发出去了，谢谢你');
      nav(`${ROOT}/shop/${order.shop.id}`, { replace: true });
    } catch (e) {
      toast((e as Error).message, 'err');
      setBusy('');
    }
  };

  return frame(
    <>
      <div className="cm-card cm-rv-shop">
        <b>{order.shop.name}</b>
        <small>
          消费 ¥{yuan(order.amount_fen)} · {order.paid_at?.slice(5, 10).replace('-', ' 月 ')} 日
        </small>
      </div>
      <div className="cm-card">
        <div className="cm-rate-pick">
          {[1, 2, 3, 4, 5].map((i) => (
            <button key={i} className={i <= rating ? 'on' : ''} onClick={() => setRating(i)} aria-label={`${i} 星`}>
              <Star size={34} strokeWidth={1.4} />
            </button>
          ))}
          <span>{WORDS[rating] || '点星星打分'}</span>
        </div>
        <textarea
          className="cm-field body"
          rows={6}
          value={body}
          maxLength={meta.limits.review}
          onChange={(e) => setBody(e.target.value)}
          placeholder="味道、服务、环境、价格怎么样？说说你的真实感受，给邻居参考"
        />
        <PhotoPicker photos={photos} max={meta.limits.images} onChange={setPhotos} onError={(m) => toast(m, 'err')} />
      </div>
      <p className="cm-tip small">评价会带「消费后评价」标记，显示你的社区昵称，不显示门牌号和手机号。</p>
    </>,
    <div className="cm-cbar">
      <Button block loading={!!busy} onClick={submit}>
        {busy || '发布评价'}
      </Button>
    </div>,
  );
}
