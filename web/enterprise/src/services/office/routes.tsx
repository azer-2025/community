import { FileAudio, RotateCcw, Upload } from 'lucide-react';
import { type CSSProperties, useCallback, useEffect, useRef, useState } from 'react';
import { Badge, Empty, Loading, PageHead, type Tone, useLoad, useToast } from '../../components';
import { fmtTime, mb } from '../../format';
import {
  createMeeting,
  getConfig,
  getMeeting,
  listMeetings,
  type Meeting,
  type MeetingDetail,
  type OfficeConfig,
  retryMeeting,
  type Status,
  uploadPlan,
  WORKING,
} from './api';
import { type Progress, percent, upload, useUploads } from './uploads';
import './office.css';

const TONE: Record<Status, Tone> = {
  uploading: 'blue',
  transcoding: 'orange',
  transcribing: 'orange',
  done: 'green',
  failed: 'red',
};
const POLL_MS = 3000;

/** 办公助手 · 会议录音（A2-60、A2-61）：上传录音 → 自动转码、转写 → 按说话人分段看全文，点时间跳到那里播放。 */
export default function OfficePage() {
  const toast = useToast();
  const [config, , configError] = useLoad(getConfig);
  const [meetings, setMeetings] = useState<Meeting[] | null>(null);
  const [listError, setListError] = useState('');
  const [current, setCurrent] = useState<number | null>(null);
  const uploads = useUploads();

  const reloadList = useCallback(
    () =>
      listMeetings().then(
        (list) => {
          setMeetings(list);
          setListError('');
          return list;
        },
        (e: Error) => {
          setListError(e.message);
          return null;
        },
      ),
    [],
  );

  useEffect(() => {
    reloadList().then((list) => list?.length && setCurrent((c) => c ?? list[0].id));
  }, [reloadList]);

  // 有会议在转码、转写时每 3 秒刷新一次列表
  const working = (meetings ?? []).some((m) => WORKING.includes(m.status));
  useEffect(() => {
    if (!working) return;
    const t = setInterval(reloadList, POLL_MS);
    return () => clearInterval(t);
  }, [working, reloadList]);

  const runUpload = async (id: number, file: File, plan: Parameters<typeof upload>[2], cfg: OfficeConfig) => {
    try {
      await upload(id, file, plan, cfg.parallel);
      toast('录音传完了，正在转写，可以关掉页面');
    } catch (e) {
      toast((e as Error).message, 'err');
    }
    reloadList();
  };

  const start = async (file: File, title: string, speakers: number | null, cfg: OfficeConfig) => {
    const r = await createMeeting({ filename: file.name, size: file.size, title, speakers });
    setMeetings((list) => [r.meeting, ...(list ?? [])]);
    setCurrent(r.meeting.id);
    runUpload(r.meeting.id, file, r.upload, cfg);
  };

  const resume = async (m: Meeting, file: File) => {
    if (!config) return;
    if (file.name !== m.filename || file.size !== m.size)
      return toast(`要选原来那个文件：${m.filename}（${mb(m.size)}）`, 'err');
    try {
      runUpload(m.id, file, await uploadPlan(m.id), config);
    } catch (e) {
      toast((e as Error).message, 'err');
    }
  };

  return (
    <div className="page of-page">
      <PageHead title="办公助手" sub="会议录音转文字：上传录音，自动区分说话人，按发言分段，点时间从那里开始播放" />
      {configError ? (
        <Empty>{configError}</Empty>
      ) : !config ? (
        <Loading />
      ) : (
        <div className="of-two">
          <div className="of-side">
            <UploadCard config={config} onStart={start} />
            <section className="card of-list">
              <div className="card-head">
                <h2>我的会议</h2>
                <span className="muted small">只有自己能看到</span>
              </div>
              {listError ? (
                <Empty>{listError}</Empty>
              ) : !meetings ? (
                <Loading />
              ) : !meetings.length ? (
                <Empty>还没有会议录音</Empty>
              ) : (
                <ul>
                  {meetings.map((m) => (
                    <MeetingItem
                      key={m.id}
                      m={m}
                      progress={uploads.get(m.id)}
                      on={m.id === current}
                      onClick={() => setCurrent(m.id)}
                    />
                  ))}
                </ul>
              )}
            </section>
          </div>
          {current === null ? (
            <section className="card of-detail">
              <Empty>上传一段会议录音，转写好的全文在这里看</Empty>
            </section>
          ) : (
            <Detail
              key={current}
              id={current}
              summary={meetings?.find((m) => m.id === current)}
              progress={uploads.get(current)}
              onResume={resume}
              onChanged={reloadList}
            />
          )}
        </div>
      )}
    </div>
  );
}

