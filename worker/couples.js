// Embedded by scripts/build.mjs. Uses the existing account and response helpers.
const COUPLE_CATEGORIES = ['Class','Assignment','Study','Campus','Food','Personal','Exam','Club','Custom'];
const coupleParse = (value, fallback) => { try { return JSON.parse(value); } catch { return fallback; } };
const coupleChanged = result => Number(result?.meta?.changes || 0) > 0;
const coupleVersion = value => Number.isInteger(value) && value >= 1;
function coupleCategory(item, task) {
  const kind = task?.kind || item.type;
  if (['Assignment','Project'].includes(kind)) return 'Assignment';
  if (['Exam preparation','Exam prep'].includes(kind)) return 'Study';
  if (kind === 'Errand') return 'Personal';
  return COUPLE_CATEGORIES.includes(kind) ? kind : null;
}
function couplePublicEvent(item, category) {
  return {id:String(item.id),title:String(item.title || '').slice(0,240),date:item.date,
    start:item.start,end:item.end,place:String(item.place || '').slice(0,300),type:category,
    customType:category === 'Custom' ? String(item.customType || '').slice(0,40) : '',
    customColor:/^#[0-9a-f]{6}$/i.test(item.customColor || '') ? item.customColor : '',
    taskDone:!!item.taskDone};
}
function coupleProjection(state, categories) {
  const allowed = new Set(categories), tasks = new Map((state.todos || []).filter(Boolean).map(t => [t.id,t]));
  const events = [], deadlines = [], scheduled = new Set((state.events || []).filter(Boolean).map(item=>item.sourceTaskId).filter(Boolean));
  for (const item of state.events || []) {
    if (!item || item.private === true || item.sharingPrivate === true) continue;
    const task = tasks.get(item.sourceTaskId), category = coupleCategory(item,task);
    if (task && (task.private === true || task.sharingPrivate === true)) continue;
    if (!allowed.has(category) || !coupleDate(item.date) || !coupleTime(item.start) || !coupleTime(item.end)) continue;
    events.push(couplePublicEvent(item,category));
    if (task) scheduled.add(task.id);
  }
  for (const task of tasks.values()) {
    const category = coupleCategory({},task);
    if (task.private === true || task.sharingPrivate === true || task.done || scheduled.has(task.id) || !allowed.has(category)) continue;
    const date = String(task.deadline || '').slice(0,10);
    if (!coupleDate(date)) continue;
    const time = String(task.deadline || '').slice(11,16);
    deadlines.push({id:String(task.id),title:String(task.title || '').slice(0,240),date,
      time:task.scheduleMode === 'date' ? '' : (coupleTime(time) ? time : ''),type:category});
  }
  return {events,deadlines};
}
function coupleDate(value) {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    Number.isFinite(Date.parse(value+'T12:00:00Z')) && new Date(value+'T12:00:00Z').toISOString().slice(0,10) === value;
}
function coupleTime(value) { return typeof value === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(value); }
function coupleEventInput(body) {
  const e = body.event;
  if (!e || typeof e.title !== 'string' || !e.title.trim() || e.title.length > 240 ||
      !coupleDate(e.date) || !coupleTime(e.start) || !coupleTime(e.end) || e.start === e.end ||
      (e.place !== undefined && (typeof e.place !== 'string' || e.place.length > 300))) return null;
  return {title:e.title.trim(),date:e.date,start:e.start,end:e.end,place:String(e.place || '').trim(),type:'Personal'};
}
async function handleCouples(request,env) {
  const auth = await requireAccount(request,env);
  if (auth.response) return auth.response;
  if (!env?.DB) return privateJson({error:'Shared calendar storage is unavailable.'},503);
  const db = env.DB, user = auth.account, path = new URL(request.url).pathname.slice('/api/couple'.length);
  const sql = (query,...args) => db.prepare(query).bind(...args);
  let body = {};
  if (request.method !== 'GET') {
    const origin=request.headers.get('origin');
    if ((origin && origin!==new URL(request.url).origin && origin!==GITHUB_PAGES_ORIGIN) ||
        !request.headers.get('content-type')?.toLowerCase().startsWith('application/json')) return privateJson({error:'Use a same-site JSON request.'},403);
    const raw = await request.text();
    if (raw.length > 16384) return privateJson({error:'Request too large.'},413);
    try { body = JSON.parse(raw || '{}'); } catch { return privateJson({error:'Invalid JSON.'},400); }
    if (!body || typeof body !== 'object' || Array.isArray(body)) return privateJson({error:'Invalid request.'},400);
  }
  const member = await sql('SELECT * FROM couple_member WHERE user_id = ?',user.id).first();
  if (path === '' && request.method === 'GET') {
    if (!member) return privateJson({calendar:null});
    // A single joined read keeps the partner's membership, consent and state consistent.
    const partner = await sql(`SELECT m.user_id,m.email,m.role,m.categories_json,s.events_json,s.todos_json
      FROM couple_member m LEFT JOIN user_state s ON s.user_id=m.user_id
      WHERE m.calendar_id=? AND m.user_id<>?`,member.calendar_id,user.id).first();
    const eventRows = await sql(`SELECT e.* FROM couple_event e JOIN couple_member m ON m.calendar_id=e.calendar_id
      WHERE m.user_id=?`,user.id).all();
    const invite = member.role === 'owner' ? await sql('SELECT email,role,expires_at FROM couple_invite WHERE calendar_id=? AND used_by IS NULL AND expires_at>?',member.calendar_id,Date.now()).first() : null;
    // Recheck membership in case a disconnect raced the preceding reads.
    const stillMember = await sql('SELECT calendar_id FROM couple_member WHERE user_id=? AND calendar_id=?',user.id,member.calendar_id).first();
    if (!stillMember) return privateJson({calendar:null});
    return privateJson({calendar:{id:member.calendar_id,role:member.role,categories:coupleParse(member.categories_json,[]),version:member.version},
      partner:partner ? {email:partner.email,role:partner.role,...coupleProjection({events:coupleParse(partner.events_json,[]),todos:coupleParse(partner.todos_json,[])},coupleParse(partner.categories_json,[]))} : null,
      events:eventRows.results.map(row => ({...coupleParse(row.event_json,{}),id:row.id,version:row.version})),invite});
  }
  if (path === '' && request.method === 'POST') {
    if (member) return privateJson({error:'You already have a shared calendar.'},409);
    const id = crypto.randomUUID();
    await db.batch([
      sql('INSERT INTO couple_calendar(id,created_at) VALUES (?,?)',id,Date.now()),
      sql("INSERT INTO couple_member(user_id,calendar_id,email,role) VALUES (?,?,?,'owner')",user.id,id,user.email)
    ]);
    return privateJson({created:true},201);
  }
  if (path === '/accept' && request.method === 'POST') {
    if (member) return privateJson({error:'Disconnect your current shared calendar before joining another.'},409);
    if (!/^[A-Za-z0-9_-]{43}$/.test(body.token || '')) return privateJson({error:'Invalid invitation.'},400);
    const hash = await tokenHash(body.token);
    const results = await db.batch([
      sql(`INSERT INTO couple_member(user_id,calendar_id,email,role,joined_invite)
        SELECT ?,i.calendar_id,?,i.role,i.token_hash FROM couple_invite i
        WHERE i.token_hash=? AND i.email=? AND i.used_by IS NULL AND i.expires_at>?
        AND (SELECT COUNT(*) FROM couple_member WHERE calendar_id=i.calendar_id)=1
        AND NOT EXISTS(SELECT 1 FROM couple_member WHERE user_id=?)`,user.id,user.email,hash,user.email.trim().toLowerCase(),Date.now(),user.id),
      sql(`UPDATE couple_invite SET used_by=? WHERE token_hash=? AND EXISTS
        (SELECT 1 FROM couple_member WHERE user_id=? AND joined_invite=?)`,user.id,hash,user.id,hash)
    ]);
    return coupleChanged(results[0]) ? privateJson({joined:true}) : privateJson({error:'Invitation expired, was revoked, or belongs to another email.'},409);
  }
  if (!member) return privateJson({error:'Join or create a shared calendar first.'},403);
  const cid = member.calendar_id;
  if(request.method!=='GET' && body.calendarId!==cid) return privateJson({error:'Your calendar connection changed. Refresh before saving.'},409);
  if (path === '/sharing' && request.method === 'PUT') {
    if (!Array.isArray(body.categories) || body.categories.some(c => !COUPLE_CATEGORIES.includes(c)) || !coupleVersion(body.expectedVersion)) return privateJson({error:'Choose valid categories and a sharing version.'},400);
    const result = await sql('UPDATE couple_member SET categories_json=?,version=version+1 WHERE user_id=? AND calendar_id=? AND version=?',JSON.stringify([...new Set(body.categories)]),user.id,cid,body.expectedVersion).run();
    return coupleChanged(result) ? privateJson({saved:true}) : privateJson({error:'Sharing settings changed. Refresh and try again.'},409);
  }
  if (path === '/invite' && request.method === 'POST') {
    if (member.role !== 'owner') return privateJson({error:'Only the calendar owner can invite a partner.'},403);
    const email = String(body.email || '').trim().toLowerCase();
    if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email === user.email.trim().toLowerCase() || !['editor','viewer'].includes(body.role)) return privateJson({error:'Enter your partner’s sign-in email and permission.'},400);
    const token = newSessionToken(), expiresAt = Date.now()+7*86400000;
    const result = await sql(`INSERT INTO couple_invite(token_hash,calendar_id,email,role,expires_at)
      SELECT ?,?,?,?,? WHERE EXISTS(SELECT 1 FROM couple_member WHERE user_id=? AND calendar_id=? AND role='owner')
      AND (SELECT COUNT(*) FROM couple_member WHERE calendar_id=?)=1
      ON CONFLICT(calendar_id) DO UPDATE SET token_hash=excluded.token_hash,email=excluded.email,role=excluded.role,expires_at=excluded.expires_at,used_by=NULL`,await tokenHash(token),cid,email,body.role,expiresAt,user.id,cid,cid).run();
    return coupleChanged(result) ? privateJson({token,expiresAt}) : privateJson({error:'This calendar already has a partner or is no longer available.'},409);
  }
  if (path === '/revoke' && request.method === 'POST') {
    if (member.role !== 'owner') return privateJson({error:'Only the owner can revoke invitations.'},403);
    await sql("DELETE FROM couple_invite WHERE calendar_id=? AND EXISTS(SELECT 1 FROM couple_member WHERE user_id=? AND calendar_id=? AND role='owner')",cid,user.id,cid).run();
    return privateJson({revoked:true});
  }
  if (path === '/permission' && request.method === 'PUT') {
    if (member.role !== 'owner') return privateJson({error:'Only the owner can change partner permissions.'},403);
    if (!['editor','viewer'].includes(body.role)) return privateJson({error:'Invalid permission.'},400);
    const result = await sql(`UPDATE couple_member SET role=?,version=version+1 WHERE calendar_id=? AND user_id<>?
      AND EXISTS(SELECT 1 FROM couple_member WHERE user_id=? AND calendar_id=? AND role='owner')`,body.role,cid,user.id,user.id,cid).run();
    return coupleChanged(result) ? privateJson({saved:true}) : privateJson({error:'Partner is no longer connected.'},409);
  }
  if (path === '/disconnect' && request.method === 'POST') {
    await sql('DELETE FROM couple_calendar WHERE id=? AND EXISTS(SELECT 1 FROM couple_member WHERE user_id=? AND calendar_id=?)',cid,user.id,cid).run();
    return privateJson({disconnected:true});
  }
  if (path === '/events' && request.method === 'POST') {
    const event = coupleEventInput(body);
    if (!event || !/^[a-zA-Z0-9-]{16,80}$/.test(body.id || '')) return privateJson({error:'Enter a title, valid date, different start/end times and a valid event ID.'},400);
    if (member.role === 'viewer') return privateJson({error:'Your shared-calendar access is view only.'},403);
    const result = await sql(`INSERT INTO couple_event(id,calendar_id,event_json,updated_at)
      SELECT ?,?,?,? WHERE EXISTS(SELECT 1 FROM couple_member WHERE user_id=? AND calendar_id=? AND role IN ('owner','editor'))
      ON CONFLICT(id) DO NOTHING`,body.id,cid,JSON.stringify(event),Date.now(),user.id,cid).run();
    if (!coupleChanged(result)) return privateJson({error:'Event already saved or access changed. Refresh to check.'},409);
    return privateJson({saved:true},201);
  }
  const eventMatch = path.match(/^\/events\/([a-zA-Z0-9-]{16,80})(\/delete)?$/);
  if (eventMatch && ((request.method === 'PUT' && !eventMatch[2]) || (request.method === 'POST' && eventMatch[2]))) {
    if (member.role === 'viewer') return privateJson({error:'Your shared-calendar access is view only.'},403);
    if (!coupleVersion(body.expectedVersion)) return privateJson({error:'An event version is required.'},400);
    const predicate = "id=? AND calendar_id=? AND version=? AND EXISTS(SELECT 1 FROM couple_member WHERE user_id=? AND calendar_id=? AND role IN ('owner','editor'))";
    let result;
    if (eventMatch[2]) result = await sql('DELETE FROM couple_event WHERE '+predicate,eventMatch[1],cid,body.expectedVersion,user.id,cid).run();
    else {
      const event = coupleEventInput(body);
      if (!event) return privateJson({error:'Enter a title and valid dates/times.'},400);
      result = await sql('UPDATE couple_event SET event_json=?,version=version+1,updated_at=? WHERE '+predicate,JSON.stringify(event),Date.now(),eventMatch[1],cid,body.expectedVersion,user.id,cid).run();
    }
    return coupleChanged(result) ? privateJson({saved:true}) : privateJson({error:'This event changed or your access was removed. Refresh and review your draft.'},409);
  }
  return privateJson({error:'Unknown shared-calendar action.'},404);
}
