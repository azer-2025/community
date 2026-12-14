import {
  ArrowRight,
  BriefcaseBusiness,
  Building2,
  ChevronRight,
  FileSignature,
  FileText,
  Heart,
  House,
  LockKeyhole,
  MessageCircle,
  PenLine,
  ShoppingBag,
  Sparkles,
  Wallet,
} from 'lucide-react';
import { useId, useState } from 'react';
import { Link } from 'react-router-dom';
import { ErrorState, NavBar, Sk, Skeleton, useLoad } from '../../../components';
import { BASE, dayText, getCases, getMeta } from '../api';
import './legal-home.css';

const icons: Record<string, typeof House> = {
  rent: House,
  labor: BriefcaseBusiness,
  contract: FileSignature,
  debt: Wallet,
  neighbor: Building2,
  family: Heart,
  consumer: ShoppingBag,
};

function Scales() {
  const id = useId();
  return (
    <svg className="law-scales" viewBox="0 0 180 150" fill="none" aria-hidden="true">
      <defs>
        <linearGradient id={`${id}gold`}>
          <stop stopColor="#c47c33" />
          <stop offset=".34" stopColor="#fff0b8" />
          <stop offset=".65" stopColor="#ffc15c" />
          <stop offset="1" stopColor="#b86b28" />
        </linearGradient>
        <linearGradient id={`${id}blue`} x2="0" y2="1">
          <stop stopColor="#91c2ff" />
          <stop offset="1" stopColor="#3463db" />
        </linearGradient>
        <linearGradient id={`${id}bowl`} x2=".25" y2="1">
          <stop stopColor="#fff3ba" />
          <stop offset=".65" stopColor="#ffbd51" />
          <stop offset="1" stopColor="#dc8434" />
        </linearGradient>
      </defs>
      <g transform="rotate(-5 92 118)">
        <rect x="31" y="113" width="122" height="23" rx="7" fill="#325ac6" />
        <path d="M40 117H151Q147 124 151 132H40Q31 124 40 117" fill="#f0f4ff" />
        <path d="M41 124H147" stroke="#cfdbf2" strokeWidth="2" />
        <rect x="44" y="98" width="109" height="18" rx="6" fill={`url(#${id}blue)`} />
        <path d="M48 101H143Q148 107 143 113H48Q51 107 48 101" fill="#ffffff" />
      </g>
      <g fill={`url(#${id}gold)`}>
        <rect x="87" y="24" width="10" height="68" rx="5" />
        <path d="M66 94Q66 89 83 86L88 78H96L101 86Q118 89 118 94Z" />
        <rect x="61" y="92" width="62" height="6" rx="3" />
        <circle cx="92" cy="19" r="7" />
      </g>
      <path d="M39 38Q64 38 92 28Q116 38 145 38" stroke="#cc8330" strokeWidth="6" strokeLinecap="round" />
      <path d="M39 36Q64 36 92 26Q116 36 145 36" stroke="#ffdc85" strokeWidth="4" strokeLinecap="round" />
      <circle cx="92" cy="30" r="8" fill={`url(#${id}bowl)`} />
      {[39, 145].map((x) => (
        <g key={x} transform={`translate(${x} 37)`}>
          <path d="M-21 33L0 1L21 33M0 1V33" stroke="#d5963d" strokeWidth="1.8" />
          <circle r="4" fill="#ffce73" />
          <path d="M-23 32H23Q20 50 0 50T-23 32" fill={`url(#${id}bowl)`} />
          <rect x="-24" y="30" width="48" height="4" rx="2" fill="#ffe4a3" />
        </g>
      ))}
      <path
        d="M20 14Q21 23 30 24Q21 25 20 34Q19 25 10 24Q19 23 20 14M160 87Q161 94 168 95Q161 96 160 103Q159 96 152 95Q159 94 160 87"
        fill="white"
      />
    </svg>
  );
}

export default function Home() {
  const [data, reload, error] = useLoad(() => Promise.all([getMeta(), getCases()]));
  const [all, setAll] = useState(false);
  return (
    <div className="r-page legal-page law-home">
      <NavBar title="法律咨询" />
      <div className="r-scroll law-scroll">
        <Link className="law-hero" to={`${BASE}/ask`}>
          <Scales />
          <span className="law-eyebrow">
            <Sparkles size={15} />
            AI 法律助手
          </span>
          <h2>说说你的困扰</h2>
          <p>理清问题，了解下一步怎么做</p>
          <span className="law-cta">
            开始咨询 <ArrowRight size={16} />
          </span>
        </Link>
        {error ? (
          <ErrorState message={error} onRetry={reload} />
        ) : !data ? (
          <Skeleton>
            <Sk w="100%" h={195} r={20} />
            <Sk w="100%" h={72} r={18} />
          </Skeleton>
        ) : (
          <>
            <section className="law-scenes" aria-label="咨询场景与文书">
              {data[0].scenes.map(({ key, name }) => {
                const Icon = icons[key] ?? FileText;
                return (
                  <Link key={key} to={`${BASE}/ask?scene=${key}`} data-scene={key}>
                    <span>
                      <Icon size={23} strokeWidth={1.85} aria-hidden />
                    </span>
                    {name}
                  </Link>
                );
              })}
              <Link to={`${BASE}/docs`} data-scene="docs">
                <span>
                  <PenLine size={22} aria-hidden />
                </span>
                文书起草
              </Link>
            </section>
            {data[1].length > 0 && (
              <section>
                <div className="law-recent-title">
                  <h2>最近咨询</h2>
                  {data[1].length > 2 && (
                    <button type="button" aria-expanded={all} onClick={() => setAll(!all)}>
                      {all ? '收起' : `全部 ${data[1].length} 条`}
                    </button>
                  )}
                </div>
                <div className="law-recent">
                  {(all ? data[1] : data[1].slice(0, 2)).map((c) => (
                    <Link key={c.id} to={`${BASE}/ask?case=${c.id}`}>
                      <span className="law-message">
                        <MessageCircle size={20} aria-hidden />
                      </span>
                      <div>
                        <strong>{c.title}</strong>
                        <small>
                          {c.scene_name} · {dayText(c.updated_at)} · {c.count} 次提问
                        </small>
                      </div>
                      <ChevronRight size={17} aria-hidden />
                    </Link>
                  ))}
                </div>
              </section>
            )}
            <footer>
              <LockKeyhole size={13} aria-hidden />
              仅本人可见 · AI 意见{data[0].disclaimer}
            </footer>
          </>
        )}
      </div>
    </div>
  );
}
