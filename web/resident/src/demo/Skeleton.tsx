import type { CSSProperties, ReactNode } from 'react';
import { useLocation } from 'react-router-dom';

/**
 * 首页代码（demo/ 整块）还没下完时的骨架，按打开的地址各画各的（D-142）：首页、服务、我的、我的工单、快递驿站、社区、OPC
 * 各自照加载完的版面画（区块、尺寸、顺序和真实页面一一对应），不共用一个样子。
 * 打进主包（App.tsx 直接 import），这时 demo.css 还没到，所以全用行内尺寸；灰块 .sk、外框 .skb-* 的样式在 index.html。
 * 首页这一种和 index.html 首屏骨架一模一样，React 接管时看不出切换。
 */
export default function DemoSkeleton() {
  const page = useLocation()
    .pathname.replace(/^\/demo\/?/, '')
    .replace(/\/$/, '');
  const Page = PAGES[page] ?? Home;
  return (
    <div className={`skb skb-demo${Page === Home ? ' skb-home' : ''}`} role="status" aria-label="加载中">
      <Page />
    </div>
  );
}

/** 一块灰：尺寸照真实内容 */
function B({ w, h, r, style }: { w: number | string; h: number; r?: number; style?: CSSProperties }) {
  return <i className="sk" style={{ width: w, height: h, borderRadius: r, flex: 'none', ...style }} />;
}

/** 浅灰底圆角卡片（服务分组、我的列表那种） */
function Card({ children, style }: { children?: ReactNode; style?: CSSProperties }) {
  return <div style={{ margin: '0 16px', borderRadius: 22, background: '#f7f7f9', ...style }}>{children}</div>;
}

/** 底部五格菜单（标签页才有；二级页盖住它） */
const TabBar = () => <div className="skb-tabs" />;

/** 大标题（服务、我的工单、快递驿站） */
const Title = ({ w, top }: { w: number; top: number }) => (
  <B
    w={w}
    h={34}
    r={9}
    style={{ position: 'absolute', left: 20, top: `calc(env(safe-area-inset-top, 0px) + ${top}px)` }}
  />
);

/** 二级页左上角返回圆钮 */
const Back = () => (
  <B
    w={46}
    h={46}
    r={23}
    style={{ position: 'absolute', left: 16, top: 'calc(env(safe-area-inset-top, 0px) + 8px)' }}
  />
);

/** 从顶上某处往下排的内容 */
function Flow({ top, children }: { top: number; children: ReactNode }) {
  return (
    <div
      style={{
        position: 'absolute',
        left: 0,
        right: 0,
        top: `calc(env(safe-area-inset-top, 0px) + ${top}px)`,
        display: 'flex',
        flexDirection: 'column',
        gap: 14,
      }}
    >
      {children}
    </div>
  );
}

/* ---------- 首页：顶上两个圆钮夹着社区名、问候卡片、「家里今天」、底部快捷按钮 + 输入框、底部菜单 ---------- */

function Home() {
  return (
    <>
      <div className="skb-top">
        <B w={46} h={46} />
        <span className="skb-where">
          <B w={96} h={17} r={6} />
          <B w={56} h={11} />
        </span>
        <B w={46} h={46} />
      </div>
      <div className="skb-hello">
        <i className="sk skb-hero" />
        <div className="skb-today">
          <B w={72} h={19} r={6} />
          <div className="skb-bento">
            {[0, 1].map((i) => (
              <span key={i}>
                <B w={70} h={13} />
                <B w={84} h={28} r={8} />
                <B w="80%" h={12} />
              </span>
            ))}
            <span className="wide">
              <B w={70} h={13} />
              <B w="100%" h={64} r={12} />
            </span>
          </div>
        </div>
      </div>
      <div className="skb-dock">
        <div>
          {[104, 92, 92, 92].map((w, i) => (
            <B key={i} w={w} h={38} r={12} />
          ))}
        </div>
        <span />
      </div>
      <TabBar />
    </>
  );
}

/* ---------- 服务：大标题、分类条、分组卡片（标题、一句说明、四列图标宫格） ---------- */

/** 一组服务：rows 行四列 */
function SvcGroup({ rows, title }: { rows: number; title: number }) {
  return (
    <Card style={{ padding: '16px 20px 18px' }}>
      <B w={title} h={20} r={6} />
      <B w="62%" h={13} style={{ marginTop: 10 }} />
      <div
        style={{
          marginTop: 18,
          display: 'grid',
          gridTemplateColumns: 'repeat(4, 1fr)',
          rowGap: 20,
          justifyItems: 'center',
        }}
      >
        {Array.from({ length: rows * 4 }, (_, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: 固定的占位格，顺序不变
          <span key={i} style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 9 }}>
            <B w={50} h={50} r={15} />
            <B w={48} h={12} />
          </span>
        ))}
      </div>
    </Card>
  );
}

