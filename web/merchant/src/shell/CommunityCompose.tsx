import { ImagePlus, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { ApiError } from '../api/client';
import {
  addCommunityPost,
  type CommunityMeta,
  communityChanged,
  getCommunityMeta,
  shrinkPhoto,
  uploadCommunityPhoto,
} from '../api/community';
import { SubPage } from './Layout';
import { StorePicker } from './StorePicker';
import { useToast } from './ui';
import './biz.css';

const errorText = (e: unknown) => (e instanceof ApiError ? e.message : String(e));

interface Picked {
  key: number;
  blob: Blob;
  url: string;
}
let seq = 0;

/**
 * 发店铺动态（D-220）：以门店身份发在邻里社区的「帖子」里，和居民发帖同一套：选话题、至少一张照片、违禁词、照片复核。
 * 店员只能用本门店发；每家门店每天最多几条（docs/rules/shop.md「社区动态与回复」）。
 */
export function CommunityCompose({ back }: { back: () => void }) {
  const toast = useToast();
  const [meta, setMeta] = useState<CommunityMeta | null>(null);
  const [error, setError] = useState('');
  const [store, setStore] = useState<number | null>(null);
  const [topic, setTopic] = useState('');
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [photos, setPhotos] = useState<Picked[]>([]);
  const [busy, setBusy] = useState('');
  const file = useRef<HTMLInputElement>(null);
  useEffect(() => {
    getCommunityMeta().then(
      (m) => {
        setMeta(m);
        setStore(m.stores[0]?.id ?? null);
      },
      (e: unknown) => setError(errorText(e)),
    );
  }, []);
  // 离开页面把本地预览图释放掉
  const urls = useRef<string[]>([]);
  urls.current = photos.map((p) => p.url);
  useEffect(
    () => () => {
      for (const u of urls.current) URL.revokeObjectURL(u);
    },
    [],
  );

  const pick = async (files: FileList | null) => {
    if (!files || !meta) return;
    const room = meta.limits.images - photos.length;
    if (files.length > room) toast(`最多 ${meta.limits.images} 张，多的没加上`);
    const added: Picked[] = [];
    for (const f of Array.from(files).slice(0, room)) {
      try {
        const blob = await shrinkPhoto(f);
        added.push({ key: ++seq, blob, url: URL.createObjectURL(blob) });
      } catch (e) {
        toast((e as Error).message);
      }
    }
    setPhotos((list) => [...list, ...added]);
    if (file.current) file.current.value = '';
  };
  const problem = !meta
    ? ''
    : !store
      ? '选一家门店'
      : !topic
        ? '选一个话题'
        : photos.length === 0
          ? '至少配一张照片'
          : !title.trim()
            ? '写个标题'
            : '';
  const send = async () => {
    if (!meta || !store || problem) return;
    try {
      const ids: number[] = [];
      for (const [i, p] of photos.entries()) {
        setBusy(`正在传第 ${i + 1}/${photos.length} 张照片…`);
        ids.push(await uploadCommunityPhoto(p.blob));
      }
      setBusy('正在发…');
      await addCommunityPost({ store_id: store, title, body, topic, file_ids: ids });
      communityChanged();
      toast('发出去了，居民在邻里社区能看到');
      back();
    } catch (e) {
      toast(errorText(e));
    } finally {
      setBusy('');
    }
  };

  return (
    <SubPage title="发店铺动态" back={back}>
      {error && <div className="dm-banner">没读出来：{error}</div>}
      {meta && (
        <div className="mc-cmp">
          {meta.stores.length > 1 && (
            <div className="mk-f">
              <span>用哪家门店发</span>
              <StorePicker stores={meta.stores} value={store} onChange={setStore} all={false} />
            </div>
          )}
          <div className="mc-cmp-pics">
            {photos.map((p, i) => (
              <div key={p.key} className="mc-cmp-pic">
                <img src={p.url} alt={`第 ${i + 1} 张`} />
                {i === 0 && <em>封面</em>}
                <button
                  aria-label="去掉这张"
                  onClick={() => {
                    URL.revokeObjectURL(p.url);
                    setPhotos((list) => list.filter((x) => x.key !== p.key));
                  }}
                >
                  <X size={14} strokeWidth={2.6} />
                </button>
              </div>
            ))}
            {photos.length < meta.limits.images && (
              <button className="mc-cmp-pic add" onClick={() => file.current?.click()}>
                <ImagePlus size={24} strokeWidth={1.6} />
                <small>
                  {photos.length}/{meta.limits.images}
                </small>
              </button>
            )}
            <input ref={file} type="file" accept="image/*" multiple hidden onChange={(e) => pick(e.target.files)} />
          </div>
          <input
            className="mc-cmp-title"
            value={title}
            maxLength={meta.limits.title}
            placeholder="标题：今天到了什么、有什么活动"
            onChange={(e) => setTitle(e.target.value)}
          />
          <textarea
            className="mc-cmp-body"
            rows={6}
            value={body}
            maxLength={meta.limits.body}
            placeholder="写点详情：几点、在哪个门店、怎么买"
            onChange={(e) => setBody(e.target.value)}
          />
          <div className="mc-cmp-topic">
            <span>话题</span>
            <div className="dm-chips">
              {Object.entries(meta.topics).map(([k, label]) => (
                <button key={k} className={`dm-chip${topic === k ? ' on' : ''}`} onClick={() => setTopic(k)}>
                  {label}
                </button>
              ))}
            </div>
          </div>
          <p className="mc-note">
            发在邻里社区的「帖子」里，周边居民都能看到，标「商家」。照片发出后会复核，居民举报多了会先隐藏；每家门店每天最多{' '}
            {meta.limits.per_day} 条。
          </p>
          <button className="dm-btn dm-full mc-cmp-send" disabled={!!busy || !!problem} onClick={send}>
            {busy || problem || '发出'}
          </button>
        </div>
      )}
    </SubPage>
  );
}
