import { BellRing, ChevronRight, MapPin, MessageCircleQuestion, Plus } from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';
import { Button, ErrorState, Loading, NavBar, Pill, useLoad } from '../../../components';
import { BASE, type Due, dayText, dueText, getPets, getReminders } from '../api';
import { PetAvatar } from '../parts';

/** 宠物管家首页：快到期、过期的疫苗驱虫；家里的宠物；问健康问题、附近宠物店和医院。 */
export default function Home() {
  const navigate = useNavigate();
  const [pets, reloadPets, petsErr] = useLoad(getPets);
  const [due, reloadDue, dueErr] = useLoad(getReminders);
  const error = petsErr || dueErr;
  return (
    <div className="r-page pt-page">
      <NavBar title="宠物管家" />
      <div className="r-scroll pt-scroll">
        {error ? (
          <ErrorState
            message={error}
            onRetry={() => {
              reloadPets();
              reloadDue();
            }}
          />
        ) : !pets || !due ? (
          <Loading />
        ) : (
          <>
            {due.length > 0 && <Reminders due={due} />}
            {pets.length === 0 ? (
              <div className="r-card">
                <div className="pt-title">还没有宠物档案</div>
                <p className="pt-text">建个档案，记下疫苗和驱虫，到时间了在这里提醒您。</p>
              </div>
            ) : (
              <div className="pt-pets">
                {pets.map((p) => (
                  <Link key={p.id} to={`${BASE}/pet/${p.id}`} className="pt-pet">
                    <PetAvatar species={p.species} src={p.thumb} />
                    <span className="pt-pet-main">
                      <b>{p.name}</b>
                      <small>
                        {[p.species_name, p.breed, p.age, p.weight_kg && `${p.weight_kg} kg`]
                          .filter(Boolean)
                          .join(' · ')}
                      </small>
                      {p.due.length > 0 ? (
                        <Pill tone={p.due.some((d) => d.overdue) ? 'red' : 'orange'}>{p.due.length} 项快到期</Pill>
                      ) : (
                        <Pill tone="green">疫苗驱虫都按时</Pill>
                      )}
                    </span>
                    <ChevronRight className="pt-chev" size={20} />
                  </Link>
                ))}
              </div>
            )}
            <div className="pt-entries">
              <Link to={`${BASE}/ask`} className="pt-entry">
                <MessageCircleQuestion size={22} />
                <b>健康问答</b>
                <small>吃喝拉撒、不舒服问问 AI</small>
              </Link>
              <Link to={`${BASE}/places`} className="pt-entry">
                <MapPin size={22} />
                <b>附近宠物店</b>
                <small>宠物医院、美容、用品</small>
              </Link>
            </div>
          </>
        )}
      </div>
      <div className="pt-actions">
        <Button onClick={() => navigate(`${BASE}/new`)}>
          <Plus size={20} />
          加一只宠物
        </Button>
      </div>
    </div>
  );
}

function Reminders({ due }: { due: Due[] }) {
  return (
    <div className="r-card">
      <div className="pt-title">
        <span>
          <BellRing size={18} style={{ verticalAlign: '-3px', marginRight: 6 }} />
          该做疫苗驱虫了
        </span>
      </div>
      <div className="pt-due">
        {due.map((d) => (
          <Link
            key={`${d.pet_id}-${d.kind}`}
            to={`${BASE}/pet/${d.pet_id}`}
            className={`pt-due-row${d.overdue ? ' over' : ''}`}
          >
            <b>
              {d.pet_name} · {d.kind_name}
              {d.name && `（${d.name}）`}
            </b>
            <small>
              {dayText(d.next_on)} {dueText(d.days_left)}
            </small>
          </Link>
        ))}
      </div>
    </div>
  );
}
