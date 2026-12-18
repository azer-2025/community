import { Check } from 'lucide-react';
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Button, Emoji, ErrorState, Sk, Skeleton, useLoad, useToast } from '../../../components';
import { type FaceStatus, forgetMe, formatTime, getFace, turnOffFace, turnOnFace } from '../api';
import { AlbumHeader } from './PotluckUi';

/** 人物识别设置（已开启时的版面）：「已开启」卡、同意过的几条（带编号圆点）、我的人脸数据、关闭人物识别 */
function FaceSkeleton() {
  return (
    <Skeleton>
      <div className="r-card album-on">
        <Sk w={40} h={40} r={13} />
        <div style={{ flex: 1 }}>
          <span className="album-sk-ln" style={{ height: 25 }}>
            <Sk w={56} h={17} r={6} />
          </span>
          <span className="album-sk-ln" style={{ height: 19 }}>
            <Sk w="96%" h={13} r={5} />
          </span>
          <span className="album-sk-ln" style={{ height: 19 }}>
            <Sk w={16} h={13} r={5} />
          </span>
        </div>
      </div>
      <h3 className="r-sec-title">开启时同意的</h3>
      <div className="r-card">
        <div className="album-sk-items">
          {[
            ['92%', '30%'],
            ['92%', '30%'],
            ['92%', '18%'],
            ['92%', '30%'],
          ].map((w, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: 固定的占位条
            <span key={i}>
              <Sk w={24} h={24} r="50%" />
              <span>
                {w.map((x, j) => (
                  // biome-ignore lint/suspicious/noArrayIndexKey: 固定的占位条
                  <span key={j} className="album-sk-ln" style={{ height: 25.5 }}>
                    <Sk w={x} h={16} r={5} />
                  </span>
                ))}
              </span>
            </span>
          ))}
        </div>
      </div>
      <h3 className="r-sec-title">我的人脸数据</h3>
      <div className="r-card">
        <Sk w="100%" h={46} r={23} />
      </div>
      <h3 className="r-sec-title">关闭人物识别</h3>
      <div className="r-card">
        <Sk w="100%" h={46} r={23} />
      </div>
    </Skeleton>
  );
}

/** 开启人物识别的同意页（户主）、开启后的设置：删自己的人脸数据、户主关闭并清空（A3-31、A3-35，D-101） */
export default function FacePage() {
  const [face, reload, error] = useLoad(getFace, []);
  return (
    <div className="r-page pa-page">
      <AlbumHeader title="人物识别" />
      <div className="r-scroll">
        {error ? (
          <ErrorState message={error} onRetry={reload} />
        ) : !face ? (
          <FaceSkeleton />
        ) : face.on ? (
          <Settings face={face} reload={reload} />
        ) : (
          <Consent face={face} />
        )}
      </div>
    </div>
  );
}

function Items({ items }: { items: string[] }) {
  return (
    <ol className="album-items">
      {items.map((it, i) => (
        <li key={it}>
          <i>{i + 1}</i>
          {it}
        </li>
      ))}
    </ol>
  );
}

function Consent({ face }: { face: FaceStatus }) {
  const navigate = useNavigate();
  const toast = useToast();
  const [ok, setOk] = useState(false);
  const [busy, setBusy] = useState(false);
  const go = () => {
    setBusy(true);
    turnOnFace(face.version).then(
      () => {
        toast('已开启，管家正在认照片里的家人');
        navigate('/s/album/?tab=people', { replace: true });
      },
      (e: Error) => {
        setBusy(false);
        toast(e.message, 'err');
      },
    );
  };
  return (
    <div className="r-card album-consent">
      <Emoji e="👨‍👩‍👧" size={32} tile={60} color="#ec4899" />
      <h2>开启人物识别</h2>
      <p>人脸属于敏感个人信息，开启前请{face.manager}本人看一下：</p>
      <Items items={face.items} />
      {face.can_manage ? (
        <>
          <button type="button" className={`album-check${ok ? ' on' : ''}`} onClick={() => setOk(!ok)}>
            <span>{ok && <Check size={16} strokeWidth={3} />}</span>
            我是{face.manager}，看过了，同意开启
          </button>
          <Button block disabled={!ok} loading={busy} onClick={go}>
            开启人物识别
          </Button>
        </>
      ) : (
        <p className="album-note">人物识别要{face.manager}本人开启，家属不能代为同意。</p>
      )}
    </div>
  );
}

function Settings({ face, reload }: { face: FaceStatus; reload: () => void }) {
  const toast = useToast();
  const navigate = useNavigate();
  const [ask, setAsk] = useState<'me' | 'off' | null>(null);
  const [busy, setBusy] = useState(false);
  const run = (job: Promise<unknown>, done: string, after: () => void) => {
    setBusy(true);
    job.then(
      () => {
        setBusy(false);
        setAsk(null);
        toast(done);
        after();
      },
      (e: Error) => {
        setBusy(false);
        toast(e.message, 'err');
      },
    );
  };
  const { done, total } = face.progress;
  return (
    <>
      <div className="r-card album-on">
        <Emoji e="🛡️" size={21} tile={40} color="#34c759" />
        <div>
          <b>已开启</b>
          <small>
            {face.by}
            {face.on_at ? ` 于 ${formatTime(face.on_at.replace('Z', '+00:00'), false)}` : ''} 开启 · 已认 {done} /{' '}
            {total} 张
          </small>
        </div>
      </div>
      <h3 className="r-sec-title">开启时同意的</h3>
      <div className="r-card">
        <Items items={face.items} />
      </div>
      <h3 className="r-sec-title">我的人脸数据</h3>
      <div className="r-card album-danger">
        {face.has_me ? (
          ask === 'me' ? (
            <>
              <p>删掉标成「我」的人物和它的人脸特征。照片不动；以后新传的照片里的您会被当成新的人物，还可以再删。</p>
              <div className="album-row">
                <Button kind="ghost" onClick={() => setAsk(null)}>
                  取消
                </Button>
                <Button kind="danger" loading={busy} onClick={() => run(forgetMe(), '已删除您的人脸数据', reload)}>
                  删除
                </Button>
              </div>
            </>
          ) : (
            <button type="button" className="album-del" onClick={() => setAsk('me')}>
              删除我的人脸数据
            </button>
          )
        ) : (
          <p>在「人物」里找到自己，点「这是我」，就能在这里一键删掉自己的人脸数据。</p>
        )}
      </div>
      {face.can_manage && (
        <>
          <h3 className="r-sec-title">关闭人物识别</h3>
          <div className="r-card album-danger">
            {ask === 'off' ? (
              <>
                <p>全家的人脸特征、人物和名字会马上删除，删了找不回；照片本身不动。以后可以再开启。</p>
                <div className="album-row">
                  <Button kind="ghost" onClick={() => setAsk(null)}>
                    取消
                  </Button>
                  <Button
                    kind="danger"
                    loading={busy}
                    onClick={() =>
                      run(turnOffFace(), '已关闭，全家的人脸数据已清空', () =>
                        navigate('/s/album/?tab=people', { replace: true }),
                      )
                    }
                  >
                    关闭并清空
                  </Button>
                </div>
              </>
            ) : (
              <button type="button" className="album-del" onClick={() => setAsk('off')}>
                关闭并清空全家的人脸数据
              </button>
            )}
          </div>
        </>
      )}
    </>
  );
}
