import { Building2, GraduationCap, MapPin, MessagesSquare, Timer, Users } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { Button, ErrorState, NavBar, Pill, Sk, Skeleton, SkText, useLoad, useToast } from '../../../components';
import { applyJob, BASE, getJob, getResume, startInterview } from '../api';
import { rise } from '../parts';

/** 岗位详情：薪资、要求、做什么、哪家公司；投递（附一句话）、模拟面试这个岗位。 */
export default function JobDetail() {
  const id = Number(useParams().id);
  const [job, reload, error] = useLoad(() => getJob(id), [id]);
  const [resume] = useLoad(getResume);
  const [sheet, setSheet] = useState(false);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState('');
  const toast = useToast();
  const navigate = useNavigate();

  const apply = async () => {
    setBusy('apply');
    try {
      await applyJob(id, note);
      toast('投出去了，企业会看到您的简历');
      setSheet(false);
      reload();
    } catch (e) {
      toast((e as Error).message, 'err');
    } finally {
      setBusy('');
    }
  };
  const practice = async () => {
    setBusy('iv');
    try {
      const iv = await startInterview({ job_id: id });
      navigate(`${BASE}/interview/${iv.id}`);
    } catch (e) {
      toast((e as Error).message, 'err');
      setBusy('');
    }
  };

  return (
    <div className="r-page jb-page">
      <NavBar title="岗位详情" />
      <div className="r-scroll jb-scroll">
        {error ? (
          <ErrorState message={error} onRetry={reload} />
        ) : !job ? (
          <JobDetailSkeleton />
        ) : (
          <>
            <div className="jb-head jb-in" style={rise(0)}>
              <div className="jb-card-top">
                <h2>{job.title}</h2>
                {job.applied && <Pill tone="green">{job.applied.status_name}</Pill>}
              </div>
              <b className="jb-salary big">{job.salary}</b>
              <div className="jb-facts">
                <span>
                  <GraduationCap size={15} />
                  {job.education}
                </span>
                <span>
                  <Timer size={15} />
                  经验{job.experience}
                </span>
                <span>
                  <Users size={15} />招{job.headcount}人
                </span>
              </div>
              <div className="jb-meta">
                {job.tags.map((t) => (
                  <span key={t} className="jb-tag">
                    {t}
                  </span>
                ))}
              </div>
            </div>
            <div className="jb-block jb-in" style={rise(1)}>
              <h3>做什么</h3>
              <p>{job.description}</p>
            </div>
            <div className="jb-block jb-in" style={rise(2)}>
              <h3>要什么样的人</h3>
              <p>{job.requirements}</p>
            </div>
            <div className="jb-block jb-ent jb-in" style={rise(3)}>
              <Building2 size={22} />
              <div>
                <b>{job.enterprise.name}</b>
                <small>{job.enterprise.industry}</small>
                <small>
                  <MapPin size={12} /> {job.enterprise.address}
                </small>
              </div>
            </div>
            <p className="jb-note">岗位由写字楼企业发布。投递后企业会看到您投递时的简历，有进展会更新投递状态。</p>
          </>
        )}
      </div>
      {!job && !error && (
        <div className="jb-bar">
          <Button kind="ghost" disabled>
            <MessagesSquare size={18} />
            先练面试
          </Button>
          <Button disabled>投递简历</Button>
        </div>
      )}
      {job && (
        <div className="jb-bar">
          <Button kind="ghost" onClick={practice} loading={busy === 'iv'}>
            <MessagesSquare size={18} />
            {busy === 'iv' ? '出题中' : '先练面试'}
          </Button>
          <Button onClick={() => setSheet(true)} disabled={!!job.applied}>
            {job.applied ? '已投递' : '投递简历'}
          </Button>
        </div>
      )}
      {sheet && (
        <div className="jb-mask">
          <button type="button" className="jb-mask-close" aria-label="关闭" onClick={() => setSheet(false)} />
          <div className="jb-sheet" role="dialog" aria-label="投递">
            <h3>投递「{job?.title}」</h3>
            {resume?.content ? (
              <>
                <p className="jb-sheet-sub">会把您现在的简历发给企业</p>
                <pre className="jb-resume-peek">{resume.content}</pre>
                <label className="jb-field">
                  <span>给企业留一句话（可不填）</span>
                  <input
                    value={note}
                    maxLength={200}
                    onChange={(e) => setNote(e.target.value)}
                    placeholder="比如：住在附近，随时可以到岗"
                  />
                </label>
                <Button block onClick={apply} loading={busy === 'apply'} className="jb-solid">
                  确认投递
                </Button>
              </>
            ) : (
              <>
                <p className="jb-sheet-sub">还没有简历，先写一份再来投。</p>
                <Link to={`${BASE}/resume`} className="r-btn block jb-solid">
                  去写简历
                </Link>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

/** 岗位详情还没回来：岗位名、薪资、学历经验人数三项、福利标签；「做什么」「要什么样的人」两块和公司卡（小标题照常），底下说明照常 */
function JobDetailSkeleton() {
  return (
    <Skeleton>
      <div className="jb-head jb-sk-head">
        <Sk w={96} h={26} r={8} style={{ margin: '3px 0 4px' }} />
        <Sk w={64} h={24} r={8} className="jb-sk-red" style={{ margin: '3px 0 2px' }} />
        <div className="jb-facts">
          <Sk w={50} h={15} style={{ margin: '3px 0' }} />
          <Sk w={110} h={15} style={{ margin: '3px 0' }} />
          <Sk w={56} h={15} style={{ margin: '3px 0' }} />
        </div>
        <div className="jb-meta">
          <Sk w={42} h={22} className="jb-sk-t" />
        </div>
      </div>
      <div className="jb-block">
        <h3>做什么</h3>
        <SkText widths={['94%', '30%']} size={17} gap={12} style={{ padding: '6px 0' }} />
      </div>
      <div className="jb-block">
        <h3>要什么样的人</h3>
        <SkText widths={['70%']} size={17} style={{ padding: '6px 0' }} />
      </div>
      <div className="jb-block jb-ent">
        <Sk w={22} h={22} r={6} className="jb-sk-t" />
        <div className="jb-sk-col" style={{ gap: 10, padding: '4px 0' }}>
          <Sk w={170} h={17} />
          <Sk w={80} h={13} />
          <Sk w={150} h={13} />
        </div>
      </div>
      <p className="jb-note">岗位由写字楼企业发布。投递后企业会看到您投递时的简历，有进展会更新投递状态。</p>
    </Skeleton>
  );
}
