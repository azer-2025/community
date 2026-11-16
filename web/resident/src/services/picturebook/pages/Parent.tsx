import { Emoji } from '../../../components';
import { ParentHome } from '../../../kids/ParentHome';

/** 说明清单每条前的小 emoji：往下挪 2px 对齐第一行字 */

/** 家长打开绘本伴读：介绍、孩子、看书架、开启儿童模式。 */
export default function ParentPage() {
  return (
    <ParentHome
      title="绘本伴读"
      home="/s/picturebook/"
      icon={<Emoji e="📖" size={30} tile={56} color="#7c4ddb" />}
      headline="按孩子的兴趣现编一本绘本"
      intro="孩子选主题和主角，AI 写一个 6～8 页的小故事、每页配一张插图，可以朗读，读完答 3 个小问题。"
      points={[
        { icon: <Emoji e="🔊" size={19} />, text: '翻页阅读，手机朗读每一页，孩子自己也能听' },
        { icon: <Emoji e="🎨" size={19} />, text: '插图和故事都标「AI 生成」' },
        { icon: <Emoji e="🛡️" size={19} />, text: '故事过儿童内容安全检查，不合适的整本不出' },
      ]}
      recordsLabel="看孩子的书架"
      recordsPath={(id) => `/s/picturebook/child/${id}`}
    />
  );
}
