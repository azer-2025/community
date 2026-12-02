import { RotateCcw } from 'lucide-react';
import { type CSSProperties, useState } from 'react';
import { Button } from '../../../components';

/** 前后对比：两张叠在一起，拖中间把手看左边原照片（保留未改动）、右边 AI 修复/上色结果。 */
export function Compare({
  before,
  after,
  beforeLabel = '原照片 · 已保留',
  afterLabel = 'AI 生成',
}: {
  before: string;
  after: string;
  beforeLabel?: string;
  afterLabel?: string;
}) {
  const [at, setAt] = useState(50);
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);

  const withRetry = (src: string) => {
    if (!retry || src.startsWith('blob:') || src.startsWith('data:')) return src;
    return `${src}${src.includes('?') ? '&' : '?'}retry=${retry}`;
  };

  if (failed) {
    return (
      <div className="album-retry-box" role="alert">
        <p>对比图片加载失败，请检查网络后重试。</p>
        <Button
          kind="ghost"
          onClick={() => {
            setFailed(false);
            setRetry((n) => n + 1);
          }}
        >
          <RotateCcw size={16} /> 点此重试
        </Button>
      </div>
    );
  }

  return (
    <div className="album-cmp" style={{ '--at': `${at}%` } as CSSProperties}>
      <img src={withRetry(after)} alt={afterLabel} onError={() => setFailed(true)} />
      <div className="album-cmp-before">
        <img src={withRetry(before)} alt={beforeLabel} onError={() => setFailed(true)} />
      </div>
      <span className="album-cmp-tag l">{beforeLabel}</span>
      <span className="album-cmp-tag r">{afterLabel}</span>
      <i className="album-cmp-line" aria-hidden />
      <input
        type="range"
        min={0}
        max={100}
        value={at}
        onChange={(e) => setAt(Number(e.target.value))}
        aria-label="左右拖动对比原照片与修复结果"
        aria-valuetext={`原照片显示 ${at}%`}
      />
    </div>
  );
}
