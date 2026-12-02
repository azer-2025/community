/** 微信内置浏览器适配（B2-19）。做法和原因见 web/resident/README.md「微信里打开」。 */

const ua = navigator.userAgent;
export const inWechat = /MicroMessenger/i.test(ua);
const ios = /iPhone|iPad|iPod/i.test(ua);

const typing = (el: Element | null) =>
  el instanceof HTMLTextAreaElement ||
  (el instanceof HTMLInputElement && !['button', 'checkbox', 'radio'].includes(el.type));

export function setupWechat() {
  document.documentElement.classList.toggle('in-wechat', inWechat);
  if (inWechat && ios) {
    // iOS 微信收起键盘后，页面常停在被顶上去的位置：底部留白、按钮点偏。
    // 居民端整页不滚动（滚的是页面里的 .r-scroll），所以收起键盘时分两拍把整页拉回顶部；从一个输入框跳到下一个时不动。
    document.addEventListener('focusout', () => {
      const snapBack = () => {
        if (!typing(document.activeElement)) window.scrollTo(0, 0);
      };
      window.setTimeout(snapBack, 90);
      window.setTimeout(snapBack, 260);
    });
  }
}
