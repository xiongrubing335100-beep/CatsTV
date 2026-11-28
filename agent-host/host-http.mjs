import { isCorruptSessionArtifactError } from './durable-session-owner.mjs';

const MAX_BODY_BYTES = 64 * 1024;

async function readBody(req) {
  let size = 0; const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) { const error = new Error('body too large'); error.tooLarge = true; throw error; }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

export async function readJsonBody(req) {
  const raw = await readBody(req);
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw Object.assign(new Error('invalid_request'), { reason: 'invalid_request' });
    }
    return parsed;
  } catch (error) {
    if (error?.reason === 'invalid_request') throw error;
    throw Object.assign(new Error('invalid_request'), { reason: 'invalid_request' });
  }
}

export function respond(res, status, payload) {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(payload));
}

export function respondStoreError(res, error) {
  if (error?.reason === 'invalid_request') {
    respond(res, 400, { code: 400, reason: 'invalid_request' });
    return true;
  }
  if (['skill_context_revision_conflict','skill_context_request_conflict','skill_scope_reset_pending','skill_context_changed','session_not_running','supplement_preparation_pending','submission_request_conflict'].includes(error?.reason)) {
    respond(res,409,{code:409,reason:error.reason});return true;
  }
  if (['invalid_skill_context_action','invalid_skill_context_request','invalid_skill_selection','invalid_goal_revision'].includes(error?.reason)) {
    respond(res,400,{code:400,reason:error.reason});return true;
  }
  if (error?.reason === 'session_busy') { respond(res, 409, { code: 409, reason: 'session_busy' }); return true; }
  if (error?.reason === 'session_not_current') { respond(res, 409, { code: 409, reason: 'session_not_current' }); return true; }
  if (error?.reason === 'session_not_found') { respond(res, 404, { code: 404, reason: 'session_not_found' }); return true; }
  if (error?.reason === 'session_pointer_failed') {
    respond(res, 500, { code: 500, reason: 'session_pointer_failed', message: String(error.message || error) });
    return true;
  }
  if (error?.reason === 'session_pointer_unavailable') {
    respond(res, 503, { code: 503, reason: 'session_pointer_unavailable' });
    return true;
  }
  if (error?.reason === 'session_store_closed') {
    respond(res, 503, { code: 503, reason: 'session_store_closed' });
    return true;
  }
  if (isCorruptSessionArtifactError(error)) {
    respond(res, 409, { code: 409, reason: error.reason || 'corrupt_session_manifest' });
    return true;
  }
  return false;
}
