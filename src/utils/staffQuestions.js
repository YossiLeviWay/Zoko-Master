import { WEEKDAY_NAMES } from './zokiActions.js';

export const ANSWER_OPTIONS = Object.freeze([{ id: 'yes', label: 'כן' }, { id: 'partial', label: 'חלקית' }, { id: 'no', label: 'לא' }]);

export const whenAsked = item => (item.every === 'week' ? `בכל יום ${WEEKDAY_NAMES[item.weekday] || WEEKDAY_NAMES[0]}` : 'בכל יום');

export function boardSummary(item) {
  if (!item.open) return 'לא נשאלת היום';
  const count = id => item.people.filter(person => person.status === id).length;
  return [`ענו ${item.answered} מתוך ${item.people.length}`, count('partial') && `חלקית: ${count('partial')}`, count('no') && `לא: ${count('no')}`].filter(Boolean).join(' · ');
}
