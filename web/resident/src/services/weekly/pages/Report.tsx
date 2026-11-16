import { BookHeart, BookOpen, Clock, MapPin, Mic, PenLine, Phone, Sparkles } from 'lucide-react';
import type { ReactNode } from 'react';
import { useParams } from 'react-router-dom';
import { ErrorState, NavBar, Pill, Sk, Skeleton, SkText, useLoad } from '../../../components';
import { getReport, type Org } from '../api';

const WEEKDAYS = ['一', '二', '三', '四', '五', '六', '日'];
const day = (d: string) => `${Number(d.slice(5, 7))}月${Number(d.slice(8, 10))}日`;

/** 一份周报：每天时长、四个服务的汇总、AI 点评和下周建议、推荐的托管和兴趣班。 */
export default function ReportPage() {
  const params = useParams();
  const childId = Number(params.id);
  const rid = Number(params.rid);
  const [r, reload, error] = useLoad(() => getReport(childId, rid), [childId, rid]);

  if (error)
    return (
      <div className="r-page">
        <NavBar title="学情周报" />
        <ErrorState message={error} onRetry={reload} />
      </div>
    );
  if (!r) return <ReportSkeleton />;
  const d = r.data;
  const max = Math.max(30, ...d.minutes);

  return (
    <div className="r-page wk-page">
      <NavBar title={`${r.child?.nickname ?? ''}的学情周报`} />
      <div className="r-scroll">
        <div className="r-card wk-top kd-rise">
          <small>
            {day(d.week_start)}～{day(d.week_end)}
          </small>
          <div className="wk-total">
            <strong>{d.total_minutes}</strong>
            <span>分钟 · 用了 {d.days_used} 天</span>
          </div>
          <div className="wk-bars" role="img" aria-label="每天用了多久">
            {d.minutes.map((m, i) => (
              <span key={WEEKDAYS[i]} className="wk-bar">
                <i style={{ height: `${Math.max(4, (m / max) * 100)}%` }} className={m ? '' : 'none'} />
                <small>{WEEKDAYS[i]}</small>
              </span>
            ))}
          </div>
          <p className="wk-hint">几个儿童学习服务共用一份每天时长，这里是合计</p>
        </div>

        <div className="r-card wk-comment kd-rise">
          <span className="kd-tag ai">
            <Sparkles size={12} />
            {r.ai_label}
          </span>
          <p>{r.comment}</p>
          {r.advice.length > 0 && (
            <>
              <strong>下周可以这样做</strong>
              <ol>
                {r.advice.map((a) => (
                  <li key={a}>{a}</li>
                ))}
              </ol>
            </>
          )}
        </div>

        <h3 className="r-sec-title">这周学了什么</h3>
        <div className="wk-cards">
          <Card icon={<BookOpen size={18} />} title="成长伙伴" color="#3a6fd8">
            <Stat n={d.study.questions} unit="道题" />
            <Stat n={d.study.solved} unit="道自己做出来" />
            {d.study.weak.length > 0 && <p>常错：{d.study.weak.join('、')}</p>}
            {d.study.explained.length > 0 && <p>讲了：{d.study.explained.join('、')}</p>}
          </Card>
          <Card icon={<Mic size={18} />} title="口语陪练" color="#14a37f">
            <Stat n={d.speaking.practices} unit="次练习" />
            <Stat n={d.speaking.avg ?? '—'} unit="平均分" />
            {d.speaking.scenes.length > 0 && <p>练了：{d.speaking.scenes.join('、')}</p>}
            {d.speaking.fix.length > 0 && <p>要记住：{d.speaking.fix.join('；')}</p>}
          </Card>
          <Card icon={<PenLine size={18} />} title="作文批改" color="#d0631f">
            <Stat n={d.essay.count} unit="篇" />
            <Stat n={d.essay.avg ?? '—'} unit="平均分" />
            {d.essay.items.map((e) => (
              <p key={e.title}>
                《{e.title}》{e.score} 分 {e.band}
              </p>
            ))}
          </Card>
          <Card icon={<BookHeart size={18} />} title="绘本伴读" color="#7c4ddb">
            <Stat n={d.picturebook.books} unit="本绘本" />
            <Stat n={d.picturebook.read} unit="本读完答了题" />
            {d.picturebook.quiz && <p>读后问题答对 {d.picturebook.quiz}</p>}
          </Card>
        </div>
        {d.weak.length > 0 && (
          <p className="kd-note">
            这周要多关注：
            {d.weak.map((w) => (
              <Pill key={w} tone="orange">
                {w}
              </Pill>
            ))}
          </p>
        )}

        {r.orgs.length > 0 && (
          <>
            <h3 className="r-sec-title">社区里的托管和兴趣班</h3>
            {r.orgs.map((o) => (
              <OrgCard key={o.id} o={o} />
            ))}
            <p className="kd-note">按孩子的年龄和这周的薄弱点推荐，只供参考；报名、缴费请直接联系机构。</p>
          </>
        )}
      </div>
    </div>
  );
}

