import { Check, LoaderCircle } from 'lucide-react';
import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { Button, Emoji, ErrorState, NavBar, Sk, Skeleton, SkText, useLoad } from '../../../components';
import { PaySheet } from '../../../pay/PaySheet';
import { type Fix, getFix } from '../api';
import { usePoll } from '../sheet';

/** 前后对比：两张叠在一起，拖中间的把手看左边原图、右边结果。 */
function Compare({ before, after }: { before: string; after: string }) {
  const [at, setAt] = useState(50);
  return (
    <div className="album-cmp" style={{ '--at': `${at}%` } as React.CSSProperties}>
      <img src={after} alt="修好的" />
      <div className="album-cmp-before">
        <img src={before} alt="原照片" />
      </div>
      <span className="album-cmp-tag l">原照片</span>
      <span className="album-cmp-tag r">AI 生成</span>
      <i className="album-cmp-line" aria-hidden />
      <input
        type="range"
        min={0}
        max={100}
        value={at}
        onChange={(e) => setAt(Number(e.target.value))}
        aria-label="拖动对比原照片和结果"
      />
    </div>
  );
}

const WAITING: Partial<Record<Fix['status'], string>> = {
  queued: '排上队了，马上开始',
  running: '管家正在处理，一般半分钟左右',
};

/** 修复页（多半是刚点了「开始」进来，正在做）：220 方的原照片、一行状态、两行说明，居中 */
function FixSkeleton() {
  return (
    <Skeleton>
      <div className="album-fix">
        <Sk w={220} h={220} r={20} style={{ alignSelf: 'center' }} />
        <div className="album-fix-st">
          <Sk w={20} h={20} r="50%" />
          <Sk w={168} h={17} r={6} style={{ margin: '2px 0' }} />
          <SkText widths={[300, 120]} size={15} gap={8} style={{ alignItems: 'center', marginTop: 4 }} />
        </div>
      </div>
    </Skeleton>
  );
}

/** 一次修复、上色的进度和结果（A4-31、A4-32）：做着的时候每 2.5 秒看一次，做好了前后对比。 */
export default function FixPage() {
  const { id = '' } = useParams();
  const [fix, reload, error] = useLoad(() => getFix(id), [id]);
  const [paying, setPaying] = useState(false);
  const waiting = fix?.status === 'queued' || fix?.status === 'running';
  usePoll(reload, waiting);
  return (
    <div className="r-page">
      <NavBar title={fix ? fix.kind_name : '修复'} />
      <div className="r-scroll">
        {error && <ErrorState message={error} onRetry={reload} />}
        {!error && !fix && <FixSkeleton />}
        {fix && (
          <div className="album-fix">
            {fix.status === 'done' && fix.source && fix.result ? (
              <>
                <Compare before={fix.source.url} after={fix.result.url} />
                <p className="album-fix-ok">
                  <Check size={18} /> 做好了，另存了一张新照片，原照片没动
                </p>
                <Link className="r-btn block" to={`/s/album/photo/${fix.result.id}`} replace>
                  看新照片
                </Link>
              </>
            ) : (
              <>
                <div className="album-fix-wait">
                  {fix.source ? <img src={fix.source.thumb} alt="" /> : <Emoji e="🖼️" size={42} />}
                  {waiting && (
                    <span className="album-fix-scan" aria-hidden>
                      <i />
                    </span>
                  )}
                </div>
                <div className="album-fix-st">
                  {waiting && <LoaderCircle className="album-spin" size={20} />}
                  <b>{WAITING[fix.status] ?? fix.status_name}</b>
                  {fix.status === 'failed' && (
                    <small>这次没做成，不算次数{fix.pay ? '，付的钱已原路退回' : ''}。可以回到照片再试一次。</small>
                  )}
                  {fix.status === 'closed' && <small>超过 30 分钟没付款，这次取消了。</small>}
                  {fix.status === 'unpaid' && <small>付款后开始处理，30 分钟内没付自动取消。</small>}
                  {waiting && <small>做好了会在「消息」里告诉您，可以先去看别的。</small>}
                </div>
                {fix.status === 'unpaid' && fix.pay && (
                  <Button block onClick={() => setPaying(true)}>
                    去付款
                  </Button>
                )}
              </>
            )}
          </div>
        )}
      </div>
      {paying && fix?.pay && (
        <PaySheet
          payment={fix.pay}
          onPaid={() => {
            setPaying(false);
            reload();
          }}
          onClose={() => setPaying(false)}
        />
      )}
    </div>
  );
}
