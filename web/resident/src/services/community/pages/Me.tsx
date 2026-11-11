import { Award, Pencil } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Button, ErrorState, Loading, NavBar, useToast } from '../../../components';
import { yuan } from '../../../pay/api';
import {
  type BillOrder,
  type Card,
  getMeta,
  listFavorites,
  listOrders,
  listPosts,
  listThreads,
  type Me as MeT,
  type Meta,
  updateMe,
} from '../api';
import { ROOT } from '../Hub';
import { Avatar, Chips, Masonry, NoteCard, Sheet } from '../ui';

type Tab = 'notes' | 'helps' | 'favs' | 'helping' | 'orders';
const TABS: [Tab, string][] = [
  ['notes', '我的帖子'],
  ['helps', '我的求助'],
  ['helping', '我去帮的'],
  ['favs', '收藏'],
  ['orders', '买单'],
];

/** 我的社区：昵称、名字怎么显示、积分；我发的、收藏的、去帮忙的、买单记录（去评价） */
export default function Me() {
  const [meta, setMeta] = useState<Meta>();
  const [error, setError] = useState('');
  const [tab, setTab] = useState<Tab>('notes');
  const [editing, setEditing] = useState(false);
  useEffect(() => {
    getMeta().then(setMeta, (e: Error) => setError(e.message));
  }, []);
  return (
    <div className="r-page cm-mepage">
      <NavBar title="我的社区" />
      <div className="r-scroll">
        {error && <ErrorState message={error} />}
        {!meta && !error && <Loading />}
        {meta && (
          <>
            <Profile me={meta.me} onEdit={() => setEditing(true)} />
            <Chips className="cm-me-tabs" items={TABS} value={tab} onChange={setTab} />
            <List tab={tab} />
          </>
        )}
      </div>
      {editing && meta && (
        <EditSheet
          meta={meta}
          onClose={() => setEditing(false)}
          onSaved={(me) => {
            setMeta({ ...meta, me });
            setEditing(false);
          }}
        />
      )}
    </div>
  );
}

function Profile({ me, onEdit }: { me: MeT; onEdit: () => void }) {
  return (
    <section className="cm-profile">
      <Avatar person={me} size={60} />
      <div>
        <h2>
          {me.nickname}
          <button onClick={onEdit} aria-label="改昵称">
            <Pencil size={15} />
          </button>
        </h2>
        <p>
          别人看到的是「{me.nickname} · {me.where}」
        </p>
      </div>
      <div className="cm-points">
        <Award size={18} />
        <b>{me.points}</b>
        <small>社区积分</small>
      </div>
    </section>
  );
}

function EditSheet({ meta, onClose, onSaved }: { meta: Meta; onClose: () => void; onSaved: (me: MeT) => void }) {
  const [nickname, setNickname] = useState(meta.me.nickname);
  const [show, setShow] = useState(meta.me.name_show);
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  return (
    <Sheet title="我在社区里的样子" onClose={onClose}>
      <label className="cm-field title in-sheet">
        <input value={nickname} maxLength={meta.limits.nickname} onChange={(e) => setNickname(e.target.value)} />
        <small>{meta.limits.nickname - nickname.length}</small>
      </label>
      <div className="cm-seg wide">
        {Object.entries(meta.me.name_shows).map(([k, label]) => (
          <button key={k} className={show === k ? 'on' : ''} onClick={() => setShow(k as MeT['name_show'])}>
            {label}
          </button>
        ))}
      </div>
      <p className="cm-tip small">
        「楼栋单元」显示成「1栋 2 单元」，邻居更信任；「只显示邻居」连楼栋都不显示。门牌号和手机号一直不显示。
      </p>
      <Button
        block
        loading={busy}
        onClick={async () => {
          setBusy(true);
          try {
            onSaved(await updateMe({ nickname, name_show: show }));
            toast('改好了');
          } catch (e) {
            toast((e as Error).message, 'err');
          }
          setBusy(false);
        }}
      >
        保存
      </Button>
    </Sheet>
  );
}

type Row =
  | { t: 'cards'; items: Card[] }
  | { t: 'threads'; items: Awaited<ReturnType<typeof listThreads>> }
  | { t: 'orders'; items: BillOrder[] };

function List({ tab }: { tab: Tab }) {
  const [data, setData] = useState<Row>();
  const [error, setError] = useState('');
  const nav = useNavigate();
  useEffect(() => {
    setData(undefined);
    setError('');
    const load: Promise<Row> =
      tab === 'notes'
        ? listPosts({ kind: 'note', mine: true }).then((r) => ({ t: 'cards', items: r.items }))
        : tab === 'helps'
          ? listPosts({ kind: 'help', mine: true }).then((r) => ({ t: 'cards', items: r.items }))
          : tab === 'favs'
            ? listFavorites().then((r) => ({ t: 'cards', items: r.items }))
            : tab === 'helping'
              ? listThreads().then((items) => ({ t: 'threads', items }))
              : listOrders().then((items) => ({ t: 'orders', items }));
    load.then(setData, (e: Error) => setError(e.message));
  }, [tab]);
  if (error) return <ErrorState message={error} />;
  if (!data) return <Loading />;
  if (data.items.length === 0) return <p className="cm-empty">{EMPTY[tab]}</p>;
  if (data.t === 'threads')
    return (
      <div className="cm-group">
        {data.items.map((x) => (
          <button key={x.id} className="cm-row" onClick={() => nav(`${ROOT}/thread/${x.id}`)}>
            <span className="cm-status">{x.post.status_name}</span>
            <b>{x.post.title}</b>
            {x.chosen && <em>选了你</em>}
          </button>
        ))}
      </div>
    );
  if (data.t === 'orders')
    return (
      <div className="cm-group">
        {data.items.map((o) => (
          <div key={o.id} className="cm-row static">
            <div>
              <b>{o.shop.name}</b>
              <small>
                ¥{yuan(o.amount_fen)} · {o.paid_at?.slice(5, 10).replace('-', ' 月 ')} 日
              </small>
            </div>
            {o.reviewed ? (
              <span className="cm-row-note">已评价</span>
            ) : o.review_block ? (
              <span className="cm-row-note">{o.review_block}</span>
            ) : (
              <Button kind="ghost" onClick={() => nav(`${ROOT}/review/${o.id}`)}>
                去评价
              </Button>
            )}
          </div>
        ))}
      </div>
    );
  if (tab === 'helps')
    return (
      <div className="cm-group">
        {data.items.map((c) => (
          <button key={c.id} className="cm-row" onClick={() => nav(`${ROOT}/post/${c.id}`)}>
            <span className="cm-status">{c.status_name}</span>
            <b>{c.title}</b>
          </button>
        ))}
      </div>
    );
  return (
    <Masonry
      items={data.items}
      render={(c, i) => <NoteCard key={c.id} c={c} i={i} onOpen={() => nav(`${ROOT}/post/${c.id}`)} />}
    />
  );
}

const EMPTY: Record<Tab, string> = {
  notes: '还没发过帖子',
  helps: '还没发过求助',
  helping: '还没去帮过邻居',
  favs: '还没收藏过',
  orders: '还没在附近的店用平台买过单',
};
