import { MessageCircle } from 'lucide-react';
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ErrorState } from '../../../components';
import { ago, listPosts, type Meta } from '../api';
import { Avatar, Chips, useEndReached, usePaged } from '../ui';

const ROOT = '/s/community';
const STATUS_TONE: Record<string, string> = { open: 'blue', taken: 'orange', solved: 'green', closed: 'gray' };
const KIND_ICON: Record<string, string> = {
  borrow: '借',
  hand: '帮',
  ask: '问',
  lost: '寻',
  pickup: '取',
  other: '其',
};

/**
 * 需求（原来的求助，D-124）：邻居发的要办的事，邻居、主理人谁都能接。默认只看待接单的，可按分类筛。
 * 分段和分类条吸在「需求」标题下面，翻到哪儿都能切。
 */
export function Needs({ meta }: { meta: Meta }) {
  const [status, setStatus] = useState('open');
  const [kind, setKind] = useState('');
  const nav = useNavigate();
  const { items, next, error, first, more } = usePaged(
    (before) => listPosts({ kind: 'help', status, help_kind: kind, before }),
    `${status}:${kind}`,
  );
  const end = useEndReached(more, next !== null);
  return (
    <>
      <div className="cm-help-filter op-needs-filter">
        <div className="op-sec-h">
          <h2>需求</h2>
          <div className="cm-seg" role="tablist">
            {[
              ['open', '待接单'],
              ['', '全部'],
            ].map(([k, label]) => (
              <button
                key={k}
                role="tab"
                aria-selected={status === k}
                className={status === k ? 'on' : ''}
                onClick={() => setStatus(k)}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
        <Chips
          items={[['', '全部分类'], ...(Object.entries(meta.help_kinds) as [string, string][])]}
          value={kind}
          onChange={setKind}
        />
      </div>
      {error && !items && <ErrorState message={error} onRetry={first} />}
      {!items && !error && (
        <div className="cm-helps">
          {[0, 1, 2].map((i) => (
            <i key={i} className="sk cm-help-sk" />
          ))}
        </div>
      )}
      {items?.length === 0 && (
        <p className="cm-empty small">{status === 'open' ? '现在没有等人接的需求，有事就发一条' : '还没有需求'}</p>
      )}
      <div className="cm-helps">
        {items?.map((c, i) => (
          <button
            type="button"
            key={c.id}
            className="cm-help"
            style={{ '--i': Math.min(i, 8) } as React.CSSProperties}
            onClick={() => nav(`${ROOT}/post/${c.id}`)}
          >
            <header>
              <span className={`cm-kind k-${c.help_kind}`}>
                <b>{KIND_ICON[c.help_kind]}</b>
                {c.help_kind_name}
              </span>
              <span className={`cm-status t-${STATUS_TONE[c.status]}`}>{c.status_name}</span>
            </header>
            <div className="cm-help-main">
              <div>
                <h3>{c.title}</h3>
                {c.excerpt && <p>{c.excerpt}</p>}
              </div>
              {c.cover && <img src={c.cover.url} alt="" loading="lazy" />}
            </div>
            <footer>
              <Avatar person={c.author} size={20} />
              <span className="cm-who">
                {c.author.nickname} · {c.author.where}
              </span>
              <time>{ago(c.created_at)}</time>
              {c.comments > 0 && (
                <span className="cm-help-c">
                  <MessageCircle size={13} />
                  {c.comments}
                </span>
              )}
            </footer>
          </button>
        ))}
      </div>
      <div ref={end} className="cm-end">
        {items && items.length > 0 && (next === null ? '没有更多了' : '加载中…')}
      </div>
    </>
  );
}
