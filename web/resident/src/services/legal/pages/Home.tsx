import {
  Baby,
  Briefcase,
  ChevronRight,
  FileSignature,
  FileText,
  HandCoins,
  Home as House,
  type LucideIcon,
  ShoppingBag,
  UserRound,
  Users,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { ErrorState, NavBar, Pill, Sk, Skeleton, useLoad } from '../../../components';
import { BASE, dayText, getBookings, getCases, getMeta } from '../api';

const ICONS: Record<string, LucideIcon> = {
  rent: House,
  labor: Briefcase,
  contract: FileSignature,
  debt: HandCoins,
  neighbor: Users,
  family: Baby,
  consumer: ShoppingBag,
};

/** 首页还没回来：固定的说明卡、七个场景格（图标、场景名）、文书起草/转人工律师两个入口、最近的咨询两行 */
function HomeSkeleton() {
  return (
    <Skeleton>
      <section className="lg-hero">
        <h2>遇到麻烦事，先问问</h2>
        <p>说说遇到的事，AI 法律助手给初步意见、依据的法律和下一步怎么做；复杂的约社区律师当面谈。</p>
      </section>
      <h3 className="lg-h3">选一个场景开始问</h3>
      <div className="lg-scenes">
        {[28, 28, 28, 28, 28, 56, 56].map((w, k) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: 固定的占位格，顺序不变
          <div key={k} className="lg-scene">
            <Sk w={24} h={24} r={7} />
            <Sk w={w} h={13} r={5} style={{ margin: '2px 0' }} />
          </div>
        ))}
      </div>
      <div className="lg-entries">
        <div className="lg-entry">
          <FileText size={24} />
          <span>
            <b>文书起草</b>
            <small>借条、催款函、劳动仲裁申请书…</small>
          </span>
          <ChevronRight size={18} />
        </div>
        <div className="lg-entry">
          <UserRound size={24} />
          <span>
            <b>转人工律师</b>
            <Sk w="62%" h={13} r={5} style={{ margin: '3px 0' }} />
          </span>
          <ChevronRight size={18} />
        </div>
      </div>
      <h3 className="lg-h3">最近的咨询</h3>
      <div className="lg-list">
        {['78%', '84%'].map((w) => (
          <div key={w} className="lg-row">
            <Sk w={42} h={22} r={11} />
            <span>
              <Sk w={w} h={15} r={5} style={{ margin: '3px 0' }} />
              <Sk w="40%" h={13} r={5} style={{ margin: '2px 0' }} />
            </span>
            <ChevronRight size={18} />
          </div>
        ))}
      </div>
    </Skeleton>
  );
}

/** 首页：选场景开始问、写文书、约社区律师；最近的咨询和预约。 */
export default function Home() {
  const [data, reload, error] = useLoad(() => Promise.all([getMeta(), getCases(), getBookings()]));
  return (
    <div className="r-page lg-page">
      <NavBar title="法律咨询" />
      <div className="r-scroll">
        {error ? (
          <ErrorState message={error} onRetry={reload} />
        ) : !data ? (
          <HomeSkeleton />
        ) : (
          <>
            <section className="lg-hero">
              <h2>遇到麻烦事，先问问</h2>
              <p>说说遇到的事，AI 法律助手给初步意见、依据的法律和下一步怎么做；复杂的约社区律师当面谈。</p>
            </section>
            <h3 className="lg-h3">选一个场景开始问</h3>
            <div className="lg-scenes">
              {data[0].scenes.map((s) => {
                const Icon = ICONS[s.key] ?? FileText;
                return (
                  <Link key={s.key} to={`${BASE}/ask?scene=${s.key}`} className="lg-scene">
                    <Icon size={24} strokeWidth={1.8} />
                    <span>{s.name}</span>
                  </Link>
                );
              })}
            </div>
            <div className="lg-entries">
              <Link to={`${BASE}/docs`} className="lg-entry">
                <FileText size={24} />
                <span>
                  <b>文书起草</b>
                  <small>借条、催款函、劳动仲裁申请书…</small>
                </span>
                <ChevronRight size={18} />
              </Link>
              <Link to={`${BASE}/lawyer`} className="lg-entry">
                <UserRound size={24} />
                <span>
                  <b>转人工律师</b>
                  <small>社区律师每{data[0].lawyer.weekdays.join('、')}下午坐班</small>
                </span>
                <ChevronRight size={18} />
              </Link>
            </div>
            {data[2]
              .filter((b) => b.status === 'booked')
              .map((b) => (
                <Link key={b.id} to={`${BASE}/lawyer`} className="lg-booked">
                  <Pill tone="blue">已约律师</Pill>
                  <span>
                    {dayText(b.day)} 周{b.weekday} {b.slot} · {b.place}
                  </span>
                </Link>
              ))}
            {data[1].length > 0 && (
              <>
                <h3 className="lg-h3">最近的咨询</h3>
                <div className="lg-list">
                  {data[1].map((c) => (
                    <Link key={c.id} to={`${BASE}/ask?case=${c.id}`} className="lg-row">
                      <Pill tone="gray">{c.scene_name}</Pill>
                      <span>
                        <b>{c.title}</b>
                        <small>
                          {dayText(c.updated_at)} · 问了 {c.count} 次
                        </small>
                      </span>
                      <ChevronRight size={18} />
                    </Link>
                  ))}
                </div>
              </>
            )}
            <p className="lg-foot">AI 给的意见{data[0].disclaimer}。咨询记录只有你自己看得到。</p>
          </>
        )}
      </div>
    </div>
  );
}
