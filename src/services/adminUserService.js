import { httpsCallable } from 'firebase/functions';
import { functions } from '../firebase';
import { requestJoinReview, requestPublicJoin, requestPublicReset, requestStaffAdd, requestStaffManage, requestStaffResetEmail } from './zokiClaudeService.js';

function callable(name) {
  const invoke = httpsCallable(functions, name);
  return async payload => {
    const result = await invoke(payload);
    return result.data;
  };
}

export const createStaffUser = callable('createStaffUser');
// Spark plan: the staff actions below run on the Worker, with the same names and arguments as the old callables.
export const updateStaffUser = payload => requestStaffManage('update', payload);
export const deleteStaffUser = payload => requestStaffManage('delete', payload);
export const setUserRole = payload => requestStaffManage('setRole', payload);
export const approveSchoolMembership = payload => requestStaffManage('approveMembership', payload);
export const removeSchoolMembership = payload => requestStaffManage('removeMembership', payload);
// Spark plan: these two run on the Worker (same names and arguments as the old callables, so every screen keeps working).
export const requestStaffPasswordReset = payload => requestStaffResetEmail(payload);
export const updateTeamMembership = callable('updateTeamMembership');
export const createServerNotifications = callable('createNotifications');
export const draftCommunicationWithAgent = callable('draftCommunicationWithAgent');
export const createSchool = callable('createSchool');
export const updateSchool = callable('updateSchool');
export const deleteSchool = callable('deleteSchool');
export const assignInstitutionManager = callable('assignInstitutionManager');
export const createStaffInvitation = payload => requestStaffAdd(payload);
export const manageStaffInvitation = callable('manageStaffInvitation');
export const acceptStaffInvitation = callable('acceptStaffInvitation');
export const submitJoinRequest = payload => requestPublicJoin(payload);
export const reviewJoinRequest = payload => requestJoinReview(payload);
export const setActiveSchool = callable('setActiveSchool');
export const requestPublicPasswordReset = payload => requestPublicReset(payload);
export const inviteTaskCollaborators = callable('inviteTaskCollaborators');
export const respondTaskInvitation = callable('respondTaskInvitation');
export const createMandatoryTask = callable('createMandatoryTask');
export const executeZokiTask = callable('executeZokiTask');
export const executeZokiAttendance = callable('executeZokiAttendance');
export const executeZokiCalendarEvent = callable('executeZokiCalendarEvent');
export const executeZokiCalendarEventUpdate = callable('executeZokiCalendarEventUpdate');
export const executeZokiCalendarEventCancel = callable('executeZokiCalendarEventCancel');
export const executeZokiContact = callable('executeZokiContact');
export const executeZokiDirectPermission = callable('executeZokiDirectPermission');
export const executeZokiGrade = callable('executeZokiGrade');
export const executeZokiStudentTransfer = callable('executeZokiStudentTransfer');
export const executeZokiRoleAssignment = callable('executeZokiRoleAssignment');
export const executeZokiResourceAccess = callable('executeZokiResourceAccess');
export const executeZokiResourceCreate = callable('executeZokiResourceCreate');
export const executeZokiResourceMove = callable('executeZokiResourceMove');
export const executeZokiTaskStatus = callable('executeZokiTaskStatus');
export const executeZokiTaskAssignment = callable('executeZokiTaskAssignment');
export const executeZokiTaskDetails = callable('executeZokiTaskDetails');
export const executeZokiResourceRename = callable('executeZokiResourceRename');
export const executeZokiStudentTrack = callable('executeZokiStudentTrack');
export const executeZokiStudentNote = callable('executeZokiStudentNote');
export const executeZokiTeamMembership = callable('executeZokiTeamMembership');
export const executeZokiTeamCreate = callable('executeZokiTeamCreate');
export const executeZokiTeamManager = callable('executeZokiTeamManager');
export const draftTaskWithAgent = callable('draftTaskWithAgent');
export const askZoki = callable('askZoki');
export const getZokiTaskGuidance = callable('getZokiTaskGuidance');
export const saveZokiBrainSettings = callable('saveZokiBrain');
export const syncZokiConversation = callable('syncZokiConversation');
export const listTaskPatternCandidates = callable('listTaskPatternCandidates');
export const reviewTaskPattern = callable('reviewTaskPattern');
export const createCustomRole = callable('createCustomRole');
export const updateCustomRole = callable('updateCustomRole');
export const archiveCustomRole = callable('archiveCustomRole');
export const cloneCustomRole = callable('cloneCustomRole');
export const assignCustomRole = callable('assignCustomRole');
export const upsertPersonalFileItem = callable('upsertPersonalFileItem');
export const archivePersonalFileItem = callable('archivePersonalFileItem');
export const recordPersonalFileAccess = callable('recordPersonalFileAccess');
export const upsertSkillCatalogItem = callable('upsertSkillCatalogItem');
export const createCvDocument = callable('createCvDocument');
export const saveCvDraft = callable('saveCvDraft');
export const duplicateCvDocument = callable('duplicateCvDocument');
export const finalizeCvDocument = callable('finalizeCvDocument');
export const archiveCvDocument = callable('archiveCvDocument');
export const registerCvPdf = callable('registerCvPdf');
export const recordCvAccess = callable('recordCvAccess');
export const upsertCvTemplate = callable('upsertCvTemplate');
export const cvTemplateAction = callable('cvTemplateAction');
export const previewBulkCvDrafts = callable('previewBulkCvDrafts');
export const bulkCreateCvDrafts = callable('bulkCreateCvDrafts');
export const bulkImportStudents = callable('bulkImportStudents');
export const upsertResourceAcl = callable('upsertResourceAcl');
export const removeResourceAcl = callable('removeResourceAcl');
export const setPermissionDelegation = callable('setPermissionDelegation');
export const startPermissionPreview = callable('startPermissionPreview');
export const evaluatePreviewAccess = callable('evaluatePreviewAccess');
export const fileTrashAction = callable('fileTrashAction');
export const previewClassGraduation = callable('previewClassGraduation');
export const graduateClass = callable('graduateClass');
export const restoreGraduate = callable('restoreGraduate');
export const initializeOutcomeTemplates = callable('initializeOutcomeTemplates');
export const upsertOutcomeDefinition = callable('upsertOutcomeDefinition');
export const outcomeDefinitionAction = callable('outcomeDefinitionAction');
export const upsertClassOutcomeTarget = callable('upsertClassOutcomeTarget');
export const calculateClassOutcomes = callable('calculateClassOutcomes');
export const manualOutcomeApproval = callable('manualOutcomeApproval');
export const requestForumAccess = callable('requestForumAccess');
export const reviewForumAccess = callable('reviewForumAccess');
export const revokeForumMembership = callable('revokeForumMembership');
export const upsertForumFolder = callable('upsertForumFolder');
export const createForumThread = callable('createForumThread');
export const createForumPost = callable('createForumPost');
export const forumContentAction = callable('forumContentAction');
export const createSupportTicket = callable('createSupportTicket');
export const updateSupportTicket = callable('updateSupportTicket');
export const listPlatformInstitutions = callable('listPlatformInstitutions');
export const listPlatformStaff = callable('listPlatformStaff');
export const platformStaffAction = callable('platformStaffAction');
export const repairPlatformStaffPermissions = callable('repairPlatformStaffPermissions');