function Svc() {
  return (
    <>
      <Title w={66} top={20} />
      <Flow top={86}>
        <div style={{ display: 'flex', gap: 8, padding: '0 20px', overflow: 'hidden' }}>
          {[58, 58, 86, 58, 58, 86].map((w, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: 固定的占位块，顺序不变
            <B key={i} w={w} h={34} />
          ))}
        </div>
        <span style={{ height: 0 }} />
        <SvcGroup rows={1} title={44} />
        <SvcGroup rows={2} title={44} />
      </Flow>
      <TabBar />
    </>
  );
}

/* ---------- 我的：头像和名字、四格数字、积分卡、两组列表 ---------- */

function Rows({ n }: { n: number }) {
  return (
    <Card style={{ padding: '0 16px' }}>
      {Array.from({ length: n }, (_, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: 固定的占位行，顺序不变
        <div key={i} style={{ display: 'flex', alignItems: 'center', gap: 14, height: 58 }}>
          <B w={34} h={34} r={10} />
          <B w={i % 2 ? 64 : 80} h={16} />
        </div>
      ))}
    </Card>
  );
}

function Mine() {
  return (
    <>
      <B w={64} h={64} style={{ position: 'absolute', left: 20, top: 'calc(env(safe-area-inset-top, 0px) + 24px)' }} />
      <span
        style={{
          position: 'absolute',
          left: 98,
          top: 'calc(env(safe-area-inset-top, 0px) + 32px)',
          display: 'flex',
          flexDirection: 'column',
          gap: 10,
        }}
      >
        <B w={84} h={22} r={7} />
        <B w={150} h={13} />
      </span>
      <B w={40} h={40} style={{ position: 'absolute', right: 20, top: 'calc(env(safe-area-inset-top, 0px) + 36px)' }} />
      <Flow top={110}>
        <Card style={{ height: 83, display: 'flex', alignItems: 'center', justifyContent: 'space-around' }}>
          {[0, 1, 2, 3].map((i) => (
            <span key={i} style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 8 }}>
              <B w={26} h={24} r={6} />
              <B w={48} h={12} />
            </span>
          ))}
        </Card>
        <Card style={{ height: 186, borderRadius: 22 }} />
        <Rows n={4} />
        <Rows n={2} />
      </Flow>
      <TabBar />
    </>
  );
}

/* ---------- 我的工单：返回、大标题、进行中/已完成、工单卡片 ---------- */

function Tickets() {
  return (
    <>
      <Back />
      <Title w={132} top={72} />
      <Flow top={139}>
        <div style={{ display: 'flex', gap: 8, padding: '0 20px' }}>
          <B w={76} h={34} />
          <B w={64} h={34} />
        </div>
        <span style={{ height: 2 }} />
        {[0, 1].map((i) => (
          <Card key={i} style={{ padding: 18, display: 'flex', flexDirection: 'column', gap: 12 }}>
            <B w={64} h={22} r={7} />
            <B w="56%" h={18} r={6} />
            <B w="78%" h={13} />
            <B w="100%" h={40} r={14} />
          </Card>
        ))}
      </Flow>
    </>
  );
}

/* ---------- 快递驿站：返回、大标题、待取件数卡片、「取件码」分组标题、快递卡片 ---------- */

function Parcels() {
  return (
    <>
      <Back />
      <Title w={132} top={72} />
      <Flow top={139}>
        <Card style={{ height: 150, padding: '22px 20px', display: 'flex', flexDirection: 'column', gap: 12 }}>
          <B w={64} h={14} />
          <B w={58} h={40} r={10} />
          <B w="52%" h={12} />
        </Card>
        <div style={{ display: 'flex', justifyContent: 'space-between', padding: '8px 20px 0' }}>
          <B w={52} h={18} r={6} />
          <B w={70} h={12} />
        </div>
        {[0, 1].map((i) => (
          <Card key={i} style={{ padding: 18, display: 'flex', flexDirection: 'column', gap: 16 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
              <B w={38} h={38} r={11} />
              <span style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 8 }}>
                <B w={84} h={16} r={6} />
                <B w={96} h={12} />
              </span>
              <B w={60} h={26} r={8} />
            </div>
            <B w="100%" h={44} r={8} />
            <B w="100%" h={84} r={16} />
          </Card>
        ))}
      </Flow>
    </>
  );
}

/* ---------- 社区、OPC：顶上标签条（浅灰底），下面按各栏版面 ---------- */

