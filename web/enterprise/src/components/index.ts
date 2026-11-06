// 企业端公共组件：从管理后台 web/admin/src/components 复制一份（和商户端同样做法，D-201：CI 按端触发，不共用包），维护人 A。
// 页面统一从这里导入：import { Modal, PageHead } from '../../components';
export { Badge, type Tone } from './Badge';
export { Field } from './Field';
export { Empty, Loading } from './feedback';
export { Card, PageHead, Stat } from './layout';
export { Modal, Presence, useClosing } from './Modal';
export { Segmented } from './Segmented';
export { ToastHost, useToast } from './Toast';
export { useLoad } from './useLoad';
export { isMobile, needText, useValidation } from './useValidation';
