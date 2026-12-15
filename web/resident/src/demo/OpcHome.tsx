import { DigitalOpc } from '../services/community/opc/DigitalOpc';
import { useHome } from './DemoApp';
import { menuShows } from './ui';
import './opc-home.css';

/** 数字 OPC 成长路径独立于社区互助栏，不加载或混排传统服务。 */
export function Opc() {
  const { menu } = useHome();
  return (
    <div className="dm-page dm-tabpage dm-cm">
      <DigitalOpc drawing={menuShows(menu, 'drawing')} />
    </div>
  );
}
