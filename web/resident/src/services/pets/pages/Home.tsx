import { ChevronRight, Plus } from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';
import { Button, Emoji, ErrorState, NavBar, Pill, Sk, Skeleton, useLoad } from '../../../components';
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
          <>
            <HomeSkeleton />
            <Entries />
          </>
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
            <Entries />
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
          <Emoji e="🔔" size={19} style={{ verticalAlign: '-3px', marginRight: 6 }} />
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

/** 两个入口不靠数据，加载时照常显示 */
function Entries() {
  return (
    <div className="pt-entries">
      <Link to={`${BASE}/ask`} className="pt-entry">
        <Emoji e="🩺" size={22} tile={40} color="#c2410c" />
        <b>健康问答</b>
        <small>吃喝拉撒、不舒服问问 AI</small>
      </Link>
      <Link to={`${BASE}/places`} className="pt-entry">
        <Emoji e="📍" size={22} tile={40} color="#c2410c" />
        <b>附近宠物店</b>
        <small>宠物医院、美容、用品</small>
      </Link>
    </div>
  );
}

/** 首页：到期提醒卡（标题 + 两条橙色提醒行）、宠物卡两张（头像、名字、品种年龄、状态标签、箭头） */
function HomeSkeleton() {
  return (
    <Skeleton>
      <div className="r-card">
        <div className="pt-title">
          <Sk w={132} h={17} r={6} />
        </div>
        <div className="pt-due">
          {['58%', '46%'].map((w) => (
            <div key={w} className="pt-due-row pt-sk-due">
              <span style={{ flex: 1 }}>
                <Sk w={w} h={15} r={5} />
                <Sk w="22%" h={15} r={5} style={{ marginTop: 8 }} />
              </span>
              <Sk w={110} h={13} />
            </div>
          ))}
        </div>
      </div>
      <div className="pt-pets">
        {['28%', '22%'].map((w) => (
          <div key={w} className="pt-pet">
            <Sk w={56} h={56} r={18} />
            <span className="pt-pet-main">
              <Sk w={w} h={18} r={6} style={{ margin: '4px 0' }} />
              <Sk w="72%" h={13} style={{ margin: '9px 0 8px' }} />
              <Sk w={80} h={22} r={11} />
            </span>
            <Sk w={10} h={18} r={3} />
          </div>
        ))}
      </div>
    </Skeleton>
  );
}
