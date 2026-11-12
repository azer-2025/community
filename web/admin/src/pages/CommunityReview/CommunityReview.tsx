import { useState } from 'react';
import { api } from '../../api/client';
import type { HiddenPost } from '../../api/community';
import { Badge, Empty, Loading, PageHead, type Tone, useLoad, useToast } from '../../components';
import { fmtTime } from '../../format';
import './community-review.css';

const BASE = '/api/community/admin/posts';
const WHY: Record<HiddenPost['hidden'], [string, Tone]> = {
  report: ['举报满 3 次', 'orange'],
  image: ['照片没通过', 'red'],
  staff: ['后台隐藏', 'gray'],
};

/**
 * 邻里审核（D-118）：居民端社区里被隐藏的帖子和需求（原来的求助）——3 位居民举报了、照片被识图模型判为不能发、或后台手动隐藏。
 * 看过没问题点「恢复」（清掉举报），确实违规点「删除」。平台管理员、物业客服能用。
 */
export default function CommunityReview() {
  const toast = useToast();
  const [busy, setBusy] = useState<number | null>(null);
  const [data, reload, error] = useLoad(() => api<HiddenPost[]>(BASE), []);

  const act = async (p: HiddenPost, what: 'restore' | 'remove') => {
    if (what === 'remove' && !window.confirm(`删除「${p.title}」？删了居民也看不到了`)) return;
    setBusy(p.id);
    try {
      await api(`${BASE}/${p.id}/${what}`, { method: 'POST' });
      toast(what === 'restore' ? '已恢复，居民又能看到了' : '已删除');
      reload();
    } catch (e) {
      toast((e as Error).message, 'err');
    }
    setBusy(null);
  };

  return (
    <div className="page">
      <PageHead title="邻里审核" sub="居民端社区里被隐藏的帖子和需求：恢复或删除" />
      {error && <div className="card">{error}</div>}
      {!data && !error && <Loading />}
      {data?.length === 0 && <Empty>没有要审核的帖子</Empty>}
      <div className="cr-list">
        {data?.map((p) => (
          <article key={p.id} className="card cr-item">
            <header>
              <Badge tone={WHY[p.hidden][1]}>{WHY[p.hidden][0]}</Badge>
              <Badge tone="gray">{p.kind === 'help' ? '需求' : '帖子'}</Badge>
              <span className="cr-who">
                {p.author.nickname}（{p.author.name} · {p.author.where}） · {fmtTime(p.created_at)}
              </span>
            </header>
            <h3>{p.title}</h3>
            {p.body && <p>{p.body}</p>}
            {p.images.length > 0 && (
              <div className="cr-imgs">
                {p.images.map((u) => (
                  <a key={u} href={u} target="_blank" rel="noreferrer">
                    <img src={u} alt="帖子照片" />
                  </a>
                ))}
              </div>
            )}
            {p.reports.length > 0 && <div className="cr-reports">举报理由：{p.reports.join('、')}</div>}
            <footer>
              <button className="btn" disabled={busy === p.id} onClick={() => act(p, 'restore')}>
                恢复
              </button>
              <button className="btn danger" disabled={busy === p.id} onClick={() => act(p, 'remove')}>
                删除
              </button>
            </footer>
          </article>
        ))}
      </div>
    </div>
  );
}
