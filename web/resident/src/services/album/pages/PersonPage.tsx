import { ArrowLeftRight, Check, ImageMinus, PencilLine, UserRound } from 'lucide-react';
import { useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { Button, ErrorState, Sk, Skeleton, SkText, useLoad, useToast } from '../../../components';
import { getPeople, getPerson, mergePerson, notThisPerson, type Person, type Photo, updatePerson } from '../api';
import { FaceAvatar } from '../face';
import { MonthGrid, SkMonth, useSentinel, useTimeline } from '../timeline';
import { AlbumHeader } from './PotluckUi';

const NAME_MAX = 10;

/** 人物详情的头：104 圆头像、名字、「N 张照片」、四个操作胶囊（一行放三个，第四个折到下一行），下面 TA 的照片 */
function PersonSkeleton() {
  return (
    <Skeleton>
      <div className="album-ph">
        <Sk w={104} h={104} r="50%" />
        <Sk w={52} h={23} r={7} style={{ margin: '16px 0 4px' }} />
        <Sk w={72} h={15} r={5} style={{ margin: '3px 0' }} />
        <div className="album-acts">
          {[96, 98, 82, 106].map((w) => (
            <Sk key={w} w={w} h={38} r={19} />
          ))}
        </div>
      </div>
      <SkMonth w={44} n={6} />
    </Skeleton>
  );
}

/** 头已经有了、TA 的照片第一页还没回来：一个月 9 格 */
function PersonPhotosSkeleton() {
  return (
    <Skeleton>
      <SkMonth w={44} n={9} />
    </Skeleton>
  );
}

/** 合并框里的人物还没回来：说明一行 + 一排 4 个 56 圆头像 */
function MergeSkeleton() {
  return (
    <Skeleton>
      <div className="r-card album-merge">
        <SkText widths={['94%']} size={15} style={{ margin: '3px 0 15px' }} />
        <div className="album-merge-list">
          {[0, 1, 2, 3].map((i) => (
            <span key={i} style={{ display: 'grid', justifyItems: 'center', gap: 4 }}>
              <Sk w={56} h={56} r="50%" />
              <Sk w={32} h={13} r={5} style={{ margin: '2px 0' }} />
              <Sk w={26} h={13} r={5} style={{ margin: '2px 0' }} />
            </span>
          ))}
        </div>
      </div>
    </Skeleton>
  );
}

/** 人物详情（A3-32、A3-34）：TA 的全部照片；起名字、标「这是我」、和另一个人物合并、挑出不是 TA 的照片 */
export default function PersonPage() {
  const id = Number(useParams().id);
  const [version, setVersion] = useState(0);
  const [person, reload, error] = useLoad(() => getPerson(id), [id, version]);
  const timeline = useTimeline(version, { person: id });
  const sentinel = useSentinel(timeline.more);
  const [mode, setMode] = useState<'name' | 'merge' | 'pick' | null>(null);
  const [picked, setPicked] = useState<Photo | null>(null);
  const bump = () => setVersion((v) => v + 1);
  const closeAndReload = () => {
    setMode(null);
    bump();
  };
  const title = person?.name || '起个名字';
  return (
    <div className="r-page pa-page album-rel">
      <AlbumHeader title={person ? title : '人物'} />
      <div className="r-scroll">
        {error ? (
          <ErrorState message={error} onRetry={reload} />
        ) : !person ? (
          <PersonSkeleton />
        ) : (
          <>
            <div className="album-ph">
              <FaceAvatar person={person} size={104} />
              <h2 className={person.name ? '' : 'noname'}>{title}</h2>
              <small>
                {person.photos} 张照片{person.is_me ? ' · 这是我' : ''}
              </small>
              <div className="album-acts">
                <button
                  type="button"
                  className={mode === 'name' ? 'on' : ''}
                  onClick={() => setMode(mode === 'name' ? null : 'name')}
                >
                  <PencilLine size={18} />
                  {person.name ? '改名字' : '起名字'}
                </button>
                <MeButton person={person} onDone={bump} />
                <button
                  type="button"
                  className={mode === 'merge' ? 'on' : ''}
                  onClick={() => setMode(mode === 'merge' ? null : 'merge')}
                >
                  <ArrowLeftRight size={18} />
                  合并
                </button>
                <button
                  type="button"
                  className={mode === 'pick' ? 'on' : ''}
                  onClick={() => {
                    setMode(mode === 'pick' ? null : 'pick');
                    setPicked(null);
                  }}
                >
                  <ImageMinus size={18} />
                  不是 TA
                </button>
              </div>
            </div>
            {mode === 'name' && <NameBox person={person} onDone={closeAndReload} />}
            {mode === 'merge' && <MergeBox person={person} onDone={closeAndReload} />}
            {mode === 'pick' && <p className="album-tip">点一下不是{title}的照片，把它移出去。</p>}
            {!timeline.done && !timeline.photos.length && !timeline.error && <PersonPhotosSkeleton />}
            <MonthGrid photos={timeline.photos} onPick={mode === 'pick' ? setPicked : undefined} />
            <div ref={sentinel} />
            {timeline.error && <ErrorState message={timeline.error} onRetry={timeline.retry} />}
          </>
        )}
      </div>
      {picked && person && (
        <PickBar
          person={person}
          photo={picked}
          onCancel={() => setPicked(null)}
          onDone={() => {
            setPicked(null);
            bump();
          }}
        />
      )}
    </div>
  );
}

function MeButton({ person, onDone }: { person: Person; onDone: () => void }) {
  const toast = useToast();
  const taken = person.marked && !person.is_me;
  return (
    <button
      type="button"
      className={person.is_me ? 'on' : ''}
      disabled={taken}
      onClick={() =>
        updatePerson(person.id, { is_me: !person.is_me }).then(
          () => {
            toast(person.is_me ? '已取消「这是我」' : '已标成「我」');
            onDone();
          },
          (e: Error) => toast(e.message, 'err'),
        )
      }
    >
      {person.is_me ? <Check size={18} /> : <UserRound size={18} />}
      {taken ? '家人已标' : '这是我'}
    </button>
  );
}

function NameBox({ person, onDone }: { person: Person; onDone: () => void }) {
  const toast = useToast();
  const [name, setName] = useState(person.name);
  const [busy, setBusy] = useState(false);
  const save = () => {
    setBusy(true);
    updatePerson(person.id, { name }).then(
      () => {
        toast('名字改好了，全家都能看到');
        onDone();
      },
      (e: Error) => {
        setBusy(false);
        toast(e.message, 'err');
      },
    );
  };
  return (
    <div className="r-card album-box">
      <input
        value={name}
        maxLength={NAME_MAX}
        placeholder="如 奶奶、小宝"
        onChange={(e) => setName(e.target.value)}
        onKeyDown={(e) => e.key === 'Enter' && save()}
      />
      <Button loading={busy} onClick={save}>
        保存
      </Button>
    </div>
  );
}

/** 合并：列出别的人物，点一个就把它合进当前这个（误分成两个人的时候用） */
function MergeBox({ person, onDone }: { person: Person; onDone: () => void }) {
  const toast = useToast();
  const [people, reload, error] = useLoad(getPeople, []);
  const [busy, setBusy] = useState(0);
  const navigate = useNavigate();
  const all = people ? people.items.filter((p) => p.id !== person.id) : []; // 只出现一次的不列，太多
  const merge = (other: Person) => {
    setBusy(other.id);
    mergePerson(other.id, person.id).then(
      () => {
        toast(`已合成一个人，共 ${person.photos + other.photos} 张左右`);
        onDone();
        navigate(`/s/album/person/${person.id}`, { replace: true });
      },
      (e: Error) => {
        setBusy(0);
        toast(e.message, 'err');
      },
    );
  };
  if (error) return <ErrorState message={error} onRetry={reload} />;
  if (!people) return <MergeSkeleton />;
  return (
    <div className="r-card album-merge">
      <p>哪一位和{person.name || '这个人物'}其实是同一个人？点一下合成一个。</p>
      {all.length === 0 ? (
        <small>没有别的人物了。</small>
      ) : (
        <div className="album-merge-list">
          {all.map((p) => (
            <button
              key={p.id}
              type="button"
              disabled={!!busy}
              onClick={() => merge(p)}
              className={busy === p.id ? 'busy' : ''}
            >
              <FaceAvatar person={p} size={56} />
              <span>{p.name || '未命名'}</span>
              <small>{p.photos} 张</small>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function PickBar({
  person,
  photo,
  onCancel,
  onDone,
}: {
  person: Person;
  photo: Photo;
  onCancel: () => void;
  onDone: () => void;
}) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  return (
    <div className="album-pickbar">
      <img src={photo.thumb} alt="" />
      <span>这张不是{person.name || 'TA'}？移出后不会再自动归回来。</span>
      <div className="album-row">
        <Button kind="ghost" onClick={onCancel}>
          取消
        </Button>
        <Button
          loading={busy}
          onClick={() => {
            setBusy(true);
            notThisPerson(person.id, photo.id).then(
              () => {
                toast('已移出');
                onDone();
              },
              (e: Error) => {
                setBusy(false);
                toast(e.message, 'err');
              },
            );
          }}
        >
          移出
        </Button>
      </div>
    </div>
  );
}
