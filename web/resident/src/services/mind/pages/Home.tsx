import { ChevronRight, ClipboardList, HeartHandshake, MessageCircleHeart, Trash2, UserRoundCheck } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Button, ErrorState, NavBar, Pill, Sk, Skeleton, useLoad, useToast } from '../../../components';
import { BASE, dayText, deleteRecords, getHome, getMeta, getTests } from '../api';
import { Hotlines } from './parts';

/** 首页：倾诉入口、两个量表、最近测评、转介状态、援助热线；一键删除全部记录。 */
export default function Home() {
  const toast = useToast();
  const [data, reload, error] = useLoad(() => Promise.all([getHome(), getMeta(), getTests()]));
  const [confirming, setConfirming] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const wipe = async () => {
    setDeleting(true);
    try {
      await deleteRecords();
      toast('倾诉和测评记录都删掉了');
      setConfirming(false);
      reload();
    } catch (e) {
      toast((e as Error).message, 'err');
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="r-page mi-page">
      <NavBar title="心理陪伴" />
      <div className="r-scroll">
        {error ? (
          <ErrorState message={error} onRetry={reload} />
        ) : !data ? (
          <>
            <Hero />
            <HomeSkeleton />
          </>
        ) : (
          <>
            <Hero />

            <h3 className="mi-h3">测一测最近的状态</h3>
            <div className="mi-scales">
              {data[1].scales.map((s) => (
                <Link key={s.key} to={`${BASE}/test/${s.key}`} className="mi-scale">
                  <ClipboardList size={22} />
                  <b>{s.name}</b>
                  <small>{s.questions.length} 题 · 约 2 分钟</small>
                </Link>
              ))}
            </div>

            {data[2].length > 0 && (
              <>
                <h3 className="mi-h3">我的测评</h3>
                <div className="mi-list">
                  {data[2].slice(0, 5).map((t) => (
                    <Link key={t.id} to={`${BASE}/result/${t.id}`} className="mi-row">
                      <span>
                        <b>{t.scale_name}</b>
                        <small>
                          {dayText(t.created_at)} · {t.score} 分
                        </small>
                      </span>
                      <Pill tone={t.high_risk || t.score >= 15 ? 'red' : t.score >= 10 ? 'orange' : 'green'}>
                        {t.level}
                      </Pill>
                      <ChevronRight size={18} />
                    </Link>
                  ))}
                </div>
              </>
            )}

            <h3 className="mi-h3">需要专业的人帮忙</h3>
            <div className="mi-list">
              <Link to={`${BASE}/refer`} className="mi-row">
                {data[0].referral ? <UserRoundCheck size={22} /> : <HeartHandshake size={22} />}
                <span>
                  <b>转专业心理咨询师</b>
                  <small>
                    {data[0].referral
                      ? `${data[0].referral.status_name} · ${dayText(data[0].referral.created_at)}申请`
                      : '留个电话，社区合作的咨询师联系你'}
                  </small>
                </span>
                <ChevronRight size={18} />
              </Link>
            </div>
            <div className="mi-card">
              <p className="mi-card-t">24 小时心理援助热线</p>
              <Hotlines list={data[0].hotlines} compact />
            </div>

            <div className="mi-privacy">
              <p>倾诉和测评记录只有你自己看得到，家人和工作人员都看不到。回复由 AI 生成，测评只是筛查、不是诊断。</p>
              {confirming ? (
                <div className="mi-confirm">
                  <span>删掉全部倾诉和测评记录？删了找不回来。</span>
                  <div>
                    <Button kind="ghost" onClick={() => setConfirming(false)}>
                      先不删
                    </Button>
                    <Button kind="danger" loading={deleting} onClick={() => void wipe()}>
                      删除
                    </Button>
                  </div>
                </div>
              ) : (
                <button type="button" className="mi-wipe" onClick={() => setConfirming(true)}>
                  <Trash2 size={16} /> 一键删除我的记录
                </button>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}

/** 倾诉入口不靠数据，加载时照常显示 */
function Hero() {
  return (
    <Link to={`${BASE}/chat`} className="mi-hero">
      <MessageCircleHeart size={36} strokeWidth={1.7} />
      <h2>想说说吗？</h2>
      <p>烦心事、压力、说不出口的话，都可以在这里慢慢说。我会认真听，不评判。</p>
      <span className="mi-hero-go">
        开始倾诉 <ChevronRight size={18} />
      </span>
    </Link>
  );
}

/** 倾诉入口下面：两张量表卡、我的测评两行、转咨询师一行、热线卡（一个大号码 + 三个小号码） */
function HomeSkeleton() {
  return (
    <Skeleton>
      <h3 className="mi-h3">测一测最近的状态</h3>
      <div className="mi-scales">
        {['86%', '78%'].map((w) => (
          <div key={w} className="mi-scale">
            <Sk w={22} h={22} r={6} />
            <Sk w={w} h={16} r={5} style={{ marginTop: 5 }} />
            <Sk w="62%" h={12} style={{ marginTop: 4 }} />
          </div>
        ))}
      </div>
      <h3 className="mi-h3">
        <Sk w={60} h={15} r={5} />
      </h3>
      <div className="mi-list">
        {['46%', '50%'].map((w) => (
          <div key={w} className="mi-row">
            <span>
              <Sk w={w} h={15} r={5} />
              <Sk w="34%" h={12} style={{ marginTop: 5 }} />
            </span>
            <Sk w={40} h={22} r={11} />
            <Sk w={8} h={14} r={3} />
          </div>
        ))}
      </div>
      <h3 className="mi-h3">需要专业的人帮忙</h3>
      <div className="mi-list">
        <div className="mi-row">
          <Sk w={22} h={22} r={6} />
          <span>
            <Sk w="44%" h={15} r={5} />
            <Sk w="70%" h={12} style={{ marginTop: 4 }} />
          </span>
          <Sk w={8} h={14} r={3} />
        </div>
      </div>
      <div className="mi-card">
        <p className="mi-card-t">24 小时心理援助热线</p>
        <div className="mi-hotlines compact">
          <Sk w="100%" h={56} r={12} style={{ gridColumn: '1 / -1' }} />
          {[1, 2, 3].map((k) => (
            <Sk key={k} w="100%" h={56} r={12} />
          ))}
        </div>
      </div>
    </Skeleton>
  );
}
