import type { Report } from './api';

export type BodyZone = 'head' | 'neck' | 'chest' | 'abdomen' | 'spine' | 'limbs';
export type ZoneState = 'normal' | 'warn' | 'idle';

export interface BodyMapResult {
  bannerEn: string;
  bannerZh: string;
  zones: Record<BodyZone, ZoneState>;
  zoneColors: Record<BodyZone, string>;
  legend: { zone: BodyZone; label: string; tone: 'warn' | 'normal'; color: string }[];
}

export function analyzeBodyZones(report: Report): BodyMapResult {
  const fullText = [report.title, report.summary, ...report.items.map((i) => `${i.name} ${i.value} ${i.plain}`)].join(
    ' ',
  );
  const badText = report.items
    .filter((i) => i.flag !== 'normal')
    .map((i) => `${i.name} ${i.value}`)
    .join(' ');

  const zones: Record<BodyZone, ZoneState> = {
    head: 'idle',
    neck: 'idle',
    chest: 'idle',
    abdomen: 'idle',
    spine: 'idle',
    limbs: 'idle',
  };

  const mark = (z: BodyZone, hasCheck: boolean, hasBad: boolean) => {
    if (hasBad) zones[z] = 'warn';
    else if (hasCheck && zones[z] === 'idle') zones[z] = 'normal';
  };

  const hasNeck = /甲状腺|颈部|淋巴结|咽|鼻|耳鼻喉|嗜酸/.test(fullText);
  const badNeck = /甲状腺|颈部|淋巴结|嗜酸/.test(badText);
  mark('neck', hasNeck, badNeck);

  const hasSpine = /颈椎|腰椎|脊柱|椎间盘|肩颈/.test(fullText);
  const badSpine = /颈椎|腰椎|脊柱|椎间盘/.test(badText);
  mark('spine', hasSpine, badSpine);

  const hasChest = /心|血压|血脂|胆固醇|甘油三酯|胸|肺|心电/.test(fullText);
  const badChest = /心|血压|血脂|胆固醇|低密度|甘油三酯|胸|肺/.test(badText);
  mark('chest', hasChest, badChest);

  const hasAbd = /肝|转氨酶|肾|肌酐|血糖|糖化|尿|胃|胆|脾|代谢/.test(fullText);
  const badAbd = /肝|转氨酶|肾|肌酐|血糖|糖化|尿酸/.test(badText);
  mark('abdomen', hasAbd, badAbd);

  const hasLimbs = /维生素D|钙|骨|血常规|白细胞|红细胞|血红蛋白|血小板|BMI|体重/.test(fullText);
  const badLimbs = /维生素D|钙|骨|白细胞|血红蛋白|血小板/.test(badText);
  mark('limbs', hasLimbs, badLimbs);

  const hasHead = /脑|头|眼|视力|偏头痛|耳/.test(fullText);
  const badHead = /脑|头|眼|偏头痛/.test(badText);
  mark('head', hasHead, badHead);

  // If nothing matched (e.g. generic report), highlight chest + abdomen as general checkup
  if (Object.values(zones).every((v) => v === 'idle')) {
    zones.chest = report.abnormal > 0 ? 'warn' : 'normal';
    zones.abdomen = 'normal';
  }

  let bannerEn = 'MEDICAL SUMMARY';
  let bannerZh = '综合解读';
  if (badSpine || /颈椎|腰椎/.test(report.title)) {
    bannerEn = 'CERVICAL / SPINE';
    bannerZh = '脊柱与颈椎影像';
  } else if (badNeck && /甲状腺/.test(report.title)) {
    bannerEn = 'THYROID / NECK';
    bannerZh = '甲状腺与颈部超声';
  } else if (/血脂|肝功/.test(report.title)) {
    bannerEn = 'CARDIO / HEPATIC';
    bannerZh = '血脂与肝功能';
  } else if (/血糖|糖化/.test(report.title)) {
    bannerEn = 'METABOLIC / GLUCOSE';
    bannerZh = '血糖与代谢评估';
  } else if (/血常规/.test(report.title)) {
    bannerEn = 'HEMATOLOGY / IMMUNE';
    bannerZh = '血常规与免疫';
  } else if (report.kind === 'checkup' || /体检/.test(report.title)) {
    bannerEn = 'FULL BODY CHECKUP';
    bannerZh = '年度全面健康体检';
  }

  const zoneNames: Record<BodyZone, string> = {
    head: '头面五官',
    neck: '颈部 / 甲状腺',
    chest: '心肺 / 血管',
    abdomen: '肝肾 / 代谢',
    spine: '颈椎 / 脊柱',
    limbs: '循环 / 骨骼',
  };

  const zonePalette: Record<BodyZone, { warn: string; normal: string }> = {
    neck: { warn: '#E89B15', normal: '#22C55E' },
    spine: { warn: '#F59E0B', normal: '#16A34A' },
    chest: { warn: '#EF4444', normal: '#1FA84E' },
    abdomen: { warn: '#D97706', normal: '#0EA5A4' },
    limbs: { warn: '#F97316', normal: '#34D399' },
    head: { warn: '#EC4899', normal: '#14B8A6' },
  };

  const zoneColors = {} as Record<BodyZone, string>;
  for (const z of ['head', 'neck', 'chest', 'abdomen', 'spine', 'limbs'] as BodyZone[]) {
    const st = zones[z];
    zoneColors[z] =
      st === 'warn' ? zonePalette[z].warn : st === 'normal' ? zonePalette[z].normal : 'url(#rp-anat-grid)';
  }

  const legend: { zone: BodyZone; label: string; tone: 'warn' | 'normal'; color: string }[] = [];
  for (const z of ['neck', 'spine', 'chest', 'abdomen', 'limbs', 'head'] as BodyZone[]) {
    if (zones[z] === 'warn') {
      legend.push({ zone: z, label: `${zoneNames[z]} · 需关注`, tone: 'warn', color: zonePalette[z].warn });
    } else if (zones[z] === 'normal') {
      legend.push({ zone: z, label: `${zoneNames[z]} · 正常`, tone: 'normal', color: zonePalette[z].normal });
    }
  }

  return { bannerEn, bannerZh, zones, zoneColors, legend: legend.slice(0, 4) };
}

