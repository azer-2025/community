import { ChevronRight, Play } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  AppleChipGroup,
  Button,
  Emoji,
  ErrorState,
  NavBar,
  Sk,
  Skeleton,
  useLoad,
  useToast,
} from '../../../components';
import { BASE, dateText, getInterviews, getJobs, startInterview } from '../api';
import { rise } from '../parts';

/** 模拟面试：选一个楼里的岗位，或者自己写想面的岗位，开始；下面是练过的。 */
export default function Interviews() {
  const [list, reload, error] = useLoad(getInterviews);
  const [jobs] = useLoad(() => getJobs());
  const [pick, setPick] = useState<number | null>(null);
  const [title, setTitle] = useState('');
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  const navigate = useNavigate();

  const start = async () => {
    setBusy(true);
    try {
      const iv = await startInterview(pick ? { job_id: pick } : { title: title.trim() });
      navigate(`${BASE}/interview/${iv.id}`);
    } catch (e) {
      toast((e as Error).message, 'err');
      setBusy(false);
    }
  };

  return (
    <div className="r-page jb-page">
      <NavBar title="模拟面试" />
      <div className="r-scroll jb-scroll">
        <div className="jb-hero jb-in" style={rise(0)}>
          <small>AI 面试官 · 5 道题</small>
          <h2>先练一练，真面试不慌</h2>
          <p>按岗位要求和您的简历出题，一题一题答，可以打字也可以说话；每题都有点评，答完给总评。</p>
        </div>
        <div className="jb-sec">
          <h3>面哪个岗位</h3>
        </div>
        <div className="jb-pad">
          {!jobs ? (
            <JobChipsSkeleton />
          ) : (
            <AppleChipGroup
              options={jobs.items.map((j) => ({ value: String(j.id), label: j.title }))}
              value={pick ? String(pick) : ''}
              onChange={(v) => {
                const id = Number(v);
                setPick(pick === id ? null : id);
                setTitle('');
              }}
              ariaLabel="选择面试岗位"
              variant="chips"
              layout="wrap"
            />
          )}
        </div>
        <div className="jb-form">
          <label className="jb-field">
            <span>或者自己写</span>
            <input
              value={title}
              maxLength={40}
              onChange={(e) => {
                setTitle(e.target.value);
                setPick(null);
              }}
              placeholder="比如：超市店长、幼儿园保育员"
            />
          </label>
        </div>
        <div className="jb-sec">
          <h3>
            练过的<em>{list?.items.length ?? ''}</em>
          </h3>
        </div>
        {error ? (
          <ErrorState message={error} onRetry={reload} />
        ) : !list ? (
          <PracticedSkeleton />
        ) : list.items.length === 0 ? (
          <p className="jb-blank">还没练过，选个岗位开始第一场吧。</p>
        ) : (
          <div className="jb-list">
            {list.items.map((iv, k) => (
              <Link key={iv.id} to={`${BASE}/interview/${iv.id}`} className="jb-card jb-in" style={rise(k)}>
                <span className="jb-card-top">
                  <b>{iv.title}</b>
                  {iv.finished ? (
                    <span className="jb-score">
                      {iv.score} / {iv.score_max}
                    </span>
                  ) : (
                    <span className="jb-tag">
                      答到 {iv.answered}/{iv.total}
                    </span>
                  )}
                </span>
                <span className="jb-meta">
                  <Emoji e="💬" size={14} />
                  {dateText(iv.created_at)}
                  {iv.finished ? '练完了' : '还没答完，接着练'}
                  <ChevronRight size={17} className="jb-go" />
                </span>
              </Link>
            ))}
          </div>
        )}
      </div>
      <div className="jb-bar">
        <Button onClick={start} loading={busy} disabled={!pick && !title.trim()}>
          <Play size={18} />
          {busy ? '面试官在准备题目…' : '开始面试'}
        </Button>
      </div>
    </div>
  );
}

/** 练过的面试还没回来：两张记录卡（岗位名和得分、日期和是否练完、箭头） */
function PracticedSkeleton() {
  return (
    <Skeleton className="jb-list">
      {[72, 96].map((w) => (
        <div key={w} className="jb-card">
          <span className="jb-card-top">
            <Sk w={w} h={17} style={{ margin: '3px 0' }} />
            <Sk w={50} h={15} className="jb-sk-t" style={{ margin: '4px 0' }} />
          </span>
          <span className="jb-meta">
            <Sk w={150} h={13} />
            <Sk w={17} h={17} r={4} className="jb-go" />
          </span>
        </div>
      ))}
    </Skeleton>
  );
}

/** 楼里的岗位还没回来：几个岗位名胶囊（两行） */
function JobChipsSkeleton() {
  return (
    <Skeleton className="jb-sk-chips wrap">
      {[56, 86, 72, 86, 70, 56].map((w, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: 固定的岗位胶囊
        <Sk key={i} w={w} h={38} r={19} className="jb-sk-chip" />
      ))}
    </Skeleton>
  );
}
