export const VISIT_SUMMARY_FIELDS = {
  chief: '主诉',
  duration: '持续时间',
  accompany: '伴随症状',
  history: '既往病史',
  medication: '在用的药',
};

export function checkedVisitSummary(
  draft: Record<string, string> | null,
  forSelf: boolean,
  confirmed: boolean,
): Record<string, string> | null {
  if (!draft || !forSelf || !confirmed) return null;
  const fields = Object.keys(VISIT_SUMMARY_FIELDS).flatMap((key) => {
    const raw = draft[key];
    const text = typeof raw === 'string' ? raw.trim().slice(0, 100) : '';
    return text && text !== '未提到' ? [[key, text]] : [];
  });
  return fields.length ? Object.fromEntries(fields) : null;
}
