import { Camera, Keyboard, PenLine } from 'lucide-react';
import { Link } from 'react-router-dom';
import { ErrorState, Loading, useLoad, useTitle } from '../../../components';
import { TimeLeft } from '../../../kids/KidsClock';
import { KidsSwitch } from '../../../kids/KidsSwitch';
import { kidsHome } from '../api';
import { ReviewRow } from './parts';

/** 儿童模式下的作文批改首页：拍作文、直接输入；批改记录。 */
export default function Home() {
  useTitle('作文批改');
  const [data, reload, error] = useLoad(kidsHome);
  if (error) return <ErrorState message={error} onRetry={reload} />;
  if (!data) return <Loading />;
  return (
    <div className="r-page es-page">
      <div className="r-scroll">
        <div className="kd-kid-head">
          <span className="es-hello">
            <PenLine size={30} strokeWidth={1.8} />
          </span>
          <h2>{data.nickname}，写好的作文给老师看看吧</h2>
          <p>逐段点评、找错别字，再给一篇参考范文对照</p>
          <TimeLeft />
        </div>
        <KidsSwitch current="essay" />
        <div className="es-starts">
          <Link to="/s/essay/new?by=photo" className="es-start photo kd-rise">
            <Camera size={30} strokeWidth={1.6} />
            <strong>拍作文</strong>
            <small>最多 {data.limits.pages} 页，一页拍一张</small>
          </Link>
          <Link to="/s/essay/new?by=text" className="es-start text kd-rise">
            <Keyboard size={30} strokeWidth={1.6} />
            <strong>直接输入</strong>
            <small>打字或粘贴进来</small>
          </Link>
        </div>
        <p className="kd-note">
          老师只帮你改，不替你写。作文要自己先写完（至少 {data.limits.text_min} 字）再拿来批改。
        </p>
        <h3 className="r-sec-title">批改记录</h3>
        {data.reviews.length === 0 && <p className="kd-empty">还没有批改过作文，拍一篇试试吧。</p>}
        <div className="kd-list">
          {data.reviews.map((r) => (
            <ReviewRow key={r.id} r={r} to={`/s/essay/r/${r.id}`} />
          ))}
        </div>
      </div>
    </div>
  );
}