function zoneOpacity(state: ZoneState, activeZone: BodyZone | null, z: BodyZone): number {
  if (activeZone && activeZone !== z) return state === 'idle' ? 0.55 : 0.28;
  if (state === 'warn') return 0.96;
  if (state === 'normal') return 0.92;
  return 1;
}

/**
 * 1:1 高精度医学解剖正/背面人体图谱（含三角肌、胸大肌、腹肌、斜方肌菱形、背阔肌、股四头肌、腘绳肌、腓肠肌、五指手掌与双足），
 * 叠加细密解剖网纹与柔和墨线轮廓，身体各部位颜色与下方图例胶囊 1:1 精准对应，并支持点击图例聚焦部位。
 */
export function MedicalBodyMap({
  zones,
  zoneColors,
  activeZone = null,
}: {
  zones: Record<BodyZone, ZoneState>;
  zoneColors: Record<BodyZone, string>;
  activeZone?: BodyZone | null;
}) {
  const headFill = zoneColors.head;
  const neckFill = zoneColors.neck;
  const chestFill = zoneColors.chest;
  const abdFill = zoneColors.abdomen;
  const spineZone: BodyZone = zones.spine !== 'idle' ? 'spine' : 'neck';
  const spineFill = zoneColors[spineZone];
  const limbsFill = zoneColors.limbs;

  const ink = '#7d7a72';
  const subInk = '#9a968d';

  return (
    <div className="rp-bodymap" aria-hidden="true">
      <svg viewBox="0 0 360 348" className="rp-body-atlas-svg">
        <defs>
          {/* 细密解剖纸张网纹（1:1 复刻图 2 肌群微格纹理） */}
          <pattern id="rp-anat-grid" width="3.5" height="3.5" patternUnits="userSpaceOnUse">
            <rect width="3.5" height="3.5" fill="#e5e3dc" />
            <path d="M3.5 0H0V3.5" fill="none" stroke="#d0cdc4" strokeWidth="0.45" />
          </pattern>
        </defs>

        {/* ==================== 左侧：正面解剖图 (center x = 92) ==================== */}
        <g transform="translate(92, 8)">
          {[1, -1].map((sx) => (
            <g
              key={`f-${sx}`}
              transform={`scale(${sx}, 1)`}
              stroke={ink}
              strokeWidth="0.82"
              strokeLinejoin="round"
              strokeLinecap="round"
            >
              {/* 耳朵 */}
              <path d="M-13.5,24 C-16.2,24 -16.8,31 -14.2,33.5 L-12.5,33" fill="url(#rp-anat-grid)" />
              {/* 颈侧与斜方肌上缘 */}
              <path
                d="M0,45 L-10.5,43 C-12,50 -16,54 -25,57 L-20,62 L0,59 Z"
                fill={neckFill}
                opacity={zoneOpacity(zones.neck, activeZone, 'neck')}
                className={zones.neck === 'warn' ? 'is-pulse' : undefined}
              />
              {/* 三角肌（肩部） */}
              <path
                d="M-25,57 C-35,59 -42,67 -44,79 C-41,85 -35,88 -30,86 C-28,76 -26,67 -20,62 Z"
                fill="url(#rp-anat-grid)"
              />
              {/* 肱二头肌 / 上臂 */}
              <path
                d="M-44,79 C-47,91 -50,104 -53,115 C-47,118 -40,117 -37,113 C-34,102 -31,94 -30,86 C-35,88 -41,85 -44,79 Z"
                fill="url(#rp-anat-grid)"
              />
              {/* 前臂 */}
              <path
                d="M-53,115 C-59,129 -64,142 -68,154 L-59,158 C-53,146 -46,133 -37,113 C-40,117 -47,118 -53,115 Z"
                fill="url(#rp-anat-grid)"
              />
              {/* 五指手掌（自然外展） */}
              <path
                d="M-68,154 L-75,162 C-77,164 -75.5,166 -73.5,164.5 L-69,161 L-76,174 C-77,176 -75,177.5 -73.5,175.5 L-68,167 L-73.5,180 C-74.2,182 -72,183.2 -70.6,181 L-65.5,170 L-69.5,181.5 C-70,183.5 -67.8,184.2 -66.6,182 L-62.5,170.5 L-64.2,178.5 C-64.6,180.5 -62.4,181 -61.4,179 L-58.5,165 C-57.8,162 -58,159.5 -59,158 Z"
                fill="url(#rp-anat-grid)"
              />

              {/* 胸大肌（心肺/血管） */}
              <path
                d="M-1,59 C-10,59 -20,61 -27,65 C-31,72 -30,84 -24,90 C-16,93 -6,92 -1,88 Z"
                fill={chestFill}
                opacity={zoneOpacity(zones.chest, activeZone, 'chest')}
                className={zones.chest === 'warn' ? 'is-pulse' : undefined}
              />
              {/* 腹外斜肌 & 前锯肌（肝肾/代谢） */}
              <path
                d="M-24,90 C-27,99 -27,112 -24,124 C-22,130 -23,137 -25,143 L-14,143 C-13,128 -13,108 -14,91 Z"
                fill={abdFill}
                opacity={zoneOpacity(zones.abdomen, activeZone, 'abdomen')}
                className={zones.abdomen === 'warn' ? 'is-pulse' : undefined}
              />
              {/* 腹直肌 4 格分段 */}
              <path
                d="M-1,89 L-14,91 L-14,104 L-1,104 Z"
                fill={abdFill}
                opacity={zoneOpacity(zones.abdomen, activeZone, 'abdomen')}
              />
              <path
                d="M-1,105 L-14,105 L-13.5,118 L-1,118 Z"
                fill={abdFill}
                opacity={zoneOpacity(zones.abdomen, activeZone, 'abdomen')}
              />
              <path
                d="M-1,119 L-13.5,119 L-13,132 L-1,132 Z"
                fill={abdFill}
                opacity={zoneOpacity(zones.abdomen, activeZone, 'abdomen')}
              />
              <path
                d="M-1,133 L-13,133 L-11,148 L-1,152 Z"
                fill={abdFill}
                opacity={zoneOpacity(zones.abdomen, activeZone, 'abdomen')}
              />
              {/* 骨盆 / 腹股沟 */}
              <path d="M-25,143 C-21,154 -11,164 -1,168 L-1,152 L-11,148 Z" fill="url(#rp-anat-grid)" />

              {/* 大腿股四头肌（循环/骨骼） */}
              <path
                d="M-25,143 C-32,158 -33,182 -29,206 C-26,216 -23,222 -20,224 L-15,220 C-16,204 -18,176 -15,158 Z"
                fill={limbsFill}
                opacity={zoneOpacity(zones.limbs, activeZone, 'limbs')}
                className={zones.limbs === 'warn' ? 'is-pulse' : undefined}
              />
              <path
                d="M-15,158 C-18,176 -16,204 -15,220 L-7,220 C-5,204 -4,180 -6,164 Z"
                fill={limbsFill}
                opacity={zoneOpacity(zones.limbs, activeZone, 'limbs')}
                className={zones.limbs === 'warn' ? 'is-pulse' : undefined}
              />
              <path d="M-6,164 C-4,180 -5,204 -7,220 L-4,218 C-2,200 -2,182 -3,168 Z" fill="url(#rp-anat-grid)" />
              {/* 膝盖骨 */}
              <path
                d="M-20,221 C-18,217 -10,217 -8,221 C-7,227 -9,233 -14,234 C-19,233 -21,227 -20,221 Z"
                fill="url(#rp-anat-grid)"
              />
              {/* 小腿（胫骨前肌 + 腓肠肌外侧） */}
              <path
                d="M-20,231 C-26,246 -27,264 -23,280 L-19,296 L-12,296 L-14,264 L-14,234 Z"
                fill={limbsFill}
                opacity={zoneOpacity(zones.limbs, activeZone, 'limbs')}
                className={zones.limbs === 'warn' ? 'is-pulse' : undefined}
              />
              <path d="M-14,234 L-14,264 L-12,296 L-8,295 C-6,277 -5,256 -7,237 Z" fill="url(#rp-anat-grid)" />
              {/* 脚踝与脚掌 */}
              <path
                d="M-19,296 C-22,302 -25,307 -25,311 C-24,315 -14,316 -9,313 C-6,310 -6,304 -8,295 Z"
                fill="url(#rp-anat-grid)"
              />

              {/* 内部解剖线条 */}
              <g stroke={subInk} strokeWidth="0.55" fill="none">
                <path d="M-3,57 C-11,55 -20,56 -26,58" />
                <path d="M-39,84 C-41,94 -43,104 -45,112" />
                <path d="M-49,122 C-54,132 -59,144 -63,154" />
                <path d="M-23,164 C-25,182 -24,200 -21,214" />
                <path d="M-19,246 C-21,260 -20,274 -18,288" />
              </g>
            </g>
          ))}
          {/* 头部 */}
          <path
            d="M0,4 C10,4 14.5,12 14,23 C13.5,33 9,44 0,45.5 C-9,44 -13.5,33 -14,23 C-14.5,12 -10,4 0,4 Z"
            fill={headFill}
            opacity={zoneOpacity(zones.head, activeZone, 'head')}
            stroke={ink}
            strokeWidth="0.85"
          />
          <text x="0" y="334" textAnchor="middle" fontSize="9" fill="#8b877c" letterSpacing="1.6" fontWeight="700">
            FRONT
          </text>
        </g>

        {/* ==================== 右侧：背面解剖图 (center x = 266) ==================== */}
        <g transform="translate(266, 8)">
          {[1, -1].map((sx) => (
            <g
              key={`b-${sx}`}
              transform={`scale(${sx}, 1)`}
              stroke={ink}
              strokeWidth="0.82"
              strokeLinejoin="round"
              strokeLinecap="round"
            >
              {/* 耳朵 */}
              <path d="M-13.5,24 C-16.2,24 -16.8,31 -14.2,33.5 L-12.5,33" fill="url(#rp-anat-grid)" />
              {/* 斜方肌（颈椎/颈部） */}
              <path
                d="M0,34 L-9.5,34 C-11,44 -15,51 -28,56 L-24,62 L-16,66 L-12,86 L0,104 Z"
                fill={spineFill}
                opacity={zoneOpacity(zones[spineZone], activeZone, spineZone)}
                className={zones[spineZone] === 'warn' ? 'is-pulse' : undefined}
              />
              {/* 后三角肌 */}
              <path
                d="M-28,56 C-37,59 -43,67 -45,79 C-41,85 -35,88 -30,86 C-28,76 -26,66 -24,62 Z"
                fill="url(#rp-anat-grid)"
              />
              {/* 肱三头肌 */}
              <path
                d="M-45,79 C-48,91 -51,104 -54,115 C-47,118 -40,117 -37,113 C-34,102 -31,94 -30,86 C-35,88 -41,85 -45,79 Z"
                fill="url(#rp-anat-grid)"
              />
              {/* 前臂后侧 */}
              <path
                d="M-54,115 C-60,129 -65,142 -69,154 L-60,158 C-54,146 -46,133 -37,113 C-40,117 -47,118 -54,115 Z"
                fill="url(#rp-anat-grid)"
              />
              {/* 五指手背 */}
              <path
                d="M-69,154 L-76,162 C-78,164 -76.5,166 -74.5,164.5 L-70,161 L-77,174 C-78,176 -76,177.5 -74.5,175.5 L-69,167 L-74.5,180 C-75.2,182 -73,183.2 -71.6,181 L-66.5,170 L-70.5,181.5 C-71,183.5 -68.8,184.2 -67.6,182 L-63.5,170.5 L-65.2,178.5 C-65.6,180.5 -63.4,181 -62.4,179 L-59.5,165 C-58.8,162 -59,159.5 -60,158 Z"
                fill="url(#rp-anat-grid)"
              />

              {/* 冈下肌 / 小圆肌 */}
              <path d="M-24,62 L-30,86 L-12,86 L-16,66 Z" fill="url(#rp-anat-grid)" />
              {/* 背阔肌（肝肾/代谢对应色） */}
              <path
                d="M-30,86 C-30,100 -26,118 -21,132 L-11,126 L-1,106 L-12,86 Z"
                fill={abdFill}
                opacity={zoneOpacity(zones.abdomen, activeZone, 'abdomen')}
                className={zones.abdomen === 'warn' ? 'is-pulse' : undefined}
              />
              {/* 竖脊肌 / 下背腰部 */}
              <path d="M-1,106 L-11,126 L-21,132 L-23,144 L-1,148 Z" fill="url(#rp-anat-grid)" />
              {/* 臀大肌 */}
              <path d="M-23,144 C-29,154 -30,168 -26,179 C-18,184 -7,182 -1,174 L-1,148 Z" fill="url(#rp-anat-grid)" />

              {/* 腘绳肌（循环/骨骼对应色） */}
              <path
                d="M-26,179 C-29,195 -27,212 -22,226 L-15,229 L-6,225 C-4,209 -4,191 -5,178 C-11,182 -20,183 -26,179 Z"
                fill={limbsFill}
                opacity={zoneOpacity(zones.limbs, activeZone, 'limbs')}
                className={zones.limbs === 'warn' ? 'is-pulse' : undefined}
              />
              {/* 腓肠肌（双头小腿肚） */}
              <path
                d="M-22,226 C-28,242 -28,262 -22,276 C-18,278 -15,274 -14,268 C-13,274 -10,278 -7,275 C-4,261 -5,241 -7,225 L-15,229 Z"
                fill={limbsFill}
                opacity={zoneOpacity(zones.limbs, activeZone, 'limbs')}
                className={zones.limbs === 'warn' ? 'is-pulse' : undefined}
              />
              {/* 跟腱与脚后跟 */}
              <path
                d="M-22,276 L-19,298 C-22,304 -25,309 -24,312 C-22,315 -12,316 -8,313 C-6,309 -6,302 -8,296 L-7,275 C-10,278 -13,274 -14,268 C-15,274 -18,278 -22,276 Z"
                fill="url(#rp-anat-grid)"
              />

              <g stroke={subInk} strokeWidth="0.55" fill="none">
                <path d="M-14,228 L-14,268" />
                <path d="M-15,184 L-15,224" />
                <path d="M-40,86 C-42,96 -44,105 -46,112" />
              </g>
            </g>
          ))}
          {/* 后脑勺轮廓 */}
          <path
            d="M0,4 C10.5,4 14.5,12.5 14,24 C13.5,31 11.5,35.5 9.5,36 L-9.5,36 C-11.5,35.5 -13.5,31 -14,24 C-14.5,12.5 -10.5,4 0,4 Z"
            fill={headFill}
            opacity={zoneOpacity(zones.head, activeZone, 'head')}
            stroke={ink}
            strokeWidth="0.85"
          />
          <text x="0" y="334" textAnchor="middle" fontSize="9" fill="#8b877c" letterSpacing="1.6" fontWeight="700">
            BACK
          </text>
        </g>
      </svg>
    </div>
  );
}

