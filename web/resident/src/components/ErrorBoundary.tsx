import { Component, type ReactNode } from 'react';
import { ErrorState } from './feedback';

/**
 * 页面代码出错或加载失败时显示提示，不让整个居民端白屏。
 * 常见原因：网络差没下载下来服务的代码，或者刚发布了新版本、旧文件已经不在了；两种都是重新打开就好。
 */
export class ErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error: unknown) {
    console.error(error);
  }

  render() {
    if (this.state.failed)
      return <ErrorState message="页面没有打开，可能是网络不好" onRetry={() => window.location.reload()} />;
    return this.props.children;
  }
}
