import { ChevronRight, ScanFace, Settings2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ErrorState, Sk, Skeleton, SkText, useLoad } from '../../../components';
import { type FaceStatus, getFace, getPeople, type Person } from '../api';
import { FaceAvatar } from '../face';

/** 人物识别没开：户主看到开启入口，家属看到「要业主开启」 */
function Off({ face }: { face: FaceStatus }) {
  return (
    <div className="album-off">
      <span className="album-off-ic">
        <ScanFace size={30} strokeWidth={1.7} />
      </span>
      <b>把同一个人的照片归在一起</b>
      <p>开启后，管家认出照片里的家人，点一下头像就能看 TA 的全部照片。人脸特征只存在社区服务器，不传出去。</p>
      {face.can_manage ? (
        <Link to="/s/album/face" className="r-btn">
          开启人物识别
        </Link>
      ) : (
        <small>
          人物识别要{face.manager}本人开启，可以请{face.manager}在相册里打开。
        </small>
      )}
    </div>
  );
}

function Tile({ p, i }: { p: Person; i: number }) {
  return (
    <Link to={`/s/album/person/${p.id}`} className="album-pp" style={{ '--i': i } as React.CSSProperties}>
      <FaceAvatar person={p} size={84} />
      <b className={p.name ? '' : 'noname'}>{p.name || '起个名字'}</b>
      <small>
        {p.photos} 张{p.is_me ? ' · 我' : ''}
      </small>
    </Link>
  );
}

/** 人物格子里的一位：84 圆头像、名字、「N 张」 */
function SkTile() {
  return (
    <span className="album-pp">
      <Sk w={84} h={84} r="50%" />
      <Sk w={40} h={15} r={5} style={{ margin: '7px 0 3px' }} />
      <Sk w={32} h={13} r={5} style={{ margin: '2px 0' }} />
    </span>
  );
}

/** 人物分页（识别状态还没回来）：两排 6 位家人 + 底下「人物识别：谁开启」那一条 */
function PeopleTabSkeleton() {
  return (
    <Skeleton>
      <div className="album-people">
        {[0, 1, 2, 3, 4, 5, 6, 7, 8].map((i) => (
          <SkTile key={i} />
        ))}
      </div>
      <div className="album-face-set">
        <Sk w={18} h={18} r={5} />
        <SkText widths={['84%']} size={13} style={{ flex: 1 }} />
      </div>
    </Skeleton>
  );
}

/** 人物列表（识别状态已到、人物还没回来）：只有头像格子，「人物识别」那条已经是真的 */
function PeopleListSkeleton() {
  return (
    <Skeleton>
      <div className="album-people">
        {[0, 1, 2].map((i) => (
          <SkTile key={i} />
        ))}
      </div>
    </Skeleton>
  );
}

/** 识别还在做：几秒刷一次进度和人物，做完就停 */
function useLive(face: FaceStatus | undefined, reload: () => void) {
  const running = !!face?.on && face.progress.done < face.progress.total;
  useEffect(() => {
    if (!running) return;
    const t = window.setInterval(reload, 4000);
    return () => clearInterval(t);
  }, [running, reload]);
  return running;
}

export function PeopleTab() {
  const [face, reloadFace, faceErr] = useLoad(getFace, []);
  const [tick, setTick] = useState(0);
  const running = useLive(face, () => {
    reloadFace();
    setTick((t) => t + 1);
  });
  if (faceErr) return <ErrorState message={faceErr} onRetry={reloadFace} />;
  if (!face) return <PeopleTabSkeleton />;
  if (!face.on) return <Off face={face} />;
  return <OnList face={face} running={running} tick={tick} />;
}

function OnList({ face, running, tick }: { face: FaceStatus; running: boolean; tick: number }) {
  const [people, reload, error] = useLoad(getPeople, [tick]);
  const [others, setOthers] = useState(false);
  const { done, total } = face.progress;
  return (
    <>
      {running && (
        <div className="album-prog">
          <span>
            正在认人 {done} / {total} 张
          </span>
          <i>
            <b style={{ width: `${total ? (done / total) * 100 : 0}%` }} />
          </i>
        </div>
      )}
      {error ? (
        <ErrorState message={error} onRetry={reload} />
      ) : !people ? (
        <PeopleListSkeleton />
      ) : people.items.length === 0 && people.others.length === 0 ? (
        <p className="album-hint">{running ? '认出的家人会陆续出现在这里。' : '照片里还没认出人脸。'}</p>
      ) : (
        <>
          <div className="album-people">
            {people.items.map((p, i) => (
              <Tile key={p.id} p={p} i={i} />
            ))}
          </div>
          {people.others.length > 0 && (
            <>
              <button type="button" className="album-others" onClick={() => setOthers(!others)}>
                其他人 · 只出现过一次的 {people.others.length} 位
                <ChevronRight size={18} className={others ? 'open' : ''} />
              </button>
              {others && (
                <div className="album-people small">
                  {people.others.map((p, i) => (
                    <Tile key={p.id} p={p} i={i} />
                  ))}
                </div>
              )}
            </>
          )}
        </>
      )}
      <Link to="/s/album/face" className="album-face-set">
        <Settings2 size={18} />
        人物识别：{face.by}开启 · 人脸数据只存在社区服务器
        <ChevronRight size={18} />
      </Link>
    </>
  );
}
