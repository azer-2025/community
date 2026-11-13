/**
 * 演示页代码还没下完时的骨架：对话首页的样子（顶上两个圆钮、居中的管家形象和问候、常用服务、快捷按钮、输入框、底部菜单）。
 * 和 index.html 首屏骨架的演示页那段一模一样，React 接管时看不出切换；样式 .sk、.skb-* 也在 index.html。
 * 打进主包（App.tsx 直接 import），所以不引 demo.css、不用图标。
 */
const CHIPS = [96, 78, 78, 78, 96];
const TILES = [0, 1, 2, 3, 4, 5, 6, 7];

export default function DemoSkeleton() {
  return (
    <div className="skb skb-demo" role="status" aria-label="加载中">
      <div className="skb-top">
        <i className="sk" style={{ width: 46, height: 46 }} />
        <i className="sk" style={{ width: 46, height: 46 }} />
      </div>
      <div className="skb-hello">
        <i className="sk" style={{ width: 96, height: 96, borderRadius: 48 }} />
        <i className="sk" style={{ width: 168, height: 26, borderRadius: 8 }} />
        <i className="sk" style={{ width: 132, height: 32, borderRadius: 16 }} />
        <div className="skb-hf">
          {TILES.map((i) => (
            <i key={i} className="sk" style={{ width: 50, height: 50, borderRadius: 15 }} />
          ))}
        </div>
      </div>
      <div className="skb-chips">
        {CHIPS.map((w, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: 固定的占位块，顺序不变
          <i key={i} className="sk" style={{ width: w, height: 34 }} />
        ))}
      </div>
      <div className="skb-dock" />
      <div className="skb-tabs" />
    </div>
  );
}
