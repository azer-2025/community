import { useState } from 'react';
import type { BookBrief } from '../api';

/** 封面沿用本书的配图。没有照片时用不依赖网络的山水版画，不借用其他家庭的影像。 */
export function Cover({ book }: { book?: Pick<BookBrief, 'id' | 'cover'> }) {
  const [failed, setFailed] = useState('');
  const cover = book?.cover;
  const season = (book?.id ?? 1) % 3;
  const colors = [
    ['#f7e4d5', '#c96247', '#ddc4aa', '#d9ae88', '#ab7162', '#915047', '#986049', '#763f37', '#5b3934'],
    ['#f2e6ca', '#dd815f', '#d1c7a8', '#9eaf9b', '#658c82', '#47756d', '#35635e', '#194d47', '#113f3c'],
    ['#e2ebef', '#fff9de', '#c7d4d7', '#9ebac5', '#7695ac', '#587893', '#42617c', '#314e63', '#213b52'],
  ][season];
  return (
    <span className="mm-binding" aria-hidden="true">
      <span className="mm-cloth">
        {cover && failed !== cover ? (
          <img src={cover} alt="" onError={() => setFailed(cover)} />
        ) : (
          <svg viewBox="0 0 160 224" fill="none" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
            <rect width="160" height="224" fill={colors[0]} />
            <circle
              cx={season === 2 ? 103 : 113}
              cy={season === 2 ? 52 : 82}
              r={season === 2 ? 16 : 21}
              fill={colors[1]}
            />
            <path fill={colors[2]} d="M0 80q19 2 29 10l26 9 10-3 20 5 13-6 23 6 23-12 16-3v54H0Z" />
            <path fill={colors[3]} d="M0 102l32-3 17 5 33 8 13-3 17-1 37-16 11-2v44H0Z" />
            <path fill={colors[4]} d="M0 96l15-8 28 19 18 5 10 6 42 10H0Z" />
            <path fill={colors[5]} d="M160 105q-18 2-25 8l-16 6-24 6-11 4h76Z" />
            <path fill="#f9edce" d="M0 124l157 6 3 20H0Z" />
            <path fill="#829d87" d="M0 129l83 4-34 5 69 3 42-1v45H0Z" />
            <path fill="#d7d4ae" d="M165 136l-64 4 41 3-122 8 85-1-4 2-44 6 113-8Z" />
            <g stroke="#335d54" strokeLinejoin="round" strokeLinecap="round" strokeWidth="1.2">
              <path d="M58 79q5 0 6 3 2-5 6-6M46 71q4 0 5 3 1-4 5-5M76 64q3 0 4 2 1-4 4-4" />
              <path d="M109 138h13q-6 4-13 0Z" fill="#385750" />
              <path d="M115 131v7m0-6 5 4h-5" fill="#fff1d5" strokeWidth=".7" />
            </g>
            <path fill={colors[6]} d="M0 130l35 8 22 6 17 1 10 5-9 4-40 4-35-4Z" />
            <path fill={colors[7]} d="m0 153 28 3 42 6 41 1 49-12v73H0Z" />
            <path fill={colors[8]} d="M0 158q36-1 84 14t76 14v38H0Z" />
            <g fill="#174a43">
              <path d="m21 100-12 31 4-2-7 12h31l-6-9 4 1Z" />
              <path d="m35 119-8 20 3-1-5 7h23l-6-8 2 1Z" />
              <path d="m143 114-10 24 4-2-6 9 3-1-6 16h31l-6-17 3 1-7-11 4 1Z" />
              <path d="m159 98-10 32 3-1-8 17 5-3-6 16h22Z" />
            </g>
            <path fill="#fbefcf" d="M40 137h17v8H40zM56 134h10v12H56z" />
            <path fill="#293f3d" d="m36 138 6-6h12l5 6Zm15-4 5-6h9l5 6Zm-7 6h3v5h-3Zm15-3h4v5h-4Z" />
            <path stroke="#e7c888" d="M15 8h137v208H15Z" strokeWidth=".7" opacity=".72" />
            <path fill="#b55f49" d="M135 185h8v13h-8z" />
            <path stroke="#f5d7a8" d="M137 188h4m-4 2h4m-2-4v7m-2-1v3h4v-3" strokeWidth=".8" />
          </svg>
        )}
        {(!cover || failed === cover) && <span className="mm-stamp">家书</span>}
      </span>
    </span>
  );
}

export function Progress({ book }: { book: BookBrief }) {
  return (
    <div className="mm-progress">
      <span>
        <b>{book.written}</b> / {book.chapters} 章写好
      </span>
      <span>
        {book.words} 字 · {book.photos} 张照片
      </span>
      <i>
        <i style={{ width: `${book.chapters ? Math.min(100, (book.written / book.chapters) * 100) : 0}%` }} />
      </i>
    </div>
  );
}
