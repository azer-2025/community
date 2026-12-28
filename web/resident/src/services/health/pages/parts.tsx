import { Phone, X } from 'lucide-react';
import type { CSSProperties } from 'react';
import { useState } from 'react';
import { createPortal } from 'react-dom';
import { Button, Emoji, useToast } from '../../../components';
import { agree, type Consent, consentAsked, type Sos, SUMMARY_FIELDS, type Summary } from '../api';

export const stagger = (i: number) => ({ '--i': i }) as CSSProperties;

/** 页面顶部常驻的免责（D-102） */
export function TopNote({ text }: { text?: string }) {
  return (
    <p className="hl-top">{text ?? 'AI 只做健康咨询和导诊，帮您判断该去哪看、挂哪个科，不能代替医生看病，不开药'}</p>
  );
}

/** 首次使用：健康信息单独同意（A4-45）。不同意也能问，只是不保存 */
export function ConsentSheet({ consent, onDone }: { consent: Consent; onDone: (agreed: boolean) => void }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const yes = () => {
    setBusy(true);
    agree().then(
      () => {
        consentAsked.set();
        toast('好的，问诊记录会帮您保存');
        onDone(true);
      },
      (e: Error) => {
        setBusy(false);
        toast(e.message, 'err');
      },
    );
  };
  const no = () => {
    consentAsked.set();
    onDone(false);
  };
  const modal = (
    <div className="hl-mask" role="dialog" aria-modal="true" aria-labelledby="hl-consent-title">
      <div className="hl-sheet">
        <Emoji e="🔒" size={28} tile={52} color="var(--brand)" />
        <h2 id="hl-consent-title">要保存您的问诊记录吗？</h2>
        <p>健康信息比较私密，问诊要您单独同意。同意后会：</p>
        <ol>
          {consent.items.map((it, i) => (
            <li key={it}>
              <i>{i + 1}</i>
              {it}
            </li>
          ))}
        </ol>
        <p className="hl-muted">不同意也能照常问诊、预约，只是离开页面对话就没了。以后可以在「问诊记录与设置」里改。</p>
        <Button block loading={busy} onClick={yes}>
          同意，保存记录
        </Button>
        <Button block kind="ghost" onClick={no}>
          不保存，直接用
        </Button>
      </div>
    </div>
  );
  return typeof document !== 'undefined' ? createPortal(modal, document.body) : modal;
}

/** 危急：整屏提示拨打 120（A4-41）；told 是这次通知了几位家人（A3-48） */
export function SosScreen({ sos, told = 0, onClose }: { sos: Sos; told?: number; onClose: () => void }) {
  return (
    <div className="hl-sos" role="alertdialog" aria-modal="true" aria-labelledby="hl-sos-title">
      <button type="button" className="hl-sos-x" onClick={onClose} aria-label="关闭">
        <X size={22} />
      </button>
      <div className="hl-sos-body">
        <span className="hl-sos-pulse" aria-hidden>
          <Emoji e="🚑" size={40} />
        </span>
        <h2 id="hl-sos-title">{sos.title}</h2>
        <p>{sos.advice}。不要等，也不要自己吃药。</p>
        <a className="hl-sos-call" href={`tel:${sos.phone}`}>
          <Phone size={22} strokeWidth={2.4} />
          拨打 {sos.phone}
        </a>
        {told > 0 && (
          <p className="hl-sos-told">
            <Emoji e="👨‍👩‍👧" size={18} />
            已通知 {told} 位家人，他们会尽快联系您
          </p>
        )}
        <div className="hl-sos-tips">
          <b>等救护车的时候</b>
          <span>记下是几点开始不舒服的，医生会问</span>
          <span>躺下或坐稳，不要走动，不要喂水喂药</span>
          <span>开门，把医保卡和常吃的药放在手边</span>
        </div>
      </div>
      <button type="button" className="hl-sos-wrong" onClick={onClose}>
        我说错了，没有这些情况
      </button>
    </div>
  );
}

export function SummaryView({ summary }: { summary: Summary }) {
  return (
    <dl className="hl-sum">
      {Object.entries(SUMMARY_FIELDS).map(([k, name]) => (
        <div key={k}>
          <dt>{name}</dt>
          <dd className={summary[k] === '未提到' ? 'hl-muted' : ''}>{summary[k] ?? '未提到'}</dd>
        </div>
      ))}
    </dl>
  );
}
