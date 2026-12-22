import { useNavigate } from 'react-router-dom';
import { Parcels } from '../../demo/More';
export default function ParcelsRoutes() {
  const go = useNavigate();
  return <Parcels back={() => go(-1)} />;
}
