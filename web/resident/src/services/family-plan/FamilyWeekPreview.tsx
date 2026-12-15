import './family-controls.css';
import { useState } from 'react';
import DailyBoard from './DailyBoard';
import { createWeekPreview } from './preview-context';
import './action.css';
import './action-layout.css';

export default function FamilyWeekPreview() {
  const [example] = useState(() => createWeekPreview());
  return <DailyBoard data={example.data} preview={{ now: example.now }} />;
}
