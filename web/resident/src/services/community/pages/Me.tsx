import { Pencil } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { AppleChipGroup, Button, Emoji, ErrorState, NavBar, Sk, Skeleton, SkText, useToast } from '../../../components';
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
import { Avatar, Chips, coverRatio, Masonry, NoteCard, Sheet } from '../ui';

type Tab = 'notes' | 'helps' | 'favs' | 'helping' | 'orders';
const STATUS_TONE: Record<string, string> = { open: 'blue', taken: 'orange', solved: 'green', closed: 'gray' };
const TABS: [Tab, string][] = [
  ['notes', '我的帖子'],
  ['helps', '我的需求'],
  ['helping', '我接的'],
  ['favs', '收藏'],
  ['orders', '买单'],
];

/** 我的社区：昵称、名字怎么显示、积分；我发的、收藏的、我接的需求、买单记录（去评价） */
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
        {!meta && !error && <MeSkeleton />}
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
        <Emoji e="🏅" size={20} />
        <b>{me.points}</b>
        <small>邻里互助积分</small>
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
      <AppleChipGroup
        ariaLabel="展示方式"
        variant="track"
        fullWidth
        options={Object.entries(meta.me.name_shows).map(([k, label]) => ({ value: k as MeT['name_show'], label }))}
        value={show}
        onChange={setShow}
      />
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
  if (!data) return <ListSkeleton tab={tab} />;
  if (data.items.length === 0) return <p className="cm-empty">{EMPTY[tab]}</p>;
  if (data.t === 'threads')
    return (
      <div className="cm-group">
        {data.items.map((x) => (
          <button key={x.id} className="cm-row" onClick={() => nav(`${ROOT}/thread/${x.id}`)}>
            <span className={`cm-status t-${STATUS_TONE[x.post.status] ?? 'gray'}`}>{x.post.status_name}</span>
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
          <button
            key={c.id}
            className="cm-row"
            onClick={() => nav(`${ROOT}/post/${c.id}`, { state: { kind: 'help' } })}
          >
            <span className={`cm-status t-${STATUS_TONE[c.status] ?? 'gray'}`}>{c.status_name}</span>
            <b>{c.title}</b>
          </button>
        ))}
      </div>
    );
  return (
    <Masonry
      items={data.items}
      render={(c, i) => (
        <NoteCard
          key={c.id}
          c={c}
          i={i}
          onOpen={() => nav(`${ROOT}/post/${c.id}`, { state: { kind: 'note', ratio: c.cover ? coverRatio(c) : 0 } })}
        />
      )}
    />
  );
}

const EMPTY: Record<Tab, string> = {
  notes: '还没发过帖子',
  helps: '还没发过需求',
  helping: '还没接过需求',
  favs: '还没收藏过',
  orders: '还没在附近的店用平台买过单',
};

/** 我的社区整页的骨架（社区资料还没回来）：资料卡（头像、昵称、一行说明、积分）、五个标签、下面「我的帖子」两列卡片 */
function MeSkeleton() {
  return (
    <Skeleton>
      <section className="cm-profile">
        <Sk w={60} h={60} />
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <Sk w={110} h={19} style={{ marginBottom: 4 }} />
          <SkText widths={['100%', '30%']} size={12} gap={6} />
        </div>
        <div className="cm-points" style={{ gap: 5 }}>
          <Sk w={20} h={20} />
          <Sk w={30} h={18} r={6} />
          <Sk w={44} h={10} />
        </div>
      </section>
      <div className="cm-chips cm-me-tabs">
        {[72, 72, 58, 44, 44].map((w, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: 固定的占位条
          <Sk key={i} w={w} h={30} />
        ))}
      </div>
      <MyNotesBlocks />
    </Skeleton>
  );
}

/** 我的帖子 / 收藏：两列帖子卡，各两张 */
function MyNotesBlocks() {
  return (
    <div className="cm-mason">
      {[
        [1.2, 0.9],
        [0.9, 1.15],
      ].map((col, k) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: 两列固定
        <div key={k}>
          {col.map((r, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: 占位
            <div key={i} className="cm-note">
              <Sk w="100%" r={0} className="cm-img-sk" style={{ aspectRatio: `1 / ${r}`, height: 'auto' }} />
              <SkText widths={['86%', '50%']} size={13} gap={7} style={{ margin: '10px 10px 0' }} />
              <footer>
                <Sk w={18} h={18} />
                <Sk w={52} h={11} />
              </footer>
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}

/** 切标签后列表的骨架，按这一栏的样子画：帖子 / 收藏是两列卡片；我的需求、我接的是一组「状态 + 标题」行；买单是「店名、金额日期 + 去评价」行 */
function ListSkeleton({ tab }: { tab: Tab }) {
  if (tab === 'notes' || tab === 'favs')
    return (
      <Skeleton>
        <MyNotesBlocks />
      </Skeleton>
    );
  return (
    <Skeleton className="cm-group">
      {[0, 1, 2].map((i) =>
        tab === 'orders' ? (
          <div key={i} className="cm-row static">
            <div style={{ display: 'flex', flexDirection: 'column', gap: 7 }}>
              <Sk w={[120, 96, 140][i]} h={15} />
              <Sk w={110} h={11} />
            </div>
            <Sk w={72} h={32} />
          </div>
        ) : (
          <div key={i} className="cm-row">
            <Sk w={46} h={20} r={6} />
            <Sk w={['62%', '48%', '56%'][i]} h={15} />
          </div>
        ),
      )}
    </Skeleton>
  );
}
