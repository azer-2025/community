import { Sk, Skeleton, SkText } from '../../components';

export function FamilyPlanSkeleton({ variant = 'board' }: { variant?: 'board' | 'detail' | 'draft' }) {
  if (variant === 'detail') {
    return (
      <Skeleton now style={{ display: 'flex', flexDirection: 'column', gap: 14, padding: '8px 16px 24px' }}>
        <div className="r-sk-card">
          <div className="r-sk-row">
            <Sk w={46} h={46} r={15} />
            <SkText widths={['62%', '44%']} size={14} gap={8} style={{ flex: 1 }} />
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <Sk w={74} h={26} r={999} />
            <Sk w={88} h={26} r={999} />
            <Sk w={64} h={26} r={999} />
          </div>
        </div>
        <div className="r-sk-card">
          <Sk w={84} h={15} />
          {[0, 1, 2].map((i) => (
            <div key={i} className="r-sk-row">
              <Sk w={24} h={24} r="50%" />
              <SkText widths={[i === 1 ? '50%' : '66%', '42%']} size={13} gap={7} style={{ flex: 1 }} />
              <Sk w={52} h={24} r={999} />
            </div>
          ))}
        </div>
        <div className="r-sk-card">
          <Sk w={72} h={15} />
          <SkText widths={['90%', '68%']} size={13} gap={9} />
        </div>
      </Skeleton>
    );
  }

  if (variant === 'draft') {
    return (
      <Skeleton now style={{ display: 'flex', flexDirection: 'column', gap: 14, padding: '8px 16px 24px' }}>
        <div className="r-sk-card">
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            <Sk w={42} h={42} r={14} />
            <Sk w={132} h={20} r={8} />
          </div>
          <Sk w="100%" h={82} r={16} />
          <div style={{ display: 'flex', gap: 8 }}>
            <Sk w={86} h={30} r={999} />
            <Sk w={78} h={30} r={999} />
          </div>
        </div>
        <div className="r-sk-bento">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="r-sk-card">
              <Sk w={36} h={36} r={12} />
              <SkText widths={['60%', '84%']} size={13} gap={7} />
            </div>
          ))}
        </div>
      </Skeleton>
    );
  }

  return (
    <Skeleton now style={{ display: 'flex', flexDirection: 'column', gap: 14, padding: '8px 16px 24px' }}>
      {/* 顶部 7 天圆环周历条骨架（与 DailyBoard 一一对应） */}
      <div className="r-sk-week">
        {[0, 1, 2, 3, 4, 5, 6].map((d) => (
          <div key={d} className="r-sk-day">
            <Sk w={16} h={11} />
            <Sk w={28} h={28} r="50%" />
            <Sk w={18} h={10} />
          </div>
        ))}
      </div>

      {/* 日期标题与计数条 */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '2px 4px' }}>
        <Sk w={116} h={20} r={8} />
        <Sk w={64} h={26} r={999} />
      </div>

      {/* 行动单任务卡片列表骨架 */}
      <div className="r-sk-card">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="r-sk-row">
            <Sk w={38} h={38} r={13} />
            <SkText
              widths={[i % 2 === 0 ? '58%' : '46%', i === 2 ? '68%' : '40%']}
              size={13}
              gap={7}
              style={{ flex: 1 }}
            />
            <Sk w={24} h={24} r="50%" />
          </div>
        ))}
      </div>

      {/* 快捷场景双列卡片骨架 */}
      <div className="r-sk-bento">
        <div className="r-sk-card">
          <Sk w={32} h={32} r={11} />
          <SkText widths={['62%', '44%']} size={12} gap={7} />
        </div>
        <div className="r-sk-card">
          <Sk w={32} h={32} r={11} />
          <SkText widths={['54%', '48%']} size={12} gap={7} />
        </div>
      </div>
    </Skeleton>
  );
}
