import './points.css';

const AUTO_CONFIRM_KEY = 'hys_points_auto_confirm_v1';

export const keyForPoints = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(16)), (n) => n.toString(16).padStart(2, '0')).join('');

type Quote = { quote: string; title: string; price: number; balance: number; metered: boolean };

function isAutoConfirmed(): boolean {
  try {
    return localStorage.getItem(AUTO_CONFIRM_KEY) === '1';
  } catch {
    return false;
  }
}

function setAutoConfirmed(on: boolean): void {
  try {
    if (on) localStorage.setItem(AUTO_CONFIRM_KEY, '1');
    else localStorage.removeItem(AUTO_CONFIRM_KEY);
  } catch {
    // ignore storage quota errors
  }
}

export async function confirmCost(detail: unknown) {
  const q = detail as Quote;
  if (!q?.quote || !Number.isFinite(q.price) || !Number.isFinite(q.balance)) return null;
  const low = q.balance < q.price;

  // 余额充足且用户已开启「不再提示」：静默放行，不打断操作
  if (!low && isAutoConfirmed()) {
    return { quote: q.quote, key: keyForPoints() };
  }

  const modal = document.createElement('dialog');
  modal.className = 'pt-confirm';
  modal.setAttribute('aria-label', '确认使用积分');

  const badge = document.createElement('span');
  badge.className = 'pt-badge';
  badge.textContent = q.title;

  const cost = document.createElement('h2');
  cost.textContent = low ? '可用积分不足' : (q.metered ? '最多预留 ' : '本次使用 ') + q.price + ' 积分';

  const help = document.createElement('p');
  help.textContent =
    '当前可用 ' +
    q.balance +
    ' 分。' +
    (low
      ? '本次需要 ' + q.price + ' 分，可在「我的积分」查看额度。'
      : q.metered
        ? '按实际消耗计费，1,000 标准 Token 扣 1 分，多余预留自动退回。'
        : '成功后扣分，生成失败或使用本地模板不扣分。');

  modal.append(badge, cost, help);

  let remember = true;
  if (!low) {
    const opt = document.createElement('label');
    opt.className = 'pt-remember';
    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.checked = true;
    cb.onchange = () => {
      remember = cb.checked;
    };
    const box = document.createElement('span');
    box.className = 'pt-remember-box';
    box.setAttribute('aria-hidden', 'true');
    const txt = document.createElement('span');
    txt.textContent = '以后不再提示，余额充足自动确认';
    opt.append(cb, box, txt);
    modal.append(opt);
  }

  const actions = document.createElement('div');
  actions.className = 'pt-actions';
  const cancel = document.createElement('button');
  cancel.type = 'button';
  cancel.className = 'pt-cancel';
  cancel.textContent = low ? '知道了' : '取消';
  cancel.onclick = () => modal.close();
  actions.append(cancel);

  if (!low) {
    const ok = document.createElement('button');
    ok.type = 'button';
    ok.className = 'pt-primary';
    ok.textContent = '确认使用';
    ok.onclick = () => modal.close('yes');
    actions.append(ok);
  }

  modal.append(actions);
  modal.addEventListener('click', (e) => {
    if (e.target === modal) modal.close();
  });

  document.body.append(modal);
  modal.showModal();
  await new Promise<void>((resolve) => {
    modal.onclose = () => resolve();
  });
  modal.remove();

  if (modal.returnValue === 'yes') {
    if (!low && remember) setAutoConfirmed(true);
    return { quote: q.quote, key: keyForPoints() };
  }
  return null;
}

export function showReceipt(_spent: number, _balance: number) {
  window.dispatchEvent(new Event('points-change'));
  for (const el of document.querySelectorAll('.pt-notice')) el.remove();

  const notice = document.createElement('div');
  notice.className = 'pt-notice';
  notice.setAttribute('role', 'status');

  const dot = document.createElement('span');
  dot.className = 'pt-notice-ic';
  dot.setAttribute('aria-hidden', 'true');
  dot.textContent = '✓';

  const text = document.createElement('span');
  text.textContent = 'AI 回复已完成';

  notice.append(dot, text);
  document.body.append(notice);
  window.setTimeout(() => notice.classList.add('is-leaving'), 2100);
  window.setTimeout(() => notice.remove(), 2450);
}
