import { Phone, Wrench } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Button, ErrorState, Loading, NavBar, useToast } from '../../../components';
import { COMMUNITY, checkHelp, createPost, getMeta, type Meta, uploadPhoto } from '../api';
import { ROOT } from '../Hub';
import { Chips, PhotoPicker, type PickedPhoto, Sheet } from '../ui';

/** 发帖子 / 发求助：选照片（帖子至少一张）、标题、正文、话题或分类。求助先问一下是不是急事。 */
export default function Compose() {
  const kind = useSearchParams()[0].get('kind') === 'help' ? 'help' : 'note';
  const [meta, setMeta] = useState<Meta>();
  const [error, setError] = useState('');
  useEffect(() => {
    getMeta().then(setMeta, (e: Error) => setError(e.message));
  }, []);
  const title = kind === 'help' ? '我要求助' : '发帖';
  if (error) return <Page title={title}>{<ErrorState message={error} />}</Page>;
  if (!meta) return <Page title={title}>{<Loading />}</Page>;
  return <Form kind={kind} meta={meta} />;
}

function Page({ title, children, bar }: { title: string; children: React.ReactNode; bar?: React.ReactNode }) {
  return (
    <div className="r-page cm-compose">
      <NavBar title={title} />
      <div className="r-scroll">{children}</div>
      {bar}
    </div>
  );
}

function Form({ kind, meta }: { kind: 'note' | 'help'; meta: Meta }) {
  const help = kind === 'help';
  const toast = useToast();
  const nav = useNavigate();
  const [photos, setPhotos] = useState<PickedPhoto[]>([]);
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [topic, setTopic] = useState('');
  const [helpKind, setHelpKind] = useState('');
  const [busy, setBusy] = useState('');
  const [urgent, setUrgent] = useState<{ urgent: 'repair' | 'sos'; message: string }>();
  const kept = useRef(photos);
  kept.current = photos;
  // 离开页面时释放预览
  useEffect(
    () => () => {
      for (const p of kept.current) URL.revokeObjectURL(p.url);
    },
    [],
  );

  const missing = !title.trim()
    ? '写个标题'
    : help
      ? !helpKind && '选一个分类'
      : !photos.length
        ? '至少配一张照片'
        : !topic && '选一个话题';

  const publish = async () => {
    if (missing) return toast(missing, 'err');
    try {
      if (help) {
        setBusy('检查中');
        const c = await checkHelp(title, body);
        if (c.urgent) {
          setBusy('');
          setUrgent({ urgent: c.urgent, message: c.message });
          return;
        }
      }
      const ids: number[] = [];
      for (const [i, p] of photos.entries()) {
        setBusy(`传照片 ${i + 1}/${photos.length}`);
        ids.push(await uploadPhoto(COMMUNITY, p.blob));
      }
      setBusy('发布中');
      const post = await createPost({
        kind,
        title: title.trim(),
        body: body.trim(),
        topic,
        help_kind: helpKind,
        file_ids: ids,
      });
      toast(help ? '求助发出去了，有邻居来帮会私信你' : '发好了');
      nav(`${ROOT}/post/${post.id}`, { replace: true });
    } catch (e) {
      toast((e as Error).message, 'err');
      setBusy('');
    }
  };

  return (
    <Page
      title={help ? '我要求助' : '发帖'}
      bar={
        <div className="cm-cbar">
          <Button block loading={!!busy} onClick={publish}>
            {busy || (help ? '发出求助' : '发布')}
          </Button>
        </div>
      }
    >
      {help && (
        <p className="cm-tip">借东西、搭把手、问个事都可以。漏水、着火、有人摔倒这种急事，请直接报修或一键呼救。</p>
      )}
      <div className="cm-card">
        <PhotoPicker
          photos={photos}
          max={help ? meta.limits.help_images : meta.limits.images}
          onChange={setPhotos}
          onError={(m) => toast(m, 'err')}
        />
        {!help && photos.length === 0 && <small className="cm-hint">至少一张，第一张是封面</small>}
        <label className="cm-field title">
          <input
            value={title}
            maxLength={meta.limits.title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder={help ? '一句话说清要什么帮忙' : '填写标题会有更多赞哦'}
          />
          <small>{meta.limits.title - title.length}</small>
        </label>
        <textarea
          className="cm-field body"
          value={body}
          maxLength={meta.limits.body}
          onChange={(e) => setBody(e.target.value)}
          rows={help ? 4 : 6}
          placeholder={help ? '什么时候、在哪、要多久，写清楚邻居好帮你' : '说说你的分享…'}
        />
      </div>
      <h2 className="cm-ctitle">{help ? '分类' : '话题'}</h2>
      <Chips
        className="cm-pick-chips"
        items={Object.entries(help ? meta.help_kinds : meta.topics) as [string, string][]}
        value={help ? helpKind : topic}
        onChange={help ? setHelpKind : setTopic}
      />
      <p className="cm-tip small">
        发出后显示为「{meta.me.nickname} · {meta.me.where}」，不显示门牌号和手机号；昵称在「我的社区」里改。
      </p>
      {urgent && (
        <Sheet title="这是急事" onClose={() => setUrgent(undefined)}>
          <p className="cm-urgent">{urgent.message}</p>
          {urgent.urgent === 'repair' ? (
            <button className="cm-sheet-item primary" onClick={() => nav('/demo/')}>
              <Wrench size={18} />
              去报修（管家帮你建单）
            </button>
          ) : (
            <>
              <a className="cm-sheet-item danger" href="tel:120">
                <Phone size={18} />
                拨打 120
              </a>
              <a className="cm-sheet-item" href="tel:119">
                <Phone size={18} />
                拨打 119
              </a>
            </>
          )}
        </Sheet>
      )}
    </Page>
  );
}
