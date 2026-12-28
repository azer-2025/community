import { Camera, ChevronRight, Copy, UsersRound } from 'lucide-react';
import { useState } from 'react';
import { api } from '../../../api/client';
import { AppleChipGroup, Button, useToast } from '../../../components';
import { Sheet } from '../sheet';
import { copyText } from './OfflinePackSheet';

export type Campaign = { id: string; title: string; open: boolean; contributors: { name: string; photos: number[] }[] };

export default function CampaignCard({
  campaign,
  owner,
  path,
  activeContributor,
  reload,
  upload,
  filter,
  suggest,
}: {
  campaign: Campaign | null;
  owner: boolean;
  path: string;
  activeContributor: string | null;
  reload: () => void;
  upload: (id: string) => void;
  filter: (name: string | null, ids: number[] | null) => void;
  suggest: (id: string) => void;
}) {
  const [creating, setCreating] = useState(false);
  const [showLink, setShowLink] = useState(false);
  const [confirmEnd, setConfirmEnd] = useState(false);
  const [title, setTitle] = useState('');
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  const count = campaign?.contributors.reduce((sum, member) => sum + member.photos.length, 0) ?? 0;
  const campaignUrl = campaign ? `${location.origin}${location.pathname}?event=${campaign.id}` : '';

  const run = async (action: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await action();
      reload();
    } catch (e) {
      toast((e as Error).message, 'err');
    } finally {
      setBusy(false);
    }
  };

  const copyLink = async () => {
    if (!campaignUrl) return;
    if (await copyText(campaignUrl)) toast('征集链接已复制，发给家人即可直接传图');
    else setShowLink(true);
  };

  if (!campaign && !owner) return null;
  return (
    <>
      {campaign ? (
        <section className="ac-campaign-active">
          <div className="ac-campaign-head">
            <span className="ac-campaign-strip-ico" aria-hidden="true">
              <Camera size={17} strokeWidth={2} />
            </span>
            <div>
              <b>{campaign.title}</b>
              <small>
                {campaign.open ? '征集中' : '已结束'} · {count} 张照片 · {campaign.contributors.length} 位家人已上传
              </small>
            </div>
          </div>
          <div className="album-book-actions">
            {campaign.open && <Button onClick={() => upload(campaign.id)}>参加征集</Button>}
            {campaign.open && (
              <Button kind="ghost" onClick={() => void copyLink()}>
                <Copy size={16} /> 复制征集链接
              </Button>
            )}
            {campaign.open && (
              <Button kind="ghost" onClick={() => setShowLink(true)}>
                查看链接
              </Button>
            )}
            {owner && count > 0 && (
              <Button kind="ghost" onClick={() => suggest(campaign.id)}>
                从征集生成草稿
              </Button>
            )}
            {owner && campaign.open && (
              <Button kind="ghost" disabled={busy} onClick={() => setConfirmEnd(true)}>
                结束征集
              </Button>
            )}
            {owner && !campaign.open && (
              <Button kind="ghost" onClick={() => setCreating(true)}>
                发起新征集
              </Button>
            )}
          </div>
          {campaign.contributors.length > 0 && (
            <div style={{ marginTop: 10 }}>
              <AppleChipGroup
                options={[
                  { value: '__all__', label: '全部', badge: count },
                  ...campaign.contributors.map((member) => ({
                    value: member.name,
                    label: member.name,
                    icon: <UsersRound size={14} />,
                    badge: member.photos.length,
                  })),
                ]}
                value={activeContributor ?? '__all__'}
                onChange={(val) => {
                  if (val === '__all__' || val === activeContributor) {
                    filter(null, null);
                  } else {
                    const member = campaign.contributors.find((c) => c.name === val);
                    if (member) filter(member.name, member.photos);
                  }
                }}
                ariaLabel="按家人筛选本次征集照片"
                variant="chips"
                layout="wrap"
              />
            </div>
          )}
        </section>
      ) : (
        <button type="button" className="ac-campaign-strip" onClick={() => setCreating(true)}>
          <span className="ac-campaign-strip-ico" aria-hidden="true">
            <Camera size={17} strokeWidth={2} />
          </span>
          <span className="ac-campaign-strip-tx">
            <b>活动照片征集</b>
            <small>把同一次聚会或节日的照片汇集到一起</small>
          </span>
          <span className="ac-campaign-strip-cta">
            发起
            <ChevronRight size={13} strokeWidth={2.4} />
          </span>
        </button>
      )}
      {confirmEnd && campaign?.open && (
        <Sheet title="结束这次照片征集？" busy={busy} onClose={() => setConfirmEnd(false)}>
          <div className="album-book-box album-book-form">
            <p className="album-sheet-p">结束后不再接收新征集上传，家人已经传上来的照片仍保留并可生成回忆册。</p>
            <div className="album-row">
              <Button kind="ghost" disabled={busy} onClick={() => setConfirmEnd(false)}>
                继续征集
              </Button>
              <Button
                kind="danger"
                loading={busy}
                onClick={() =>
                  void run(async () => {
                    await api(`${path}/campaign`, { method: 'DELETE' });
                    setConfirmEnd(false);
                    toast('已结束本次照片征集');
                  })
                }
              >
                确认结束
              </Button>
            </div>
          </div>
        </Sheet>
      )}
      {showLink && campaign?.open && (
        <Sheet title="征集链接" onClose={() => setShowLink(false)}>
          <div className="album-book-box album-book-form">
            <p className="album-sheet-p">发给已加入相册的家人即可直接上传；新成员可先从「邀请家人」加入。</p>
            <label>
              征集链接
              <input readOnly value={campaignUrl} onFocus={(e) => e.target.select()} />
            </label>
            <Button
              onClick={async () => {
                if (await copyText(campaignUrl)) toast('征集链接已复制');
              }}
            >
              <Copy size={17} /> 一键复制链接
            </Button>
          </div>
        </Sheet>
      )}
      {creating && (
        <Sheet title="发起征集" busy={busy} onClose={() => setCreating(false)}>
          <form
            className="album-book-box album-book-form"
            onSubmit={(e) => {
              e.preventDefault();
              void run(async () => {
                await api(`${path}/campaign`, { method: 'POST', json: { title } });
                setTitle('');
                setCreating(false);
                toast('照片征集已开启');
              });
            }}
          >
            <label>
              活动名称
              <input
                required
                maxLength={60}
                placeholder="今年春节团圆饭"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
              />
            </label>
            <Button type="submit" loading={busy} disabled={!title.trim()}>
              开始征集
            </Button>
          </form>
        </Sheet>
      )}
    </>
  );
}
