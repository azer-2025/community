import { BookHeart, Brush, ShieldCheck, Volume2 } from 'lucide-react';
import { ParentHome } from '../../../kids/ParentHome';

/** 家长打开绘本伴读：介绍、孩子、看书架、开启儿童模式。 */
export default function ParentPage() {
  return (
    <ParentHome
      title="绘本伴读"
      home="/s/picturebook/"
      icon={<BookHeart size={30} strokeWidth={1.7} />}
      headline="按孩子的兴趣现编一本绘本"
      intro="孩子选主题和主角，AI 写一个 6～8 页的小故事、每页配一张插图，可以朗读，读完答 3 个小问题。"
      points={[
        { icon: <Volume2 size={18} />, text: '翻页阅读，手机朗读每一页，孩子自己也能听' },
        { icon: <Brush size={18} />, text: '插图和故事都标「AI 生成」' },
        { icon: <ShieldCheck size={18} />, text: '故事过儿童内容安全检查，不合适的整本不出' },
      ]}
      recordsLabel="看孩子的书架"
      recordsPath={(id) => `/s/picturebook/child/${id}`}
    />
  );
}
