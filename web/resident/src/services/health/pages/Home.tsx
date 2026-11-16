import {
  CalendarPlus,
  ChevronRight,
  ClipboardList,
  HeartPulse,
  MessageCircleHeart,
  Phone,
  Stethoscope,
} from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { ErrorState, NavBar, Sk, Skeleton, useLoad } from '../../../components';
import { BASE, consentAsked, dayText, getAppts, getConsent, getFamilyDoctor, getMeta } from '../api';
import { ConsentSheet, stagger, TopNote } from './parts';

const SYMPTOMS = ['头晕', '咳嗽发烧', '胃不舒服', '腰腿疼', '睡不好', '牙疼'];

/**
 * 首页还没回来：不依赖数据的照常画（免责、主卡的标题和按钮、常见症状、急救提示、两个入口）；
 * 中心名、急救电话、预约几个、下一次预约卡、家庭医生这些换成灰块。
 */
function HomeSkeleton() {
  return (
    <Skeleton className="r-scroll hl-scroll">
      <TopNote />
      <section className="hl-hero">
        <span className="hl-hero-ic" aria-hidden>
          <HeartPulse size={26} strokeWidth={2} />
        </span>
        <Sk w={150} h={13} r={5} className="hl-sk-light" style={{ margin: '3px 0' }} />
        <h2>哪里不舒服？跟我说说</h2>
        <p>问几个问题，帮您看看是在家观察、来中心看，还是要尽快去医院，该挂哪个科。</p>
        <span className="hl-hero-go">
          <MessageCircleHeart size={20} />
          开始症状自查
        </span>
        <Sk w={130} h={12} r={4} className="hl-sk-light" style={{ margin: '12px auto 0' }} />
      </section>
      <div className="hl-chips">
        {SYMPTOMS.map((s) => (
          <span key={s} className="hl-chip">
            {s}
          </span>
        ))}
      </div>
      <div className="hl-sos-bar">
        <Phone size={18} strokeWidth={2.2} />
        <span style={{ flex: 1 }}>
          胸口疼得厉害、说话不清、喘不上气？
          <Sk w={110} h={15} r={5} style={{ margin: '3px 0' }} />
        </span>
      </div>
      <div className="hl-tiles">
        <div className="hl-tile">
          <span className="hl-tile-ic blue">
            <CalendarPlus size={22} />
          </span>
          <b>预约挂号</b>
          <small>只约本中心的号</small>
        </div>
        <div className="hl-tile">
          <span className="hl-tile-ic green">
            <Stethoscope size={22} />
          </span>
          <b>我的预约</b>
          <Sk w={70} h={13} r={5} style={{ margin: '3px 0' }} />
        </div>
      </div>
      <div className="r-card hl-next">
        <Sk w={56} h={52} r={12} />
        <span className="hl-next-tx">
          <Sk w="54%" h={17} r={6} style={{ margin: '3px 0' }} />
          <Sk w="36%" h={13} r={5} style={{ margin: '3px 0' }} />
        </span>
        <ChevronRight size={18} className="hl-chev" />
      </div>
      <div className="r-card hl-row">
        <span className="hl-tile-ic gray">
          <ClipboardList size={20} />
        </span>
        <span className="hl-row-tx">
          <b>问诊记录与设置</b>
          <Sk w="58%" h={13} r={5} style={{ margin: '3px 0' }} />
        </span>
        <ChevronRight size={18} className="hl-chev" />
      </div>
    </Skeleton>
  );
}