/** 1:1 复刻图 1 右手绘蓝笔动态画圈效果 */
export function HandDrawnCircle({ tone = 'blue' }: { tone?: 'blue' | 'red' }) {
  return (
    <svg className={`rp-ink-circle is-${tone}`} viewBox="0 0 120 44" preserveAspectRatio="none" aria-hidden="true">
      <path
        d="M14,22 C11,8 42,3 72,5 C103,7 116,15 113,25 C110,36 78,41 44,39 C15,38 5,30 12,18 C16,12 28,9 38,8"
        fill="none"
        strokeWidth="2.1"
        strokeLinecap="round"
      />
    </svg>
  );
}

/** 导出暖纸质感医疗报告单高清 PNG */
export async function exportReportPaperPng(report: Report, bannerEn: string, bannerZh: string) {
  const W = 1080;
  const rows = report.items.slice(0, 12);
  const H = 1280 + rows.length * 64 + (report.rechecks.length ? 180 : 0);
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  // 暖宣纸背景
  ctx.fillStyle = '#f3f1eb';
  ctx.fillRect(0, 0, W, H);

  // 顶部品牌与日期
  ctx.fillStyle = '#1c1c1e';
  ctx.font = '800 44px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif';
  ctx.fillText('汉阳澍 · MEDICAL', 64, 108);

  ctx.fillStyle = '#52525b';
  ctx.font = '600 24px ui-monospace, SFMono-Regular, Menlo, monospace';
  ctx.textAlign = 'right';
  ctx.fillText(`${report.report_date || '近期'}  ·  ${report.kind_name}`, W - 64, 96);
  if (report.hospital) {
    ctx.font = '500 22px -apple-system, "PingFang SC", sans-serif';
    ctx.fillText(report.hospital, W - 64, 130);
  }
  ctx.textAlign = 'left';

  // 深炭黑横幅
  ctx.fillStyle = '#232326';
  ctx.fillRect(64, 160, W - 128, 52);
  ctx.fillStyle = '#f5f4ef';
  ctx.font = '700 22px ui-monospace, SFMono-Regular, Menlo, monospace';
  ctx.fillText(`${bannerEn}  /  ${bannerZh}`, 86, 194);

  // 报告大标题
  ctx.fillStyle = '#18181b';
  ctx.font = '700 40px -apple-system, "PingFang SC", sans-serif';
  ctx.fillText(report.title, 64, 280);

  // 统计摘要行
  ctx.font = '600 24px -apple-system, "PingFang SC", sans-serif';
  ctx.fillStyle = '#3f3f46';
  ctx.fillText(`共 ${report.items.length} 项指标`, 64, 336);
  if (report.abnormal > 0) {
    ctx.fillStyle = '#fef08a';
    ctx.fillRect(240, 306, 148, 40);
    ctx.fillStyle = '#b91c1c';
    ctx.fillText(`${report.abnormal} 项异常`, 256, 336);
  }
  ctx.fillStyle = '#3f3f46';
  ctx.fillText(`${report.rechecks.length} 项需复查`, 420, 336);

  // 指标明细
  let y = 410;
  ctx.strokeStyle = 'rgba(24,24,27,0.12)';
  ctx.lineWidth = 1.5;
  for (const item of rows) {
    ctx.fillStyle = '#18181b';
    ctx.font = '600 26px -apple-system, "PingFang SC", sans-serif';
    ctx.fillText(item.name, 64, y);

    const valStr = `${item.flag !== 'normal' ? '* ' : ''}${item.value}${item.unit ? ` ${item.unit}` : ''}`;
    ctx.textAlign = 'right';
    ctx.font = '600 26px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.fillStyle = item.flag !== 'normal' ? '#1d4ed8' : '#27272a';
    ctx.fillText(valStr, W - 64, y);
    if (item.flag !== 'normal') {
      const tw = ctx.measureText(valStr).width;
      ctx.strokeStyle = '#1d4ed8';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.ellipse(W - 64 - tw / 2, y - 8, tw / 2 + 22, 24, -0.04, 0, Math.PI * 2);
      ctx.stroke();
      ctx.strokeStyle = 'rgba(24,24,27,0.12)';
      ctx.lineWidth = 1.5;
    }
    ctx.textAlign = 'left';

    ctx.beginPath();
    ctx.moveTo(64, y + 20);
    ctx.lineTo(W - 64, y + 20);
    ctx.stroke();
    y += 64;
  }

  // *STATS / AI 总结横条
  y += 24;
  ctx.fillStyle = '#232326';
  ctx.fillRect(64, y, W - 128, 46);
  ctx.fillStyle = '#f5f4ef';
  ctx.font = '700 21px ui-monospace, SFMono-Regular, Menlo, monospace';
  ctx.fillText('*AI DOCTOR NOTE  ·  医生解读寄语', 86, y + 30);
  y += 88;

  // 手写总结换行
  ctx.fillStyle = '#27272a';
  ctx.font = 'italic 26px Georgia, "Songti SC", serif';
  const chars = Array.from(report.summary || '');
  let line = '';
  for (const ch of chars) {
    if (ctx.measureText(line + ch).width > W - 140) {
      ctx.fillText(line, 64, y);
      y += 42;
      line = ch;
    } else {
      line += ch;
    }
  }
  if (line) ctx.fillText(line, 64, y);

  const link = document.createElement('a');
  link.download = `${report.title || '报告解读'}.png`;
  link.href = canvas.toDataURL('image/png');
  link.click();
}
