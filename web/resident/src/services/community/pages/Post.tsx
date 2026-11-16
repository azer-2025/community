import {
  CheckCircle2,
  ChevronLeft,
  HandHeart,
  MessageCircle,
  MoreHorizontal,
  Send,
  Star,
  Store,
  Trash2,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import { Button, Emoji, ErrorState, Sk, Skeleton, SkText, useToast } from '../../../components';
import {
  addComment,
  ago,
  type Comment,
  deleteComment,
  deletePost,
  getMeta,
  getPost,
  listComments,
  type Meta,
  moveHelp,
  offerHelp,
  type Post as PostT,
  react,
  reportPost,
  SHOPS,
} from '../api';
import { ROOT } from '../Hub';
import { kindLook } from '../opc/Needs';
import { Avatar, LikeHeart, Sheet } from '../ui';

const STATUS_TONE: Record<string, string> = { open: 'blue', taken: 'orange', solved: 'green', closed: 'gray' };

export default function Post() {
  const id = Number(useParams().id);
  const [post, setPost] = useState<PostT>();
  const [meta, setMeta] = useState<Meta>();
  const [comments, setComments] = useState<Comment[]>();
  const [error, setError] = useState('');
  const load = () => {
    setError('');
    Promise.all([getPost(id), listComments(id), getMeta()]).then(
      ([p, c, m]) => {
        setPost(p);
        setComments(c);
        setMeta(m);
      },
      (e: Error) => setError(e.message),
    );
  };
  useEffect(load, [id]);

  if (error) return <Frame>{<ErrorState message={error} onRetry={load} />}</Frame>;
  if (!post || !comments || !meta) return <PostSkeleton />;
  return <Detail post={post} setPost={setPost} comments={comments} setComments={setComments} meta={meta} />;
}

function Frame({
  children,
  right,
  help,
}: {
  children: React.ReactNode;
  right?: React.ReactNode;
  /** 需求：浅灰底 + 白卡片，主色是需求分类的颜色 */
  help?: string;
}) {
  const nav = useNavigate();
  const back = () => ((window.history.state as { idx?: number } | null)?.idx ? nav(-1) : nav(`${ROOT}/`));
  return (
    <div
      className={`r-page cm-detail${help ? ' is-help' : ''}`}
      style={help ? ({ '--c': kindLook(help).color } as React.CSSProperties) : undefined}
    >
      <header className="cm-dnav">
        <button aria-label="返回" onClick={back}>
          <ChevronLeft size={26} strokeWidth={2} />
        </button>
        {right}
      </header>
      {children}
    </div>
  );
}

function Detail({
  post,
  setPost,
  comments,
  setComments,
  meta,
}: {
  post: PostT;
  setPost: (p: PostT) => void;
  comments: Comment[];
  setComments: (c: Comment[]) => void;
  meta: Meta;
}) {
  const toast = useToast();
  const nav = useNavigate();
  const [text, setText] = useState('');
  const [replyTo, setReplyTo] = useState<Comment | null>(null);
  const [sending, setSending] = useState(false);
  const [menu, setMenu] = useState(false);
  const [reporting, setReporting] = useState(false);
  const [solving, setSolving] = useState(false);
  const [burst, setBurst] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const help = post.kind === 'help';

  const toggle = async (kind: 'like' | 'fav') => {
    const on = kind === 'like' ? !post.liked : !post.faved;
    if (kind === 'like' && on) setBurst((b) => b + 1);
    try {
      const r = await react(post.id, kind, on);
      setPost({ ...post, ...r });
      if (kind === 'fav') toast(on ? '收藏好了，在「我的社区」里看' : '取消收藏了');
    } catch (e) {
      toast((e as Error).message, 'err');
    }
  };
  const send = async () => {
    if (!text.trim() || sending) return;
    setSending(true);
    try {
      const list = await addComment(post.id, text.trim(), replyTo?.id ?? null);
      setComments(list);
      setPost({ ...post, comments: list.length });
      setText('');
      setReplyTo(null);
      input.current?.blur();
    } catch (e) {
      toast((e as Error).message, 'err');
    }
    setSending(false);
  };
  const removeComment = async (c: Comment) => {
    try {
      await deleteComment(c.id);
      const list = comments.filter((x) => x.id !== c.id);
      setComments(list);
      setPost({ ...post, comments: list.length });
    } catch (e) {
      toast((e as Error).message, 'err');
    }
  };
  const move = async (
    to: 'taken' | 'open' | 'solved' | 'closed',
    extra: { offer_id?: number; thank?: boolean } = {},
  ) => {
    try {
      setPost(await moveHelp(post.id, to, extra));
      toast(to === 'solved' ? (extra.thank ? '已解决，谢谢！对方得了 10 积分' : '已解决') : '改好了');
    } catch (e) {
      toast((e as Error).message, 'err');
    }
  };
  const helpMe = async () => {
    try {
      const t = await offerHelp(post.id);
      nav(`${ROOT}/thread/${t.id}`);
    } catch (e) {
      toast((e as Error).message, 'err');
    }
  };

  const kindEmoji = kindLook(post.help_kind).emoji;
  return (
    <Frame
      help={help ? post.help_kind || 'other' : undefined}
      right={
        <>
          <button
            type="button"
            className="cm-dnav-who"
            disabled={!post.author.store_id}
            onClick={() => post.author.store_id && nav(`${SHOPS}/store/${post.author.store_id}`)}
          >
            <Avatar person={post.author} size={30} />
            <div>
              <b>{post.author.nickname}</b>
              <small>{post.author.store_id ? '商家 · 点这里去店里看看' : post.author.where}</small>
            </div>
          </button>
          <button aria-label="更多" onClick={() => setMenu(true)}>
            <MoreHorizontal size={22} />
          </button>
        </>
      }
    >
      <div className="r-scroll cm-dscroll">
        {post.hidden && (
          <p className="cm-hidden-tip">这条已被隐藏，只有你自己看得到：{HIDDEN[post.hidden] ?? '正在复核'}</p>
        )}
        {post.images.length > 0 && <Gallery post={post} onDouble={() => !post.liked && toggle('like')} burst={burst} />}
        <article className="cm-body">
          {help && (
            <div className="cm-help-head">
              <span className="cm-help-kind">
                <Emoji e={kindEmoji} size={16} />
                {post.help_kind_name}
              </span>
              <span key={post.status} className={`cm-status t-${STATUS_TONE[post.status]}`}>
                {post.status === 'open' && <i />}
                {post.status_name}
              </span>
            </div>
          )}
          <h1>{post.title}</h1>
          {post.body && <p>{post.body}</p>}
          {post.store && !post.author.store_id && (
            <button type="button" className="cm-store-tag" onClick={() => nav(`${SHOPS}/store/${post.store?.id}`)}>
              <Store size={14} />
              提到 {post.store.name}
            </button>
          )}
          <div className="cm-meta">
            {post.topic_name && <span className="cm-topic">#{post.topic_name}</span>}
            <time>{ago(post.created_at)}</time>
          </div>
        </article>
        {help && (
          <HelpPanel
            post={post}
            onMove={move}
            onSolve={() => setSolving(true)}
            onOpen={(oid) => nav(`${ROOT}/thread/${oid}`)}
          />
        )}
        <section className="cm-comments">
          <h2>共 {post.comments} 条评论</h2>
          {comments.length === 0 && <p className="cm-empty small">还没有评论，说两句吧</p>}
          {comments.map((c) => (
            <div key={c.id} className="cm-comment">
              <Avatar person={c.author} size={30} />
              <div>
                <b>
                  {c.author.nickname}
                  {c.author.store_id && <em className="biz">商家</em>}
                  {c.is_author && <em>作者</em>}
                </b>
                <button
                  type="button"
                  className="cm-cbody"
                  onClick={() => {
                    setReplyTo(c);
                    input.current?.focus();
                  }}
                >
                  {c.reply_to_name && <span className="cm-reply">回复 {c.reply_to_name}：</span>}
                  {c.body}
                </button>
                <small>
                  {ago(c.created_at)} · {c.author.where}
                  {c.can_delete && (
                    <button onClick={() => removeComment(c)} aria-label="删除评论">
                      删除
                    </button>
                  )}
                </small>
              </div>
            </div>
          ))}
          {comments.length > 0 && <div className="cm-end">到底了</div>}
        </section>
      </div>
      <footer className="cm-dbar">
        <label className="cm-say">
          <input
            ref={input}
            value={text}
            maxLength={meta.limits.comment}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && send()}
            placeholder={replyTo ? `回复 ${replyTo.author.nickname}` : '说点什么…'}
            enterKeyHint="send"
          />
          {text.trim() && (
            <button onClick={send} disabled={sending} aria-label="发送">
              <Send size={18} />
            </button>
          )}
        </label>
        {!text.trim() && (
          <>
            {help && !post.mine && post.status !== 'solved' && post.status !== 'closed' ? (
              <Button className="cm-helpme" onClick={helpMe}>
                <HandHeart size={18} />
                {post.my_offer ? '继续私信' : '我来接'}
              </Button>
            ) : (
              <>
                <button className="cm-act" onClick={() => toggle('like')} aria-label="点赞">
                  <LikeHeart on={post.liked} n={post.likes} size={22} />
                </button>
                <button
                  className={`cm-act fav${post.faved ? ' on' : ''}`}
                  onClick={() => toggle('fav')}
                  aria-label="收藏"
                >
                  <Star size={22} />
                  {post.favs > 0 && <b>{post.favs}</b>}
                </button>
              </>
            )}
            <button className="cm-act" onClick={() => input.current?.focus()} aria-label="评论">
              <MessageCircle size={22} />
              {post.comments > 0 && <b>{post.comments}</b>}
            </button>
          </>
        )}
      </footer>
      {menu && (
        <Sheet onClose={() => setMenu(false)}>
          {post.mine ? (
            <button
              className="cm-sheet-item danger"
              onClick={async () => {
                if (!window.confirm('删掉这条？删了就找不回来了')) return;
                try {
                  await deletePost(post.id);
                  toast('删掉了');
                  nav(-1);
                } catch (e) {
                  toast((e as Error).message, 'err');
                }
              }}
            >
              <Trash2 size={18} />
              删除
            </button>
          ) : (
            <button
              className="cm-sheet-item"
              onClick={() => {
                setMenu(false);
                setReporting(true);
              }}
            >
              举报
            </button>
          )}
        </Sheet>
      )}
      {reporting && (
        <Sheet title="为什么举报" onClose={() => setReporting(false)}>
          {Object.entries(meta.report_reasons).map(([k, label]) => (
            <button
              key={k}
              className="cm-sheet-item"
              onClick={async () => {
                try {
                  await reportPost(post.id, k);
                  toast('收到了，我们会尽快看');
                } catch (e) {
                  toast((e as Error).message, 'err');
                }
                setReporting(false);
              }}
            >
              {label}
            </button>
          ))}
        </Sheet>
      )}
      {solving && (
        <Sheet title="问题解决了？" onClose={() => setSolving(false)}>
          {post.helper && (
            <button
              className="cm-sheet-item primary"
              onClick={() => {
                setSolving(false);
                move('solved', { thank: true });
              }}
            >
              <CheckCircle2 size={18} />
              解决了，谢谢 {post.helper.nickname}（送 10 积分）
            </button>
          )}
          <button
            className="cm-sheet-item"
            onClick={() => {
              setSolving(false);
              move('solved');
            }}
          >
            解决了{post.helper ? '，不用感谢' : ''}
          </button>
        </Sheet>
      )}
    </Frame>
  );
}

const HIDDEN: Record<string, string> = {
  report: '好几位邻居举报了，等物业客服复核',
  image: '照片没通过检查，等物业客服复核',
  staff: '物业客服隐藏了',
};

/** 帖子照片：左右滑，底下小圆点；双击点赞（像小红书） */
function Gallery({ post, onDouble, burst }: { post: PostT; onDouble: () => void; burst: number }) {
  const [at, setAt] = useState(0);
  const last = useRef(0);
  const first = post.images[0];
  const ratio = Math.min(4 / 3, Math.max(3 / 4, first.h / first.w));
  return (
    <div className="cm-gal" style={{ aspectRatio: `1 / ${ratio}` }}>
      <div
        className="cm-gal-track"
        onScroll={(e) => setAt(Math.round(e.currentTarget.scrollLeft / e.currentTarget.clientWidth))}
      >
        {post.images.map((img, i) => (
          <button
            type="button"
            key={img.url}
            className="cm-gal-item"
            aria-label="双击点赞"
            onClick={() => {
              const now = Date.now();
              if (now - last.current < 300) onDouble();
              last.current = now;
            }}
          >
            <img src={img.url} alt={`第 ${i + 1} 张`} loading={i ? 'lazy' : 'eager'} />
          </button>
        ))}
      </div>
      {post.images.length > 1 && (
        <>
          <span className="cm-gal-n">
            {at + 1}/{post.images.length}
          </span>
          <div className="cm-dots">
            {post.images.map((img, i) => (
              <i key={img.url} className={i === at ? 'on' : ''} />
            ))}
          </div>
        </>
      )}
      {burst > 0 && <span key={burst} className="cm-burst" aria-hidden />}
    </div>
  );
}

/** 需求（原来的求助，D-124）：发需求的人看来接的人、选人、解决；别人看有几个人来接了 */
function HelpPanel({
  post,
  onMove,
  onSolve,
  onOpen,
}: {
  post: PostT;
  onMove: (to: 'taken' | 'open' | 'solved' | 'closed', extra?: { offer_id?: number }) => void;
  onSolve: () => void;
  onOpen: (offerId: number) => void;
}) {
  const live = post.status === 'open' || post.status === 'taken';
  if (!post.mine) {
    return (
      <section className="cm-hp">
        <p>
          {post.status === 'solved'
            ? `已经解决了${post.helper ? `，${post.helper.nickname} 接的单` : ''}`
            : post.offer_count
              ? `已经有 ${post.offer_count} 人说要来接`
              : '还没有人来接，你可以第一个'}
        </p>
        <small>点「我来接」会和发需求的人开一个私信，双方都看不到手机号。手艺人、邻居都能接。</small>
      </section>
    );
  }
  return (
    <section className="cm-hp mine">
      <h2>来接的人（{post.offers?.length ?? 0}）</h2>
      {post.offers?.length === 0 && <p>还没有人回应，邻居和手艺人看到会来的。</p>}
      {post.offers?.map((o) => {
        const chosen = post.helper?.id === o.helper.id;
        return (
          <div key={o.id} className={`cm-offer${chosen ? ' chosen' : ''}`}>
            <Avatar person={o.helper} size={34} />
            <div>
              <b>{o.helper.nickname}</b>
              <small>
                {o.helper.where} · {ago(o.created_at)}
              </small>
            </div>
            <button className="ghost" onClick={() => onOpen(o.id)}>
              私信
            </button>
            {live &&
              (chosen ? (
                <button className="ghost" onClick={() => onMove('open')}>
                  换人
                </button>
              ) : (
                post.status === 'open' && <button onClick={() => onMove('taken', { offer_id: o.id })}>选 TA</button>
              ))}
          </div>
        );
      })}
      {live && (
        <div className="cm-hp-acts">
          <Button block onClick={onSolve}>
            <CheckCircle2 size={18} />
            问题解决了
          </Button>
          {post.status === 'open' && (
            <Button
              block
              kind="ghost"
              onClick={() => window.confirm('不需要了？关闭后就不会再有人来接了') && onMove('closed')}
            >
              不需要了，关闭
            </Button>
          )}
        </div>
      )}
      {post.status === 'solved' && <p className="cm-solved">已解决{post.thanked ? '，已经感谢过接单的人' : ''}</p>}
    </section>
  );
}

/**
 * 详情页的骨架：从列表点进来时带着是帖子还是需求（location.state），按那一种画——
 * 帖子：顶栏头像昵称、按封面比例的大图、标题、三行正文、时间、评论区几条；
 * 需求：浅灰底白卡片——分类和状态胶囊、标题、两行正文、「几人来接」那张卡、评论卡。直接打开链接不知道是哪种，按帖子画。
 */
function PostSkeleton() {
  const st = (useLocation().state ?? {}) as { kind?: 'note' | 'help'; ratio?: number };
  const help = st.kind === 'help';
  const ratio = st.ratio ?? (help ? 0 : 1.2);
  const who = (
    <span className="cm-dnav-who">
      <Sk w={30} h={30} />
      <span style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
        <Sk w={72} h={14} />
        <Sk w={56} h={10} />
      </span>
    </span>
  );
  const comments = (
    <section className="cm-comments">
      <Sk w={84} h={13} style={{ marginBottom: 8 }} />
      {[0, 1].map((i) => (
        <div key={i} className="cm-comment">
          <Sk w={30} h={30} />
          <div>
            <Sk w={64} h={12} />
            <SkText widths={[i ? '70%' : '90%']} size={14} style={{ marginTop: 8 }} />
            <Sk w={110} h={11} style={{ marginTop: 9 }} />
          </div>
        </div>
      ))}
    </section>
  );
  return (
    <Frame help={help ? 'other' : undefined} right={who}>
      <Skeleton className="r-scroll cm-dscroll">
        {ratio > 0 && (
          <Sk w="100%" r={0} className="cm-img-sk" style={{ aspectRatio: `1 / ${ratio}`, height: 'auto' }} />
        )}
        <article className="cm-body">
          {help && (
            <div className="cm-help-head">
              <Sk w={64} h={26} />
              <Sk w={60} h={24} />
            </div>
          )}
          <SkText widths={['72%']} size={20} />
          <SkText widths={['96%', '90%', help ? '48%' : '62%']} size={15} gap={12} style={{ marginTop: 14 }} />
          <Sk w={50} h={11} style={{ marginTop: 16 }} />
        </article>
        {help && (
          <section className="cm-hp">
            <Sk w="54%" h={15} />
            <SkText widths={['92%', '58%']} size={11} gap={7} style={{ marginTop: 9 }} />
          </section>
        )}
        {comments}
      </Skeleton>
      <footer className="cm-dbar">
        <span className="cm-say" />
        {help ? (
          <Sk w={96} h={38} style={{ margin: '0 4px' }} />
        ) : (
          [0, 1].map((i) => <Sk key={i} w={22} h={22} style={{ margin: '0 13px' }} />)
        )}
        <Sk w={22} h={22} style={{ margin: '0 13px' }} />
      </footer>
    </Frame>
  );
}
