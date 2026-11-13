import { Info, Phone, Wrench } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Button, ErrorState, NavBar, Sk, Skeleton, SkText, useToast } from '../../../components';
import { COMMUNITY, checkHelp, createPost, getMeta, listStores, type Meta, uploadPhoto } from '../api';
import { ROOT } from '../Hub';
import { inviteStudio } from '../opc-api';
import { Chips, PhotoPicker, type PickedPhoto, Sheet } from '../ui';

/**
 * 发帖子 / 发需求（原来的求助，D-124）：选照片（帖子至少一张）、标题、正文、话题或分类。需求先问一下是不是急事。
 * ?title= 预填标题、?help_kind= 预选分类（「找人帮忙」顶上的分类按钮、手艺人主页带过来）；?studio= 从手艺人主页来，
 * 发出去后告诉这位手艺人（D-140）。帖子可以选「提到的店」（周边好店里的入驻门店，D-220），店家在商户端看得到、能回复。
 */
export default function Compose() {
  const [params] = useSearchParams();
  const kind = params.get('kind') === 'help' ? 'help' : 'note';
  const [meta, setMeta] = useState<Meta>();
  const [error, setError] = useState('');
  useEffect(() => {
    getMeta().then(setMeta, (e: Error) => setError(e.message));
  }, []);
  const title = kind === 'help' ? '发需求' : '发帖';
  if (error) return <Page title={title}>{<ErrorState message={error} />}</Page>;
  if (!meta) return <ComposeSkeleton help={kind === 'help'} />;
  return (
    <Form
      kind={kind}
      meta={meta}
      initialTitle={params.get('title') ?? ''}
      initialHelpKind={params.get('help_kind') ?? ''}
      studio={Number(params.get('studio')) || 0}
    />
  );
}

function Page({
  title,
  children,
  bar,
  help,
}: {
  title: string;
  children: React.ReactNode;
  bar?: React.ReactNode;
  help?: boolean;
}) {
  return (
    <div className={`r-page cm-compose${help ? ' is-help' : ''}`}>
      <NavBar title={title} />
      <div className="r-scroll">{children}</div>
      {bar}
    </div>
  );
}

function Form({
  kind,
  meta,
  initialTitle,
  initialHelpKind,
  studio,
}: {
  kind: 'note' | 'help';
  meta: Meta;
  initialTitle: string;
  initialHelpKind: string;
  studio: number;
}) {
  const help = kind === 'help';
  const toast = useToast();
  const nav = useNavigate();
  const [photos, setPhotos] = useState<PickedPhoto[]>([]);
  const [title, setTitle] = useState(initialTitle.slice(0, meta.limits.title));
  const [body, setBody] = useState('');
  const [topic, setTopic] = useState('');
  const [helpKind, setHelpKind] = useState(initialHelpKind in meta.help_kinds ? initialHelpKind : '');
  const [store, setStore] = useState('');
  const [stores, setStores] = useState<{ id: number; name: string }[]>();
  const [storesError, setStoresError] = useState('');
  useEffect(() => {
    if (!help) listStores().then(setStores, (e: Error) => setStoresError(e.message));
  }, [help]);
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
        store_id: store ? Number(store) : null,
      });
      if (help && studio) {
        // 需求已经发出去了；告诉手艺人失败也不挡，邻居和别的手艺人照样能看到
        const told = await inviteStudio(studio, post.id).then(
          () => true,
          () => false,
        );
        toast(told ? '需求发出去了，已经告诉 TA，TA 来接会私信你' : '需求发出去了，有人来接会私信你');
      } else toast(help ? '需求发出去了，有人来接会私信你' : '发好了');
      nav(`${ROOT}/post/${post.id}`, { replace: true });
    } catch (e) {
      toast((e as Error).message, 'err');
      setBusy('');
    }
  };

  return (
    <Page
      help={help}
      title={help ? '发需求' : '发帖'}
      bar={
        <div className="cm-cbar">
          <Button block loading={!!busy} onClick={publish}>
            {busy || (help ? '发出需求' : '发布')}
          </Button>
        </div>
      }
    >
      {help && <HelpTip />}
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
            placeholder={help ? '一句话说清要办什么事' : '填写标题会有更多赞哦'}
          />
          <small>{meta.limits.title - title.length}</small>
        </label>
        <textarea
          className="cm-field body"
          value={body}
          maxLength={meta.limits.body}
          onChange={(e) => setBody(e.target.value)}
          rows={help ? 4 : 6}
          placeholder={help ? '什么时候、在哪、预算多少，写清楚好有人来接' : '说说你的分享…'}
        />
      </div>
      <h2 className="cm-ctitle">{help ? '分类' : '话题'}</h2>
      <Chips
        className="cm-pick-chips"
        items={Object.entries(help ? meta.help_kinds : meta.topics) as [string, string][]}
        value={help ? helpKind : topic}
        onChange={help ? setHelpKind : setTopic}
      />
      {!help && (stores?.length ?? 0) > 0 && (
        <>
          <h2 className="cm-ctitle">提到的店（可不选）</h2>
          <Chips
            className="cm-pick-chips"
            items={[['', '不提'], ...(stores ?? []).map((s) => [String(s.id), s.name] as [string, string])]}
            value={store}
            onChange={setStore}
          />
        </>
      )}
      {!help && storesError && <p className="cm-tip small">周边的店没读出来（{storesError}），这次先不选提到的店。</p>}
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

function HelpTip() {
  return (
    <p className="cm-tip cm-callout">
      <Info size={16} />
      <span>借东西、寻物、代收代取、找人办事都可以。漏水、着火、有人摔倒这种急事，请直接报修或一键呼救。</span>
    </p>
  );
}

/** 发帖 / 发需求的骨架：需求先有那条提示；白卡片里照片格（第一格「加照片」）、标题一行、正文几行；
 * 下面「分类 / 话题」小标题和一排选项、最底一行说明；发布按钮照常在底栏 */
function ComposeSkeleton({ help }: { help: boolean }) {
  return (
    <Page
      help={help}
      title={help ? '发需求' : '发帖'}
      bar={
        <div className="cm-cbar">
          <Button block disabled>
            {help ? '发出需求' : '发布'}
          </Button>
        </div>
      }
    >
      {help && <HelpTip />}
      <Skeleton>
        <div className="cm-card">
          <div className="cm-picks">
            <Sk w="100%" r={10} style={{ aspectRatio: '1', height: 'auto' }} />
          </div>
          {!help && <small className="cm-hint">至少一张，第一张是封面</small>}
          <div className="cm-field title">
            <Sk w="58%" h={17} style={{ margin: '5px 0' }} />
          </div>
          <SkText
            widths={help ? ['82%', '46%'] : ['64%']}
            size={15}
            gap={12}
            style={{ marginTop: 14, minHeight: help ? 104 : 156 }}
          />
        </div>
        <h2 className="cm-ctitle">{help ? '分类' : '话题'}</h2>
        <div className="cm-chips cm-pick-chips">
          {(help ? [58, 46, 70, 46, 46] : [46, 46, 46, 58, 46, 46, 58]).map((w, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: 固定的占位条
            <Sk key={i} w={w} h={30} />
          ))}
        </div>
        <SkText widths={['86%', '40%']} size={11} gap={8} style={{ margin: '14px 20px 0' }} />
      </Skeleton>
    </Page>
  );
}
