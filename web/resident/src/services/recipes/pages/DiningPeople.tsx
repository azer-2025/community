import { Check, X } from 'lucide-react';
import { type FormEvent, useEffect, useId, useRef, useState } from 'react';
import { Button } from '../../../components';
import type { Member } from '../api';
import { IosSheet } from '../RecipeControls';
import '../guest-sheet.css';

export const SELF_DINER: Member = { id: -1, name: '我', conditions: [], condition_names: [], allergies: '' };

const portraits = [
  ['#dcece3', '#328278', '#f1c4a2', '#3a3d56'],
  ['#eddeff', '#8367b2', '#c99271', '#51415a'],
  ['#fce5da', '#c96b58', '#edbc9c', '#69443e'],
  ['#dfeafa', '#597fbd', '#d7a482', '#46382e'],
  ['#f9edcb', '#a17c35', '#f3c9a9', '#775147'],
  ['#dfeeea', '#438373', '#bb805f', '#393742'],
] as const;

function Portrait({ id }: { id: number }) {
  const v = id < -1 ? 7 - id * 2 : Math.abs(id);
  const [ground, shirt, skin, hair] = portraits[v % portraits.length];
  return (
    <svg className="rc-diner-image" viewBox="0 0 52 52" aria-hidden="true">
      <circle cx="26" cy="26" r="26" fill={ground} />
      <circle cx="36" cy="12" r="7" fill="#fff" opacity=".32" />
      <path d="M6 52v-3c3-8 11-12 20-12s17 4 20 12v3Z" fill={shirt} />
      <path d="M22 34h8v7h-8z" fill={skin} />
      <path d="M15 22c0-9 4-13 11-13 8 0 12 5 12 13v5H15Z" fill={hair} />
      <ellipse cx="26" cy="24" rx="10" ry="13" fill={skin} />
      {v % 2 === 0 ? (
        <path d="M15 24c-1-10 1-16 10-16 8 0 11 4 13 11-6 1-10-1-14-4-2 4-5 6-9 9Z" fill={hair} />
      ) : (
        <path d="M15 22c0-9 4-15 12-15 7 0 12 5 12 15-4-2-6-4-7-7-4 3-10 5-17 7Z" fill={hair} />
      )}
      <path
        d="M22 24h.1m8 0h.1m-7 6c2 2 4 2 6 0"
        fill="none"
        stroke="#574038"
        strokeWidth="1.15"
        strokeLinecap="round"
      />
    </svg>
  );
}

export function DinerAvatarButton({
  member,
  guest,
  selected,
  onToggle,
  onRemove,
}: {
  member: Member;
  guest: boolean;
  selected: boolean;
  onToggle: () => void;
  onRemove?: () => void;
}) {
  return (
    <div className="rc-diner">
      <button
        type="button"
        className="rc-diner-toggle"
        aria-pressed={selected}
        aria-label={guest ? `${member.name}（客人）` : member.name}
        onClick={onToggle}
      >
        <span className="rc-diner-photo">
          <Portrait id={member.id} />
          <span className="rc-diner-tick" aria-hidden="true">
            <Check size={10} strokeWidth={3} />
          </span>
        </span>
        <span className="rc-diner-name" title={member.name}>
          {member.name}
        </span>
        {guest && <span className="rc-diner-guest">客人</span>}
      </button>
      {onRemove && (
        <button
          type="button"
          className="rc-diner-remove"
          aria-label={guest ? `移除客人${member.name}` : `本次移除${member.name}`}
          onClick={onRemove}
        >
          <X size={13} />
        </button>
      )}
    </div>
  );
}

export function GuestSheet({
  diners,
  onAdd,
  onClose,
}: {
  diners: Member[];
  onAdd: (name: string, allergies: string) => void;
  onClose: () => void;
}) {
  const [name, setName] = useState('');
  const [allergies, setAllergies] = useState('');
  const [error, setError] = useState('');
  const nameField = useRef<HTMLInputElement>(null);
  const uid = useId();
  useEffect(() => {
    nameField.current?.focus({ preventScroll: true });
  }, []);
  const normalized = (value: string) => value.trim().normalize('NFKC').toLowerCase();
  const submit = (ev: FormEvent<HTMLFormElement>) => {
    ev.preventDefault();
    const guest = name.trim();
    if (!guest) return;
    if (diners.some((d) => normalized(d.name) === normalized(guest))) {
      setError('这个称呼已经用了，可以加上姓氏或备注。');
      nameField.current?.focus();
      return;
    }
    onAdd(guest, allergies.trim());
  };

  return (
    <IosSheet
      className="rc-guest-sheet"
      title="添加客人"
      subtitle="只加入本次菜谱，不保存到家人档案。"
      onClose={onClose}
    >
      <form className="rc-guest-form" onSubmit={submit}>
        <label className="rc-label" htmlFor={`${uid}-name`}>
          客人称呼
        </label>
        <input
          ref={nameField}
          id={`${uid}-name`}
          className="rc-input"
          value={name}
          maxLength={16}
          placeholder="如：李阿姨"
          aria-invalid={Boolean(error)}
          aria-describedby={error ? `${uid}-error` : undefined}
          onChange={(ev) => {
            setName(ev.currentTarget.value);
            setError('');
          }}
        />
        {error && (
          <p id={`${uid}-error`} className="rc-alert" role="alert">
            {error}
          </p>
        )}
        <label className="rc-label" htmlFor={`${uid}-avoid`}>
          这位客人的忌口（选填）
        </label>
        <input
          id={`${uid}-avoid`}
          className="rc-input"
          value={allergies}
          maxLength={80}
          placeholder="如：鸡蛋、牛奶、虾"
          onChange={(ev) => setAllergies(ev.currentTarget.value)}
        />
        <Button type="submit" block disabled={!name.trim()} className="rc-guest-submit">
          加入本次用餐
        </Button>
      </form>
    </IosSheet>
  );
}
