(function(root){
'use strict';
const labels={Class:'Courses',Assignment:'Assignments',Study:'Study',Campus:'Campus life',Food:'Food',Personal:'Personal',Exam:'Exams',Club:'Clubs',Custom:'Custom'};
const colors={Class:'#4775d1',Assignment:'#9562c7',Study:'#9562c7',Campus:'#299980',Food:'#d58a2d',Personal:'#c46289',Exam:'#d84b5b',Club:'#b18b25',Custom:'#6b7280'};
const escape=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
// Greedy interval partitioning with a separate width for each connected overlap group.
function layout(items,range){
  const sorted=items.map(item=>({item,...range(item)})).sort((a,b)=>a.start-b.start||a.end-b.end),out=new Map();
  let group=[],end=-Infinity;
  function flush(){const lanes=[];for(const row of group){let col=lanes.findIndex(until=>until<=row.start);if(col<0)col=lanes.length;lanes[col]=row.end;row.col=col;}for(const row of group)out.set(row.item.id,{column:row.col,columns:lanes.length});group=[];}
  for(const row of sorted){if(row.start>=end){flush();end=-Infinity;}group.push(row);end=Math.max(end,row.end);}flush();return out;
}
let api=null,state={calendar:null},remote=[],visible={mine:true,partner:true,ours:true},generation=0,requestNo=0,mutationPending=false,userId=null;
let timer=null,editing=null,editorId=null,inviteToken='';
const getEvents=own=>[...(visible.mine?own:[]),...remote.filter(e=>visible[e.coupleLayer])];
function canEdit(){return state.calendar&&state.calendar.role!=='viewer';}
function mount(adapter){
  api=adapter;
  const launcher=document.createElement('section');launcher.className='couple-sidebar';
  launcher.innerHTML='<button type="button" class="ghost" id="coupleOpen">♡ Our calendars</button><div id="coupleLegend"><label><input type="checkbox" data-couple-layer="mine" checked><i class="couple-swatch mine"></i>Mine</label><label><input type="checkbox" data-couple-layer="partner" checked><i class="couple-swatch partner"></i>Partner</label><label><input type="checkbox" data-couple-layer="ours" checked><i class="couple-swatch ours"></i>Ours</label></div><small id="coupleStatus" role="status">Sign in to connect calendars</small>';
  document.querySelector('#calendarFilters').after(launcher);
  document.body.insertAdjacentHTML('beforeend',`<dialog id="coupleDialog" class="couple-dialog"><div class="modal-head"><h2>Our calendars</h2><button type="button" class="x" aria-label="Close" data-couple-close>×</button></div><p id="coupleMessage" role="status"></p><div id="coupleSettings"></div></dialog>
    <dialog id="coupleEventDialog" class="couple-dialog"><form id="coupleEventForm"><div class="modal-head"><h2 id="coupleEventTitle">Add to our calendar</h2><button type="button" class="x" aria-label="Close" data-couple-close>×</button></div><p>Visible to both of you · Calendar time: America/Chicago</p><label class="field"><span>Title</span><input name="title" required maxlength="240"></label><label class="field"><span>Date</span><input name="date" type="date" required></label><div class="field-row"><label class="field"><span>Starts</span><input name="start" type="time" required></label><label class="field"><span>Ends</span><input name="end" type="time" required></label></div><label class="field"><span>Place</span><input name="place" maxlength="300"></label><p id="coupleOverlap"></p><p id="coupleEventError" role="alert"></p><div class="couple-actions"><button type="submit" class="primary">Save shared event</button><button type="button" class="ghost" id="coupleReview">Refresh & review</button><button type="button" class="danger-soft" id="coupleDelete">Delete</button></div></form></dialog>`);
  const deadlines=document.createElement('div');deadlines.id='coupleDeadlines';deadlines.className='couple-deadlines';document.querySelector('#calendar').before(deadlines);
  document.querySelectorAll('[data-couple-close]').forEach(b=>b.onclick=()=>b.closest('dialog').close());
  document.querySelector('#coupleOpen').onclick=openSettings;
  document.querySelectorAll('[data-couple-layer]').forEach(input=>input.onchange=()=>{visible[input.dataset.coupleLayer]=input.checked;api.redraw();});
  document.querySelector('#coupleEventForm').onsubmit=saveEvent;
  document.querySelector('#coupleEventForm').oninput=showOverlap;
  document.querySelector('#coupleDelete').onclick=deleteEvent;
  document.querySelector('#coupleReview').onclick=async()=>{
    if(!await refresh())return;
    const latest=state.events?.find(e=>e.id===editorId);
    if(editing&&!latest){eventError('This event was deleted. Close this draft or create a new shared event.');return;}
    if(latest){editing=latest;eventError(`Latest saved event: ${latest.title}, ${latest.date} ${latest.start}–${latest.end}. Your draft is still in the form. Review before saving.`);}
  };
  // The fragment is never sent to the server or included in a Referer header.
  const match=location.hash.match(/^#couple-invite=([A-Za-z0-9_-]{43})$/);
  if(match){inviteToken=match[1];sessionStorage.setItem('illini-couple-invite',inviteToken);history.replaceState(null,'',location.pathname+location.search);}else inviteToken=sessionStorage.getItem('illini-couple-invite')||'';
  document.addEventListener('visibilitychange',()=>{if(document.hidden){clearTimeout(timer);clearRemote();api.redraw();}else refresh();});
  window.addEventListener('focus',()=>refresh());window.addEventListener('online',()=>refresh());
  window.addEventListener('offline',()=>{clearRemote();api.redraw();status('Offline · shared calendars hidden');});
}
function status(text){const node=document.querySelector('#coupleStatus');if(node)node.textContent=text;}
function clearRemote(){if(document.querySelector('#quickContent [data-couple-detail]'))document.querySelector('#quickDialog')?.close();remote=[];if(state.partner)state.partner={email:state.partner.email,role:state.partner.role,events:[],deadlines:[]};state.events=[];}
function accountChanged(){
  generation++;requestNo++;clearTimeout(timer);userId=api.account()?.id||null;state={calendar:null};clearRemote();
  document.querySelector('#coupleEventDialog')?.close();api.redraw();
  if(userId){refresh().then(()=>{if(inviteToken)openSettings();});}else status('Sign in to connect calendars');
}
async function request(path='',method='GET',body){
  const response=await api.fetch('/api/couple'+path,{method,cache:'no-store',...(body?{headers:{'content-type':'application/json'},body:JSON.stringify(body)}:{})});
  const data=await response.json();if(!response.ok){const error=new Error(data.error||'Shared calendar unavailable');error.status=response.status;throw error;}return data;
}
async function refresh(){
  clearTimeout(timer);
  if(!api||!userId||document.hidden||!navigator.onLine||mutationPending)return false;
  const epoch=generation,serial=++requestNo;
  try{
    const data=await request();if(epoch!==generation||serial!==requestNo)return false;
    if(state.calendar?.id!==data.calendar?.id)document.querySelector("#coupleEventDialog").close();state=data;if(!state.calendar){document.querySelector("#coupleEventDialog").close();if(document.querySelector("#quickContent [data-couple-detail]"))document.querySelector("#quickDialog").close();}
    if(document.querySelector("#quickContent [data-couple-detail]"))document.querySelector("#quickDialog").close();remote=[...(data.partner?.events||[]).map(e=>({...e,id:'partner:'+e.id,coupleLayer:'partner'})),...(data.events||[]).map(e=>({...e,id:'ours:'+e.id,sharedId:e.id,coupleLayer:'ours'}))];
    status(data.calendar?(data.partner?'Shared calendars synced':'Waiting for your partner'):'No shared calendar yet');api.redraw();return true;
  }catch(error){if(epoch!==generation||serial!==requestNo)return false;clearRemote();api.redraw();status(error.status===401?'Sign in again to sync':'Shared calendars unavailable · retrying');return false;}
  finally{if(epoch===generation&&!document.hidden)timer=setTimeout(refresh,30000);}
}
async function mutate(path,method,body){
  if(mutationPending)throw new Error('A change is already saving. Please wait.');
  const epoch=generation;mutationPending=true;requestNo++;clearTimeout(timer);
  try{const result=await request(path,method,{...body,calendarId:state.calendar?.id});if(epoch!==generation)throw new Error('Account changed. Reopen the shared calendar.');return result;}
  finally{mutationPending=false;if(epoch===generation)timer=setTimeout(refresh,30000);}
}
function message(text){document.querySelector('#coupleMessage').textContent=text;}
async function openSettings(){
  if(!userId){api.signIn();return;}
  const dialog=document.querySelector('#coupleDialog');if(!dialog.open)dialog.showModal();message('Refreshing…');
  const ok=await refresh();renderSettings();message(ok?'':'Could not refresh. Check your connection before making changes.');
}
function renderSettings(){
  const node=document.querySelector('#coupleSettings'),cal=state.calendar;
  let html='<p>Choose what your partner can see. Everything starts private. Titles, times and places are shared; notes, links and memos stay private.</p>';
  if(!cal){
    html+='<button type="button" class="primary" id="coupleCreate">Create our calendar</button><form id="coupleAcceptForm"><label class="field"><span>Invitation link or code</span><input name="token" required autocomplete="off"></label><button class="ghost">Accept invitation</button></form>';
  }else{
    html+=`<p><strong>${state.partner?escape(state.partner.email):'Your partner has not joined yet'}</strong></p><form id="coupleSharingForm"><fieldset><legend>Share my categories</legend><div class="couple-categories">${Object.entries(labels).map(([key,label])=>`<label><input type="checkbox" name="category" value="${key}" ${cal.categories.includes(key)?'checked':''}>${label}</label>`).join('')}</div></fieldset><p>Includes current and future items in selected categories. “Keep private” on an item overrides this. Only saved cloud changes appear for your partner.</p><button class="primary">Save sharing choices</button></form>`;
    if(canEdit())html+='<button type="button" class="primary" id="coupleNewEvent">Add a shared event</button>';
    if(cal.role==='owner'&&!state.partner)html+=`<form id="coupleInviteForm"><label class="field"><span>Partner’s sign-in email</span><input name="email" type="email" required maxlength="254" value="${escape(state.invite?.email||'')}"></label><label class="field"><span>Permission for our shared events</span><select name="role"><option value="editor">Can edit</option><option value="viewer">View only</option></select></label><button class="ghost">Create invitation link</button></form><p>Invitation expires in 7 days. Copy and send the link yourself.</p><div id="coupleInviteResult"></div>${state.invite?'<button type="button" class="ghost" id="coupleRevoke">Revoke pending invitation</button>':''}`;
    if(cal.role==='owner'&&state.partner)html+=`<label class="field"><span>Partner’s permission for shared events</span><select id="couplePermission"><option value="editor" ${state.partner.role==='editor'?'selected':''}>Can edit</option><option value="viewer" ${state.partner.role==='viewer'?'selected':''}>View only</option></select></label><button type="button" class="ghost" id="couplePermissionSave">Save permission</button>`;
    html+='<p>Your partner’s personal schedule is always read only.</p><button type="button" class="danger-soft" id="coupleDisconnect">Disconnect calendars</button>';
  }
  node.innerHTML=html;
  const bind=(id,fn)=>{const el=document.getElementById(id);if(el)el.onclick=fn;};
  const run=async(path,method,body)=>{message('Saving…');try{await mutate(path,method,body);await refresh();renderSettings();message('Saved.');}catch(e){message(e.message);}};
  bind('coupleCreate',()=>run('','POST',{}));
  const accept=document.querySelector('#coupleAcceptForm');if(accept){accept.elements.token.value=inviteToken;accept.onsubmit=async e=>{e.preventDefault();const raw=accept.elements.token.value.trim(),token=raw.includes('#couple-invite=')?raw.split('#couple-invite=')[1]:raw;await run('/accept','POST',{token});if(state.calendar){inviteToken='';sessionStorage.removeItem('illini-couple-invite');}};}
  const sharing=document.querySelector('#coupleSharingForm');if(sharing){const expectedVersion=cal.version;sharing.onsubmit=e=>{e.preventDefault();run('/sharing','PUT',{categories:new FormData(sharing).getAll('category'),expectedVersion});};}
  bind('coupleNewEvent',()=>{document.querySelector('#coupleDialog').close();openEvent();});
  const invite=document.querySelector('#coupleInviteForm');if(invite)invite.onsubmit=async e=>{
    e.preventDefault();message('Creating invitation…');try{const result=await mutate('/invite','POST',Object.fromEntries(new FormData(invite)));await refresh();renderSettings();
      const box=document.querySelector('#coupleInviteResult'),url=location.origin+location.pathname+'#couple-invite='+result.token;
      box.innerHTML='<label class="field"><span>Copy this invitation link</span><input readonly id="coupleInviteLink"></label><button type="button" class="ghost" id="coupleCopy">Copy link</button>';
      document.querySelector('#coupleInviteLink').value=url;document.querySelector('#coupleCopy').onclick=async()=>{try{await navigator.clipboard.writeText(url);message('Invitation copied.');}catch{document.querySelector('#coupleInviteLink').select();message('Select and copy the invitation link.');}};message('Invitation ready; no message has been sent.');
    }catch(error){message(error.message);}
  };
  bind('coupleRevoke',()=>run('/revoke','POST',{}));
  bind('couplePermissionSave',()=>run('/permission','PUT',{role:document.querySelector('#couplePermission').value}));
  bind('coupleDisconnect',async()=>{if(!confirm('Disconnect both calendars and delete all events in Our calendar? Both personal calendars will be kept.'))return;await run('/disconnect','POST',{});});
}
function eventError(text){document.querySelector('#coupleEventError').textContent=text;}
function openEvent(item){
  if(!canEdit()){api.toast('This shared calendar is view only');return;}
  editing=item||null;editorId=item?.id||crypto.randomUUID();const form=document.querySelector('#coupleEventForm');form.reset();
  for(const [key,value] of Object.entries({title:item?.title||'',date:item?.date||api.focusDate(),start:item?.start||'18:00',end:item?.end||'19:00',place:item?.place||''}))form.elements[key].value=value;
  document.querySelector('#coupleEventTitle').textContent=item?'Edit our event':'Add to our calendar';document.querySelector('#coupleDelete').hidden=!item;eventError('');showOverlap();document.querySelector('#coupleEventDialog').showModal();
}
function showOverlap(){
  const form=document.querySelector('#coupleEventForm'),candidate=Object.fromEntries(new FormData(form));
  const conflicts=[...api.ownEvents(),...remote].filter(e=>e.sharedId!==editorId&&api.overlaps(candidate,e));
  document.querySelector('#coupleOverlap').textContent=conflicts.length?`Overlaps ${conflicts.length} visible schedule item(s). You can still save if intentional.`:'No overlaps in the schedules currently shared with you. Unshared time may still be busy.';
}
async function saveEvent(e){
  e.preventDefault();const form=e.currentTarget;if(!form.reportValidity())return;
  const event=Object.fromEntries(new FormData(form));if(event.start===event.end){eventError('Choose different start and end times.');return;}
  const button=form.querySelector('[type="submit"]');button.disabled=true;eventError('Saving…');
  try{await mutate(editing?'/events/'+editorId:'/events',editing?'PUT':'POST',{id:editorId,event,expectedVersion:editing?.version});document.querySelector('#coupleEventDialog').close();await refresh();api.toast('Shared event saved');}
  catch(error){eventError(error.message+' Your draft has been kept.');}finally{button.disabled=false;}
}
async function deleteEvent(){
  if(!editing||!confirm('Delete this shared event for both of you?'))return;
  try{await mutate('/events/'+editorId+'/delete','POST',{expectedVersion:editing.version});document.querySelector('#coupleEventDialog').close();await refresh();api.toast('Shared event deleted');}catch(error){eventError(error.message);}
}
function quickLook(id){
  const event=remote.find(e=>e.id===id);if(!event)return id.startsWith('partner:')||id.startsWith('ours:');
  if(event.coupleLayer==='ours'&&canEdit()){openEvent(state.events.find(e=>e.id===event.sharedId));return true;}
  const content=document.querySelector('#quickContent');content.innerHTML=`<div class="quick-hero" data-couple-detail><span class="type-pill">${event.coupleLayer==='partner'?'PARTNER · READ ONLY':'OURS · READ ONLY'}</span><h2>${escape(event.title)}</h2><p>${escape(event.date)} · ${escape(event.start)}–${escape(event.end)}</p><p>${escape(event.place)}</p></div>`;
  const close=document.createElement('button');close.className='primary';close.textContent='Done';close.onclick=()=>document.querySelector('#quickDialog').close();content.append(close);document.querySelector('#quickDialog').showModal();return true;
}
function decorate(){
  if(!api)return;
  const items=new Map(getEvents(api.ownEvents()).map(e=>[e.id,e]));
  document.querySelectorAll('#calendar [data-event]').forEach(node=>{
    const event=items.get(node.dataset.event);if(!event)return;
    node.querySelectorAll('.couple-owner').forEach(b=>b.remove());const layer=event.coupleLayer||'mine';node.classList.add('couple-event','couple-'+layer);
    node.style.setProperty('--couple-color',layer==='ours'?'#128879':colors[event.type]||'#6b7280');
    if(event.type==='Custom'&&/^#[0-9a-f]{6}$/i.test(event.customColor||''))node.style.setProperty('--couple-color',event.customColor);
    const who=layer==='partner'?'Partner':layer==='ours'?'Ours':'Mine';node.setAttribute('aria-label',`${who}: ${event.title}, ${event.date}, ${event.start} to ${event.end}`);
    const badge=document.createElement('small');badge.className='couple-owner';badge.textContent=who;node.prepend(badge);
  });
  const deadlines=(visible.partner?state.partner?.deadlines||[]:[]).filter(d=>api.inView(d.date));
  const box=document.querySelector('#coupleDeadlines');box.hidden=!deadlines.length;
  box.innerHTML=deadlines.length?'<strong>Partner deadlines · not reserved time</strong><div>'+deadlines.map(d=>`<span>${escape(d.date)} ${escape(d.time)} · ${escape(d.title)}</span>`).join('')+'</div>':'';
}
root.IlliniCouples={mount,accountChanged,getEvents,quickLook,decorate,layout,refresh};
if(typeof module==='object'&&module.exports)module.exports={layout};
})(typeof window!=='undefined'?window:globalThis);