/** 问诊首页：免责、开始症状自查、常见症状、预约挂号、我的预约、问诊记录与设置；第一次打开弹同意（A4-45） */
export default function Home() {
  const [data, reload, error] = useLoad(() => Promise.all([getMeta(), getConsent(), getAppts(), getFamilyDoctor()]));
  const [asking, setAsking] = useState(true);
  if (error) return <ErrorState message={error} onRetry={reload} />;
  if (!data) {
    return (
      <div className="r-page hl-page">
        <NavBar title="AI 问诊" />
        <HomeSkeleton />
      </div>
    );
  }
  const [meta, consent, appts, family] = data;
  const upcoming = appts.filter((a) => ['pending', 'confirmed', 'moved'].includes(a.status));
  const moved = upcoming.filter((a) => a.status === 'moved').length;
  const next = [...upcoming].sort((a, b) => a.starts_at.localeCompare(b.starts_at))[0];
  return (
    <div className="r-page hl-page">
      <NavBar title="AI 问诊" />
      <div className="r-scroll hl-scroll">
        <TopNote text={meta.page_disclaimer} />
        <section className="hl-hero hl-in" style={stagger(0)}>
          <span className="hl-hero-ic" aria-hidden>
            <HeartPulse size={26} strokeWidth={2} />
          </span>
          <small>{meta.center}</small>
          <h2>哪里不舒服？跟我说说</h2>
          <p>问几个问题，帮您看看是在家观察、来中心看，还是要尽快去医院，该挂哪个科。</p>
          <Link className="hl-hero-go" to={`${BASE}/ask`}>
            <MessageCircleHeart size={20} />
            开始症状自查
          </Link>
          <span className="hl-hero-save">
            {consent.agreed ? '问诊记录会保存 30 天' : '没有开启保存，离开页面对话就没了'}
          </span>
        </section>

        <div className="hl-chips hl-in" style={stagger(1)}>
          {SYMPTOMS.map((s) => (
            <Link key={s} to={`${BASE}/ask?q=${encodeURIComponent(s)}`} className="hl-chip">
              {s}
            </Link>
          ))}
        </div>

        <a className="hl-sos-bar hl-in" style={stagger(2)} href={`tel:${meta.phone}`}>
          <Phone size={18} strokeWidth={2.2} />
          <span>
            胸口疼得厉害、说话不清、喘不上气？
            <b>直接拨打 {meta.phone}</b>
          </span>
        </a>

        <div className="hl-tiles">
          <Link className="hl-tile hl-in" style={stagger(3)} to={`${BASE}/book`}>
            <span className="hl-tile-ic blue">
              <CalendarPlus size={22} />
            </span>
            <b>预约挂号</b>
            <small>只约本中心的号</small>
          </Link>
          <Link className="hl-tile hl-in" style={stagger(4)} to={`${BASE}/appts`}>
            <span className="hl-tile-ic green">
              <Stethoscope size={22} />
            </span>
            <b>我的预约</b>
            <small>
              {moved ? `${moved} 个要您确认` : upcoming.length ? `${upcoming.length} 个待就诊` : '还没有预约'}
            </small>
            {moved > 0 && <i className="hl-dot" aria-hidden />}
          </Link>
        </div>

        {next && (
          <Link className="r-card hl-next hl-in" style={stagger(5)} to={`${BASE}/appts`}>
            <span className="hl-next-day">
              <b>{dayText(next.day, true)}</b>
              <small>{next.at}</small>
            </span>
            <span className="hl-next-tx">
              <b>
                {next.doctor.dept} · {next.doctor.name}医生
              </b>
              <small>
                {next.patient.name} · {next.status_name}
              </small>
            </span>
            <ChevronRight size={18} className="hl-chev" />
          </Link>
        )}

        <Link className="r-card hl-row hl-in" style={stagger(6)} to={`${BASE}/records`}>
          <span className="hl-tile-ic gray">
            <ClipboardList size={20} />
          </span>
          <span className="hl-row-tx">
            <b>问诊记录与设置</b>
            <small>
              {family.doctor ? `家庭医生 ${family.doctor.name} · ` : ''}
              {consent.agreed ? '已开启保存' : '没有开启保存'}
            </small>
          </span>
          <ChevronRight size={18} className="hl-chev" />
        </Link>
      </div>
      {!consent.agreed && asking && !consentAsked.get() && (
        <ConsentSheet
          consent={consent}
          onDone={() => {
            setAsking(false);
            reload();
          }}
        />
      )}
    </div>
  );
}
