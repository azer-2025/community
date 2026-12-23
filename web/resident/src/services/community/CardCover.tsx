import { useState } from 'react';
import bike from './covers/bike.webp';
import books from './covers/books.webp';
import camping from './covers/camping.webp';
import clean from './covers/clean.webp';
import courtyard from './covers/courtyard.webp';
import electric from './covers/electric.webp';
import garden from './covers/garden.webp';
import goods from './covers/goods.webp';
import house from './covers/house.webp';
import lantern from './covers/lantern.webp';
import reading from './covers/reading.webp';
import room from './covers/room.webp';
import sport from './covers/sport.webp';
import spring from './covers/spring.webp';
import tools from './covers/tools.webp';
import volunteer from './covers/volunteer.webp';

const defaults = { event: courtyard, item: goods, talent: tools };
type CoverType = keyof typeof defaults;
const examples: Record<CoverType, [RegExp, string][]> = {
  event: [
    [/兔子灯|灯笼|花灯|元宵/, lantern],
    [/活动室|会议室/, room],
    [/读书|阅读|共读/, reading],
    [/迎春|写福|新春|书法|春联/, spring],
    [/志愿|公益/, volunteer],
    [/健身|运动|太极|晨练/, sport],
  ],
  item: [
    [/房屋|整租|合租/, house],
    [/平衡车|自行车/, bike],
    [/露营|折叠桌/, camping],
    [/绘本|书籍|图书/, books],
    [/工具|电钻/, tools],
  ],
  talent: [
    [/家电|电器|电工/, electric],
    [/清洁|家政|保洁|收纳/, clean],
    [/绿植|园艺|花草/, garden],
    [/健身|太极/, sport],
    [/志愿|陪伴/, volunteer],
  ],
};
export function sampleCover(type: CoverType, text: string): string {
  return examples[type].find(([pattern]) => pattern.test(text))?.[1] ?? defaults[type];
}

export function CardCover({ type, text, photos }: { type: CoverType; text: string; photos?: string[] }) {
  const [failed, setFailed] = useState<string[]>([]);
  const real = photos?.find((url) => url && !failed.includes(url));
  const sample = sampleCover(type, text);
  return (
    <>
      <img
        src={real || sample}
        alt=""
        loading="lazy"
        onError={real ? () => setFailed((old) => [...old, real]) : undefined}
      />
      {!real && <span className="cover-sample">示意图</span>}
    </>
  );
}
