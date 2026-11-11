import { Search } from 'lucide-react';
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';

const MAX = 40;

/** 搜索框：回车或点「搜」打开搜索页（A4-34）。 */
export function SearchBox({
  initial = '',
  replace,
  autoFocus,
}: {
  initial?: string;
  replace?: boolean;
  autoFocus?: boolean;
}) {
  const [text, setText] = useState(initial);
  const navigate = useNavigate();
  const go = (e: React.FormEvent) => {
    e.preventDefault();
    const q = text.trim();
    if (q) navigate(`/s/album/search?q=${encodeURIComponent(q)}`, { replace });
  };
  return (
    <form className="album-search" onSubmit={go}>
      <Search size={18} aria-hidden />
      <input
        type="search"
        enterKeyHint="search"
        value={text}
        maxLength={MAX}
        onChange={(e) => setText(e.target.value)}
        placeholder="说一句，如：去年春节在外婆家"
        aria-label="搜照片"
        autoFocus={autoFocus}
      />
      {text.trim() && <button type="submit">搜</button>}
    </form>
  );
}
