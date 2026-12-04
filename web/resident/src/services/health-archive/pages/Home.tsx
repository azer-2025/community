import { PencilLine } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { Button, Emoji, ErrorState, NavBar, Pill, Sk, Skeleton, useLoad } from '../../../components';
import { BASE, getArchive } from '../api';

export default function Home() {
  const [data, reload, error] = useLoad(getArchive);
  const navigate = useNavigate();
  return (
    <div className="r-page ha-page">
      <NavBar title="健康档案" />
      <div className="r-scroll ha-scroll">
        {error ? (
          <ErrorState message={error} onRetry={reload} />
        ) : !data ? (
          <HomeSkeleton />
        ) : !data.archive ? (
          <section className="r-card ha-empty">
            <Emoji e="📁" size={32} tile={64} color="#3370ff" />
            <h1>建立自己的健康档案</h1>
            <p>记录基础健康信息、过敏和长期用药，之后查看更清楚。</p>
            <Button onClick={() => navigate(`${BASE}/edit`)}>填写健康档案</Button>
          </section>
        ) : (
          <>
            <section className="r-card ha-hero">
              <div>
                <span>我的健康概览</span>
                <b>{data.archive.bmi ?? '—'}</b>
                <small>BMI</small>
              </div>
              <div className="ha-vitals">
                <span>
                  <small>身高</small>
                  <b>{data.archive.height_cm ? `${data.archive.height_cm} cm` : '未填'}</b>
                </span>
                <span>
                  <small>体重</small>
                  <b>{data.archive.weight_kg ? `${data.archive.weight_kg} kg` : '未填'}</b>
                </span>
                <span>
                  <small>血型</small>
                  <b>{data.archive.blood_type_name}</b>
                </span>
              </div>
            </section>
            <InfoCard title="过敏与基础情况">
              <InfoRow label="过敏" value={data.archive.allergies || '未填写'} />
              <InfoRow label="基础病" value={data.archive.conditions || '未填写'} />
              <InfoRow label="长期用药" value={data.archive.medications || '未填写'} />
            </InfoCard>
            <InfoCard title="紧急联系与备注">
              <InfoRow label="紧急联系人" value={data.archive.emergency_contact || '未填写'} />
              <InfoRow label="备注" value={data.archive.note || '未填写'} />
            </InfoCard>
            <p className="ha-note">
              <Pill tone="blue">仅本人可见</Pill>
              健康档案用于个人查看，不替代医生诊断。
            </p>
          </>
        )}
      </div>
      {data?.archive && (
        <div className="ha-actions">
          <Button block onClick={() => navigate(`${BASE}/edit`)}>
            <PencilLine size={19} />
            更新健康档案
          </Button>
        </div>
      )}
    </div>
  );
}

function InfoCard({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="r-card ha-info">
      <h2>{title}</h2>
      {children}
    </section>
  );
}

function InfoRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="ha-row">
      <span>{label}</span>
      <p>{value}</p>
    </div>
  );
}

function HomeSkeleton() {
  return (
    <Skeleton>
      <div className="r-card ha-hero">
        <Sk w={120} h={18} />
        <Sk w={180} h={46} style={{ marginTop: 16 }} />
      </div>
      <div className="r-card ha-info">
        <Sk w="45%" h={20} />
        <Sk w="100%" h={70} style={{ marginTop: 16 }} />
      </div>
    </Skeleton>
  );
}
