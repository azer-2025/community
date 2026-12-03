import { Lock, ScanText, Sparkles } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import { Button, PhotoPicker, usePhotoPicker, useToast } from '../../components';
import { extractCapsuleOcrDraft, type OcrDraftResult, type VaultCapsulePayload } from './api';

export interface AdoptedDraftFields {
  blood_type?: string;
  allergies?: string[];
  conditions?: string[];
  implants?: string[];
  emergency_med_location?: string;
}

/**
 * FE-22：「拍病历/出院单本地智能识图填卡」底部交互抽屉。
 * 复用公共 PhotoPicker；识别结果只进内存「待确认草稿对照卡」，支持逐项勾选、手改纠错或一键放弃，绝不自动落正式表。
 */
export function OcrDraftSheet({
  memberId,
  current,
  onClose,
  onAdopt,
}: {
  memberId: number;
  current: VaultCapsulePayload;
  onClose: () => void;
  onAdopt: (fields: AdoptedDraftFields) => void;
}) {
  const titleId = useId();
  const toast = useToast();
  const picker = usePhotoPicker(2, { upload: false });
  const request = useRef<AbortController | null>(null);
  const [extracting, setExtracting] = useState(false);
  const [error, setError] = useState('');
  const [draft, setDraft] = useState<OcrDraftResult | null>(null);

  const [bloodType, setBloodType] = useState('');
  const [allergiesText, setAllergiesText] = useState('');
  const [conditionsText, setConditionsText] = useState('');
  const [implantsText, setImplantsText] = useState('');
  const [medLocText, setMedLocText] = useState('');

  const [checked, setChecked] = useState({
    blood_type: false,
    allergies: false,
    conditions: false,
    implants: false,
    emergency_med_location: false,
  });

  useEffect(
    () => () => {
      const pending = request.current;
      request.current = null;
      pending?.abort();
    },
    [],
  );

  const startRecognize = async () => {
    if (request.current || picker.shots.length === 0 || picker.busy) return;
    const controller = new AbortController();
    request.current = controller;
    const timeout = window.setTimeout(() => controller.abort(), 60_000);
    setExtracting(true);
    setError('');
    try {
      const blobs = picker.shots.flatMap((s) => (s.blob ? [s.blob] : []));
      const res = await extractCapsuleOcrDraft(blobs, memberId, controller.signal);
      if (controller.signal.aborted) return;
      picker.clear();
      setDraft(res);
      setBloodType(res.blood_type);
      setAllergiesText(res.allergies.join('、'));
      setConditionsText(res.conditions.join('、'));
      setImplantsText(res.implants.join('、'));
      setMedLocText(res.emergency_med_location);
    } catch (err) {
      if (request.current === controller) {
        setError(
          controller.signal.aborted
            ? '本地识图超时，请重试或手动填写'
            : err instanceof Error
              ? err.message
              : '本地算力识图暂未完成，请重试或手动填写',
        );
      }
    } finally {
      window.clearTimeout(timeout);
      if (request.current === controller) {
        request.current = null;
        setExtracting(false);
      }
    }
  };

  const splitText = (v: string) =>
    v
      .split(/[，,、；;\n]+/)
      .map((s) => s.trim())
      .filter(Boolean);

  const confirmAdopt = () => {
    const out: AdoptedDraftFields = {};
    if (checked.blood_type && bloodType.trim()) out.blood_type = bloodType.trim();
    if (checked.allergies) out.allergies = splitText(allergiesText);
    if (checked.conditions) out.conditions = splitText(conditionsText);
    if (checked.implants) out.implants = splitText(implantsText);
    if (checked.emergency_med_location && medLocText.trim()) {
      out.emergency_med_location = medLocText.trim();
    }
    if (!Object.keys(out).length) return;
    onAdopt(out);
    toast('已将勾选草稿填入表单，核对无误后请点击「加密保存急救卡」');
    onClose();
  };

  return (
    <div className="vault-sheet-mask on">
      <button
        type="button"
        className="vault-sheet-backdrop"
        tabIndex={-1}
        aria-label="关闭识图抽屉"
        onClick={onClose}
      />
      <div className="vault-sheet" role="dialog" aria-modal="true" aria-labelledby={titleId}>
        <div className="vault-head-row">
          <div className="vault-title-icon">
            <ScanText size={22} aria-hidden="true" />
            <h3 id={titleId}>拍病历 / 出院单智能填卡</h3>
          </div>
        </div>

        <div className="vault-local-banner">
          <Sparkles size={18} aria-hidden="true" />
          <div>
            <strong>社区本地算力识别 · 照片与文字绝不出院墙</strong>
            <p>选图后先在手机上预览。点击提取后由社区内网算力节点处理图片，逐项核对后可填入急救卡表单。</p>
          </div>
        </div>

        {!draft ? (
          <>
            <div inert={extracting}>
              <PhotoPicker picker={picker} hint="拍清楚病历首页、出院诊断或药物过敏记录，最多 2 张" />
            </div>
            {error && (
              <p role="alert" className="vault-error-text">
                {error}
              </p>
            )}
            <div className="vault-sheet-btns">
              <Button kind="ghost" type="button" onClick={onClose}>
                取消
              </Button>
              <Button
                type="button"
                loading={extracting}
                disabled={picker.shots.length === 0 || picker.busy}
                onClick={() => void startRecognize()}
              >
                {picker.busy ? '正在准备图片…' : '提取待确认草稿'}
              </Button>
            </div>
          </>
        ) : (
          <div className="vault-draft-card">
            <div className="vault-draft-notice">
              <Lock size={15} aria-hidden="true" />
              <span>{draft.confidence_note}</span>
            </div>

            <div className="vault-draft-rows">
              <div className="vault-draft-item">
                <label className="vault-draft-check">
                  <input
                    type="checkbox"
                    checked={checked.blood_type}
                    onChange={(e) => setChecked((c) => ({ ...c, blood_type: e.target.checked }))}
                  />
                  <span>
                    <strong>血型</strong>
                    <small>当前：{current.blood_type || '未填'}</small>
                  </span>
                </label>
                <input
                  type="text"
                  aria-label="草稿血型纠错"
                  value={bloodType}
                  onChange={(e) => setBloodType(e.target.value)}
                />
              </div>

              <div className="vault-draft-item">
                <label className="vault-draft-check">
                  <input
                    type="checkbox"
                    checked={checked.allergies}
                    onChange={(e) => setChecked((c) => ({ ...c, allergies: e.target.checked }))}
                  />
                  <span>
                    <strong>严重过敏原（顿号分隔）</strong>
                    <small>当前：{current.allergies.join('、') || '未填'}</small>
                  </span>
                </label>
                <input
                  type="text"
                  aria-label="草稿严重过敏原纠错"
                  value={allergiesText}
                  onChange={(e) => setAllergiesText(e.target.value)}
                />
              </div>

              <div className="vault-draft-item">
                <label className="vault-draft-check">
                  <input
                    type="checkbox"
                    checked={checked.implants}
                    onChange={(e) => setChecked((c) => ({ ...c, implants: e.target.checked }))}
                  />
                  <span>
                    <strong>体内植入物（顿号分隔）</strong>
                    <small>当前：{current.implants.join('、') || '未填'}</small>
                  </span>
                </label>
                <input
                  type="text"
                  aria-label="草稿植入物纠错"
                  value={implantsText}
                  onChange={(e) => setImplantsText(e.target.value)}
                />
              </div>

              <div className="vault-draft-item">
                <label className="vault-draft-check">
                  <input
                    type="checkbox"
                    checked={checked.conditions}
                    onChange={(e) => setChecked((c) => ({ ...c, conditions: e.target.checked }))}
                  />
                  <span>
                    <strong>重要基础病（顿号分隔）</strong>
                    <small>当前：{current.conditions.join('、') || '未填'}</small>
                  </span>
                </label>
                <input
                  type="text"
                  aria-label="草稿基础病纠错"
                  value={conditionsText}
                  onChange={(e) => setConditionsText(e.target.value)}
                />
              </div>

              <div className="vault-draft-item">
                <label className="vault-draft-check">
                  <input
                    type="checkbox"
                    checked={checked.emergency_med_location}
                    onChange={(e) => setChecked((c) => ({ ...c, emergency_med_location: e.target.checked }))}
                  />
                  <span>
                    <strong>急救药存放位置</strong>
                    <small>当前：{current.emergency_med_location || '未填'}</small>
                  </span>
                </label>
                <input
                  type="text"
                  aria-label="草稿急救药位置纠错"
                  value={medLocText}
                  onChange={(e) => setMedLocText(e.target.value)}
                />
              </div>
            </div>

            <div className="vault-sheet-btns">
              <Button kind="ghost" type="button" onClick={onClose}>
                一键放弃草稿
              </Button>
              <Button type="button" disabled={!Object.values(checked).some(Boolean)} onClick={confirmAdopt}>
                采纳勾选填入
              </Button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
