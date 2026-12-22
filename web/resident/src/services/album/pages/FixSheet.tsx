import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Button, Sk, Skeleton, useLoad } from '../../../components';
import type { Payment } from '../../../pay/api';
import { PaySheet } from '../../../pay/PaySheet';
import { type FixKind, getFixQuota, type Photo, startFix } from '../api';
import { monthDay, Sheet, yuan } from '../sheet';

const ABOUT: Record<FixKind, { title: string; text: string }> = {
  restore: { title: '修复这张老照片', text: '去掉划痕、折痕、污渍，让照片变清楚，人的样子不变。' },
  colorize: { title: '给黑白照片上色', text: '按自然真实的颜色给黑白照片上色，像当年用彩色胶卷拍的。' },
};

/** 修复、上色前的确认（A4-31～A4-33）：说清做什么、本月还剩几次免费；用完了按次付，付完再开始。 */
export function FixSheet({ photo, kind, onClose }: { photo: Photo; kind: FixKind; onClose: () => void }) {
  const navigate = useNavigate();
  const [quota, , quotaError] = useLoad(getFixQuota, []);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [paying, setPaying] = useState<{ fixId: number; pay: Payment } | null>(null);
  const go = (fixId: number) => navigate(`/s/album/fix/${fixId}`);

  const start = async (points = false) => {
    setBusy(true);
    setError('');
    try {
      const fix = await startFix(photo.id, kind, points);
      if (fix.status === 'unpaid' && fix.pay) setPaying({ fixId: fix.id, pay: fix.pay });
      else go(fix.id);
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };

  if (paying) return <PaySheet payment={paying.pay} onPaid={() => go(paying.fixId)} onClose={onClose} />;
  const free = quota && quota.left > 0;
  return (
    <Sheet title={ABOUT[kind].title} onClose={onClose} busy={busy}>
      <div className="album-fix-pre">
        <img src={photo.thumb} alt="" />
        <p>{ABOUT[kind].text}结果另存一张新照片，原照片不动。</p>
      </div>
      {quotaError && <p className="album-sheet-err">{quotaError}</p>}
      {!quota && !quotaError && (
        <Skeleton>
          <div className="album-quota album-sk-quota">
            <Sk w={150} h={17} r={6} style={{ margin: '2px 0' }} />
            <Sk w="88%" h={13} r={5} style={{ margin: '4px 0' }} />
          </div>
        </Skeleton>
      )}
      {quota && (
        <div className={`album-quota${free ? '' : ' paid'}`}>
          <b>{free ? `本月还能免费做 ${quota.left} 次` : `本月 ${quota.limit} 次免费用完了`}</b>
          <small>
            {free
              ? `修复、上色全家合计每月 ${quota.limit} 次，${monthDay(quota.resets_on)}重新算`
              : `这次 ¥${yuan(quota.price_fen)}，没做成会原路退回；${monthDay(quota.resets_on)}起又有免费次数`}
          </small>
        </div>
      )}
      {error && (
        <p className="album-sheet-err" role="alert">
          {error}
        </p>
      )}
      {quota && !free && (
        <Button block disabled={busy} onClick={() => start(true)}>
          使用 100 积分
        </Button>
      )}
      <Button block loading={busy} disabled={!quota} onClick={() => start()}>
        {free || !quota ? '开始' : `付 ¥${yuan(quota.price_fen)} 开始`}
      </Button>
    </Sheet>
  );
}
