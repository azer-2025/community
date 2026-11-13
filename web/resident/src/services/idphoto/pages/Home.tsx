import { BriefcaseBusiness, Camera, ChevronRight, IdCard } from 'lucide-react';
import { Link } from 'react-router-dom';
import { Empty, ErrorState, Loading, NavBar, Pill, useLoad } from '../../../components';
import { BASE, busy, getMeta, getWorks, type Meta, type Work } from '../api';

/** 证件照首页：两个入口（证件照、职业形象照）、我的作品、规格表。 */
export default function Home() {
  const [meta, reloadMeta, metaError] = useLoad(getMeta);
  const [works, reloadWorks, worksError] = useLoad(getWorks);
  return (
    <div className="r-page ip-page">
      <NavBar title="证件照" />
      <div className="r-scroll ip-scroll">
        <div className="ip-entries">
          <Link to={`${BASE}/new?kind=id`} className="ip-entry id">
            <IdCard size={28} strokeWidth={1.6} />
            <b>证件照</b>
            <small>一寸、二寸、护照、签证…</small>
          </Link>
          <Link to={`${BASE}/new?kind=pro`} className="ip-entry pro">
            <BriefcaseBusiness size={28} strokeWidth={1.6} />
            <b>职业形象照</b>
            <small>简历、职场头像</small>
          </Link>
        </div>
        {meta && (
          <p className="ip-note">
            自拍就行，AI 帮你换底色、裁成规格，还能排成 6 寸冲印版。今天还能生成 {meta.left_today} 张。
          </p>
        )}

        <h2 className="ip-h2">我的照片</h2>
        {worksError ? (
          <ErrorState message={worksError} onRetry={reloadWorks} />
        ) : !works ? (
          <Loading variant="grid" />
        ) : works.items.length === 0 ? (
          <Empty>
            <Camera size={32} strokeWidth={1.5} />
            <p>还没有照片，拍张自拍试试</p>
          </Empty>
        ) : (
          <div className="ip-works">
            {works.items.map((w) => (
              <WorkTile key={w.id} w={w} />
            ))}
          </div>
        )}

        <h2 className="ip-h2">规格表</h2>
        {metaError ? (
          <ErrorState message={metaError} onRetry={reloadMeta} />
        ) : !meta ? (
          <Loading />
        ) : (
          <SpecTable meta={meta} />
        )}
        <p className="ip-note">身份证、护照、签证、驾驶证以办理单位的最新要求为准，提交前请对照一下。</p>
      </div>
    </div>
  );
}

function WorkTile({ w }: { w: Work }) {
  return (
    <Link to={`${BASE}/work/${w.id}`} className="ip-work">
      <div className="ip-work-img">
        {w.result ? <img src={w.result} alt="" /> : w.source ? <img className="dim" src={w.source} alt="" /> : null}
        {busy(w) && <span className="ip-work-state">{w.status_text}…</span>}
      </div>
      <b>{w.title}</b>
      {w.status === 'failed' ? (
        <Pill tone="red">没生成出来</Pill>
      ) : (
        <small>{w.created_at.slice(5, 16).replace('T', ' ')}</small>
      )}
    </Link>
  );
}

function SpecTable({ meta }: { meta: Meta }) {
  return (
    <ul className="ip-specs">
      {meta.specs.map((s) => (
        <li key={s.key}>
          <Link to={`${BASE}/new?kind=id&spec=${s.key}`}>
            <div>
              <b>{s.name}</b>
              <small>
                {s.width}×{s.height} 像素 · {s.mm} 毫米
              </small>
            </div>
            <span className="ip-dots">
              {s.backgrounds.map((b) => (
                <i key={b} style={{ background: meta.backgrounds[b].color }} title={meta.backgrounds[b].name} />
              ))}
            </span>
            <ChevronRight size={18} />
          </Link>
        </li>
      ))}
    </ul>
  );
}
