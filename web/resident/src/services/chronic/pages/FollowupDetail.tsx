import { useParams } from 'react-router-dom';
import { Emoji, ErrorState, Pill, Sk, Skeleton, SkText, useLoad } from '../../../components';
import { BillsHeader } from '../../bills/BillsUi';
import { dayText, getFollowup } from '../api';

export default function FollowupDetail() {
  const id = Number(useParams().id);
  const [f, reload, error] = useLoad(() => getFollowup(id), [id]);
  return (
    <div className="r-page cr-page bl-page">
      <BillsHeader title="随访详情" />
      <div className="r-scroll cr-scroll">
        {error ? (
          <ErrorState message={error} onRetry={reload} />
        ) : !f ? (
          <FollowupDetailSkeleton />
        ) : (
          <>
            <section className="r-card cr-fu-head">
              <h2>
                {dayText(f.visited_on)} <Pill tone="blue">{f.way_name}</Pill>
              </h2>
              <p>
                {f.doctor}医生 · {f.team}
              </p>
            </section>
            <section className="r-card cr-fu-sec">
              <h3>这次的情况</h3>
              <p>{f.findings || '没有记录'}</p>
            </section>
            <section className="r-card cr-fu-sec">
              <h3>医生嘱咐</h3>
              <p>{f.advice || '没有记录'}</p>
            </section>
            {f.next_on && (
              <section className="r-card cr-fu-sec">
                <h3>下次随访</h3>
                <p>大约 {dayText(f.next_on)}，医生会提前联系您</p>
              </section>
            )}
            <p className="cr-note">
              <Emoji e="⚠️" size={17} />
              随访由家庭医生团队录入；有疑问请直接联系您的家庭医生。
            </p>
          </>
        )}
      </div>
    </div>
  );
}

/** 随访详情骨架：头卡（日期 + 方式标签、医生·团队）、「这次的情况」「医生嘱咐」「下次随访」三张段落卡（小标题照常） */
function FollowupDetailSkeleton() {
  return (
    <Skeleton>
      <section className="r-card cr-fu-head">
        <span className="cr-sk-line">
          <Sk w={84} h={20} />
          <Sk w={40} h={22} />
        </span>
        <SkText widths={['94%', '22%']} size={15} gap={8} style={{ marginTop: 12 }} />
      </section>
      <section className="r-card cr-fu-sec">
        <h3>这次的情况</h3>
        <SkText widths={['100%', '94%', '48%']} size={16} gap={13} />
      </section>
      <section className="r-card cr-fu-sec">
        <h3>医生嘱咐</h3>
        <SkText widths={['100%', '86%']} size={16} gap={13} />
      </section>
      <section className="r-card cr-fu-sec">
        <h3>下次随访</h3>
        <SkText widths={['74%']} size={16} />
      </section>
    </Skeleton>
  );
}
