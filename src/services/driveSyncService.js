// The browser side of the Drive sync, the recurring staff questions and messages to the principal.
// Everything is decided and written by the Worker; nothing here can change a file by itself.
import { staffWorkerPost } from './zokiClaudeService.js';

const drive = (schoolId, action, payload = {}) => staffWorkerPost('/v1/drive-sync', { ...payload, schoolId, action });
export const loadDriveSync = schoolId => drive(schoolId, 'status');
export const saveDriveSync = (schoolId, payload) => drive(schoolId, 'save', payload);
export const runDriveSync = (schoolId, kind) => drive(schoolId, 'run', { kind });
export const pingDriveSync = (schoolId, structure) => staffWorkerPost('/v1/drive-sync/ping', { schoolId, structure });

const routines = (schoolId, action, payload = {}) => staffWorkerPost('/v1/routines', { ...payload, schoolId, action });
export const loadMyQuestions = schoolId => routines(schoolId, 'mine');
export const answerQuestion = (schoolId, id, status, note = '') => routines(schoolId, 'answer', { id, status, note });
export const loadQuestionBoard = schoolId => routines(schoolId, 'board');
export const saveQuestion = (schoolId, question) => routines(schoolId, 'save', question);
export const stopQuestion = (schoolId, id) => routines(schoolId, 'stop', { id });
export const remindQuestion = (schoolId, id) => routines(schoolId, 'remind', { id });
export const sendToPrincipal = (schoolId, text) => staffWorkerPost('/v1/principal-message', { schoolId, text });