/** 顶上标签条：两个入口的字、右边「我的社区」圆钮 */
function HubTop({ widths }: { widths: number[] }) {
  return (
    <div
      style={{
        position: 'absolute',
        left: 0,
        right: 0,
        top: 'env(safe-area-inset-top, 0px)',
        height: 46,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 26,
        background: 'rgba(255, 255, 255, 0.96)',
        borderBottom: '0.5px solid rgba(60, 60, 67, 0.14)',
      }}
    >
      {widths.map((w) => (
        <B key={w} w={w} h={17} r={6} />
      ))}
      <B w={24} h={24} style={{ position: 'absolute', right: 16 }} />
    </div>
  );
}

/** 白卡片（社区、OPC 两栏的卡片都是浅灰底上的白卡） */
function White({ children, style }: { children?: ReactNode; style?: CSSProperties }) {
  return (
    <div
      style={{
        margin: '0 16px',
        borderRadius: 22,
        background: '#fff',
        boxShadow: '0 1px 2px rgba(0,0,0,.04), 0 6px 18px rgba(0,0,0,.04)',
        ...style,
      }}
    >
      {children}
    </div>
  );
}

/** OPC：「找人帮忙」栏——搭把手分类卡（标题、说明、五个分类）、需求广场标题与筛选、需求卡片 */
function Opc() {
  return (
    <div style={{ position: 'absolute', inset: 0, background: '#f5f5f7' }}>
      <HubTop widths={[72, 72]} />
      <Flow top={58}>
        <White style={{ padding: '20px 20px 18px' }}>
          <B w={150} h={22} r={7} />
          <B w="86%" h={12} style={{ marginTop: 12 }} />
          <B w="30%" h={12} style={{ marginTop: 7 }} />
          <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 18 }}>
            {[0, 1, 2, 3, 4].map((i) => (
              <span key={i} style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 9 }}>
                <B w={50} h={50} r={16} />
                <B w={36} h={12} />
              </span>
            ))}
          </div>
        </White>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '8px 16px 0' }}>
          <span style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <B w={84} h={20} r={6} />
            <B w={128} h={12} />
          </span>
          <B w={118} h={34} />
        </div>
        <div style={{ display: 'flex', gap: 8, padding: '0 16px', overflow: 'hidden' }}>
          {[52, 82, 70, 92, 70].map((w, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: 固定的占位块，顺序不变
            <B key={i} w={w} h={34} />
          ))}
        </div>
        {[0, 1].map((i) => (
          <White key={i} style={{ padding: 18, display: 'flex', flexDirection: 'column', gap: 11 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between' }}>
              <B w={60} h={24} r={8} />
              <B w={58} h={20} r={8} />
            </div>
            <B w="62%" h={19} r={6} />
            <B w="84%" h={13} />
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 8 }}>
              <B w={24} h={24} />
              <B w={130} h={12} />
              <B w={64} h={30} style={{ marginLeft: 'auto' }} />
            </div>
          </White>
        ))}
      </Flow>
      <TabBar />
    </div>
  );
}

/** 社区：「帖子」栏——通知条、话题条、两列帖子卡（封面高低错开、标题、头像昵称和赞） */
function Community() {
  const col = (hs: number[]) => (
    <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 10 }}>
      {hs.map((h) => (
        <div key={h} style={{ borderRadius: 14, background: '#fff', overflow: 'hidden' }}>
          <B w="100%" h={h} r={0} />
          <div style={{ padding: '10px 10px 12px', display: 'flex', flexDirection: 'column', gap: 9 }}>
            <B w="86%" h={14} r={5} />
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <B w={18} h={18} />
              <B w={52} h={11} />
              <B w={24} h={11} style={{ marginLeft: 'auto' }} />
            </div>
          </div>
        </div>
      ))}
    </div>
  );
  return (
    <div style={{ position: 'absolute', inset: 0, background: '#f5f5f7' }}>
      <HubTop widths={[40, 40]} />
      <Flow top={58}>
        <White style={{ height: 48, display: 'flex', alignItems: 'center', gap: 10, padding: '0 16px' }}>
          <B w={18} h={18} r={5} />
          <B w="58%" h={14} r={5} />
        </White>
        <div style={{ display: 'flex', gap: 8, padding: '0 16px', overflow: 'hidden' }}>
          {[56, 48, 48, 48, 48, 48].map((w, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: 固定的占位块，顺序不变
            <B key={i} w={w} h={32} />
          ))}
        </div>
        <div style={{ display: 'flex', gap: 8, padding: '0 8px' }}>
          {col([238, 196])}
          {col([168, 250])}
        </div>
      </Flow>
      <TabBar />
    </div>
  );
}

const PAGES: Record<string, () => ReactNode> = {
  '': Home,
  svc: Svc,
  mine: Mine,
  tickets: Tickets,
  parcels: Parcels,
  community: Community,
  opc: Opc,
};