function Card({
  icon,
  title,
  color,
  children,
}: {
  icon: ReactNode;
  title: string;
  color: string;
  children: ReactNode;
}) {
  return (
    <div className="wk-card kd-rise">
      <span className="wk-card-head" style={{ color }}>
        {icon}
        {title}
      </span>
      {children}
    </div>
  );
}

function Stat({ n, unit }: { n: number | string; unit: string }) {
  return (
    <span className="wk-stat">
      <b>{n}</b>
      {unit}
    </span>
  );
}

function OrgCard({ o }: { o: Org }) {
  return (
    <div className="r-card wk-org kd-rise">
      <div className="wk-org-head">
        <Pill tone={o.kind === '托管' ? 'green' : 'blue'}>{o.kind}</Pill>
        <strong>{o.name}</strong>
      </div>
      <p>{o.intro}</p>
      <div className="wk-org-tags">
        {o.tags.map((t) => (
          <span key={t} className="kd-tag">
            {t}
          </span>
        ))}
        <span className="kd-tag">
          {o.ages[0]}～{o.ages[1]} 岁
        </span>
      </div>
      <ul>
        <li>
          <MapPin size={14} />
          {o.address}
        </li>
        <li>
          <Clock size={14} />
          {o.hours} · {o.price}
        </li>
      </ul>
      {o.phone && (
        <a className="r-btn ghost block" href={`tel:${o.phone.replace(/\s/g, '')}`}>
          <Phone size={16} />
          打电话问问 {o.phone}
        </a>
      )}
    </div>
  );
}

/** 周报的骨架：时长卡（日期、大数字、7 根柱子、说明）、AI 点评卡（标签、四行点评、建议两条）、「这周学了什么」四格 */
function ReportSkeleton() {
  return (
    <div className="r-page wk-page">
      <NavBar title="学情周报" />
      <Skeleton className="r-scroll">
        <div className="r-card wk-top">
          <Sk w={110} h={13} />
          <div className="wk-total wk-sk-row">
            <Sk w={72} h={40} r={8} className="wk-sk-tint" />
            <Sk w={110} h={15} />
          </div>
          <div className="wk-bars">
            {[62, 30, 48, 44, 4, 36, 56].map((h, i) => (
              <span key={WEEKDAYS[i]} className="wk-bar">
                <Sk w="70%" h={`${h}%`} r="6px 6px 3px 3px" className="wk-sk-tint" />
                <small>{WEEKDAYS[i]}</small>
              </span>
            ))}
          </div>
          <Sk w="76%" h={12} />
        </div>
        <div className="r-card wk-comment">
          <Sk w={70} h={20} r={6} className="wk-sk-ai" />
          <SkText widths={['96%', '92%', '98%', '60%']} size={16} gap={14} style={{ justifySelf: 'stretch' }} />
          <Sk w={120} h={17} />
          <SkText widths={['94%', '70%', '90%']} size={15} gap={11} style={{ justifySelf: 'stretch' }} />
        </div>
        <h3 className="r-sec-title">这周学了什么</h3>
        <div className="wk-cards">
          {['#3a6fd8', '#14a37f', '#d0631f', '#7c4ddb'].map((c) => (
            <div key={c} className="wk-card">
              <Sk w={84} h={17} style={{ background: `color-mix(in srgb, ${c} 16%, transparent)` }} />
              <Sk w={70} h={20} r={6} />
              <Sk w={96} h={20} r={6} />
              <Sk w="90%" h={13} />
            </div>
          ))}
        </div>
      </Skeleton>
    </div>
  );
}