export function callableReason(error) {
  return error?.details?.reason || error?.customData?.details?.reason || String(error?.code || '').replace(/^functions\//, '') || 'internal-error';
}

export function invitationErrorMessage(error) {
  const messages = {
    'permission-denied': 'אין הרשאה לשלוח הזמנה למוסד או לתפקיד שנבחרו.',
    'school-not-found': 'המוסד לא נמצא או אינו פעיל.',
    'school-disabled': 'המוסד מושבת ולכן לא ניתן לשלוח הזמנה.',
    'invitation-already-exists': 'כבר קיימת הזמנה פעילה לכתובת זו.',
    'email-already-member': 'כתובת הדוא״ל כבר משויכת לחבר פעיל במוסד.',
    'invalid-email': 'כתובת הדוא״ל אינה תקינה.',
    'email-provider-error': 'ההזמנה נשמרה, אך שירות הדוא״ל לא הצליח לשלוח אותה. ניתן לנסות שליחה מחדש.',
    'app-check-failed': 'אימות האפליקציה נכשל. רעננו את הדף או פנו למנהל המערכת.',
    unauthenticated: 'החיבור פג. התחברו מחדש ונסו שוב.',
    'invalid-argument': 'אחד מפרטי ההזמנה אינו תקין.',
    'staff-account-failed': 'לא הצלחתי ליצור את חשבון הכניסה. לא נשמר דבר. אפשר לנסות שוב.',
    'staff-not-found': 'איש הצוות לא נמצא במוסד.',
    'agent-not-configured': 'שירות הוספת הצוות אינו מוגדר כרגע. פנו למנהל המערכת.',
    'not-found': 'שירות הוספת הצוות עדיין לא עודכן בשרת. פנו למנהל המערכת.',
    unavailable: 'השרת אינו זמין כרגע. אפשר לנסות שוב בעוד רגע.',
    'join-request-not-pending': 'הבקשה כבר טופלה.',
    'staff-account-missing': 'חשבון הכניסה של איש הצוות לא נמצא.',
  };
  return messages[callableReason(error)] || 'לא ניתן להשלים את הפעולה כרגע.';
}
