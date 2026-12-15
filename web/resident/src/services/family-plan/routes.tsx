import './family-controls.css';
import { Route, Routes } from 'react-router-dom';
import { ErrorState, NavBar, useLoad } from '../../components';
import './family-plan.css';
import { hasFamilyAction } from './action-api';
import ActionRoutes from './action-routes';
import Detail from './pages/Detail';
import Form from './pages/Form';
import Home from './pages/Home';

export default function FamilyPlanRoutes() {
  const [active, retry, error] = useLoad(hasFamilyAction);
  if (error || active === undefined)
    return (
      <div className="r-page fp-page">
        <NavBar title="家庭规划" />
        <div className="r-scroll fp-scroll">
          {error ? (
            <ErrorState message={error} onRetry={retry} />
          ) : (
            <p className="fp-demo-note" role="status">
              正在检查家庭协作服务…
            </p>
          )}
        </div>
      </div>
    );
  if (active) return <ActionRoutes />;
  return (
    <Routes>
      <Route index element={<Home />} />
      <Route path="new" element={<Form />} />
      <Route path=":id" element={<Detail />} />
      <Route path=":id/edit" element={<Form />} />
    </Routes>
  );
}
