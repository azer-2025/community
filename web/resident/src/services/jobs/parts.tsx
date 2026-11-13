import { Building2, ChevronRight } from 'lucide-react';
import type { CSSProperties } from 'react';
import { Link } from 'react-router-dom';
import { Pill } from '../../components';
import { BASE, type Job } from './api';

export const rise = (i: number) => ({ '--i': i }) as CSSProperties;

export function JobCard({ job, i }: { job: Job; i: number }) {
  return (
    <Link to={`${BASE}/j/${job.id}`} className="jb-card jb-in" style={rise(i)}>
      <span className="jb-card-top">
        <b>{job.title}</b>
        <span className="jb-salary">{job.salary}</span>
      </span>
      <span className="jb-meta">
        <Building2 size={13} />
        {job.enterprise.name}
      </span>
      <span className="jb-meta">
        <span className="jb-tag gray">{job.education === '不限' ? '学历不限' : job.education}</span>
        <span className="jb-tag gray">经验{job.experience}</span>
        {job.tags.slice(0, 3).map((t) => (
          <span key={t} className="jb-tag">
            {t}
          </span>
        ))}
        {job.applied && <Pill tone="green">{job.applied.status_name}</Pill>}
        <ChevronRight size={17} className="jb-go" />
      </span>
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
