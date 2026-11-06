import { Component, type ReactNode } from 'react';

/**
 * 服务页面出错或代码没下载下来时显示提示，不让整个企业端白屏（菜单还在，能点别的）。
 * 常见原因：网络断了，或者刚发布了新版本、旧文件已经不在了；两种都是刷新一下就好。
 */
export default class ErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error: unknown) {
    console.error(error);
  }

  render() {
    if (this.state.failed)
      return (
        <div className="empty e-failed">
          <span>页面没有打开，可能是网络断了或刚发布了新版本</span>
          <button className="btn" onClick={() => window.location.reload()}>
            刷新
          </button>
        </div>
      );
    return this.props.children;
  }
}
