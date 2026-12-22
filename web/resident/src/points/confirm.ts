import './points.css';

export const keyForPoints = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(16)), (n) => n.toString(16).padStart(2, '0')).join('');
type Quote = { quote: string; title: string; price: number; balance: number; metered: boolean };

export async function confirmCost(detail: unknown) {
  const q = detail as Quote;
  if (!q?.quote || !Number.isFinite(q.price) || !Number.isFinite(q.balance)) return null;
  const low = q.balance < q.price;
  const modal = document.createElement('dialog');
  modal.className = 'pt-confirm';
  modal.setAttribute('aria-label', '确认使用积分');
  const label = document.createElement('strong');
  label.textContent = q.title;
  const cost = document.createElement('h2');
  cost.textContent = low ? '可用积分不足' : (q.metered ? '最多预留 ' : '本次使用 ') + q.price + ' 积分';
  const help = document.createElement('p');
  help.textContent =
    '可用 ' +
    q.balance +
    ' 分。' +
    (low
      ? '本次需要 ' + q.price + ' 分，可在「我的积分」查看额度。'
      : q.metered
        ? '按实际输入和输出计费，1,000 标准 Token 扣 1 分，多余预留自动退回。'
        : '成功后扣分，生成失败或使用本地模板不扣分。');
  const cancel = document.createElement('button');
  cancel.type = 'button';
  cancel.textContent = low ? '知道了' : '取消';
  cancel.onclick = () => modal.close();
  const ok = document.createElement('button');
  ok.type = 'button';
  ok.className = 'pt-primary';
  ok.textContent = '确认使用';
  ok.onclick = () => modal.close('yes');
  modal.append(label, cost, help, cancel);
  if (!low) modal.append(ok);
  document.body.append(modal);
  modal.showModal();
  await new Promise<void>((resolve) => {
    modal.onclose = () => resolve();
  });
  modal.remove();
  return modal.returnValue === 'yes' ? { quote: q.quote, key: keyForPoints() } : null;
}

export function showReceipt(spent: number, balance: number) {
  window.dispatchEvent(new Event('points-change'));
  const notice = document.createElement('div');
  notice.className = 'pt-notice';
  notice.setAttribute('role', 'status');
  notice.textContent = (spent ? '本次扣除 ' + spent + ' 分' : '本次未扣分') + '，剩余 ' + balance + ' 分';
  document.body.append(notice);
  window.setTimeout(() => notice.remove(), 3600);
}