function UploadCard({
  config,
  onStart,
}: {
  config: OfficeConfig;
  onStart: (file: File, title: string, speakers: number | null, cfg: OfficeConfig) => Promise<void>;
}) {
  const toast = useToast();
  const [title, setTitle] = useState('');
  const [speakers, setSpeakers] = useState('');
  const [busy, setBusy] = useState(false);
  const [lo, hi] = config.speakers;
  const exts = Object.keys(config.types).join(',');
  const pick = async (file: File | undefined) => {
    if (!file) return;
    setBusy(true);
    try {
      await onStart(file, title, speakers ? Number(speakers) : null, config);
      setTitle('');
    } catch (e) {
      toast((e as Error).message, 'err');
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="card of-upload">
      <div className="card-head">
        <h2>上传会议录音</h2>
      </div>
      <div className="card-body">
        <label className="field">
          <span className="field-label">会议标题</span>
          <input
            className="input"
            placeholder="不填用文件名"
            maxLength={config.title_max}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
          />
        </label>
        <label className="field">
          <span className="field-label">说话人数</span>
          <select className="input" value={speakers} onChange={(e) => setSpeakers(e.target.value)}>
            <option value="">不确定，自动判断</option>
            {Array.from({ length: hi - lo + 1 }, (_, i) => lo + i).map((n) => (
              <option key={n} value={n}>
                {n} 人
              </option>
            ))}
          </select>
        </label>
        <label className={`btn primary block of-pick${busy ? ' disabled' : ''}`}>
          <Upload size={16} />
          {busy ? '准备上传…' : '选择录音'}
          <input
            type="file"
            accept={`${exts},audio/*,video/mp4`}
            disabled={busy}
            onChange={(e) => {
              pick(e.target.files?.[0]);
              e.target.value = '';
            }}
          />
        </label>
        <p className="of-rule">
          {Object.values(config.types).join('、')}，最大 {config.file_max_mb} MB、{config.max_hours}{' '}
          小时。传完自动转写，可以关掉页面。
        </p>
      </div>
    </section>
  );
}

function MeetingItem({
  m,
  progress,
  on,
  onClick,
}: {
  m: Meeting;
  progress: Progress | undefined;
  on: boolean;
  onClick: () => void;
}) {
  const sending = progress && !progress.error;
  return (
    <li>
      <button className={`of-item${on ? ' on' : ''}`} onClick={onClick}>
        <FileAudio size={18} className="of-item-ic" />
        <span className="of-item-body">
          <b>{m.title}</b>
          <span className="of-item-meta">
            <Badge tone={TONE[m.status]}>{sending ? `上传中 ${percent(progress)}%` : m.status_text}</Badge>
            <span>{m.duration || mb(m.size)}</span>
            <span>{fmtTime(m.created_at)}</span>
          </span>
          {sending && <Bar value={percent(progress)} />}
        </span>
      </button>
    </li>
  );
}

const Bar = ({ value }: { value: number }) => (
  <span className="of-bar">
    <i style={{ width: `${value}%` }} />
  </span>
);

function Detail({
  id,
  summary,
  progress,
  onResume,
  onChanged,
}: {
  id: number;
  summary: Meeting | undefined;
  progress: Progress | undefined;
  onResume: (m: Meeting, file: File) => void;
  onChanged: () => void;
}) {
  const toast = useToast();
  const [m, setM] = useState<MeetingDetail | null>(null);
  const [error, setError] = useState('');
  const [playing, setPlaying] = useState(-1);
  const audio = useRef<HTMLAudioElement>(null);
  const status = summary?.status;

  // 列表里状态变了（传完了、转写完了、失败了）就重新取详情
  useEffect(() => {
    if (!status) return;
    getMeeting(id).then(
      (d) => {
        setM(d);
        setError('');
      },
      (e: Error) => setError(e.message),
    );
  }, [id, status]);

  if (error) return <section className="card of-detail">{<Empty>{error}</Empty>}</section>;
  if (!m) return <section className="card of-detail">{<Loading />}</section>;

  const sending = progress && !progress.error;
  const facts = [
    m.filename,
    mb(m.size),
    m.duration,
    m.status === 'done' && m.speaker_count ? `${m.speaker_count} 位说话人` : '',
    fmtTime(m.created_at, true),
  ].filter(Boolean);

  const seek = (ms: number) => {
    const a = audio.current;
    if (!a) return;
    a.currentTime = ms / 1000;
    a.play();
  };

  return (
    <section className="card of-detail">
      <div className="of-head">
        <h2>{m.title}</h2>
        <Badge tone={TONE[status ?? m.status]}>{sending ? '上传中' : (summary?.status_text ?? m.status_text)}</Badge>
      </div>
      <div className="of-facts">
        {facts.map((f) => (
          <span key={f}>{f}</span>
        ))}
      </div>
      {status === 'uploading' || m.status === 'uploading' ? (
        sending ? (
          <div className="of-state">
            <b>正在上传 {percent(progress)}%</b>
            <Bar value={percent(progress)} />
            <span className="muted">
              已传 {mb(progress.sent)} / {mb(progress.total)}。传完自动转写，那之后可以关掉页面
            </span>
          </div>
        ) : (
          <div className="of-state">
            <b>录音还没传完</b>
            {progress?.error && <span className="red">{progress.error}</span>}
            <span className="muted">重新选原来那个文件，已经传上去的部分会跳过</span>
            <label className="btn primary of-pick">
              <Upload size={16} />
              继续上传
              <input
                type="file"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = '';
                  if (file && summary) onResume(summary, file);
                }}
              />
            </label>
          </div>
        )
      ) : status && WORKING.includes(status) ? (
        <div className="of-state">
          <span className="spinner" />
          <b>{summary?.status_text}……</b>
          <span className="muted">1 小时的录音大约 2 分钟。可以关掉页面，处理完再回来看</span>
        </div>
      ) : m.status === 'failed' || status === 'failed' ? (
        <div className="of-state">
          <b className="red">{summary?.error || m.error}</b>
          <button
            className="btn primary"
            onClick={async () => {
              try {
                await retryMeeting(id);
                onChanged();
              } catch (e) {
                toast((e as Error).message, 'err');
              }
            }}
          >
            <RotateCcw size={16} />
            重试
          </button>
        </div>
      ) : (
        <>
          {m.audio && (
            // biome-ignore lint/a11y/useMediaCaption: 会议录音的文字稿就在下面
            <audio
              ref={audio}
              className="of-audio"
              controls
              preload="none"
              src={m.audio}
              onTimeUpdate={(e) => {
                const t = e.currentTarget.currentTime * 1000;
                setPlaying(m.paragraphs.findIndex((p) => t >= p.begin_ms && t < p.end_ms));
              }}
            />
          )}
          {!m.paragraphs.length ? (
            <Empty>录音里没有识别出说话内容</Empty>
          ) : (
            <div className="of-paras">
              {m.paragraphs.map((p, i) => (
                <div key={p.begin_ms} className={`of-para${i === playing ? ' playing' : ''}`}>
                  <div className="of-who">
                    <b style={{ '--sc': speakerColor(p.speaker_id) } as CSSProperties}>{p.speaker || '发言'}</b>
                    <button className="of-at" title="从这里播放" onClick={() => seek(p.begin_ms)}>
                      {p.start}
                    </button>
                  </div>
                  <p>{p.text}</p>
                </div>
              ))}
            </div>
          )}
          <p className="of-ai muted small">转写由 AI 生成，可能有错字，以录音为准</p>
        </>
      )}
    </section>
  );
}

const COLORS = [
  '#007aff',
  '#d25f00',
  '#1f9d55',
  '#8b3ff2',
  '#d54941',
  '#0e8a9f',
  '#b8860b',
  '#5b6b7f',
  '#c2185b',
  '#2e7d32',
];
const speakerColor = (id: number | null) => (id === null ? 'var(--label2)' : COLORS[id % COLORS.length]);
