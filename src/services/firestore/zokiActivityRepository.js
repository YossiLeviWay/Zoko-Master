// How active Zoki is in this school: one settings document the principal writes and every staff member reads.
import { getDoc, serverTimestamp, setDoc } from 'firebase/firestore';
import { schoolDoc } from './paths.js';
import { normalizeActivity } from '../../utils/openItems.js';

export async function loadZokiActivity({ db, schoolId }) {
  const snapshot = await getDoc(schoolDoc(db, schoolId, 'settings', 'zoki_activity', 'nested'));
  return normalizeActivity(snapshot.exists() ? snapshot.data() : {});
}

export async function saveZokiActivity({ db, schoolId, actorId, settings }) {
  const value = normalizeActivity(settings);
  await setDoc(schoolDoc(db, schoolId, 'settings', 'zoki_activity', 'nested'), { ...value, updatedBy: actorId, updatedAt: serverTimestamp() });
  return value;
}
