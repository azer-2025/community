import { Button, Empty, ErrorState, NavBar, Pill, Sk, Skeleton, SkText, useToast } from '../components';
import './uikit.css';

const COLORS = [
  'brand',
  'brand-t',
  'bg',
  'card',
  'label',
  'label2',
  'label3',
  'fill',
  'red',
  'orange',
  'blue',
  'green',
];
const SIZES = [
  ['title', '首页问候'],
  ['h1', '分区标题'],
  ['h2', '顶栏、卡片标题'],
  ['body', '正文'],
  ['sub', '次要信息'],
  ['small', '辅助说明'],
];

/** 组件样例：只在本地开发时有（/r/ui），给写服务页面的人对照用。 */
export default function UiKit() {
  const toast = useToast();
  return (
    <div className="r-page">
      <NavBar title="组件样例" />
      <div className="r-scroll">
        <h2 className="r-sec-title">颜色</h2>
        <div className="r-card ui-swatches">
          {COLORS.map((c) => (
            <div key={c}>
              <i style={{ background: `var(--${c})` }} />
              <code>--{c}</code>
            </div>
          ))}
        </div>
        <h2 className="r-sec-title">字号</h2>
        <div className="r-card">
          {SIZES.map(([k, use]) => (
            <p key={k} style={{ fontSize: `var(--fs-${k})` }}>
              --fs-{k} {use}
            </p>
          ))}
        </div>
        <h2 className="r-sec-title">按钮</h2>
        <div className="r-card ui-row">
          <Button onClick={() => toast('已提交')}>主操作</Button>
          <Button kind="ghost">次要</Button>
          <Button kind="danger">取消订单</Button>
          <Button loading>提交中</Button>
          <Button disabled>不可用</Button>
          <Button block onClick={() => toast('网络连不上，请检查网络后再试', 'err')}>
            占满一行（点一下看失败提示）
          </Button>
        </div>
        <h2 className="r-sec-title">状态标签</h2>
        <div className="r-card ui-row">
          <Pill tone="red">特急</Pill>
          <Pill tone="orange">待上门</Pill>
          <Pill tone="blue">处理中</Pill>
          <Pill tone="green">已完成</Pill>
          <Pill>已取消</Pill>
        </div>
        <h2 className="r-sec-title">加载、空、出错</h2>
        <div className="r-card">
          {/* 骨架每页照自己的版面画（D-142），这里只示意积木：一行图标加两行字 */}
          <Skeleton now style={{ display: 'flex', gap: 14, alignItems: 'center', padding: '12px 0' }}>
            <Sk w={44} h={44} r={12} />
            <SkText widths={['62%', '38%']} style={{ flex: 1 }} />
          </Skeleton>
          <Empty>还没有工单</Empty>
          <ErrorState message="网络连不上，请检查网络后再试" onRetry={() => toast('重新加载')} />
        </div>
      </div>
    </div>
  );
}
