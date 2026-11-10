/**
 * 演示页代码还没下完时的骨架：对话首页的样子（顶上两个圆钮、问候、「今天」三行、建议、底部输入框）。
 * 和 index.html 首屏骨架的演示页那段一模一样，React 接管时看不出切换；样式 .sk、.skb-* 也在 index.html。
 * 打进主包（App.tsx 直接 import），所以不引 demo.css、不用图标。
 */
const THREE = [0, 1, 2];

export default function DemoSkeleton() {
  return (
    <div className="skb skb-demo" role="status" aria-label="加载中">
      <div className="skb-top">
        <i className="sk" style={{ width: 46, height: 46 }} />
        <i className="sk" style={{ width: 46, height: 46 }} />
      </div>
      <div className="skb-hello">
        <i className="sk" style={{ width: '58%', height: 32, borderRadius: 10 }} />
        <i className="sk" style={{ width: '42%', height: 14 }} />
      </div>
      <div className="skb-sec">
        <i className="sk" style={{ width: 56, height: 20, borderRadius: 6 }} />
      </div>
      <div className="skb-group">
        {THREE.map((i) => (
          <div key={i} className="skb-row">
            <i className="sk" style={{ width: 34, height: 34, borderRadius: 10 }} />
            <div>
              <i className="sk" style={{ width: '62%', height: 13 }} />
              <i className="sk" style={{ width: '38%', height: 11 }} />
            </div>
          </div>
        ))}
      </div>
      <div className="skb-sec">
        <i className="sk" style={{ width: 96, height: 20, borderRadius: 6 }} />
      </div>
      {THREE.map((i) => (
        <div key={i} className="skb-sug" />
      ))}
      <div className="skb-dock" />
    </div>
  );
}
