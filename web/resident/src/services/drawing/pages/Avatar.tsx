import { Check } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Button, ErrorState, Sk, Skeleton, useLoad, useToast } from '../../../components';
import { BillsHeader } from '../../bills/BillsUi';
import { createWork, getMeta } from '../api';
import { PhotoPick, previewOf, SubmitBar, usePhoto } from '../parts';

/** 卡通头像（B2-43）：选照片、选风格 → 提交后去作品页看进度。`?style=` 带上次的风格（再画一次）。 */
export default function Avatar() {
  const navigate = useNavigate();
  const toast = useToast();
  const [params] = useSearchParams();
  const [meta, reload, error] = useLoad(getMeta);
  const [photo, setPhoto] = usePhoto();
  const [chosen, setStyle] = useState(params.get('style') ?? '');
  const [busy, setBusy] = useState(false);

  if (error)
    return (
      <Shell>
        <ErrorState message={error} onRetry={reload} />
      </Shell>
    );
  const style = meta ? (meta.styles.some((s) => s.key === chosen) ? chosen : meta.styles[0].key) : '';

  if (meta && !meta.kinds.avatar.ready) {
    return (
      <Shell>
        <p className="dr-tip" role="status">
          暂未配置此生成能力，不会上传照片。历史作品仍可查看。
        </p>
      </Shell>
    );
  }

  const submit = async () => {
    if (!photo) return;
    setBusy(true);
    try {
      const work = await createWork('avatar', style, photo.blob);
      navigate(`/s/drawing/works/${work.id}`, { replace: true });
    } catch (e) {
      toast((e as Error).message, 'err');
      reload(); // 次数可能变了
      setBusy(false);
    }
  };

  return (
    <Shell
      bar={
        meta ? (
          <SubmitBar
            meta={meta}
            cost={meta.kinds.avatar.cost}
            ready={!!photo}
            busy={busy}
            label="开始生成"
            onSubmit={submit}
          />
        ) : (
          <AvatarBarSkeleton />
        )
      }
    >
      <h2 className="dr-step">1 · 选一张照片</h2>
      <PhotoPick photo={photo} onChange={setPhoto} />
      <p className="dr-tip">正脸、光线好的照片效果最好，一张照片里最好只有一个人。</p>
      <h2 className="dr-step">2 · 选风格</h2>
      {!meta ? (
        <StylesSkeleton />
      ) : (
        <div className="dr-styles">
          {meta.styles.map((s) => (
            <button
              key={s.key}
              aria-pressed={s.key === style}
              className={`dr-style${s.key === style ? ' on' : ''}`}
              onClick={() => setStyle(s.key)}
            >
              <span className="dr-style-img">
                <img src={previewOf(s.key)} alt="" />
                {s.key === style && (
                  <i>
                    <Check size={14} strokeWidth={3} />
                  </i>
                )}
              </span>
              {s.name}
            </button>
          ))}
        </div>
      )}
      <p className="dr-tip">示例图是用样例照片画的。一次出 1 张，不满意可以换个风格再画，另算 1 次。</p>
    </Shell>
  );
}

function Shell({ children, bar }: { children: ReactNode; bar?: ReactNode }) {
  return (
    <div className="r-page">
      <BillsHeader title="卡通头像" />
      <div className="r-scroll dr-form">{children}</div>
      {bar}
    </div>
  );
}

/** 风格还没回来：照片、说明照常（可以先选照片），风格宫格三列五格（方形样图 + 风格名） */
function StylesSkeleton() {
  return (
    <Skeleton className="dr-styles">
      {[40, 52, 40, 52, 40].map((w, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: 固定的占位格
        <span key={i} className="dr-style">
          <Sk w="100%" r={12} className="dr-sk-square" />
          <Sk w={w} h={15} style={{ margin: '2px 0' }} />
        </span>
      ))}
    </Skeleton>
  );
}

/** 底部栏：用几次、还剩几次换成两条灰，生成按钮照常（还不能点） */
function AvatarBarSkeleton() {
  return (
    <div className="dr-bar">
      <Skeleton className="dr-bar-sum dr-sk-sum">
        <Sk w={52} h={15} />
        <Sk w={96} h={13} />
      </Skeleton>
      <Button disabled>开始生成</Button>
    </div>
  );
}
