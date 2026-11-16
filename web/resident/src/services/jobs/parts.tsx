import { BadgeCheck, ChevronRight } from 'lucide-react';
import type { CSSProperties } from 'react';
import { Link } from 'react-router-dom';
import { Emoji, Pill } from '../../components';
import { BASE, type Job, KIND_LOOK, WORK_TONE, type WorkType } from './api';

export const rise = (i: number) => ({ '--i': i }) as CSSProperties;

/** 用工类型小胶囊：全职绿、兼职蓝、零工橙、志愿粉 */
export function WorkTag({ type, name }: { type: WorkType; name: string }) {
  return <span className={`jb-wt ${WORK_TONE[type]}`}>{name}</span>;
}

/** 「社区核实」小标 */
export function Verified({ small }: { small?: boolean }) {
  return (
    <span className={`jb-ok${small ? ' sm' : ''}`}>
      <BadgeCheck size={small ? 13 : 15} strokeWidth={2.2} />
      社区核实
    </span>
  );
}

/** 岗位卡：左边来源 emoji 方块；岗位名和薪资；发布方和社区核实；用工类型、离小区多远、时间；福利标签 */
export function JobCard({ job, i }: { job: Job; i: number }) {
  const look = KIND_LOOK[job.publisher.kind];
  return (
    <Link to={`${BASE}/j/${job.id}`} className="jb-card jb-job jb-in" style={rise(i)}>
      <Emoji e={look.e} size={24} tile={46} color={look.color} className="jb-job-ic" />
      <span className="jb-job-body">
        <span className="jb-card-top">
          <b>
            {job.is_new && <i className="jb-new">新</i>}
            {job.title}
          </b>
          <span className="jb-salary">{job.salary}</span>
        </span>
        <span className="jb-pub">
          <span className="jb-pub-name">{job.publisher.name}</span>
          {job.verified && <Verified small />}
        </span>
        <span className="jb-meta">
          <WorkTag type={job.work_type} name={job.work_type_name} />
          {job.distance && (
            <span className="jb-where">
              <Emoji e="📍" size={12} />
              {job.distance}
            </span>
          )}
          {job.schedule && <span className="jb-when">{job.schedule}</span>}
        </span>
        <span className="jb-meta">
          {job.tags.slice(0, 3).map((t) => (
            <span key={t} className="jb-tag">
              {t}
            </span>
          ))}
          {job.applied && <Pill tone="green">{job.applied.status_name}</Pill>}
          <ChevronRight size={17} className="jb-go" />
        </span>
      </span>
    </Link>
  );
}

/** 零工 · 兼职横滑小卡：emoji、岗位名、薪资、时间、离小区多远 */
export function GigCard({ job, i }: { job: Job; i: number }) {
  const look = KIND_LOOK[job.publisher.kind];
  return (
    <Link to={`${BASE}/j/${job.id}`} className="jb-gig jb-in" style={rise(i)}>
      <span className="jb-gig-top">
        <Emoji e={look.e} size={20} tile={36} color={look.color} />
        <WorkTag type={job.work_type} name={job.work_type_name} />
      </span>
      <b>{job.title}</b>
      <span className="jb-salary">{job.salary}</span>
      <small>{job.schedule || '时间面谈'}</small>
      <small className="jb-gig-where">
        {job.publisher.name} · {job.distance || job.place}
      </small>
    </Link>
  );
}

/** 0～10 分的圆环 */
export function ScoreRing({ score, max, size = 76 }: { score: number; max: number; size?: number }) {
  const r = 30;
  const c = 2 * Math.PI * r;
  const p = Math.max(0, Math.min(1, score / max));
  return (
    <svg className="jb-ring" width={size} height={size} viewBox="0 0 76 76" role="img" aria-label={`${score} 分`}>
      <circle cx="38" cy="38" r={r} className="bg" />
      <circle cx="38" cy="38" r={r} className="fg" strokeDasharray={`${c * p} ${c}`} transform="rotate(-90 38 38)" />
      <text x="38" y="44" textAnchor="middle">
        {score}
      </text>
    </svg>
  );
}
