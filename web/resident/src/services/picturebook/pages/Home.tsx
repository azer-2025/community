import { BookHeart, Minus, Plus, Wand2 } from 'lucide-react';
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Button, ErrorState, Sk, Skeleton, useLoad, useTitle, useToast } from '../../../components';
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
  if (!data) return <HomeSkeleton />;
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

/** 绘本首页：书本圈、说明、切换照常显示；招呼语、做绘本卡（主题三排、主角两排选项、输入框、几岁加减、按钮）、书架两列封面画成灰块 */
function HomeSkeleton() {
  const chips = (ws: number[]) => (
    <div className="kd-chips">
      {ws.map((w, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: 固定的占位
        <Sk key={i} w={w} h={36} r={18} />
      ))}
    </div>
  );
  return (
    <div className="r-page pb-page-root">
      <div className="r-scroll">
        <div className="kd-kid-head">
          <span className="pb-hello">
            <BookHeart size={30} strokeWidth={1.8} />
          </span>
          <Skeleton className="pb-sk-hello">
            <Sk w="72%" h={21} r={6} />
          </Skeleton>
          <p>选主题和主角，AI 给你写一本带插图的绘本</p>
          <TimeLeft />
        </div>
        <KidsSwitch current="picturebook" />
        <Skeleton className="r-card pb-make">
          <div className="kd-field">
            <span>故事主题</span>
            {chips([58, 58, 58, 72, 72, 86, 86, 86, 58, 100])}
          </div>
          <div className="kd-field">
            <span>主角</span>
            {chips([72, 72, 72, 86, 72, 72])}
            <Sk w="100%" h={50} r={12} style={{ marginTop: 4 }} />
          </div>
          <div className="kd-field">
            <span>听故事的小朋友几岁</span>
            <div className="pb-age">
              <Sk w={40} h={40} r="50%" />
              <Sk w={48} h={17} r={6} />
              <Sk w={40} h={40} r="50%" />
            </div>
          </div>
          <Sk w="100%" h={44} r={12} />
        </Skeleton>
        <h3 className="r-sec-title">我的书架</h3>
        <Skeleton className="pb-shelf">
          {['70%', '56%'].map((w) => (
            <div key={w} className="pb-tile">
              <Sk w="100%" r={16} style={{ aspectRatio: '1' }} />
              <Sk w={w} h={15} r={5} style={{ marginTop: 2 }} />
              <Sk w="64%" h={12} />
              <Sk w={60} h={22} r={11} />
            </div>
          ))}
        </Skeleton>
      </div>
    </div>
  );
}
