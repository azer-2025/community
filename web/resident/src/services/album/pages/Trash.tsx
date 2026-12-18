import { CheckCircle2, Circle } from 'lucide-react';
import { useState } from 'react';
import { Button, Emoji, ErrorState, Sk, Skeleton, useLoad, useToast } from '../../../components';
import { erasePhotos, getTrash, restorePhotos } from '../api';
import { Sheet } from '../sheet';
import { AlbumHeader } from './PotluckUi';

/** 回收站：橙底两行提示条，下面 3 列方格（不分月份，每格左下角「N 天」） */
function TrashSkeleton() {
  return (
    <Skeleton>
      <div className="album-tip album-sk-tip">
        <span className="album-sk-ln" style={{ height: 22.5 }}>
          <Sk w="96%" h={15} r={5} />
        </span>
        <span className="album-sk-ln" style={{ height: 22.5 }}>
          <Sk w="64%" h={15} r={5} />
        </span>
      </div>
      <div className="album-grid album-trash">
        {Array.from({ length: 9 }, (_, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: 固定的占位格
          <i key={i} className="sk album-sk-cell" aria-hidden />
        ))}
      </div>
    </Skeleton>
  );
}

/** 回收站（A5-34）：删了的照片留 30 天；户主能恢复全部，成员只能恢复自己删的。点照片选中，底下恢复或彻底删除。 */
export default function Trash() {
  const toast = useToast();
  const [data, reload, error] = useLoad(getTrash, []);
  const [picked, setPicked] = useState<Set<number>>(new Set());
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState(false);
  const mine = (data?.items ?? []).filter((p) => p.can_restore);
  const toggle = (id: number) =>
    setPicked((s) => {
      const next = new Set(s);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const act = async (what: 'restore' | 'erase') => {
    const ids = [...picked];
    setBusy(true);
    try {
      if (what === 'restore') {
        const r = await restorePhotos(ids);
        toast(`恢复了 ${r.restored} 张，回到时间线里了`);
      } else {
        const r = await erasePhotos(ids);
        toast(`彻底删除了 ${r.erased} 张`);
      }
      setPicked(new Set());
      setAsking(false);
      reload();
    } catch (e) {
      toast((e as Error).message, 'err');
    } finally {
      setBusy(false);
    }
  };
  const all = picked.size > 0 && picked.size === mine.length;
  return (
    <div className="r-page pa-page album-rel">
      <AlbumHeader
        title="回收站"
        right={
          mine.length > 0 && (
            <button
              type="button"
              className="album-navtx"
              onClick={() => setPicked(all ? new Set() : new Set(mine.map((p) => p.id)))}
            >
              {all ? '全不选' : '全选'}
            </button>
          )
        }
      />
      <div className="r-scroll">
        {error && <ErrorState message={error} onRetry={reload} />}
        {!error && !data && <TrashSkeleton />}
        {data && (
          <>
            <p className="album-tip">
              删了的照片在这里放 {data.keep_days} 天，到期自动彻底删除。还占家庭空间，彻底删除后才腾出来。
            </p>
            {data.items.length === 0 ? (
              <div className="album-empty">
                <Emoji e="🗑️" size={42} />
                <p>回收站是空的</p>
              </div>
            ) : (
              <div className="album-grid album-trash">
                {data.items.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    className={`album-cell pick${picked.has(p.id) ? ' on' : ''}`}
                    disabled={!p.can_restore}
                    aria-pressed={picked.has(p.id)}
                    onClick={() => toggle(p.id)}
                    title={p.can_restore ? '' : `${p.deleted_by}删的，要户主来恢复`}
                  >
                    <img src={p.thumb} alt="" loading="lazy" decoding="async" />
                    <span className="album-days">{p.days_left} 天</span>
                    {p.can_restore && (
                      <span className="album-sel">
                        {picked.has(p.id) ? <CheckCircle2 size={22} /> : <Circle size={22} />}
                      </span>
                    )}
                  </button>
                ))}
              </div>
            )}
            {data.items.length > mine.length && <p className="album-foot">灰色的是家人删的，只有户主能恢复。</p>}
          </>
        )}
      </div>
      {picked.size > 0 && (
        <div className="album-pickbar album-trashbar">
          <span>选了 {picked.size} 张</span>
          <div className="album-row">
            <Button kind="ghost" onClick={() => setAsking(true)} disabled={busy}>
              彻底删除
            </Button>
            <Button loading={busy && !asking} onClick={() => act('restore')} disabled={busy}>
              恢复
            </Button>
          </div>
        </div>
      )}
      {asking && (
        <Sheet title={`彻底删除 ${picked.size} 张？`} onClose={() => setAsking(false)} busy={busy}>
          <p className="album-sheet-p">彻底删除后找不回来了，照片里的人脸数据也一起删掉。</p>
          <div className="album-row">
            <Button kind="ghost" onClick={() => setAsking(false)} disabled={busy}>
              再想想
            </Button>
            <Button kind="danger" loading={busy} onClick={() => act('erase')}>
              彻底删除
            </Button>
          </div>
        </Sheet>
      )}
    </div>
  );
}
