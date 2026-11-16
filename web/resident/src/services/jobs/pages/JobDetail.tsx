import { MessagesSquare } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { Button, Emoji, ErrorState, NavBar, Pill, Sk, Skeleton, SkText, useLoad, useToast } from '../../../components';
import { applyJob, BASE, dateText, getJob, getResume, KIND_LOOK, startInterview } from '../api';
import { rise, Verified, WorkTag } from '../parts';

/** 岗位详情：薪资、用工类型、地点和时间、做什么、要什么人、谁在招（社区核实）、联系方式由社区转达；投递（附一句话）、模拟面试这个岗位。 */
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
      toast('报上名了，社区招聘专员会帮您转给用人方');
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
              <div className="jb-meta">
                <WorkTag type={job.work_type} name={job.work_type_name} />
                {job.verified && <Verified />}
                {job.is_new && <i className="jb-new">本周新发布</i>}
              </div>
              <div className="jb-facts col">
                <span>
                  <Emoji e="📍" size={16} />
                  {job.place}
                  {job.distance && job.distance !== job.place ? ` · ${job.distance}` : ''}
                </span>
                {job.schedule && (
                  <span>
                    <Emoji e="🕘" size={16} />
                    {job.schedule}
                  </span>
                )}
                <span>
                  <Emoji e="👥" size={16} />招{job.headcount}人{job.education !== '不限' && ` · ${job.education}`}
                  {job.experience !== '不限' && ` · 经验${job.experience}`}
                </span>
              </div>
              {job.tags.length > 0 && (
                <div className="jb-meta">
                  {job.tags.map((t) => (
                    <span key={t} className="jb-tag">
                      {t}
                    </span>
                  ))}
                </div>
              )}
            </div>
            <div className="jb-block jb-in" style={rise(1)}>
              <h3>做什么</h3>
              <p>{job.description}</p>
            </div>
            <div className="jb-block jb-in" style={rise(2)}>
              <h3>要什么样的人</h3>
              <p>{job.requirements}</p>
            </div>
            <div className="jb-block jb-in" style={rise(3)}>
              <h3>谁在招</h3>
              <div className="jb-ent">
                <Emoji
                  e={KIND_LOOK[job.publisher.kind].e}
                  size={24}
                  tile={46}
                  color={KIND_LOOK[job.publisher.kind].color}
                />
                <div>
                  <b>{job.publisher.name}</b>
                  <small>
                    {job.publisher.kind_name}
                    {job.publisher.industry && ` · ${job.publisher.industry}`}
                  </small>
                  {job.verified && (
                    <small className="jb-ok-line">
                      <Verified small />
                      {job.verifier}
                      {job.verified_at && ` ${dateText(job.verified_at)}`}
                      {job.publisher.kind === 'family' ? '上门核实过' : '核实过'}
                    </small>
                  )}
                </div>
              </div>
            </div>
            <div className="jb-contact jb-in" style={rise(4)}>
              <Emoji e="☎️" size={22} tile={42} color="#0f8a6c" />
              <div>
                <b>联系方式：{job.contact}</b>
                <small>
                  报名后社区招聘专员会把您的情况转给用人方，约好面试或试工再告诉您，进度在「我的投递」里看。
                </small>
              </div>
            </div>
          </>
        )}
      </div>
      {!job && !error && (
        <div className="jb-bar">
          <Button kind="ghost" disabled>
            <MessagesSquare size={18} />
            先练面试
          </Button>
          <Button disabled>我要报名</Button>
        </div>
      )}
      {job && (
        <div className="jb-bar">
          <Button kind="ghost" onClick={practice} loading={busy === 'iv'}>
            <MessagesSquare size={18} />
            {busy === 'iv' ? '出题中' : '先练面试'}
          </Button>
          <Button onClick={() => setSheet(true)} disabled={!!job.applied}>
            {job.applied ? '已报名' : job.resume_required ? '投递简历' : '我要报名'}
          </Button>
        </div>
      )}
      {sheet && (
        <div className="jb-mask">
          <button type="button" className="jb-mask-close" aria-label="关闭" onClick={() => setSheet(false)} />
          <div className="jb-sheet" role="dialog" aria-label="报名">
            <h3>报名「{job?.title}」</h3>
            {resume?.content || (job && !job.resume_required) ? (
              <>
                <p className="jb-sheet-sub">
                  {resume?.content
                    ? '会把您现在的简历交给社区，社区转给用人方，不露您的手机号'
                    : '不用简历，留一句话介绍自己就行，社区会转给用人方'}
                </p>
                {resume?.content && <pre className="jb-resume-peek">{resume.content}</pre>}
                <label className="jb-field">
                  <span>{resume?.content ? '给用人方留一句话（可不填）' : '介绍一下自己'}</span>
                  <input
                    value={note}
                    maxLength={200}
                    onChange={(e) => setNote(e.target.value)}
                    placeholder="比如：住 3 栋，工作日白天都有空"
                  />
                </label>
                <Button
                  block
                  onClick={apply}
                  loading={busy === 'apply'}
                  disabled={!resume?.content && !note.trim()}
                  className="jb-solid"
                >
                  确认报名
                </Button>
              </>
            ) : (
              <>
                <p className="jb-sheet-sub">全职岗位要先有一份简历，写好再来投；不会写的话 AI 帮您改。</p>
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

/** 岗位详情还没回来：岗位名、薪资、用工类型和核实小标、地点时间人数三行、标签；「做什么」「要什么样的人」「谁在招」（小标题照常）和联系方式卡 */
function JobDetailSkeleton() {
  return (
    <Skeleton>
      <div className="jb-head jb-sk-head">
        <Sk w={120} h={26} r={8} style={{ margin: '3px 0 4px' }} />
        <Sk w={72} h={24} r={8} className="jb-sk-red" style={{ margin: '3px 0 2px' }} />
        <div className="jb-meta">
          <Sk w={44} h={20} r={10} className="jb-sk-gray" />
          <Sk w={72} h={20} r={10} className="jb-sk-t" />
        </div>
        <div className="jb-facts col">
          <Sk w={190} h={15} style={{ margin: '3px 0' }} />
          <Sk w={230} h={15} style={{ margin: '3px 0' }} />
          <Sk w={90} h={15} style={{ margin: '3px 0' }} />
        </div>
        <div className="jb-meta">
          <Sk w={52} h={22} className="jb-sk-t" />
          <Sk w={52} h={22} className="jb-sk-t" />
        </div>
      </div>
      <div className="jb-block">
        <h3>做什么</h3>
        <SkText widths={['94%', '40%']} size={17} gap={12} style={{ padding: '6px 0' }} />
      </div>
      <div className="jb-block">
        <h3>要什么样的人</h3>
        <SkText widths={['86%', '30%']} size={17} gap={12} style={{ padding: '6px 0' }} />
      </div>
      <div className="jb-block">
        <h3>谁在招</h3>
        <div className="jb-ent">
          <Sk w={46} h={46} r={14} className="jb-sk-t" />
          <div className="jb-sk-col" style={{ gap: 10, padding: '4px 0' }}>
            <Sk w={150} h={17} />
            <Sk w={70} h={13} />
            <Sk w={180} h={13} />
          </div>
        </div>
      </div>
      <div className="jb-contact">
        <Sk w={42} h={42} r={13} className="jb-sk-t" />
        <div className="jb-sk-col" style={{ gap: 8, padding: '2px 0' }}>
          <Sk w={200} h={16} />
          <Sk w={240} h={12} />
          <Sk w={160} h={12} />
        </div>
      </div>
    </Skeleton>
  );
}
