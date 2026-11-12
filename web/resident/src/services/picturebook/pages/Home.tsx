import { BookHeart, Minus, Plus, Wand2 } from 'lucide-react';
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Button, ErrorState, Loading, useLoad, useTitle, useToast } from '../../../components';
import { isLocked } from '../../../kids/api';
import { TimeLeft, useKidsClock } from '../../../kids/KidsClock';
import { KidsSwitch } from '../../../kids/KidsSwitch';
import { kidsHome, makeBook } from '../api';
import { BookTile } from './parts';

/** 儿童模式下的绘本伴读首页：做一本新绘本（主题、主角、年龄）；我的书架。 */
export default function Home() {
  useTitle('绘本伴读');
  const toast = useToast();
  const navigate = useNavigate();
  const { refresh } = useKidsClock();
  const [data, reload, error] = useLoad(kidsHome);
  const [theme, setTheme] = useState('');
  const [hero, setHero] = useState('');
  const [age, setAge] = useState(0);
  const [busy, setBusy] = useState(false);

  if (error) return <ErrorState message={error} onRetry={reload} />;
  if (!data) return <Loading />;
  const myAge = age || data.age;

  const make = async () => {
    setBusy(true);
    try {
      const b = await makeBook({ theme, hero: hero.trim(), age: myAge });
      navigate(`/s/picturebook/b/${b.id}`);
    } catch (e) {
      if (isLocked(e)) refresh();
      else toast((e as Error).message, 'err');
      setBusy(false);
    }
  };

  return (
    <div className="r-page pb-page-root">
      <div className="r-scroll">
        <div className="kd-kid-head">
          <span className="pb-hello">
            <BookHeart size={30} strokeWidth={1.8} />
          </span>
          <h2>{data.nickname}，想听一个什么故事？</h2>
          <p>选主题和主角，AI 给你写一本带插图的绘本</p>
          <TimeLeft />
        </div>
        <KidsSwitch current="picturebook" />

        <div className="r-card pb-make kd-rise">
          <div className="kd-field">
            <span>故事主题</span>
            <div className="kd-chips">
              {data.themes.map((t) => (
                <button
                  key={t}
                  type="button"
                  className={`kd-chip ${t === theme ? 'on' : ''}`}
                  onClick={() => setTheme(t)}
                >
                  {t}
                </button>
              ))}
            </div>
          </div>
          <div className="kd-field">
            <span>主角</span>
            <div className="kd-chips">
              {data.heroes.map((h) => (
                <button
                  key={h}
                  type="button"
                  className={`kd-chip ${h === hero ? 'on' : ''}`}
                  onClick={() => setHero(h)}
                >
                  {h}
                </button>
              ))}
            </div>
            <input
              className="kd-input"
              maxLength={data.hero_max}
              placeholder="也可以自己写，比如：会飞的小猫"
              aria-label="主角"
              value={hero}
              onChange={(e) => setHero(e.target.value)}
            />
          </div>
          <div className="kd-field">
            <span>听故事的小朋友几岁</span>
            <div className="pb-age">
              <button
                type="button"
                aria-label="小一岁"
                disabled={myAge <= data.ages[0]}
                onClick={() => setAge(myAge - 1)}
              >
                <Minus size={18} />
              </button>
              <strong>{myAge} 岁</strong>
              <button
                type="button"
                aria-label="大一岁"
                disabled={myAge >= data.ages[1]}
                onClick={() => setAge(myAge + 1)}
              >
                <Plus size={18} />
              </button>
            </div>
          </div>
          <Button block onClick={make} loading={busy} disabled={!theme || !hero.trim()}>
            <Wand2 size={18} />
            做一本绘本
          </Button>
        </div>

        <h3 className="r-sec-title">我的书架</h3>
        {data.books.length === 0 ? (
          <p className="kd-empty">书架还是空的，做第一本绘本吧。</p>
        ) : (
          <div className="pb-shelf">
            {data.books.map((b) => (
              <BookTile key={b.id} b={b} to={`/s/picturebook/b/${b.id}`} />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
