import type { Report } from './api';

export type BodyZone = 'head' | 'neck' | 'chest' | 'abdomen' | 'spine' | 'limbs';
export type ZoneState = 'normal' | 'warn' | 'idle';

export interface BodyMapResult {
  bannerEn: string;
  bannerZh: string;
  zones: Record<BodyZone, ZoneState>;
  legend: { label: string; tone: 'warn' | 'normal' }[];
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

  const legend: { label: string; tone: 'warn' | 'normal' }[] = [];
  for (const z of ['neck', 'spine', 'chest', 'abdomen', 'limbs', 'head'] as BodyZone[]) {
    if (zones[z] === 'warn') legend.push({ label: `${zoneNames[z]} · 需关注`, tone: 'warn' });
    else if (zones[z] === 'normal') legend.push({ label: `${zoneNames[z]} · 正常`, tone: 'normal' });
  }

  return { bannerEn, bannerZh, zones, legend: legend.slice(0, 4) };
}

function zoneFill(state: ZoneState): string {
  if (state === 'warn') return '#eab308';
  if (state === 'normal') return '#22a055';
  return '#dad7cf';
}

function zoneOpacity(state: ZoneState): number {
  if (state === 'warn') return 0.92;
  if (state === 'normal') return 0.84;
  return 0.55;
}

/** 正面 + 背面极简医学人体部位示意图（1:1 复刻纸质病历图谱风） */
export function MedicalBodyMap({ zones }: { zones: Record<BodyZone, ZoneState> }) {
  return (
    <div className="rp-bodymap" aria-hidden="true">
      {/* 正面 Front */}
      <svg viewBox="0 0 120 198" className="rp-body-svg">
        {/* 基础轮廓 */}
        <g fill="#e4e1d9" stroke="#b9b5aa" strokeWidth="1.2" strokeLinejoin="round">
          <ellipse cx="60" cy="21" rx="12.5" ry="15" />
          <path d="M53 35 L67 35 L69 44 L51 44 Z" />
          <path d="M34 49 Q60 40 86 49 L97 86 L90 90 L81 60 L78 106 L42 106 L39 60 L30 90 L23 86 Z" />
          <path d="M42 106 L58 106 L56 188 L46 188 Z" />
          <path d="M62 106 L78 106 L74 188 L64 188 Z" />
        </g>
        {/* 头面 */}
        <ellipse cx="60" cy="21" rx="11" ry="13.5" fill={zoneFill(zones.head)} opacity={zoneOpacity(zones.head)} />
        {/* 颈部 / 甲状腺 */}
        <path
          d="M52.5 36 Q60 39 67.5 36 L68.5 45 Q60 48 51.5 45 Z"
          fill={zoneFill(zones.neck)}
          opacity={zoneOpacity(zones.neck)}
          className={zones.neck === 'warn' ? 'is-pulse' : undefined}
        />
        {/* 胸腔 / 心肺血管 */}
        <path
          d="M42 50 Q60 45 78 50 L76 74 Q60 77 44 74 Z"
          fill={zoneFill(zones.chest)}
          opacity={zoneOpacity(zones.chest)}
          className={zones.chest === 'warn' ? 'is-pulse' : undefined}
        />
        {/* 腹部 / 肝肾代谢 */}
        <path
          d="M44 76 Q60 79 76 76 L75 103 Q60 106 45 103 Z"
          fill={zoneFill(zones.abdomen)}
          opacity={zoneOpacity(zones.abdomen)}
          className={zones.abdomen === 'warn' ? 'is-pulse' : undefined}
        />
        {/* 下肢循环 / 骨骼维生素D */}
        <path
          d="M44 112 L57 112 L55 162 L46 162 Z M63 112 L76 112 L74 162 L65 162 Z"
          fill={zoneFill(zones.limbs)}
          opacity={zoneOpacity(zones.limbs)}
          className={zones.limbs === 'warn' ? 'is-pulse' : undefined}
        />
        {/* 细解剖参考线 */}
        <g stroke="#9f9b90" strokeWidth="0.7" fill="none" opacity="0.6">
          <line x1="60" y1="45" x2="60" y2="104" strokeDasharray="2 2" />
          <path d="M46 62 Q60 66 74 62" />
        </g>
        <text x="60" y="196" textAnchor="middle" fontSize="8" fill="#8b877c" letterSpacing="1.4" fontWeight="600">
          FRONT
        </text>
      </svg>

      {/* 背面 Back */}
      <svg viewBox="0 0 120 198" className="rp-body-svg">
        <g fill="#e4e1d9" stroke="#b9b5aa" strokeWidth="1.2" strokeLinejoin="round">
          <ellipse cx="60" cy="21" rx="12.5" ry="15" />
          <path d="M53 35 L67 35 L69 44 L51 44 Z" />
          <path d="M34 49 Q60 40 86 49 L97 86 L90 90 L81 60 L78 106 L42 106 L39 60 L30 90 L23 86 Z" />
          <path d="M42 106 L58 106 L56 188 L46 188 Z" />
          <path d="M62 106 L78 106 L74 188 L64 188 Z" />
        </g>
        {/* 颈椎 + 脊柱肩背（图 1 右经典倒三角高亮） */}
        <path
          d="M54 35 L66 35 L77 52 L60 72 L43 52 Z"
          fill={zoneFill(zones.spine !== 'idle' ? zones.spine : zones.neck)}
          opacity={zoneOpacity(zones.spine !== 'idle' ? zones.spine : zones.neck)}
          className={zones.spine === 'warn' || zones.neck === 'warn' ? 'is-pulse' : undefined}
        />
        {/* 脊柱中轴 */}
        <rect
          x="57.5"
          y="36"
          width="5"
          height="64"
          rx="2.5"
          fill={zoneFill(zones.spine)}
          opacity={zones.spine === 'idle' ? 0.45 : 0.92}
        />
        {/* 肾区 / 后腰 */}
        <path
          d="M45 78 Q52 75 56 80 L56 97 Q50 100 45 96 Z M75 78 Q68 75 64 80 L64 97 Q70 100 75 96 Z"
          fill={zoneFill(zones.abdomen)}
          opacity={zoneOpacity(zones.abdomen)}
        />
        {/* 后侧下肢 */}
        <path
          d="M44 114 L57 114 L55 162 L46 162 Z M63 114 L76 114 L74 162 L65 162 Z"
          fill={zoneFill(zones.limbs)}
          opacity={zoneOpacity(zones.limbs)}
        />
        <g stroke="#9f9b90" strokeWidth="0.7" fill="none" opacity="0.6">
          <line x1="60" y1="36" x2="60" y2="102" strokeDasharray="2 2" />
        </g>
        <text x="60" y="196" textAnchor="middle" fontSize="8" fill="#8b877c" letterSpacing="1.4" fontWeight="600">
          BACK
        </text>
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
