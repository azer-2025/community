import { Camera, UsersRound } from 'lucide-react';
import { useState } from 'react';
import { api } from '../../../api/client';
import { Button, useToast } from '../../../components';
import { Sheet } from '../sheet';

export type Campaign = { id: string; title: string; open: boolean; contributors: { name: string; photos: number[] }[] };

export default function CampaignCard({
  campaign,
  owner,
  path,
  reload,
  upload,
  filter,
  suggest,
}: {
  campaign: Campaign | null;
  owner: boolean;
  path: string;
  reload: () => void;
  upload: (id: string) => void;
  filter: (ids: number[]) => void;
  suggest: (id: string) => void;
}) {
  const [creating, setCreating] = useState(false);
  const [showLink, setShowLink] = useState(false);
  const [title, setTitle] = useState('');
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  const count = campaign?.contributors.reduce((sum, member) => sum + member.photos.length, 0) ?? 0;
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
  if (!campaign && !owner) return null;
  return (
    <section className="r-card album-book-box album-book-campaign">
      <div className="album-book-heading">
        <span className="album-book-icon">
          <Camera size={21} />
        </span>
        <h2>活动照片征集</h2>
      </div>
      {campaign ? (
        <>
          <strong>{campaign.title}</strong>
          <p className="album-sheet-p">
            {campaign.open ? '征集中' : '已结束'} · {count} 张照片 · {campaign.contributors.length} 位家人已上传
          </p>
          <div className="album-book-actions">
            {campaign.open && <Button onClick={() => upload(campaign.id)}>参加征集</Button>}
            {campaign.open && (
              <Button kind="ghost" onClick={() => setShowLink(true)}>
                征集链接
              </Button>
            )}
            {owner && count > 0 && (
              <Button kind="ghost" onClick={() => suggest(campaign.id)}>
                从征集生成草稿
              </Button>
            )}
          </div>
          {campaign.contributors.map((member) => (
            <div className="album-book-member" key={`${member.name}-${member.photos[0]}`}>
              <span>
                <UsersRound size={17} /> {member.name}
              </span>
              <Button kind="ghost" onClick={() => filter(member.photos)}>
                {member.photos.length} 张照片
              </Button>
            </div>
          ))}
          {owner && campaign.open && (
            <Button
              kind="ghost"
              disabled={busy}
              onClick={() => {
                if (window.confirm('结束这次征集？已上传的照片仍可用来制作回忆册。')) {
                  void run(() => api(`${path}/campaign`, { method: 'DELETE' }));
                }
              }}
            >
              结束征集
            </Button>
          )}
        </>
      ) : (
        <p className="album-sheet-p">发起一次征集，让家人把同一次活动的照片传到一起。</p>
      )}
      {owner && !campaign?.open && <Button onClick={() => setCreating(true)}>发起征集</Button>}
      {showLink && campaign?.open && (
        <Sheet title="征集链接" onClose={() => setShowLink(false)}>
          <div className="album-book-box album-book-form">
            <p className="album-sheet-p">发给已加入相册的家人。新成员可先从「邀请家人」加入。</p>
            <label>
              征集链接
              <input
                readOnly
                value={`${location.origin}${location.pathname}?event=${campaign.id}`}
                onFocus={(e) => e.target.select()}
              />
            </label>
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
              });
            }}
          >
            <label>
              活动名称
              <input
                required
                maxLength={60}
                placeholder="今年春节"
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
    </section>
  );
}
