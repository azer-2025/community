import type { HealthArchive } from './api';

// 完全虚构的固定样例：不取本机用户字段，不写入档案，不存储到浏览器。
export const SAMPLE_ARCHIVE = {
  birth_date: '1958-05-12',
  sex: 'female',
  sex_name: '女',
  height_cm: 162,
  weight_kg: 61.2,
  bmi: 23.3,
  blood_type: 'O',
  blood_type_name: 'O',
  allergies: '青霉素（示例）',
  conditions: '高血压病史（示例）',
  medications: '长期用药资料已登记（示例）',
  emergency_contact: '家属（示例，不含联系电话）',
  note: '晨间测量历史及复诊记录仅用于展示档案版式。',
  updated_at: '2026-12-15T08:00:00+08:00',
} satisfies HealthArchive;
