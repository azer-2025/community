import { Heart, Send, Star, Trash2, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { ApiError } from '../api/client';
import {
  type CommunityComment,
  type CommunityDetail,
  communityChanged,
  deleteCommunityComment,
  deleteCommunityPost,
  getCommunityPost,
  replyCommunity,
} from '../api/community';
import { Avatar, ago } from './communityUi';
import { SubPage } from './Layout';
import { useToast } from './ui';
import './biz.css';

const errorText = (e: unknown) => (e instanceof ApiError ? e.message : String(e));

/**
 * 社区里一条跟本店有关的帖子（D-220）：本店发的动态，或居民提到本店的帖子。看照片、全文、评论，以门店身份回复；
 * 本店发的可以删，本店的回复可以删，居民的评论删不了（有问题居民可以举报给物业）。地址 /community-post?id=帖子编号。
 */
export function CommunityPost({ back }: { back: () => void }) {
  const id = Number(new URLSearchParams(useLocation().search).get('id'));
  const toast = useToast();
  const [post, setPost] = useState<CommunityDetail | null>(null);
  const [error, setError] = useState('');
  const [text, setText] = useState('');
  const [replyTo, setReplyTo] = useState<CommunityComment | null>(null);
  const [busy, setBusy] = useState(false);
  const [sure, setSure] = useState(false);
  const input = useRef<HTMLTextAreaElement>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: 只在打开时读一次，地址里的 id 在这一页不会变
  useEffect(() => {
    getCommunityPost(id).then(setPost, (e: unknown) => setError(errorText(e)));
  }, []);

  const send = () => {
    if (!post || !text.trim()) return;
    setBusy(true);
    replyCommunity(post.id, text, replyTo?.id ?? null)
      .then(
        (p) => {
          setPost(p);
          setText('');
          setReplyTo(null);
          communityChanged();
        },
        (e: unknown) => toast(errorText(e)),
      )
      .finally(() => setBusy(false));
  };
  const dropComment = (c: CommunityComment) =>
    deleteCommunityComment(c.id).then(
      () => {
        setPost(
          (p) => p && { ...p, comments: p.comments - 1, comment_list: p.comment_list.filter((x) => x.id !== c.id) },
        );
        communityChanged();
        toast('删掉了');
      },
      (e: unknown) => toast(errorText(e)),
    );
  const dropPost = () => {
    if (!post) return;
    if (!sure) {
      setSure(true);
      return;
    }
    deleteCommunityPost(post.id).then(
      () => {
        communityChanged();
        toast('这条动态删掉了');
        back();
      },
      (e: unknown) => toast(errorText(e)),
    );
  };

  const bar = post && (
    <div className="mc-cm-bar">
      {replyTo && (
        <div className="mc-cm-to">
          回复 {replyTo.author.nickname}：{replyTo.body}
          <button aria-label="不回复这条了" onClick={() => setReplyTo(null)}>
            <X size={14} />
          </button>
        </div>
      )}
      <div className="mc-cm-in">
        <textarea
          ref={input}
          rows={1}
          value={text}
          maxLength={300}
          placeholder={`以「${post.store.name}」回复…`}
          onChange={(e) => setText(e.target.value)}
        />
        <button className="dm-btn dm-btn-s" disabled={busy || !text.trim()} onClick={send} aria-label="发出回复">
          <Send size={16} />
        </button>
      </div>
    </div>
  );

  return (
    <SubPage title={post?.by_store ? '本店动态' : '居民的帖子'} back={back} overlay={bar}>
      {error && <div className="dm-banner">没读出来：{error}</div>}
      {!post && !error && <i className="sk mc-score-sk" />}
      {post && (
        <div className="mc-pd">
          {post.hidden && <div className="dm-banner">{post.hidden_name}，居民看不到。物业复核后会恢复或删除。</div>}
          <div className="mc-pd-who">
            <Avatar a={post.author} size={34} />
            <span>
              <b>
                {post.author.nickname}
                {post.by_store && <em>商家</em>}
              </b>
              <small>
                {post.author.where} · {ago(post.created_at)}
              </small>
            </span>
          </div>
          {post.photos.length > 0 && (
            <div className="mc-pd-photos">
              {post.photos.map((p, i) => (
                <img key={p.url} src={p.url} alt={`第 ${i + 1} 张`} style={{ aspectRatio: `${p.w} / ${p.h}` }} />
              ))}
            </div>
          )}
          <h2>{post.title}</h2>
          {post.body && <p className="mc-pd-body">{post.body}</p>}
          <div className="mc-pd-meta">
            {post.topic_name && <span>#{post.topic_name}</span>}
            {!post.by_store && <span>提到 {post.store.name}</span>}
            <span className="r">
              <Heart size={14} />
              {post.likes}
              <Star size={14} />
              {post.favs}
            </span>
          </div>

          <div className="dm-sec">
            <b>评论</b>
            <span>{post.comments} 条</span>
          </div>
          <div className="dm-group mc-cms">
            {post.comment_list.length === 0 && <div className="dm-empty">还没有人评论</div>}
            {post.comment_list.map((c) => (
              <div key={c.id} className="mc-cm">
                <Avatar a={c.author} size={30} />
                <div>
                  <b>
                    {c.author.nickname}
                    {c.by_store && <em>商家</em>}
                  </b>
                  <p>
                    {c.reply_to_name && <span className="to">回复 {c.reply_to_name}：</span>}
                    {c.body}
                  </p>
                  <small>
                    {ago(c.created_at)}
                    {!c.by_store && (
                      <button
                        onClick={() => {
                          setReplyTo(c);
                          input.current?.focus();
                        }}
                      >
                        回复
                      </button>
                    )}
                    {c.can_delete && (
                      <button onClick={() => dropComment(c)} aria-label="删掉这条回复">
                        <Trash2 size={13} />
                        删除
                      </button>
                    )}
                  </small>
                </div>
              </div>
            ))}
          </div>
          {post.by_store && (
            <button className="dm-btn dm-btn-l dm-full mc-pd-del" onClick={dropPost}>
              {sure ? '再点一次，删掉这条动态和下面的评论' : '删除这条动态'}
            </button>
          )}
        </div>
      )}
    </SubPage>
  );
}
