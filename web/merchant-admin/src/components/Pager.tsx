import { ChevronLeft, ChevronRight } from 'lucide-react';

/** 列表底部分页：「共 N 户 · 第 x / y 页」+ 上一页 / 下一页。只有一页时不显示。 */
export function Pager({
  page,
  size,
  total,
  unit = '条',
  onChange,
}: {
  page: number;
  size: number;
  total: number;
  unit?: string;
  onChange: (page: number) => void;
}) {
  const pages = Math.max(1, Math.ceil(total / size));
  if (pages <= 1) return null;
  return (
    <div className="pager">
      <span>
        共 {total} {unit} · 第 {page} / {pages} 页
      </span>
      <button className="btn sm" disabled={page <= 1} onClick={() => onChange(page - 1)}>
        <ChevronLeft size={15} />
        上一页
      </button>
      <button className="btn sm" disabled={page >= pages} onClick={() => onChange(page + 1)}>
        下一页
        <ChevronRight size={15} />
      </button>
    </div>
  );
}
