const $ = (s,root=document)=>root.querySelector(s);
const $$ = (s,root=document)=>Array.from(root.querySelectorAll(s));
const state={workflows:[],workflowId:null,workflow:null,view:'overview',agentMessages:[],activeNode:'source',cleanupId:null,cleanup:null,runId:null,config:null,model:null,records:[],messages:[],corrections:[],explorer:{tab:'overview',mode:'table',records:[],messages:[],quality:null,selected:new Set(),filters:{search:'',status:'active',issue:'all',source:'all',sort:'newest',fieldName:'',fieldOp:'contains',fieldValue:'',dateContains:'',groupBy:'none'}},review:{items:[],selectedId:null,selected:new Set(),position:0,offset:0,query:'',source:'all',issue:'all',sort:'newest',mode:'guided',path:'processed',history:[],undoToken:null,summary:null,settings:null,loading:false,awaitingAdvance:false,sources:[],liveMessage:null,liveMessageId:null,liveRecord:null,livePosition:0,commandBusy:false,liveProgress:null,liveProgressTimer:null,liveProgressMessageId:null},webConnectors:[],webAnalysis:null,webInspector:null,activeWebConnectorId:null,webInspectorPoll:null,webInspectorPollBusy:false,webPickTarget:null,webPickSince:0,webPickRevision:0,diagnostics:[],modelHealth:null,modelStatusPromise:null,modelStatusTimer:null};
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const pretty=o=>JSON.stringify(o,null,2);
function recordDiagnostic(level,message,details={}){
  const item={time:new Date().toISOString(),level:String(level||'info'),message:String(message||'').slice(0,2000),details};
  state.diagnostics=(state.diagnostics||[]).concat(item).slice(-250);
  const badge=$('#diagnosticsCount');if(badge)badge.textContent=String(state.diagnostics.filter(x=>x.level==='error').length);
}
window.addEventListener('error',e=>recordDiagnostic('error',e.message||'Window error',{source:e.filename,line:e.lineno,column:e.colno}));
window.addEventListener('unhandledrejection',e=>recordDiagnostic('error','Unhandled promise rejection',{reason:String(e.reason?.stack||e.reason||'Unknown').slice(0,1800)}));
const originalConsoleError=console.error.bind(console);
console.error=(...args)=>{recordDiagnostic('error','Browser console error',{args:args.map(x=>String(x?.stack||x)).join(' ').slice(0,1800)});originalConsoleError(...args)};
async function api(url,opts={}){
  const started=performance.now();
  try{
    const res=await fetch(url,opts); const ct=res.headers.get('content-type')||'';
    if(!res.ok){let msg=res.statusText;try{const d=ct.includes('json')?await res.json():await res.text();msg=d.detail||d.message||JSON.stringify(d)}catch{}
      recordDiagnostic('error',`API ${res.status} ${opts.method||'GET'} ${url}`,{error:String(msg).slice(0,1600)});throw new Error(msg)}
    if(ct.includes('application/json'))return res.json(); return res;
  }catch(error){if(!String(error.message||'').includes('API '))recordDiagnostic('error',`Request failed ${opts.method||'GET'} ${url}`,{error:String(error.message||error)});throw error}
}
function diagnosticsText(){return (state.diagnostics||[]).map(x=>`[${x.time}] ${x.level.toUpperCase()} ${x.message}\n${JSON.stringify(x.details||{})}`).join('\n\n')||'No client-side errors recorded.'}
function openDiagnostics(){let panel=$('#diagnosticsPanel');if(!panel){panel=document.createElement('section');panel.id='diagnosticsPanel';panel.className='diagnostics-panel';panel.innerHTML=`<div class="diagnostics-head"><div><b>System diagnostics</b><small>Client errors, API failures and collector state · credentials and message bodies are excluded</small></div><button class="btn btn-quiet btn-sm" id="diagnosticsClose">Close</button></div><div class="diagnostics-actions"><button class="btn btn-secondary btn-sm" id="diagnosticsRefresh">Refresh system state</button><button class="btn btn-primary btn-sm" id="diagnosticsCopy">Copy diagnostics</button><button class="btn btn-quiet btn-sm" id="diagnosticsClear">Clear client errors</button></div><pre id="diagnosticsOutput">Loading diagnostics…</pre>`;document.body.append(panel);panel.querySelector('#diagnosticsClose').onclick=()=>panel.remove();panel.querySelector('#diagnosticsCopy').onclick=()=>navigator.clipboard.writeText(panel.querySelector('#diagnosticsOutput').textContent).then(()=>toast('Diagnostics copied')).catch(()=>toast('Clipboard access failed','error'));panel.querySelector('#diagnosticsClear').onclick=()=>{state.diagnostics=[];renderDiagnosticsOutput()};panel.querySelector('#diagnosticsRefresh').onclick=loadSystemDiagnostics;}panel.hidden=false;loadSystemDiagnostics()}
async function renderDiagnosticsOutput(serverData=null){const out=$('#diagnosticsOutput');if(!out)return;out.textContent=`AGENT SHADI DIAGNOSTICS\nURL: ${location.href}\nBrowser: ${navigator.userAgent}\nViewport: ${innerWidth}x${innerHeight}\nWorkflow: ${state.workflowId||'none'}\nView: ${state.view}\n\nCLIENT EVENTS\n${diagnosticsText()}\n\nSERVER STATE\n${serverData?JSON.stringify(serverData,null,2):'Not loaded'}`}
async function loadSystemDiagnostics(){try{const d=await fetch('/api/diagnostics').then(r=>r.ok?r.json():Promise.reject(new Error(`HTTP ${r.status}`)));await renderDiagnosticsOutput(d)}catch(e){recordDiagnostic('error','Could not load server diagnostics',{error:e.message});await renderDiagnosticsOutput()}}

function toast(message,type='success'){const el=document.createElement('div');el.className='toast '+type;el.textContent=message;$('#toastStack').append(el);setTimeout(()=>el.remove(),4200)}
function setView(view){if(view!=='overview')cleanupPipelineConnections();state.view=view;document.body.classList.toggle('dashboard-view-active',view==='overview');if(view!=='review')document.onkeydown=null;$$('.view').forEach(v=>v.classList.toggle('active',v.id==='view-'+view));$$('.nav-item[data-view]').forEach(v=>v.classList.toggle('active',v.dataset.view===view));$('#sidebar').classList.remove('open');renderView(view).catch(err=>{const target=$('#view-'+view);if(target)target.innerHTML=`<div class="warning-box"><b>Could not open ${esc(view)}.</b><br>${esc(err.message||err)}</div>`;toast(`Could not open ${view}: ${err.message||err}`,'error')})}
function workflowId(){return state.workflowId}
function empty(title,desc,icon='◇'){return `<div class="empty"><div class="empty-icon">${icon}</div><b>${esc(title)}</b><p>${esc(desc)}</p></div>`}
function statCard(label,value,detail,icon,glow,tint){return `<div class="card stat" style="--glow:${glow};--tint:${tint}"><span class="stat-icon">${icon}</span><div class="label">${label}</div><div class="value">${value}</div><div class="detail">${detail}</div></div>`}
function pageHead(kicker,title,desc,actions=''){return `<div class="page-head"><div><div class="eyebrow">${kicker}</div><h1>${title}</h1><p>${desc}</p></div><div class="page-actions">${actions}</div></div>`}
function selectedWorkflowName(){return state.workflow?.name||'Choose a workflow'}
async function refreshBootstrap(){const d=await api('/api/bootstrap');state.workflows=d.workflows;state.model=d.model;state.modelHealth=null;renderWorkflowSelect();updateModelStatus();if(!state.workflowId&&state.workflows.length)state.workflowId=state.workflows[0].id; if(state.workflowId)await loadWorkflow();checkModelStatus({force:true});return d}
function renderWorkflowSelect(){const sel=$('#workflowSelect');sel.innerHTML=state.workflows.map(w=>`<option value="${w.id}" ${w.id===state.workflowId?'selected':''}>${esc(w.name)}</option>`).join('');ensureWorkflowDeleteButton();}
function ensureWorkflowDeleteButton(){
  const createButton=$('#newWorkflowBtn');
  if(!createButton)return;
  let button=$('#deleteWorkflowBtn');
  if(!button){
    button=document.createElement('button');
    button.id='deleteWorkflowBtn';
    button.type='button';
    button.className='btn btn-quiet btn-sm workflow-delete-btn';
    button.innerHTML='<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 6h18"/><path d="M8 6V4h8v2"/><path d="m19 6-1 14H6L5 6"/><path d="M10 11v5"/><path d="M14 11v5"/></svg>';
    button.onclick=deleteSelectedWorkflow;
    createButton.insertAdjacentElement('afterend',button);
  }
  const count=(state.workflows||[]).length;
  button.disabled=count<=1||!state.workflowId;
  button.title=count<=1?'At least one workflow must remain.':`Permanently delete ${selectedWorkflowName()}`;
  button.setAttribute('aria-label',button.title);
}

async function deleteSelectedWorkflow(){
  const workflow=state.workflow||((state.workflows||[]).find(item=>item.id===state.workflowId));
  if(!workflow)return;
  if((state.workflows||[]).length<=1){toast('The last workflow cannot be deleted.','error');return;}
  const counts=workflow.counts||{};
  const messageCount=Number(counts.messages||0).toLocaleString();
  const recordCount=Number(counts.records||0).toLocaleString();
  showModal(`<div class="modal-head"><div><div class="eyebrow">DELETE WORKFLOW</div><h2>Delete “${esc(workflow.name)}”?</h2></div><button id="closeDeleteWorkflow" type="button" aria-label="Close">×</button></div>
    <p>This permanently deletes this workflow's database records and saved connector configurations. Its local collector archive under <code>data/collectors/&lt;workflow-id&gt;/</code> is retained for separate cleanup.</p>
    <div class="workflow-delete-summary"><b>${messageCount} source messages</b><span>and</span><b>${recordCount} extracted records</b><span>plus corrections, review history, run history, collection settings and saved web connector configurations.</span></div>
    <div class="warning-box"><b>This cannot be undone.</b> Other workflows, global model settings, workflow-scoped collector archives, and saved browser login profiles are not deleted. Deletion is blocked while collection or extraction is active, and at least one workflow must remain.</div>
    <div class="modal-actions"><button class="btn btn-quiet" id="cancelDeleteWorkflow" type="button">Cancel</button><button class="btn btn-danger" id="confirmDeleteWorkflow" type="button">Delete permanently</button></div>`);
  $('#closeDeleteWorkflow').onclick=closeModal;
  $('#cancelDeleteWorkflow').onclick=closeModal;
  $('#confirmDeleteWorkflow').onclick=async()=>{
    const confirmButton=$('#confirmDeleteWorkflow');
    if(confirmButton){confirmButton.disabled=true;confirmButton.textContent='Deleting…';}
    try{
      await api(`/api/workflows/${encodeURIComponent(workflow.id)}`,{method:'DELETE'});
      closeModal();
      const remaining=(state.workflows||[]).filter(item=>item.id!==workflow.id);
      state.workflowId=remaining[0]?.id||null;
      state.workflow=null;state.config=null;
      await refreshBootstrap();
      setView('overview');
      toast(`Workflow “${workflow.name}” deleted`);
    }catch(error){
      if(confirmButton){confirmButton.disabled=false;confirmButton.textContent='Delete permanently';}
      toast(error.message||'Workflow deletion failed.','error');
    }
  };
}

async function loadWorkflow(){state.workflow=await api('/api/workflows/'+state.workflowId);state.config=state.workflow.config;$('#topWorkflowName').textContent=selectedWorkflowName();renderWorkflowSelect();updateNavBadges();}
async function refreshWorkflow(){await loadWorkflow();updateNavBadges()}
async function updateNavBadges(){if(!state.workflowId)return;const c=state.workflow.counts||{};$('#queueBadge').textContent=c.queued||0;$('#reviewBadge').textContent=c.review||0;}
function updateModelStatus(){
  const el=$('#modelStatus');if(!el)return;
  const h=state.modelHealth||{status:'checking',message:'Checking the live model endpoint…'};
  el.classList.remove('ok','offline','checking','inactive','warning');
  const labels={online:`Model online · ${modelShortLabel(h.model||state.model?.model||'LLM')}`,remote_online:`Remote GPU online · ${modelShortLabel(h.model||'')}`,remote_offline:'Remote GPU unavailable',offline:'Model offline',model_unavailable:'Model not loaded',not_configured:'Model needs configuration',disabled:'LLM disabled',rules_only:'Rules-only mode',checking:'Checking model…'};
  const cls=['online','remote_online'].includes(h.status)?'ok':['offline','remote_offline'].includes(h.status)?'offline':['model_unavailable','not_configured'].includes(h.status)?'warning':['disabled','rules_only'].includes(h.status)?'inactive':'checking';
  el.classList.add(cls);el.innerHTML=`<i></i> ${esc(labels[h.status]||'Model status unavailable')}`;el.title=`${h.message||'Live connection status'} Click to check again.`;
}
function modelShortLabel(modelId){
  const clean=String(modelId||'').replace(/\\/g,'/').replace(/\/+$/,'');
  const leaf=clean.split('/').pop()||clean;
  return leaf.replace(/\.(gguf|ggml|bin|safetensors|pt|pth)$/i,'')||clean;
}
function setModelSelection(modelId){
  const id=String(modelId||'');const input=$('#modelName');const picker=$('#modelPicker');const manual=$('#modelManualWrap');
  if(input)input.value=id;
  if(picker){const option=Array.from(picker.options).find(o=>o.value===id);picker.value=option?id:'__manual_model__';}
  if(manual)manual.style.display=(!picker||picker.value==='__manual_model__')?'block':'none';
  if(state.model)state.model.model=id;
}
function populateModelPicker(models=[],selected=''){
  const picker=$('#modelPicker');const input=$('#modelName');const manual=$('#modelManualWrap');if(!picker||!input||!manual)return;
  const ids=[...new Set((models||[]).map(x=>String(x||'').trim()).filter(Boolean))];
  const selectedId=String(selected||input.value||'').trim();
  const missing=selectedId&&!ids.includes(selectedId);
  const options=[`<option value="">Choose a model detected by your server…</option>`,...ids.map(id=>`<option value="${esc(id)}" title="${esc(id)}">${esc(modelShortLabel(id))}</option>` )];
  if(missing)options.push(`<option value="${esc(selectedId)}" title="${esc(selectedId)}">${esc(modelShortLabel(selectedId))} · saved selection</option>`);
  options.push('<option value="__manual_model__">Enter model ID manually…</option>');
  picker.innerHTML=options.join('');
  if(selectedId){picker.value=missing?selectedId:selectedId;input.value=selectedId;manual.style.display='none';}
  else if(ids.length){picker.value='';input.value='';manual.style.display='none';}
  else{picker.value='__manual_model__';manual.style.display='block';}
}
async function checkModelStatus({force=false}={}){
  if(state.modelStatusPromise)return state.modelStatusPromise;
  if(force||!state.modelHealth){state.modelHealth={status:'checking',message:'Checking the live model endpoint…'};updateModelStatus();renderModelConnectionSummary();}
  const work=(async()=>{
    try{
      const compute=await api('/api/compute/status').catch(()=>null);
      if(compute?.client?.connected){
        const remote=compute.client_health||{};
        const h={status:remote.online?'remote_online':'remote_offline',ok:!!remote.online,model:compute.client.label||'Remote GPU',message:remote.message||'Remote compute session status.'};
        state.modelHealth=h;updateModelStatus();renderModelConnectionSummary();return h;
      }
      const h=await api(`/api/settings/model/status${force?'?force=true':''}`);
      state.modelHealth=h;
      if(state.model){state.model.connection_verified=!!h.ok;state.model.connection_status=h.ok?'verified':h.status;state.model.available_models=h.models||state.model.available_models||[];}
      const selected=$('#modelName')?.value||state.model?.model||'';
      if($('#modelPicker')&&document.activeElement!==$('#modelName'))populateModelPicker(h.models||state.model?.available_models||[],selected);
      updateModelStatus();renderModelConnectionSummary();return h;
    }catch(e){
      state.modelHealth={status:'offline',ok:false,message:`Could not check model status: ${e.message}`};
      if(state.model)state.model.connection_verified=false;
      updateModelStatus();renderModelConnectionSummary();return state.modelHealth;
    }
  })();
  state.modelStatusPromise=work;
  try{return await work}finally{state.modelStatusPromise=null;}
}
function renderModelConnectionSummary(){
  const host=$('#modelConnectionSummary');if(!host)return;
  const h=state.modelHealth||{status:'checking',message:'Checking the live model endpoint…'};
  const map={online:['green','Online — selected model is available'],remote_online:['green','Remote GPU — authenticated and ready'],remote_offline:['red','Remote GPU — reconnect or check the server'],offline:['red','Offline — endpoint did not respond'],model_unavailable:['amber','Endpoint online — selected model not loaded'],not_configured:['amber','Configuration required'],disabled:['muted','LLM disabled'],rules_only:['muted','Rules-only mode'],checking:['amber','Checking live connection…']};
  const [kind,label]=map[h.status]||['amber','Status unavailable'];
  const models=(h.models||[]).slice(0,12);
  host.innerHTML=`<div class="model-live-row"><b>Live connection status</b><span class="tag ${kind}">${esc(label)}</span></div><p>${esc(h.message||'')}</p>${models.length?`<div class="model-detected-list"><small class="help">Detected models · choose one from the selector above:</small>${models.map(name=>`<button type="button" class="model-detected-item ${name===($('#modelName')?.value||'')?'selected':''}" data-use-model="${esc(name)}" title="${esc(name)}">${esc(modelShortLabel(name))} <span>Use model</span></button>`).join('')}</div>`:''}<small class="help">Last checked: ${esc(h.checked_at?new Date(h.checked_at).toLocaleTimeString():'Not checked yet')}. Agent Shadi rechecks on startup, every 30 seconds, after settings changes, and when you return to the app.</small>`;
  host.querySelectorAll('[data-use-model]').forEach(button=>button.addEventListener('click',()=>{setModelSelection(button.dataset.useModel);state.modelHealth={status:'checking',message:'Selected model updated locally. Save settings to verify it.'};updateModelStatus();renderModelConnectionSummary();}));
}
function startModelStatusMonitor(){
  if(state.modelStatusTimer)clearInterval(state.modelStatusTimer);
  state.modelStatusTimer=setInterval(()=>{if(!document.hidden&&document.hasFocus())checkModelStatus({force:true})},30000);
  window.addEventListener('focus',()=>checkModelStatus({force:true}));
  window.addEventListener('pageshow',()=>checkModelStatus({force:true}));
  document.addEventListener('visibilitychange',()=>{if(!document.hidden)checkModelStatus({force:true})});
  const pill=$('#modelStatus');pill?.addEventListener('click',()=>checkModelStatus({force:true}));
  pill?.addEventListener('keydown',e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();checkModelStatus({force:true})}});
}
async function renderView(view){if(!state.workflowId&&!['settings','compute'].includes(view)){await refreshBootstrap()} switch(view){case'overview':return renderOverview();case'builder':return renderBuilder();case'sources':return renderSources();case'inbox':return renderInbox();case'review':return renderReview();case'cleanup':return renderCleanup();case'export':return renderExport();case'learning':return renderLearning();case'settings':return renderSettings();case'compute':return renderCompute();case'agent':return renderAgent();}}

function shadiBotMarkup(size='large'){
  return `<svg class="shadi-bot shadi-bot-${size}" viewBox="0 0 180 180" aria-hidden="true"><defs><linearGradient id="shadiShell" x1="0" x2="1" y1="0" y2="1"><stop stop-color="#b7a0ff"/><stop offset=".48" stop-color="#7778ff"/><stop offset="1" stop-color="#48b8f3"/></linearGradient><radialGradient id="shadiFace"><stop stop-color="#182a5c"/><stop offset="1" stop-color="#070b1f"/></radialGradient><filter id="shadiGlow"><feGaussianBlur stdDeviation="5" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter></defs><ellipse cx="90" cy="164" rx="55" ry="9" fill="#5b45d6" opacity=".25"/><path d="M90 10v13" stroke="#a78bfa" stroke-width="4" stroke-linecap="round"/><circle class="shadi-bot-antenna-light" cx="90" cy="8" r="5" fill="#c4b5fd" filter="url(#shadiGlow)"/><path d="M39 66q-13-17 0-30M141 66q13-17 0-30" fill="none" stroke="#728bff" stroke-width="7" stroke-linecap="round"/><rect x="35" y="34" width="110" height="91" rx="37" fill="url(#shadiShell)" stroke="#d7ccff" stroke-width="2"/><rect x="43" y="42" width="94" height="74" rx="29" fill="url(#shadiFace)" stroke="#4c77ff" stroke-width="2"/><g class="shadi-bot-eyes"><path d="M62 75q0-12 10-12t10 12q0 11-10 11T62 75zM98 75q0-12 10-12t10 12q0 11-10 11T98 75z" fill="#67c8ff" filter="url(#shadiGlow)"/></g><path d="M74 98q16 11 32 0" fill="none" stroke="#bba9ff" stroke-width="4" stroke-linecap="round"/><path d="M65 125l-8 30q-2 9 7 11l12 2 8-31m25-37 8 26 7 27q2 8-7 10l-11 2-10-28" fill="url(#shadiShell)" stroke="#9a8eff" stroke-width="2"/><rect x="60" y="122" width="60" height="39" rx="17" fill="#30306f" stroke="#7f8cff" stroke-width="2"/><circle cx="90" cy="140" r="9" fill="#8c72ff" opacity=".95"/><path d="M38 75h-9m122 0h-9" stroke="#9a8eff" stroke-width="5" stroke-linecap="round"/><path d="M45 51q-13-3-15 10m105-10q13-3 15 10" fill="none" stroke="#bba9ff" stroke-width="3" opacity=".7"/></svg>`;
}
function compactNumber(n){return Number(n||0).toLocaleString()}
function renderPipelineNode(id,icon,title,subtitle,metric,status='ready'){
  const active=state.activeNode===id;
  return `<button type="button" class="pipeline-node node-${id} ${active?'selected':''}" data-pipeline-node="${id}" aria-pressed="${active}"><span class="pipeline-node-icon">${icon}</span><span class="pipeline-node-copy"><b>${title}</b><small>${subtitle}</small><strong>${metric}</strong></span><i class="node-state ${status==='ready'?'ok':status==='warning'?'warn':'idle'}">${status==='ready'?'✓':status==='warning'?'!':'·'}</i></button>`;
}
// UI polish: geometry-aware workflow connectors
function cleanupPipelineConnections(){
  const canvas=state.pipelineConnectionCanvas;
  if(!canvas)return;
  if(canvas._pipelineResizeObserver)canvas._pipelineResizeObserver.disconnect();
  if(canvas._pipelineResizeHandler)window.removeEventListener('resize',canvas._pipelineResizeHandler);
  if(canvas._pipelineFrame)cancelAnimationFrame(canvas._pipelineFrame);
  state.pipelineConnectionCanvas=null;
}
function setupPipelineConnections(){
  const canvas=$('#pipelineCanvas');
  if(!canvas)return;
  const svg=canvas.querySelector('.pipeline-connections');
  const grid=canvas.querySelector('.pipeline-node-grid');
  if(!svg||!grid)return;
  cleanupPipelineConnections();
  state.pipelineConnectionCanvas=canvas;
  const nodeIds=['source','filter','extract','quality','dataset'];
  const ns='http://www.w3.org/2000/svg';
  const schedule=()=>{
    if(canvas._pipelineFrame)cancelAnimationFrame(canvas._pipelineFrame);
    canvas._pipelineFrame=requestAnimationFrame(draw);
  };
  function edgePoint(rect,ux,uy){
    const halfW=Math.max(1,rect.width/2),halfH=Math.max(1,rect.height/2);
    const tx=Math.abs(ux)>0.0001?halfW/Math.abs(ux):Infinity;
    const ty=Math.abs(uy)>0.0001?halfH/Math.abs(uy):Infinity;
    const distance=Math.min(tx,ty);
    return {x:rect.cx+ux*distance,y:rect.cy+uy*distance};
  }
  function draw(){
    canvas._pipelineFrame=0;
    const canvasRect=canvas.getBoundingClientRect();
    const width=Math.max(1,canvas.clientWidth),height=Math.max(1,canvas.clientHeight);
    svg.setAttribute('viewBox',`0 0 ${width} ${height}`);
    svg.setAttribute('preserveAspectRatio','none');
    const nodes=nodeIds.map(id=>{
      const element=grid.querySelector(`[data-pipeline-node="${id}"]`);
      if(!element)return null;
      const r=element.getBoundingClientRect();
      if(!r.width||!r.height)return null;
      return {id,rect:{left:r.left-canvasRect.left,top:r.top-canvasRect.top,width:r.width,height:r.height,cx:r.left-canvasRect.left+r.width/2,cy:r.top-canvasRect.top+r.height/2}};
    });
    svg.querySelectorAll('.pipeline-connection-path').forEach(path=>path.remove());
    for(let i=0;i<nodes.length-1;i++){
      const from=nodes[i],to=nodes[i+1];
      if(!from||!to)continue;
      const dx=to.rect.cx-from.rect.cx,dy=to.rect.cy-from.rect.cy;
      const length=Math.hypot(dx,dy);
      if(length<1)continue;
      const ux=dx/length,uy=dy/length;
      const start=edgePoint(from.rect,ux,uy);
      const end=edgePoint(to.rect,-ux,-uy);
      let c1,c2;
      if(Math.abs(dx)>=Math.abs(dy)*0.82){
        const bend=Math.min(96,Math.max(24,Math.abs(dx)*0.4));
        c1={x:start.x+Math.sign(dx)*bend,y:start.y};
        c2={x:end.x-Math.sign(dx)*bend,y:end.y};
      }else{
        const bend=Math.min(96,Math.max(24,Math.abs(dy)*0.4));
        c1={x:start.x,y:start.y+Math.sign(dy)*bend};
        c2={x:end.x,y:end.y-Math.sign(dy)*bend};
      }
      const path=document.createElementNS(ns,'path');
      path.setAttribute('class','pipeline-connection-path');
      path.setAttribute('data-connection',`${from.id}-${to.id}`);
      path.setAttribute('d',`M ${start.x.toFixed(1)} ${start.y.toFixed(1)} C ${c1.x.toFixed(1)} ${c1.y.toFixed(1)}, ${c2.x.toFixed(1)} ${c2.y.toFixed(1)}, ${end.x.toFixed(1)} ${end.y.toFixed(1)}`);
      path.setAttribute('marker-end','url(#pipelineFlowArrow)');
      svg.appendChild(path);
    }
  }
  if(typeof ResizeObserver==='function'){
    const observer=new ResizeObserver(schedule);
    observer.observe(canvas);observer.observe(grid);
    grid.querySelectorAll('[data-pipeline-node]').forEach(node=>observer.observe(node));
    canvas._pipelineResizeObserver=observer;
  }
  canvas._pipelineResizeHandler=schedule;
  window.addEventListener('resize',schedule,{passive:true});
  schedule();
}

async function renderOverview(){
  if(!state.workflow)return;
  const d=await api(`/api/workflows/${workflowId()}/dashboard`),s=d.stats||{},cfg=state.config||{},collector=cfg.collector||{};
  const modelReady=!!d.model_ready;
  const liveReviewPath=(cfg.review_settings||{}).processing_path==='live';
  const recordRate=s.messages?Math.min(100,Math.round((s.records/s.messages)*100)):0;
  const recent=(d.recent_runs||[]).slice(0,4);
  const runState=d.collector?.status||'idle';
  const runActive=['queued','running','inspector_paused','operator_paused','resume_requested'].includes(runState);
  const telegramCount=(collector.telegram_channels||[]).length,rubikaCount=(collector.rubika_channels||[]).length;
  const webCount=await api(`/api/workflows/${workflowId()}/web-connectors`).then(x=>x.length).catch(()=>0);
  const policy=collector.collection_policy||{};
  const policyLabel=policy.mode==='all'?'Capture all':policy.mode==='exclude'?'Exclude matching':policy.mode==='keep'?'Keep matching':collector.filter_mode==='real_estate'?'Real-estate preset':'Custom policy';
  const fieldCount=(cfg.fields||[]).length;
  const hasSources=telegramCount+rubikaCount+webCount>0;
  const rulesOnlyReady=!!state.model?.allow_rules_only&&cfg.extraction_mode==='rules_only';
  const collectorPaused=['inspector_paused','operator_paused'].includes(runState);
  let nextAction;
  if(runActive){
    nextAction=collectorPaused
      ?{eyebrow:'OPERATOR ACTION REQUIRED',title:'Collection is paused',description:'The collector is waiting at an operator checkpoint. Return to the source workspace to inspect the state and continue or stop deliberately.',label:'Review collection controls',view:'sources'}
      :{eyebrow:'CURRENT OPERATION',title:'Collection is in progress',description:`The collector reports ${runState.replaceAll('_',' ')}. Open the source workspace to monitor the current operation.`,label:'Open collection monitor',view:'sources'};
  }else if(!hasSources&&!s.messages){
    nextAction={eyebrow:'RECOMMENDED NEXT STEP',title:'Connect your first source',description:'Add a Telegram, Rubika, website connector or import a file. Your original messages stay preserved in the local workspace.',label:'Connect a source',view:'sources'};
  }else if(!s.messages){
    nextAction={eyebrow:'RECOMMENDED NEXT STEP',title:'Collect your first messages',description:'Choose the source and date range, then start a collection run. Collection remains a deliberate operator action.',label:'Open collection',view:'sources'};
  }else if(s.queued>0&&!modelReady&&!rulesOnlyReady){
    nextAction={eyebrow:'EXTRACTION SETUP REQUIRED',title:'Verify your extraction engine',description:'Messages are ready, but the configured model is not verified. Check the model endpoint or deliberately configure the supported rules-only mode before processing.',label:'Open model settings',view:'settings'};
  }else if(s.queued>0){
    nextAction=liveReviewPath
      ?{eyebrow:'READY FOR REVIEW',title:'Process the live review queue',description:`${compactNumber(s.queued)} messages are waiting. Live AI mode extracts one message at a time in Review Studio.`,label:'Open Live AI review',view:'review'}
      :{eyebrow:'READY FOR EXTRACTION',title:'Turn messages into records',description:`${compactNumber(s.queued)} queued or retryable messages are available. Start the configured extraction run when you're ready.`,label:'Process queued messages',run:true};
  }else if(s.needs_review>0){
    nextAction={eyebrow:'NEEDS YOUR ATTENTION',title:'Verify records awaiting review',description:`${compactNumber(s.needs_review)} records are waiting for a human decision. Review them before relying on the final dataset.`,label:'Open Review Studio',view:'review'};
  }else if(s.failed>0){
    nextAction={eyebrow:'CHECK DATA QUALITY',title:'Inspect processing issues',description:`${compactNumber(s.failed)} messages have failed processing. Inspect their status and details before retrying.`,label:'Inspect dataset',view:'inbox'};
  }else if(s.records>0){
    nextAction={eyebrow:'DATASET READY',title:'Explore your structured data',description:'Inspect records, source provenance, field coverage and quality before exporting your approved dataset.',label:'Open Dataset Explorer',view:'inbox'};
  }else{
    nextAction={eyebrow:'CONFIGURE EXTRACTION',title:'Define what Shadi should extract',description:'Set up the output fields, instructions and validation rules before processing your source messages.',label:'Configure workflow',view:'builder'};
  }
  $('#view-overview').innerHTML=`
  <section class="workspace-command-header">
    <div class="workspace-command-copy">
      <div class="workspace-command-kicker"><span class="workspace-live-mark"></span> LOCAL DATA WORKSPACE <span class="workspace-kicker-separator">/</span> OVERVIEW</div>
      <div class="workspace-command-title-row"><div><h1>${esc(d.workflow)}</h1><p>Operate your collection, extraction, review and delivery from one place. Your data and workflow stay under your control.</p></div><span class="workspace-run-state ${runActive?'is-running':'is-idle'}"><i></i>${runActive?`RUN ${esc(runState.replaceAll('_',' ').toUpperCase())}`:'READY'}</span></div>
      <div class="workspace-command-actions"><button class="btn btn-primary shadi-primary" id="newWorkflowHero">＋ New project</button><button class="btn btn-secondary shadi-secondary" data-nav="builder">Configure workflow <span aria-hidden="true">↗</span></button><button class="btn btn-quiet" data-nav="agent">Ask Shadi</button></div>
    </div>
    <div class="workspace-mascot" aria-hidden="true">
      <div class="workspace-mascot-orbit workspace-mascot-orbit-one"></div>
      <div class="workspace-mascot-orbit workspace-mascot-orbit-two"></div>
      <div class="workspace-mascot-glow"></div>
      ${shadiBotMarkup('hero')}
      <div class="workspace-mascot-speech"><b>Hey, I'm Shadi.</b><small>Let's make your data useful.</small></div>
      <span class="workspace-mascot-caption"><i></i> YOUR DATA COMPANION</span>
    </div>
    <aside class="workspace-next-action">
      <div class="workspace-next-top"><span class="workspace-next-icon" aria-hidden="true">✦</span><span>${nextAction.eyebrow}</span></div>
      <h2>${nextAction.title}</h2><p>${nextAction.description}</p>
      <button class="btn btn-primary workspace-next-button" id="workspaceNextAction" ${nextAction.view?`data-nav="${nextAction.view}"`:''}>${nextAction.label}<span aria-hidden="true">↗</span></button>
    </aside>
  </section>
  <div class="shadi-metric-grid">
    <div class="shadi-metric-card metric-purple"><span class="metric-symbol">▤</span><small>Source messages</small><strong>${compactNumber(s.messages)}</strong><em>${compactNumber(s.queued)} waiting to process</em><div class="metric-spark spark-purple"><i></i><i></i><i></i><i></i><i></i><i></i><i></i></div></div>
    <div class="shadi-metric-card metric-blue"><span class="metric-symbol">✧</span><small>Structured records</small><strong>${compactNumber(s.records)}</strong><em>${recordRate}% records / messages</em><div class="metric-spark spark-blue"><i></i><i></i><i></i><i></i><i></i><i></i><i></i></div></div>
    <div class="shadi-metric-card metric-orange"><span class="metric-symbol">◉</span><small>Needs your review</small><strong>${compactNumber(s.needs_review)}</strong><em>Human verification queue</em><div class="metric-spark spark-orange"><i></i><i></i><i></i><i></i><i></i><i></i><i></i></div></div>
    <div class="shadi-metric-card metric-green"><span class="metric-symbol">✓</span><small>Approved records</small><strong>${compactNumber(s.approved)}</strong><em>${compactNumber(s.duplicate_removed)} duplicates removed</em><div class="metric-spark spark-green"><i></i><i></i><i></i><i></i><i></i><i></i><i></i></div></div>
  </div>
  ${renderBatchProcessAction(s,'dashboard')}
  <div class="workspace-section-head"><div><span class="section-eyebrow">VISUAL AUTOMATION</span><h2>Your workflow, at a glance</h2><p>Follow the data from its source to a verified dataset. Select any node to inspect it.</p></div><div class="workspace-head-actions"><span class="live-status ${runActive?'is-running':''}"><i></i>${runActive?'RUN '+esc(runState.toUpperCase()):'WORKFLOW IDLE'}</span><button class="btn btn-primary shadi-primary btn-sm" data-nav="builder">Open workflow builder ↗</button></div></div>
  <div class="shadi-workspace-grid">
    <section class="pipeline-card">
      <div class="pipeline-toolbar"><div><span class="pipeline-title-icon">⌘</span><div><b>${esc(d.workflow)}</b><small>Workflow map <span>·</span> ${fieldCount} output fields</small></div></div><div class="pipeline-controls"><span class="canvas-zoom">100%</span><button class="canvas-tool" id="pipelineRun" title="${liveReviewPath?'Open Live AI one-by-one review':'Process queued messages'}">${liveReviewPath?'◉ Live Review':'▶ Run'}</button><button class="canvas-tool canvas-tool-primary" data-nav="sources">＋ Source</button></div></div>
      <div class="pipeline-canvas ${runActive?'is-running':''}" id="pipelineCanvas"><div class="canvas-grid"></div><svg class="pipeline-connections" viewBox="0 0 1 1" preserveAspectRatio="none" aria-hidden="true"><defs><linearGradient id="pipelineFlowLine" x1="0" y1="0" x2="1" y2="0"><stop stop-color="#58b8ff"/><stop offset=".5" stop-color="#a17aff"/><stop offset="1" stop-color="#51e0cb"/></linearGradient><marker id="pipelineFlowArrow" markerWidth="8" markerHeight="8" refX="6" refY="3" orient="auto" markerUnits="strokeWidth"><path d="M0 0 L0 6 L7 3 z" fill="#83a9e9"/></marker></defs></svg>
        <div class="pipeline-node-grid">
          ${renderPipelineNode('source','◎','Sources',`${telegramCount} Telegram · ${rubikaCount} Rubika · ${webCount} web`,`${compactNumber(s.messages)} captured`,telegramCount+rubikaCount+webCount?'ready':'warning')}
          ${renderPipelineNode('filter','▽','Collection policy',policyLabel,`${(policy.rules||[]).length} custom conditions`,policy.mode?'ready':'warning')}
          ${renderPipelineNode('extract','✧','LLM extraction',modelReady?(state.model?.model||'Model connected'):'Connect your model',`${fieldCount} schema fields`,modelReady?'ready':'warning')}
          ${renderPipelineNode('quality','◉','Quality & review','Inspect warnings and corrections',`${compactNumber(s.needs_review)} waiting`,s.needs_review?'warning':'ready')}
          ${renderPipelineNode('dataset','▣','Dataset','Explore structured results',`${compactNumber(s.records)} records`,s.records?'ready':'idle')}
        </div>
        <div class="canvas-legend"><span><i class="legend-dot blue"></i> Source</span><span><i class="legend-dot purple"></i> Intelligence</span><span><i class="legend-dot green"></i> Verified output</span><span class="canvas-hint">Click a node to inspect</span></div>
      </div>
    </section>
    <aside class="node-inspector card" id="nodeInspector"><div class="inspector-heading"><div><span class="section-eyebrow">NODE INSPECTOR</span><h3 id="inspectorNodeTitle">Sources</h3></div><span class="inspector-node-badge">●</span></div><p id="inspectorNodeText">Bring data into your workflow from messaging platforms, browser-based applications or files.</p><div class="inspector-facts" id="inspectorNodeFacts"><div><small>Captured messages</small><b>${compactNumber(s.messages)}</b></div><div><small>Connected channels</small><b>${telegramCount+rubikaCount+webCount}</b></div></div><div class="inspector-footer"><button class="btn btn-secondary shadi-secondary btn-block" id="inspectNodeAction">Configure sources ↗</button><small>Changes are made in the relevant workspace.</small></div></aside>
  </div>
  <div class="shadi-bottom-grid">
    <section class="card shadi-progress-card ${runActive?'is-running':''}"><div class="card-title-row"><div><span class="section-eyebrow">PIPELINE STATUS</span><h3>Collection & processing</h3></div><span class="state-pill ${runActive?'working':'neutral'}"><i></i>${runActive?'Active':'Standing by'}</span></div><div class="progress-stages"><div class="progress-stage ${s.messages?'complete':''}"><i>1</i><span>Collect</span></div><div class="stage-line ${s.messages?'complete':''}"></div><div class="progress-stage ${s.records?'complete':''}"><i>2</i><span>Extract</span></div><div class="stage-line ${s.records?'complete':''}"></div><div class="progress-stage ${s.approved?'complete':''}"><i>3</i><span>Review</span></div><div class="stage-line ${s.approved?'complete':''}"></div><div class="progress-stage ${s.approved?'complete':''}"><i>4</i><span>Export</span></div></div><div class="progress-foot"><span>${compactNumber(s.messages)} source items preserved</span><span>${compactNumber(s.queued)} eligible to process</span></div><div class="progress"><span style="width:${recordRate}%"></span></div><div class="progress-foot muted"><span>Record coverage ratio</span><b>${recordRate}%</b></div><div class="progress-actions"><button class="btn btn-primary shadi-primary btn-sm" id="processQueued" ${s.queued===0&&!liveReviewPath?'disabled':''}>${liveReviewPath?'Open Live AI review ↗':'Process queued messages'}</button><button class="btn btn-quiet btn-sm" data-nav="inbox">Open dataset →</button></div></section>
    <section class="card shadi-activity-card"><div class="card-title-row"><div><span class="section-eyebrow">SYSTEM ACTIVITY</span><h3>Recent runs</h3></div><span class="activity-live"><i></i> LIVE DATA</span></div>${recent.length?`<div class="recent-run-list">${recent.map(r=>`<div class="recent-run"><span class="run-kind-icon">${r.kind==='collection'?'◎':r.kind==='extraction'?'✧':'⌁'}</span><div><b>${esc(r.kind||'Run')} · ${esc(r.status)}</b><small>${compactNumber(r.processed)} processed · ${compactNumber(r.failed)} failed</small></div><span class="run-state-dot ${r.status==='completed'?'done':r.status==='running'?'running':'idle'}"></span></div>`).join('')}</div>`:empty('No runs yet','Start a collection or extraction to see real activity here.','◷')}<button class="text-link" data-nav="sources">Open source collection ↗</button></section>
    <section class="shadi-agent-card"><div class="agent-card-orb"></div><div class="agent-card-top"><span class="agent-spark">✧</span><span class="agent-card-label">YOUR AI COMPANION</span><span class="agent-card-live"><i></i>${modelReady?'MODEL READY':'MODEL NEEDED'}</span></div><div class="agent-card-content"><div><h3>Need a hand?</h3><p>Tell me what you're trying to build. I'll help you design the workflow, choose fields and understand the results.</p><button class="btn btn-primary shadi-primary" data-nav="agent">Ask Agent Shadi <span>↗</span></button></div>${shadiBotMarkup('card')}</div><div class="agent-card-foot"><span>Answers are generated by your configured LLM.</span><span>♥</span></div></section>
  </div>`;
  setupPipelineConnections();
  const runAction=liveReviewPath?openStandaloneReviewStudio:startProcessing;
  if(nextAction.run)$('#workspaceNextAction')?.addEventListener('click',runAction);
  $('#runNow')?.addEventListener('click',runAction);
  $('#pipelineRun')?.addEventListener('click',runAction);
  $('#processQueued')?.addEventListener('click',runAction);
  $('#dashboardProcessAll')?.addEventListener('click',()=>startExplicitBatchProcessing($('#dashboardProcessAll'),'#dashboardBatchRunLive'));
  $('#newWorkflowHero')?.addEventListener('click',newWorkflow);
  const nodeInfo={
    source:{title:'Sources',text:'Connect messaging platforms, browser-based applications or import documents. The capture layer preserves source items before your workflow policy routes them.',facts:[['Captured messages',compactNumber(s.messages)],['Connections',String(telegramCount+rubikaCount+webCount)]],action:'Configure sources ↗',view:'sources'},
    filter:{title:'Collection policy',text:'Decide what enters extraction. Choose Capture all, Keep matching, Exclude matching or configure your own ALL / ANY conditions. Held messages remain available for inspection.',facts:[['Active policy',policyLabel],['Custom conditions',String((policy.rules||[]).length)]],action:'Edit collection policy ↗',view:'sources'},
    extract:{title:'LLM extraction',text:'Define your schema, instructions, examples and deterministic rules. Agent Shadi can help draft a configuration, but you approve and save every change.',facts:[['Model',modelReady?(state.model?.model||'Connected'):'Not connected'],['Output fields',String(fieldCount)]],action:modelReady?'Configure extraction ↗':'Connect a model ↗',view:modelReady?'builder':'settings'},
    quality:{title:'Quality & review',text:'Inspect completeness, missing required values, validation errors and possible anomalies. The system flags records for human review rather than silently discarding them.',facts:[['Waiting for review',compactNumber(s.needs_review)],['Failed messages',compactNumber(s.failed)]],action:'Open review queue ↗',view:'review'},
    dataset:{title:'Dataset',text:'Explore source messages and structured records. Search, compare, correct, approve, undo and export records with source provenance.',facts:[['Structured records',compactNumber(s.records)],['Approved records',compactNumber(s.approved)]],action:'Open dataset explorer ↗',view:'inbox'}
  };
  $$('[data-pipeline-node]').forEach(btn=>btn.addEventListener('click',()=>{
    state.activeNode=btn.dataset.pipelineNode;$$('[data-pipeline-node]').forEach(n=>n.classList.toggle('selected',n===btn));
    const item=nodeInfo[state.activeNode],inspector=$('#nodeInspector');if(!item||!inspector)return;
    $('#inspectorNodeTitle').textContent=item.title;$('#inspectorNodeText').textContent=item.text;
    $('#inspectorNodeFacts').innerHTML=item.facts.map(([k,v])=>`<div><small>${esc(k)}</small><b>${esc(v)}</b></div>`).join('');
    $('#inspectNodeAction').textContent=item.action;$('#inspectNodeAction').onclick=()=>item.view==='review'?openStandaloneReviewStudio():setView(item.view);
  }));
  const initial=nodeInfo[state.activeNode]||nodeInfo.source;
  $('#inspectNodeAction').textContent=initial.action;$('#inspectNodeAction').onclick=()=>initial.view==='review'?openStandaloneReviewStudio():setView(initial.view);
}

function agentDir(text){return /[\u0600-\u06FF]/.test(String(text||''))?'rtl':'ltr'}
function agentFormat(text){
  const safe=esc(text||'').replace(/```([\s\S]*?)```/g,(_,code)=>`<pre class="agent-code" dir="ltr"><code>${code.trim()}</code></pre>`).replace(/`([^`]+)`/g,'<bdi class="bidi-ltr" dir="ltr"><code>$1</code></bdi>').replace(/\*\*([^*]+)\*\*/g,'<strong>$1</strong>').replace(/\n/g,'<br>');
  return safe;
}

function renderAgentMessages(){
  const host=$('#agentConversation');if(!host)return;
  const messages=state.agentMessages||[];
  host.innerHTML=`<div class="agent-message assistant"><div class="agent-message-avatar">✳</div><div class="agent-bubble"><b>Agent Shadi</b><p>Hi! I'm Shadi, your in-app AI data agent. I can help connect sources, configure collectors, map message fields, define extraction variables, diagnose collection, improve data quality, and guide you through every workflow in this studio.</p><small>I can inspect and update supported workflow and connector settings, test extraction, and run user-authorized collection or processing. I will verify each action and keep review decisions and sign-in under your control.</small></div></div>`+messages.map(m=>`<div class="agent-message ${m.role==='user'?'user':'assistant'}"><div class="agent-message-avatar">${m.role==='user'?'You':'✳'}</div><div class="agent-bubble">${m.role==='assistant'?'<b>Agent Shadi</b>':''}<p dir="${agentDir(m.content)}">${agentFormat(m.content)}</p></div></div>`).join('');
  host.scrollTop=host.scrollHeight;
}
async function renderAgent(){
  const model=await api('/api/settings/model').catch(()=>state.model||{});state.model=model;await checkModelStatus();updateModelStatus();
  const ready=!!state.modelHealth?.ok;
  $('#view-agent').innerHTML=`<div class="agent-page-head"><div><span class="section-eyebrow">PERSONAL AI WORKSPACE</span><h1>Talk to <span>Agent Shadi.</span></h1><p>Your AI data-collection and data-quality guide.</p></div><div class="agent-model-status ${ready?'ready':'missing'}"><i></i><div><b>${ready?'LLM configured':'LLM not configured'}</b><small>${esc(model.model||'Connect a model to start')}</small></div><button class="btn btn-secondary btn-sm" data-nav="settings">${ready?'Model settings':'Connect model'}</button></div></div>
  <div class="agent-workspace"><section class="agent-chat-panel card"><div class="agent-chat-header"><div class="agent-avatar-large">${shadiBotMarkup('chat')}</div><div><b>Agent Shadi</b><small>AI data agent · product specialist <span class="agent-online-dot"></span></small></div><span class="agent-readonly-tag">APP-AWARE AGENT</span></div>
    <div class="agent-conversation" id="agentConversation"></div>
    <div class="agent-suggestions"><span>TRY ASKING</span><button data-agent-prompt="Help me connect a custom web messenger channel and configure its collector step by step.">Connect a web source</button><button data-agent-prompt="Help me define extraction variables and improve the schema for my dataset.">Design extraction variables</button><button data-agent-prompt="Inspect my dataset lifecycle and help me turn collected messages into golden data.">Improve data quality</button></div>
    <form class="agent-composer" id="agentChatForm"><textarea id="agentQuestion" class="input" rows="2" placeholder="Ask Shadi how to connect, collect, extract, clean, or improve your dataset…" ${ready?'':'disabled'}></textarea><button class="btn btn-primary shadi-primary" type="submit" ${ready?'':'disabled'}>Send <span>➤</span></button></form>
    <div class="agent-privacy-note">Your workflow structure is shared with the configured model for context. Raw source messages and API credentials are not automatically included.</div>
  </section><aside class="agent-context-column"><div class="card agent-context-card"><span class="section-eyebrow">CURRENT CONTEXT</span><h3>${esc(selectedWorkflowName())}</h3><p>Shadi uses focused product knowledge and live workflow state to guide source connection, extraction and data-quality work.</p><div class="agent-context-row"><span>Template</span><b>${esc(state.workflow?.template||'custom')}</b></div><div class="agent-context-row"><span>Output fields</span><b>${(state.config?.fields||[]).length}</b></div><div class="agent-context-row"><span>Collection policy</span><b>${esc(state.config?.collector?.collection_policy?.mode||state.config?.collector?.filter_mode||'Not set')}</b></div><div class="agent-context-row"><span>Configured channels</span><b>${(state.config?.collector?.telegram_channels||[]).length+(state.config?.collector?.rubika_channels||[]).length}</b></div></div><div class="card agent-capabilities-card"><span class="section-eyebrow">WHAT I CAN HELP WITH</span>${[['⌁','Connect sources','Set up platform and custom website collectors'],['⌕','Inspect & collect','Find channels, map message structure and diagnose navigation'],['◇','Define variables','Design schemas, prompts, field types and validation rules'],['▤','Extract & organize','Turn raw messages into structured records'],['✧','Golden data','Normalize, deduplicate, filter, review and improve quality']].map(x=>`<div class="agent-capability"><i>${x[0]}</i><div><b>${x[1]}</b><small>${x[2]}</small></div></div>`).join('')}</div><div class="agent-context-warning"><b>Shadi can work inside the application.</b><p>It can inspect and update supported settings, run tests and start authorized collection or extraction. You remain in control of browser sign-in, record approval/rejection and destructive actions.</p></div></aside></div>`;
  renderAgentMessages();
  $$('[data-agent-prompt]').forEach(b=>b.onclick=()=>{$('#agentQuestion').value=b.dataset.agentPrompt;$('#agentQuestion').focus()});
  $('#agentChatForm')?.addEventListener('submit',sendAgentMessage);
}
async function sendAgentMessage(event){
  event.preventDefault();const input=$('#agentQuestion'),question=input?.value.trim();if(!question)return;
  state.agentMessages=state.agentMessages||[];state.agentMessages.push({role:'user',content:question});input.value='';renderAgentMessages();
  const submit=$('#agentChatForm button[type="submit"]');if(submit){submit.disabled=true;submit.textContent='Thinking…'}
  const conversation=$('#agentConversation');conversation.insertAdjacentHTML('beforeend','<div class="agent-thinking"><span></span><span></span><span></span> Shadi is thinking</div>');conversation.scrollTop=conversation.scrollHeight;
  try{const result=await api(`/api/workflows/${workflowId()}/agent/chat`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({messages:state.agentMessages.slice(-12)})});state.agentMessages.push({role:'assistant',content:result.answer});}
  catch(error){state.agentMessages.push({role:'assistant',content:`Agent Shadi couldn't complete this reply. ${error.message}\n\nIf this is a context-window error, shorten the pasted conversation or increase the model context size. If it is a connection error, check Model & Settings.`})}
  renderAgentMessages();if(submit){submit.disabled=false;submit.innerHTML='Send <span>➤</span>'}
}

function fieldRows(fields){return fields.map((f,i)=>`<tr data-index="${i}"><td><input class="f-name" value="${esc(f.name)}" placeholder="field_name"></td><td><input class="f-label" value="${esc(f.label)}" placeholder="Human label"></td><td><select class="f-type">${['string','integer','number','boolean','date','array','object'].map(t=>`<option ${t===f.type?'selected':''}>${t}</option>`).join('')}</select></td><td><input class="f-desc" value="${esc(f.description||'')}" placeholder="What should be extracted?"></td><td><input class="f-required" type="checkbox" ${f.required?'checked':''}></td><td><button class="remove" title="Remove field">×</button></td></tr>`).join('')}
function collectBuilderConfig(){const cfg=structuredClone(state.config);cfg.prompt=$('#promptEditor').value;cfg.extraction_mode=$('#extractionMode')?.value||cfg.extraction_mode||'ai_plus_rules';cfg.examples=JSON.parse($('#examplesEditor').value||'[]');cfg.rules=JSON.parse($('#rulesEditor').value||'[]');cfg.split_mode=$('#splitMode').value;cfg.delimiter=$('#splitDelimiter').value;cfg.preprocessing={...(cfg.preprocessing||{}),normalize_digits:$('#normalizeDigits').checked,remove_urls:$('#removeUrls').checked,remove_phone_numbers:$('#removePhones').checked};cfg.review_mode=$('#reviewMode').checked;cfg.review_settings={...(cfg.review_settings||{}),mode:$('#reviewExperience')?.value||cfg.review_settings?.mode||'guided',auto_advance:$('#reviewAutoAdvance')?.checked??cfg.review_settings?.auto_advance??true};cfg.learn_from_corrections=$('#learnCorrections').checked;cfg.fields=$$('#schemaBody tr').map(tr=>({name:$('.f-name',tr).value,label:$('.f-label',tr).value,type:$('.f-type',tr).value,description:$('.f-desc',tr).value,required:$('.f-required',tr).checked}));return cfg}
async function renderBuilder(){const cfg=state.config;$('#view-builder').innerHTML=`${pageHead('WORKFLOW BUILDER','Teach the workflow what matters','Define the information you need, tell your model how to interpret the source, and test one example. You do not need to write Python.',`<button class="btn btn-secondary" id="saveConfigTop">Save configuration</button><button class="btn btn-primary" id="saveTestTop">Save & test prompt</button>`)}
<section class="card workflow-goal-card" aria-labelledby="workflowGoalTitle">
  <div class="workflow-goal-intro">
    <span class="section-eyebrow">START HERE · IN PLAIN LANGUAGE</span>
    <div class="workflow-goal-title-row"><h3 id="workflowGoalTitle">Start with a plain-language goal</h3><span class="tag violet">AI workflow designer</span><button type="button" class="btn btn-quiet btn-sm workflow-goal-example" id="loadCarExample">Load car example</button></div>
    <p>Describe what you want to collect and what the finished dataset should contain. Shadi can turn your description into draft fields and extraction instructions. You review everything before saving.</p>
    <div class="workflow-goal-tip"><span aria-hidden="true">✦</span><div><b>You stay in control</b><small>The draft does not replace your workflow until you review and confirm it.</small></div></div>
  </div>
  <div class="workflow-goal-fields">
    <label class="workflow-goal-field"><span>Your goal <small>What should one finished record contain?</small></span><textarea id="workflowBrief" class="input" aria-describedby="workflowBriefHelp" placeholder="Example: Collect individual car-sale advertisements from Telegram, Rubika and supported websites. Create one record per car listing. Extract make, model, trim, model year, mileage in kilometres, asking price and currency, city or area, color, transmission, condition and paint status, insurance remaining, and seller contact details when explicitly shown. Keep the original message and source reference. Normalize Persian digits, preserve the stated currency unit, use null for missing or unclear values, and never estimate or invent details."></textarea><small class="workflow-goal-field-help" id="workflowBriefHelp">Describe the outcome, not the code: what one row represents, which details matter, and what Shadi should do when information is missing.</small></label>
    <label class="workflow-goal-field"><span>Example source message <small>Optional · one real example is enough</small></span><textarea id="workflowSample" class="input" aria-describedby="workflowSampleHelp" placeholder="فروش پژو ۲۰۶ تیپ ۲&#10;مدل ۱۳۹۹ · کارکرد ۸۵٬۰۰۰ کیلومتر&#10;رنگ سفید · گیربکس دستی · بدون رنگ&#10;قیمت: ۶۸۰ میلیون تومان&#10;محدوده: تهران، صادقیه&#10;بیمه: ۸ ماه باقی‌مانده&#10;تماس: پیام خصوصی"></textarea><small class="workflow-goal-field-help" id="workflowSampleHelp">A real message helps Shadi understand wording, shorthand and layout. Remove private details before sending it to your configured model.</small></label>
    <div class="workflow-goal-actions"><button class="btn btn-primary" id="draftWorkflow">✦ Draft fields & prompt with my LLM</button><small class="help">Shadi will propose a schema and extraction instructions. Review the draft before applying it; existing records are not changed.</small></div>
  </div>
</section>
<div class="grid two-col"><div class="card"><div class="card-head"><h3>1. Output schema</h3><span class="tag">${cfg.fields.length} fields</span></div><p class="muted">Each row is one column in your final dataset. Give every field a unique English key and a clear description.</p><div class="table-wrap"><table class="field-table"><thead><tr><th style="width:17%">Key</th><th style="width:18%">Label</th><th style="width:14%">Type</th><th>Description</th><th>Required</th><th></th></tr></thead><tbody id="schemaBody">${fieldRows(cfg.fields)}</tbody></table></div><div class="page-actions" style="margin-top:12px"><button class="btn btn-secondary btn-sm" id="addField">＋ Add field</button><button class="btn btn-quiet btn-sm" id="loadRealEstate">Load property fields</button><button class="btn btn-quiet btn-sm" id="clearFields">Start blank</button></div><div class="hint-box" style="margin-top:14px"><b>What is a schema?</b> It is the shape of the final data, for example <code>product_name</code>, <code>price</code> and <code>seller</code>. Your prompt tells the model how to find those values.</div></div>
<div class="card extraction-instructions-card"><div class="card-head"><h3>2. Extraction instructions</h3><span class="tag violet">Your prompt</span></div><p class="muted">Write the rules Shadi must follow for every message: how to interpret each field, handle multiple listings, normalize values, represent missing information and avoid guesses. These instructions are sent to your configured LLM for every message in this workflow.</p><textarea id="promptEditor" class="input" aria-label="Extraction instructions sent to the configured model" placeholder="You extract structured information from source messages.&#10;&#10;Read the entire message before extracting. Create one record for each distinct item being advertised. Use only facts explicitly stated in the source. Never guess, infer or invent missing values; use null when a value is absent or unclear.&#10;&#10;Normalize Persian and Arabic numerals to standard digits where appropriate, but preserve the original currency and unit. Keep names and locations as written unless a clear normalization rule is provided. Return only the schema fields and valid structured output. Do not include commentary outside the requested output." spellcheck="false">${esc(cfg.prompt||'')}</textarea><small class="prompt-editor-help">Tip: define what counts as one record, exact field meanings, number/date formats, missing-value rules and any domain-specific exceptions.</small><div class="field" style="margin-top:12px"><label>Message splitting</label><select id="splitMode" class="input"><option value="blank_lines" ${cfg.split_mode==='blank_lines'?'selected':''}>Separate posts by blank lines (recommended)</option><option value="one_file_one_record" ${cfg.split_mode==='one_file_one_record'?'selected':''}>One file = one record</option><option value="custom_delimiter" ${cfg.split_mode==='custom_delimiter'?'selected':''}>Use a custom delimiter</option></select><input id="splitDelimiter" class="input small" value="${esc(cfg.delimiter||'')}" placeholder="Custom separator" style="margin-top:6px"></div></div></div>
<div class="grid two-col" style="margin-top:15px"><div class="card"><div class="card-head"><h3>3. Examples & correction learning</h3><small>Few-shot guidance</small></div><p class="muted">Show the model examples of source messages and the exact JSON you expect. Corrected records can be promoted here.</p><textarea id="examplesEditor" class="input examples-editor" style="font:12px/1.65 ui-monospace,monospace" spellcheck="false">${esc(pretty(cfg.examples||[]))}</textarea><div class="toggle-row" style="margin-top:10px"><input id="learnCorrections" type="checkbox" ${cfg.learn_from_corrections?'checked':''}><label for="learnCorrections">Use approved corrections as examples when I promote them</label></div></div>
<div class="card"><div class="card-head"><h3>4. Text preparation</h3><small>Before extraction</small></div><p class="muted">Preserve the original message. These options create a prepared copy for the model and rules.</p><div class="step-list"><label class="toggle-row step"><input id="normalizeDigits" type="checkbox" ${(cfg.preprocessing||{}).normalize_digits?'checked':''}><span><b>Normalize Persian / Arabic digits</b><small>۰۱۲۳ → 0123</small></span></label><label class="toggle-row step"><input id="removeUrls" type="checkbox" ${(cfg.preprocessing||{}).remove_urls?'checked':''}><span><b>Remove URLs before model input</b><small>Useful when links are irrelevant noise.</small></span></label><label class="toggle-row step"><input id="removePhones" type="checkbox" ${(cfg.preprocessing||{}).remove_phone_numbers?'checked':''}><span><b>Remove phone numbers</b><small>Use only when contact details are not part of your schema.</small></span></label><label class="toggle-row step"><input id="reviewMode" type="checkbox" ${cfg.review_mode!==false?'checked':''}><span><b>Require human review</b><small>New records stay in the review queue until approved.</small></span></label><div class="review-builder-options"><div class="field"><label>Review experience</label><select id="reviewExperience" class="input"><option value="guided" ${(cfg.review_settings?.mode||'guided')==='guided'?'selected':''}>Guided · one record at a time</option><option value="batch" ${(cfg.review_settings?.mode||'guided')==='batch'?'selected':''}>Batch · select and process many</option></select><small class="help">Guided mode opens one record at a time. Batch mode adds numbered selection and command operations.</small></div><label class="toggle-row"><input id="reviewAutoAdvance" type="checkbox" ${cfg.review_settings?.auto_advance!==false?'checked':''}>Automatically advance after approve/reject</label></div></div></div></div>
<div class="card" style="margin-top:15px"><div class="card-head"><h3>5. Extraction execution</h3><span class="tag violet">Choose who extracts</span></div><div class="form-grid"><div class="field"><label>Extraction mode</label><select id="extractionMode" class="input"><option value="ai_only" ${cfg.extraction_mode==='ai_only'?'selected':''}>AI only · no local post-processing</option><option value="ai_plus_rules" ${(!cfg.extraction_mode||cfg.extraction_mode==='ai_plus_rules')?'selected':''}>AI + deterministic rules</option><option value="rules_only" ${cfg.extraction_mode==='rules_only'?'selected':''}>Rules only · no LLM</option></select><small class="help">AI only sends the original raw message directly to your configured model and bypasses preprocessing, real-estate guardrails and transformation rules. AI + rules applies enabled guardrails and rules after the model. Rules only skips the model and is limited to explicit patterns. Collection policy remains a separate pre-extraction filter.</small></div><div class="hint-box"><b>Want the model to make every extraction decision?</b><br>Select <b>AI only</b>, save the workflow, and keep the LLM enabled in Model & Settings. Your schema and prompt still control the requested JSON output.</div></div></div>
<div class="card" style="margin-top:15px"><div class="card-head"><h3>6. Deterministic transformation rules</h3><span class="tag">Advanced · Optional</span></div><p class="muted">Use rules for predictable transformations after the LLM: regular-expression extraction/replacement, value maps, numeric scaling, defaults and safe arithmetic formulas. For complex domain logic, choose a built-in ruleset.</p><textarea id="rulesEditor" class="input" style="min-height:110px;font:11px/1.5 ui-monospace,monospace" spellcheck="false">${esc(pretty(cfg.rules||[]))}</textarea><div class="page-actions" style="margin-top:9px"><button class="btn btn-secondary btn-sm" id="addVisualRule">＋ Add a rule using a form</button><small class="help">No Python needed. The JSON editor remains available for advanced users.</small></div><div class="hint-box" style="margin-top:10px">Rule example: <code>[{"type":"scale_number","target":"price","factor":1000,"offset":0}]</code>. Formula examples use field keys as variables, e.g. <code>quantity * unit_price</code>. Only arithmetic is allowed; no Python code or scripts are executed.</div><div class="divider"></div><div class="card-head"><h3>Domain ruleset</h3><span class="tag ${cfg.profile==='real_estate_fa'?'green':'violet'}">${cfg.profile==='real_estate_fa'?(cfg.extraction_mode==='ai_only'?'Configured · bypassed by AI only':'Property-listing guardrails ON'):'Generic extraction'}</span></div><p class="muted">The real-estate profile carries specialized rules for locale-specific price units, frontage, dimension math, hectare pricing, bedroom sanity checks and price/area consistency. They run in AI + rules or rules-only mode, but are bypassed in AI-only mode. Collection policy is a separate filter applied before extraction.</p><button class="btn btn-secondary btn-sm" id="toggleProfile">${cfg.profile==='real_estate_fa'?'Switch to generic rules':'Enable property-listing rules'}</button></div>
<div class="card" style="margin-top:15px" id="promptTestCard"><div class="card-head"><h3>7. Test with one real message</h3><span class="tag green">Recommended before batch runs</span></div><div class="field"><label>Sample source message</label><textarea id="testMessage" class="input" placeholder="Paste one actual message here..." style="min-height:100px"></textarea></div><div class="page-actions" style="margin-top:12px"><button id="saveConfig" class="btn btn-secondary">Save configuration</button><button id="testPrompt" class="btn btn-primary">▶ Save & test prompt</button></div><div id="testResult" style="margin-top:14px"></div></div>`;
  const add=()=>{const t=$('#schemaBody');const tr=document.createElement('tr');tr.innerHTML=`<td><input class="f-name" placeholder="field_key"></td><td><input class="f-label" placeholder="Field label"></td><td><select class="f-type">${['string','integer','number','boolean','date','array','object'].map(x=>`<option>${x}</option>`).join('')}</select></td><td><input class="f-desc" placeholder="Extraction description"></td><td><input class="f-required" type="checkbox"></td><td><button class="remove">×</button></td>`;t.append(tr);};
  $('#loadCarExample').onclick=()=>{
    $('#workflowBrief').value='Collect individual car-sale advertisements from Telegram, Rubika and supported websites. Create one record per car listing. Extract make, model, trim, model year, mileage in kilometres, asking price and currency, city or area, color, transmission, condition and paint status, insurance remaining, and seller contact details when explicitly shown. Keep the original message and source reference. Normalize Persian digits, preserve the stated currency unit, use null for missing or unclear values, and never estimate or invent details.';
    $('#workflowSample').value=['فروش پژو ۲۰۶ تیپ ۲','مدل ۱۳۹۹ · کارکرد ۸۵٬۰۰۰ کیلومتر','رنگ سفید · گیربکس دستی · بدون رنگ','قیمت: ۶۸۰ میلیون تومان','محدوده: تهران، صادقیه','بیمه: ۸ ماه باقی‌مانده','تماس: پیام خصوصی'].join('\n');
    $('#workflowBrief').focus();
    toast('Car example loaded. Edit it to match your own data.');
  };
  $('#draftWorkflow').onclick=async()=>{try{const brief=$('#workflowBrief').value.trim();if(brief.length<10)throw new Error('Describe the kind of information you want to extract first.');const b=$('#draftWorkflow');b.disabled=true;b.textContent='Drafting fields and instructions…';const d=await api(`/api/workflows/${workflowId()}/design/suggest`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({brief,sample_message:$('#workflowSample').value})});state.config={...state.config,fields:d.fields,prompt:d.prompt,examples:d.examples||[],profile:'custom'};renderBuilder();toast(`Drafted ${d.fields.length} fields. Review them before saving.`)}catch(e){toast(e.message,'error');const b=$('#draftWorkflow');if(b){b.disabled=false;b.textContent='✦ Draft fields & prompt with my LLM'}}};
  $('#addVisualRule').onclick=showVisualRuleEditor;
  $('#addField').onclick=add;$('#schemaBody').onclick=e=>{if(e.target.classList.contains('remove'))e.target.closest('tr').remove()};$('#clearFields').onclick=()=>{$('#schemaBody').innerHTML='';add()};
  $('#loadRealEstate').onclick=async()=>{try{const item=await api('/api/templates/real_estate_fa');state.config=item.config;renderBuilder();toast('Loaded property-listing starter schema')}catch(e){toast(e.message,'error')}};
  $('#toggleProfile').onclick=()=>{const cfg=collectBuilderConfig();cfg.profile=cfg.profile==='real_estate_fa'?'custom':'real_estate_fa';state.config=cfg;renderBuilder()};
  $('#saveConfig').onclick=$('#saveConfigTop').onclick=async()=>saveBuilderConfig(false);$('#testPrompt').onclick=$('#saveTestTop').onclick=async()=>saveBuilderConfig(true);
}
function showVisualRuleEditor(){
  let cfg;
  try{cfg=collectBuilderConfig()}catch(e){toast(e.message,'error');return}
  const fields=cfg.fields||[];
  if(!fields.length){toast('Add at least one output field first.','error');return}
  const options=fields.map(f=>`<option value="${esc(f.name)}">${esc(f.label||f.name)} · ${esc(f.name)}</option>`).join('');
  showModal(`<div class="modal-head"><div><div class="eyebrow">NO-CODE TRANSFORMATION</div><h2>Add a processing rule</h2></div><button id="closeRuleModal">×</button></div>
    <p class="muted">Rules run after extraction and apply the same predictable operation to every record in this workflow.</p>
    <div class="field"><label>What should the rule do?</label><select id="visualRuleType" class="input"><option value="regex_extract">Extract a value from the original message</option><option value="regex_replace">Replace text inside a field</option><option value="map_values">Translate / map known values</option><option value="scale_number">Multiply or adjust a number</option><option value="set_default">Fill an empty field with a default</option><option value="formula">Calculate a field from other numeric fields</option></select></div>
    <div class="field" style="margin-top:12px"><label>Which output field should it change?</label><select id="visualRuleTarget" class="input">${options}</select></div>
    <div id="visualRuleConfig" style="margin-top:12px"></div>
    <div class="hint-box" style="margin-top:12px">Rules are deterministic post-processing. Keep the original message and review sample outputs before running a large batch.</div>
    <div class="modal-actions"><button class="btn btn-quiet" id="cancelVisualRule">Cancel</button><button class="btn btn-primary" id="createVisualRule">＋ Add rule</button></div>`);
  const configArea=$('#visualRuleConfig');
  const renderConfig=()=>{
    const type=$('#visualRuleType').value;
    const common='class="input"';
    if(type==='regex_extract')configArea.innerHTML=`<div class="field"><label>Pattern (regular expression)</label><input id="vrPattern" ${common} placeholder="SKU\\s*[:#-]\\s*([A-Z0-9-]+)"><small class="help">Use a capture group (parentheses). Group 1 is extracted by default.</small></div><div class="field" style="margin-top:9px"><label>Capture group number</label><input id="vrGroup" ${common} type="number" min="0" value="1"></div>`;
    else if(type==='regex_replace')configArea.innerHTML=`<div class="field"><label>Find pattern</label><input id="vrPattern" ${common} placeholder="^https?://"></div><div class="field" style="margin-top:9px"><label>Replace with</label><input id="vrReplacement" ${common} placeholder=""></div>`;
    else if(type==='map_values')configArea.innerHTML=`<div class="field"><label>Value mapping (one pair per line: source = replacement)</label><textarea id="vrMapping" ${common} style="min-height:110px" placeholder="Used = کارکرده\nNew = نو\nRefurbished = بازسازی‌شده"></textarea></div>`;
    else if(type==='scale_number')configArea.innerHTML=`<div class="form-grid"><div class="field"><label>Multiply by</label><input id="vrFactor" ${common} type="number" step="any" value="1"></div><div class="field"><label>Then add</label><input id="vrOffset" ${common} type="number" step="any" value="0"></div></div>`;
    else if(type==='set_default')configArea.innerHTML=`<div class="field"><label>Default value</label><input id="vrDefault" ${common} placeholder="Value to use only when empty"></div>`;
    else configArea.innerHTML=`<div class="field"><label>Arithmetic expression</label><input id="vrExpression" ${common} placeholder="quantity * unit_price"><small class="help">Use numeric field keys, plus + − × ÷ and parentheses. No code is executed.</small></div>`;
  };
  renderConfig();$('#visualRuleType').onchange=renderConfig;
  $('#closeRuleModal').onclick=closeModal;$('#cancelVisualRule').onclick=closeModal;
  $('#createVisualRule').onclick=()=>{try{
    const type=$('#visualRuleType').value,target=$('#visualRuleTarget').value;
    const rule={type,target,enabled:true};
    if(type==='regex_extract'){rule.pattern=$('#vrPattern').value.trim();rule.group=Number($('#vrGroup').value||1);if(!rule.pattern)throw new Error('Enter a regular-expression pattern.');}
    if(type==='regex_replace'){rule.pattern=$('#vrPattern').value;rule.replacement=$('#vrReplacement').value;if(!rule.pattern)throw new Error('Enter a pattern to find.');}
    if(type==='map_values'){const mapping={};for(const line of $('#vrMapping').value.split(/\r?\n/)){if(!line.trim())continue;const i=line.indexOf('=');if(i<1)throw new Error('Mapping lines must use source = replacement.');mapping[line.slice(0,i).trim()]=line.slice(i+1).trim();}if(!Object.keys(mapping).length)throw new Error('Enter at least one value mapping.');rule.mapping=mapping;}
    if(type==='scale_number'){rule.factor=Number($('#vrFactor').value);rule.offset=Number($('#vrOffset').value);if(!Number.isFinite(rule.factor)||!Number.isFinite(rule.offset))throw new Error('Enter valid numeric scale values.');}
    if(type==='set_default'){rule.value=$('#vrDefault').value;if(!rule.value.trim())throw new Error('Enter a default value.');}
    if(type==='formula'){rule.expression=$('#vrExpression').value.trim();if(!rule.expression)throw new Error('Enter an arithmetic expression.');}
    const textarea=$('#rulesEditor');let current=[];try{current=JSON.parse(textarea.value||'[]');if(!Array.isArray(current))throw new Error('The rules value must be a JSON array.')}catch(e){throw new Error('Fix the advanced rules JSON before adding a visual rule. '+e.message)}
    current.push(rule);textarea.value=pretty(current);closeModal();toast('Rule added. Save the workflow and test it on a sample message.');
  }catch(e){toast(e.message,'error')}};
}

async function saveBuilderConfig(test){try{const cfg=collectBuilderConfig();await api(`/api/workflows/${workflowId()}/config`,{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({config:cfg})});state.config=cfg;await refreshWorkflow();toast('Workflow configuration saved');if(test){const sample=$('#testMessage').value.trim();if(!sample){toast('Paste a sample message first','error');return}$('#testResult').innerHTML='<div class="muted">Testing prompt against the configured model…</div>';try{const res=await api(`/api/workflows/${workflowId()}/prompt/test`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({text:sample,source:'Prompt test'})});$('#testResult').innerHTML=`<div class="success-box">Test completed · ${res.metadata?.elapsed_seconds??0}s · ${res.errors?.length||0} validation issue(s)</div><h4 style="margin:14px 0 8px">Structured result</h4><pre class="code-box">${esc(pretty({data:res.data,provenance:res.provenance,warnings:res.warnings,errors:res.errors}))}</pre>`}catch(e){$('#testResult').innerHTML=`<div class="warning-box">${esc(e.message)}</div>`}}}catch(e){toast(e.message,'error')}}

function channelTargetRowMarkup(platform, channel = {}, sourceGroups = []) {
  const username = String(channel.username || '').replace(/^@+/, '');
  const url = String(channel.url || '');
  const name = String(channel.search_name || channel.name || '');
  const group = sourceGroups.find(item => String(item.id) === String(channel.source_group_id || ''));
  const groupLabel = String(channel.source_group_label || group?.label || '');
  return `<tr class="channel-target-row" data-platform="${platform}">
    <td><input class="input channel-target-input" data-channel-field="username" value="${esc(username)}" placeholder="@channel_username" autocomplete="off" aria-label="${platform} username or ID"></td>
    <td><input class="input channel-target-input" data-channel-field="url" type="url" value="${esc(url)}" placeholder="Auto-created when blank" aria-label="Optional ${platform} channel URL"></td>
    <td><input class="input channel-target-input" data-channel-field="name" value="${esc(name)}" placeholder="Uses username when blank" aria-label="Optional display name"></td>
    <td><input class="input channel-target-input" data-channel-field="source_group_label" list="sourceGroupOptions" maxlength="80" value="${esc(groupLabel)}" placeholder="Optional · choose or type a group" aria-label="Optional source group"></td>
    <td><button type="button" class="btn btn-quiet btn-sm channel-target-remove" data-remove-channel-row title="Remove target">Remove</button></td>
  </tr>`;
}
function renderChannelTargetRows(platform, channels, sourceGroups = []) {
  const rows = Array.isArray(channels) && channels.length ? channels : [{}];
  return rows.map(channel => channelTargetRowMarkup(platform, channel, sourceGroups)).join('');
}
function readChannelTargetRows(platform) {
  const host = $(`#${platform}TargetRows`);
  if (!host) throw new Error(`The ${platform} target table is unavailable. Reopen Sources & Collection.`);
  const channels = [];
  $$('tr.channel-target-row', host).forEach((row, index) => {
    const value = key => row.querySelector(`[data-channel-field="${key}"]`)?.value?.trim() || '';
    const username = value('username').replace(/^@+/, '');
    const url = value('url');
    const name = value('name');
    const source_group_label = value('source_group_label');
    if (!username) {
      if (url || name || source_group_label) throw new Error(`${platform} target row ${index + 1}: username / channel ID is required. URL, display name and source group are optional.`);
      return;
    }
    if (!/^[A-Za-z0-9_]{2,64}$/.test(username)) {
      throw new Error(`${platform} target row ${index + 1}: enter a public username / ID using 2–64 letters, numbers or underscores.`);
    }
    channels.push({ username, url, search_name: name, source_group_label });
  });
  return channels;
}
function sourceGroupIdForLabel(label, usedIds) {
  const text = String(label || '').trim();
  let slug = text.normalize('NFKD').toLowerCase().replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
  if (!slug) {
    let hash = 2166136261;
    for (const char of text) { hash ^= char.codePointAt(0); hash = Math.imul(hash, 16777619); }
    slug = `custom-${(hash >>> 0).toString(16)}`;
  }
  let candidate = `group-${slug}`.slice(0, 64);
  let suffix = 2;
  while (usedIds.has(candidate.toLowerCase())) {
    const tail = `-${suffix++}`;
    candidate = `group-${slug}`.slice(0, 64 - tail.length) + tail;
  }
  usedIds.add(candidate.toLowerCase());
  return candidate;
}
function prepareSourceGroupSettings(existingGroups, telegramChannels, rubikaChannels) {
  const groups = [];
  const byLabel = new Map();
  const usedIds = new Set();
  for (const item of (Array.isArray(existingGroups) ? existingGroups : [])) {
    const label = String(item?.label || '').trim();
    if (!label || byLabel.has(label.toLocaleLowerCase())) continue;
    let id = String(item?.id || '').trim();
    if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(id) || usedIds.has(id.toLowerCase())) id = sourceGroupIdForLabel(label, usedIds);
    else usedIds.add(id.toLowerCase());
    const group = { id, label };
    groups.push(group);
    byLabel.set(label.toLocaleLowerCase(), group);
  }
  const resolveChannels = channels => channels.map(channel => {
    const label = String(channel.source_group_label || '').trim();
    if (!label) return { ...channel, source_group_id: null };
    const key = label.toLocaleLowerCase();
    let group = byLabel.get(key);
    if (!group) {
      group = { id: sourceGroupIdForLabel(label, usedIds), label };
      groups.push(group);
      byLabel.set(key, group);
    }
    const { source_group_label, ...target } = channel;
    return { ...target, source_group_id: group.id };
  });
  return {
    source_groups: groups,
    telegram_channels: resolveChannels(telegramChannels),
    rubika_channels: resolveChannels(rubikaChannels),
  };
}
function wireChannelTargetTables() {
  for (const [platform, addButtonId] of [['telegram', 'addTelegramTarget'], ['rubika', 'addRubikaTarget']]) {
    const host = $(`#${platform}TargetRows`);
    const addButton = $(`#${addButtonId}`);
    if (!host || !addButton) continue;
    addButton.addEventListener('click', () => {
      if (host.querySelectorAll('tr.channel-target-row').length >= 100) {
        toast('A maximum of 100 targets is allowed for each platform.', 'error');
        return;
      }
      host.insertAdjacentHTML('beforeend', channelTargetRowMarkup(platform));
      host.querySelector('tr:last-child [data-channel-field="username"]')?.focus();
    });
    host.addEventListener('click', event => {
      const removeButton = event.target.closest('[data-remove-channel-row]');
      if (!removeButton) return;
      removeButton.closest('tr')?.remove();
      if (!host.querySelector('tr.channel-target-row')) {
        host.insertAdjacentHTML('beforeend', channelTargetRowMarkup(platform));
      }
    });
  }
}

async function renderSources(){const cfg=state.config;const collector=await api(`/api/workflows/${workflowId()}/collector`);state.collectorSourceGroups=collector.source_groups||[];state.collectionPolicyDraft=JSON.parse(JSON.stringify(collector.collection_policy||{mode:collector.filter_mode||'all',logic:'all',rules:[]}));$('#view-sources').innerHTML=`${pageHead('INPUTS & CONNECTORS','Bring your data in','Start with copy/paste, file imports, Telegram, Rubika or a custom website connector. All sources feed the same raw-message inbox and extraction workflow.',`<button class="btn btn-secondary" data-nav="inbox">Open inbox</button>`)}
<div class="grid two-col"><div class="card"><div class="card-head"><h3>Paste messages</h3><span class="tag green">Fastest way to test</span></div><p class="muted">Paste one message or many. By default, blank lines separate individual messages. The source text is preserved.</p><textarea id="pasteArea" class="input" style="min-height:230px" placeholder="Paste raw messages here…\n\nA second message starts after a blank line."></textarea><div class="form-grid" style="margin-top:10px"><div class="field"><label>Source label</label><input id="pasteSource" class="input" value="Pasted messages"></div><div class="field"><label>Optional source date</label><input id="pasteDate" class="input" placeholder="1405.08.17 or 2026-11-08"></div></div><button class="btn btn-primary" id="addPasted" style="margin-top:13px">＋ Add messages to inbox</button></div>
<div class="card"><div class="card-head"><h3>Upload files</h3><span class="tag">32 MB max</span></div><div class="dropzone" id="dropzone" role="button" tabindex="0" aria-label="Choose or drop files"><div class="upload-icon">⇧</div><b>Drop a file here</b><small>or choose a file from your computer</small><button type="button" class="btn btn-secondary" id="chooseFile" style="margin-top:12px">Browse files</button><small class="upload-formats">TXT · CSV · XLSX · XLSM · XLS · JSON · ZIP of TXT files · 32 MB maximum</small><input type="file" id="fileUpload" accept=".txt,.csv,.xlsx,.xlsm,.xls,.json,.zip" hidden></div><div id="uploadResult" style="margin-top:12px"></div><div class="hint-box" style="margin-top:14px"><b>How imported rows are read</b><br>We look for columns such as <code>Full Message</code>, <code>message</code>, <code>text</code> or <code>متن کامل پیام</code>. If no text column is found, each row is passed as a JSON object for the LLM to interpret.</div></div></div>
<div class="card universal-web-card" style="margin-top:15px"><div class="card-head"><div><div class="eyebrow">UNIVERSAL CONNECTOR STUDIO</div><h2>Web application collectors</h2><p class="muted">Build reusable collectors for browser-based messengers, CRMs, forums, dashboards, portals and other web applications. No prebuilt integration is required when the site exposes usable DOM content.</p></div><span class="tag violet">Custom DOM connectors</span></div>
<div class="universal-benefit-grid"><div><b>01 · Inspect</b><small>Paste exact HTML or open a visual browser inspector.</small></div><div><b>02 · Configure</b><small>Use detected selectors, your own CSS, or AI assistance.</small></div><div><b>03 · Verify</b><small>Preview real matches before saving or collecting.</small></div></div>
<div class="connector-blueprints"><div class="card-head"><div><h3>Platform connector examples</h3><p class="muted">Inspect how Telegram and Rubika expose message structures. These examples use the same concepts you map in a custom website connector.</p></div><span class="tag">Learning references</span></div><div class="grid two-col"><details class="connector-blueprint"><summary><b>Telegram Web</b><span class="muted">Example message structure</span></summary><div class="blueprint-fields"><div><small>Application entry</small><code>https://web.telegram.org/</code></div><div><small>Conversation route pattern</small><code>https://web.telegram.org/k/#@{username}</code></div><div><small>Message root</small><code>div.message</code></div><div><small>Message text</small><code>span.translatable-message</code></div><div><small>Date marker</small><code>.i18n</code></div><div><small>Signed-in indicator</small><code>div.input-search, .sidebar-header</code></div></div><p class="help">The message root repeats once per post. Text is read from the translatable-message child; date labels and message metadata provide the timeline. The actual collector also verifies the active channel before capture.</p></details><details class="connector-blueprint"><summary><b>Rubika Web</b><span class="muted">Example message structure</span></summary><div class="blueprint-fields"><div><small>Application entry</small><code>https://web.rubika.ir/</code></div><div><small>Conversation route pattern</small><code>https://web.rubika.ir/#@{username}</code></div><div><small>Message root</small><code>.message-item, div[class*="message"]</code></div><div><small>Message text</small><code>.message-text, .text-content</code></div><div><small>Timestamp</small><code>.message-time, .message-date</code></div><div><small>Signed-in indicator</small><code>ul.chatlist, .chat-list</code></div></div><p class="help">Rubika may expose different wrapper classes across views. The collector uses a broader root candidate set and validates repeated message blocks before scanning.</p></details></div><div class="hint-box">For another messenger or website, open <b>Build a web connector</b> and map its own message root, text, timestamp, identity and scroll behavior. Do not copy these selectors unless the target page actually uses them.</div></div>
<div class="page-actions" style="margin:14px 0"><button class="btn btn-primary" id="newWebConnector">＋ Build a web connector</button><button class="btn btn-secondary" id="importWebConnector">Import connector JSON</button><input type="file" id="webConnectorImportFile" accept=".json,application/json" hidden><span class="help">Connectors are saved per workflow. Browser login sessions stay local on this computer.</span></div>
<div id="webConnectorList"><div class="muted">Loading saved web connectors…</div></div>
<div id="webConnectorBuilder" class="web-builder" hidden>
  <div class="web-builder-head"><div><div class="eyebrow">CONNECTOR WORKBENCH</div><h2 id="wcBuilderTitle">Create a web connector</h2><p class="muted">Work from real page evidence. You can save a draft before the selectors are complete.</p></div><button class="btn btn-quiet" id="wcCloseBuilder">Close</button></div>
  <div class="web-stage"><span class="web-stage-num">1</span><div><b>Identify the website</b><small>Describe the source and the data you want to collect.</small></div></div>
  <div class="form-grid"><div class="field"><label>Connector name</label><input id="wcName" class="input" placeholder="e.g. Customer support inbox"></div><div class="field"><label>Website URL</label><input id="wcUrl" class="input" type="url" placeholder="https://web.example.com/inbox"></div></div>
  <div class="form-grid" style="margin-top:10px"><div class="field"><label>Channel / conversation display name · optional</label><input id="wcChannelName" class="input" placeholder="e.g. Channel name, group title or inbox name"><small class="help">Used as a fallback search label. Stable identifiers below take priority and avoid duplicate-name ambiguity.</small></div><div class="field"><label>Direct channel / conversation URL · optional</label><input id="wcTargetUrl" class="input" type="url" placeholder="https://example.com/channel-or-conversation"><small class="help">If the target is not already open, Shadi navigates here before searching. Only configure a URL you trust.</small></div></div>
  <div class="field" style="margin-top:10px"><label>In-app target route template · optional</label><input id="wcTargetUrlTemplate" class="input" placeholder="{app_origin}/#/rooms/{username}"><small class="help">Use this when a public/canonical channel URL differs from the route used inside the logged-in web app. Available tokens: {app_origin}, {app_url}, {username}, {platform_id}, {name}, {target_url}. Leave blank to use a connector preset or the direct URL. Use {target_url} to force the canonical URL unchanged. A site preset may supply an editable default.</small></div>
  <div class="form-grid" style="margin-top:10px"><div class="field"><label>Username / handle · optional</label><input id="wcChannelUsername" class="input" placeholder="e.g. @channelname"><small class="help">Compared with the current URL, active identity and search-result links/attributes.</small></div><div class="field"><label>Platform-specific ID · optional</label><input id="wcChannelId" class="input" placeholder="e.g. 123456789, room-42, channel_abc"><small class="help">Prefer a stable platform ID when the site exposes one in the DOM.</small></div></div>
  <div class="form-grid" style="margin-top:10px"><div class="field"><label>Active identity CSS selector · optional</label><input id="wcIdentitySelector" class="input" placeholder="e.g. .chat-header [data-peer-id]"><small class="help">Select an element that belongs to the open conversation header, not the sidebar search result.</small></div><div class="field"><label>Identity attribute</label><input id="wcIdentityAttribute" class="input" value="data-peer-id" placeholder="data-peer-id"><small class="help">Attribute to read from the active identity selector; use textContent or innerText for visible labels.</small></div></div>
  <div class="form-grid" style="margin-top:10px"><div class="field"><label>Search input selector · optional</label><input id="wcSearchInput" class="input" placeholder="e.g. input[placeholder*=Search]"><small class="help">Leave blank to let the collector inspect common search controls.</small></div><div class="field"><label>Search result selector · optional</label><input id="wcSearchResult" class="input" placeholder="e.g. .search-result, [role=option]"><small class="help">Use when the site has unusual result markup. Stable IDs/handles distinguish duplicate display names.</small></div></div>
  <div class="field" style="margin-top:10px"><label class="toggle-row"><input id="wcPersistSession" type="checkbox" checked> Keep this connector's login between launches</label><small class="help">When enabled, Chromium keeps this connector's cookies, local storage and site cache in its local browser profile. Turning this off creates a temporary profile that is deleted when the browser closes.</small></div>
  <div class="field" style="margin-top:10px"><label>What exactly do you want to collect?</label><textarea id="wcIntent" class="input" rows="2" placeholder="Example: Each conversation message, its text, sender, timestamp and attached file links. Start with older messages and scroll upward to load history."></textarea><small class="help">This brief guides AI assistance. It does not replace HTML evidence or validation.</small></div>
  <div class="divider"></div>
  <div class="web-stage"><span class="web-stage-num">2</span><div><b>Pick elements directly in the source browser</b><small>Recommended · no HTML copying required. Open the browser, sign in, open the target conversation, then pick the message elements you want to collect.</small></div></div>
  <div class="web-guided-picker"><div class="web-guided-picker-head"><b>Guided visual mapping</b><span class="tag violet">Recommended · no HTML copy/paste</span></div><p class="muted">First click a Pick button, then click the matching element in Chromium. For the message root, click anywhere inside one representative message. For text, click actual message text—not an emoji, link or timestamp. For timestamp, click the time element itself. Shadi compares repeated messages and fills reusable selectors automatically. If the browser is not open, the first Pick click opens it; sign in, open the conversation, wait for Browser: ready, then press Pick again.</p><div class="web-guided-pick-actions"><button type="button" class="btn btn-secondary btn-sm" data-wc-pick="root">◎ Pick message root</button><button type="button" class="btn btn-secondary btn-sm" data-wc-pick="text">T Pick message text</button><button type="button" class="btn btn-quiet btn-sm" data-wc-pick="timestamp">◷ Pick timestamp</button><button type="button" class="btn btn-quiet btn-sm" data-wc-pick="sender">♙ Pick sender</button><button type="button" class="btn btn-quiet btn-sm" data-wc-pick="message_id"># Pick message ID</button><button type="button" class="btn btn-quiet btn-sm" data-wc-pick="attachment">↗ Pick attachment</button></div><div id="wcPickStatus" class="help" aria-live="polite">Choose Pick message root first. You can map other fields afterward; sender, ID and attachments are optional.</div></div>
  <details class="web-evidence-advanced"><summary>Alternative: paste HTML for AI-assisted analysis (optional)</summary><p class="muted">Use this only when visual picking is unavailable or the page has an unusual structure. HTML samples may contain private message content. AI analysis sends them to your configured model only after you enable the consent checkbox.</p><div class="web-evidence-grid"><div class="field"><label>Individual message HTML · outerHTML</label><textarea id="wcIndividualHtml" class="input web-code-input" placeholder="Paste the complete outerHTML of one message element…"></textarea><small class="help">Right-click a message → Inspect → right-click its highlighted HTML node → Copy → Copy outerHTML.</small></div><div class="field"><label>Surrounding list HTML · recommended</label><textarea id="wcListHtml" class="input web-code-input" placeholder="Paste the parent container with at least 2–3 repeated messages…"></textarea><small class="help">Select the parent that contains multiple messages. This helps verify message boundaries.</small></div></div><div class="page-actions web-tool-actions"><button class="btn btn-secondary" id="analyzeWebHtml">⌕ Analyze HTML structure</button><label class="web-consent"><input type="checkbox" id="wcAiConsent"> I understand these HTML samples may contain private content and will be sent to my configured LLM.</label><button class="btn btn-primary" id="aiWebConnector">✦ AI: build configuration</button></div><div id="wcAnalysis" class="web-analysis" aria-live="polite"></div></details>
  <div class="divider"></div>
  <div class="web-stage"><span class="web-stage-num">3</span><div><b>Review and configure the detected selectors</b><small>Visual picks fill these fields automatically. Check the repeated root count and preview before saving the connector.</small></div></div>
  <div class="field"><label>Message root selector · required</label><div class="web-selector-row"><input id="wcRoot" class="input" placeholder="e.g. [data-message-id] or .message-item"><button class="btn btn-quiet btn-sm" data-wc-apply="root">Use selected element</button></div><small class="help">This must match one element per message, not the entire conversation panel or the text inside one message.</small></div>
  <div class="web-field-mapping">
    <div class="web-mapping-row"><div><b>Message text</b><small>Actual message body; required for collection</small></div><input id="wcText" class="input" placeholder="e.g. .message-content"><select id="wcTextAttr" class="input"><option>textContent</option><option>innerText</option></select><button class="btn btn-quiet btn-sm" data-wc-apply="text">Use selected</button></div>
    <div class="web-mapping-row"><div><b>Sender</b><small>Author or participant name</small></div><input id="wcSender" class="input" placeholder="e.g. .message-author"><select id="wcSenderAttr" class="input"><option>textContent</option><option>innerText</option><option>title</option><option>aria-label</option></select><button class="btn btn-quiet btn-sm" data-wc-apply="sender">Use selected</button></div>
    <div class="web-mapping-row"><div><b>Timestamp</b><small>Prefer datetime or data-time attributes when present</small></div><input id="wcTimestamp" class="input" placeholder="e.g. time"><select id="wcTimestampAttr" class="input"><option>datetime</option><option>data-time</option><option>data-timestamp</option><option>textContent</option><option>title</option></select><button class="btn btn-quiet btn-sm" data-wc-apply="timestamp">Use selected</button></div>
    <div class="web-mapping-row"><div><b>Message ID</b><small>Stable unique identifier, if the site exposes one</small></div><input id="wcMessageId" class="input" placeholder="e.g. :root"><select id="wcMessageIdAttr" class="input"><option>data-message-id</option><option>id</option><option>data-id</option><option>textContent</option></select><button class="btn btn-quiet btn-sm" data-wc-apply="message_id">Use selected</button></div>
    <div class="web-mapping-row"><div><b>Attachments</b><small>Optional file, image or link elements</small></div><input id="wcAttachment" class="input" placeholder="e.g. a.attachment"><select id="wcAttachmentAttr" class="input"><option>href</option><option>src</option><option>alt</option><option>textContent</option></select><button class="btn btn-quiet btn-sm" data-wc-apply="attachment">Use selected</button></div>
  </div>
  <div class="divider"></div>
  <div class="web-stage"><span class="web-stage-num">4</span><div><b>Choose how to navigate the source</b><small>Collection strategy controls how older or additional messages are loaded. It is separate from the selectors above.</small></div></div>
  <div class="form-grid"><div class="field"><label>Navigation strategy</label><select id="wcNavStrategy" class="input"><option value="manual">Manual · capture currently loaded messages only</option><option value="scroll_container">Scroll a message panel</option><option value="infinite_scroll">Infinite scroll · auto-detect the message panel</option><option value="load_more">Click a “Load more” button repeatedly</option><option value="pagination">Previous / next page links</option></select><small class="help">Choose based on how this website loads older or additional content.</small></div><div class="field"><label>Date-range behavior</label><select id="wcDateRangeMode" class="input"><option value="auto">Automatic · scroll when a date range is requested</option><option value="manual">Manual · only use currently loaded messages</option></select><small class="help">Automatic mode promotes a manual connector to message-aware scrolling for date-range collection. It does not change visible-only tests.</small></div><div class="field"><label>Scroll direction</label><select id="wcDirection" class="input"><option value="up">Up · older messages</option><option value="down">Down · newer messages</option></select></div><div class="field"><label>Scroll container selector · optional</label><input id="wcScrollSelector" class="input" placeholder="e.g. .conversation-scroll-area"><small class="help">When blank, Shadi ranks scrollable elements by how many mapped messages they contain.</small></div><div class="field"><label>Load-more / pagination action selector</label><input id="wcButtonSelector" class="input" placeholder="e.g. button.load-more"><small class="help">Used for click-to-load strategies.</small></div><div class="field"><label>Previous-page link selector</label><input id="wcPreviousPage" class="input" placeholder="e.g. a.history-previous"><small class="help">Used for date-aware pagination when the website exposes a real link.</small></div><div class="field"><label>Next-page link selector</label><input id="wcNextPage" class="input" placeholder="e.g. a.history-next"><small class="help">Required with Previous-page for date-bounded pagination.</small></div></div>
  <div class="divider"></div><h4>Adaptive navigation timing</h4><p class="muted">Adaptive mode observes DOM changes and message growth. Fast sites are scanned sooner; slow sites receive progressively longer wait windows. Use fixed mode only when a site needs a predictable delay.</p>
  <div class="form-grid"><div class="field"><label>Wait behavior</label><select id="wcWaitMode" class="input"><option value="adaptive">Adaptive · react to page loading</option><option value="fixed">Fixed · always wait the configured duration</option></select></div><div class="field"><label>Initial / fixed wait (ms)</label><input id="wcWait" class="input" type="number" min="250" max="10000" value="1200"></div><div class="field"><label>Minimum adaptive wait (ms)</label><input id="wcMinWait" class="input" type="number" min="100" max="5000" value="250"></div><div class="field"><label>Maximum adaptive wait (ms)</label><input id="wcMaxWait" class="input" type="number" min="100" max="15000" value="8000"></div><div class="field"><label>DOM quiet period (ms)</label><input id="wcStableWait" class="input" type="number" min="50" max="2500" value="350"></div><div class="field"><label>Scroll step · viewport ratio</label><input id="wcScrollStep" class="input" type="number" min="0.2" max="1.5" step="0.05" value="0.78"><small class="help">0.78 means 78% of the message panel height. Lower it if virtualized sites skip items.</small></div><div class="field"><label>Fixed scroll amount · optional px</label><input id="wcScrollPx" class="input" type="number" min="0" max="10000" value="0"><small class="help">0 uses the viewport ratio above.</small></div><div class="field"><label>Stop after consecutive idle cycles</label><input id="wcMaxIdle" class="input" type="number" min="1" max="20" value="6"></div><div class="field"><label>Timestamp timezone · IANA</label><input id="wcTimezone" class="input" placeholder="UTC or Asia/Tehran" value="UTC"><small class="help">Used to interpret timestamp dates during date-range pagination.</small></div><div class="field"><label>Maximum navigation cycles per direction</label><input id="wcMaxScrolls" class="input" type="number" min="1" max="500" value="30"></div></div>
  <div class="hint-box">Virtualized message lists need incremental capture: older DOM nodes may disappear as you scroll. Agent Shadi's browser collector scans and deduplicates after each navigation step, instead of assuming the entire history stays in the page.</div>
  <div class="divider"></div>
  <div class="web-stage"><span class="web-stage-num">5</span><div><b>Validate, save and test in a real browser</b><small>AI output is only a proposal. Validation must pass against your sample before you trust the connector.</small></div></div>
  <div class="page-actions"><button class="btn btn-secondary" id="validateWebConnector">✓ Validate selectors against HTML</button><button class="btn btn-primary" id="saveWebConnector">Save connector</button></div>
  <div id="wcValidation" class="web-analysis"></div>
  <div class="divider"></div>
  <div class="web-stage"><span class="web-stage-num">6</span><div><b>Live browser inspection and collection</b><small>Launch the local Chromium profile for this connector and sign in once. Return to Step 3 and use a Pick button; Shadi arms the browser selection mode and fills the selector field automatically. The selection tool does not require Alt.</small></div></div>
  <div class="page-actions"><button class="btn btn-primary" id="startWebInspector" disabled>1 · Open source browser</button><button class="btn btn-quiet" id="stopWebInspector" disabled>Stop browser session</button></div>
  <div id="wcInspectorStatus" class="web-analysis"></div>
  <div class="card" style="margin:12px 0;padding:14px;background:var(--surface-2)"><div class="card-head"><div><div class="eyebrow">ADAPTIVE SOURCE AGENT</div><h3>Let Shadi inspect this page</h3><p class="muted">Shadi observes visible controls and repeated content, then takes one evidence-grounded step. Sign-in and sensitive actions remain under your control.</p></div><span class="tag violet">Evidence-driven</span></div><div class="page-actions"><button class="btn btn-secondary" id="wcAgentObserve" disabled>◎ Inspect live page</button></div><div class="field" style="margin-top:10px"><label>Acquisition goal</label><textarea id="wcAgentGoal" class="input" rows="2">Find the intended content area and identify repeated items that can be captured. Do not send messages, submit forms, delete, publish or change account settings.</textarea></div><label class="check-row" style="margin:10px 0"><input type="checkbox" id="wcAgentConsent"> I authorize sending the visible page snapshot to my configured model for this step. Page text may contain private information.</label><div class="page-actions"><button class="btn btn-primary" id="wcAgentStep" disabled>✦ Ask Shadi to take next step</button></div><div id="wcAgentResult" class="web-analysis" style="margin-top:10px"></div></div>
  <div class="form-grid"><div class="field"><label>Maximum messages to collect</label><input id="wcMaxMessages" class="input" type="number" min="1" max="10000" value="100"></div><div class="field"><label>Collection actions</label><div class="page-actions"><button class="btn btn-secondary" id="captureWebVisible" disabled>Test capture · loaded messages</button><button class="btn btn-primary" id="collectWebHistory" disabled>2 · Collect message history</button></div></div></div>
  <div id="wcCaptureResult" class="web-analysis"></div>
  <div class="divider"></div><details><summary>Advanced · inspect or import the connector JSON</summary><p class="muted">This is a portable configuration only. It does not include passwords, cookies, browser profiles or HTML evidence.</p><textarea id="wcJsonEditor" class="input web-code-input" spellcheck="false" placeholder="Connector JSON appears here after saving."></textarea><div class="page-actions"><button class="btn btn-quiet" id="wcApplyJson">Apply JSON to editor</button><button class="btn btn-quiet" id="wcExportJson">Export JSON</button></div></details>
</div></div>
<div class="card" style="margin-top:15px"><div class="card-head"><h3>Telegram & Rubika platform examples</h3><span class="tag violet">Platform connectors</span></div><p class="muted">Add one row for each Telegram or Rubika target. A collection run processes every saved target on the selected platform, one after another. Shadi opens the platform's official web app and waits for you to manually select each intended channel; it never searches for or switches channels automatically. After selecting a channel, position its history near the requested end date and press Continue collection. Browser sessions stay on this computer.</p><div class="channel-target-grid"><datalist id="sourceGroupOptions">${(collector.source_groups||[]).map(group=>`<option value="${esc(group.label)}"></option>`).join('')}</datalist>
  <section class="card channel-target-card">
    <div class="card-head"><div><h3>Telegram targets</h3><small class="help">Add the channels you want this workflow to collect.</small></div><span class="tag violet">Telegram</span></div>
    <p class="muted">The username / channel ID is the only required value. The URL and display name are optional. Source groups are shared by Telegram and Rubika; choose an existing group or type a new label. New labels become reusable choices when you save. Leaving it blank is valid.</p>
    <div class="channel-target-table-wrap"><table class="channel-target-table" aria-label="Telegram channel targets"><thead><tr><th>Username / ID <span class="required-mark">*</span><small>Required · e.g. @my_channel</small></th><th>Channel URL<small>Optional · auto-generated</small></th><th>Display name<small>Optional · defaults to username</small></th><th>Source group<small>Optional · choose existing or type a new label</small></th><th></th></tr></thead><tbody id="telegramTargetRows">${renderChannelTargetRows('telegram',collector.telegram_channels,collector.source_groups||[])}</tbody></table></div>
    <div class="channel-target-actions"><button type="button" class="btn btn-secondary btn-sm" id="addTelegramTarget">＋ Add Telegram target</button><small>One row per public channel. Up to 100 targets.</small></div>
  </section>
  <section class="card channel-target-card">
    <div class="card-head"><div><h3>Rubika targets</h3><small class="help">Add the channels you want this workflow to collect.</small></div><span class="tag violet">Rubika</span></div>
    <p class="muted">The username / channel ID is the only required value. The URL and display name are optional. Source groups are shared by Telegram and Rubika; choose an existing group or type a new label. New labels become reusable choices when you save. Leaving it blank is valid.</p>
    <div class="channel-target-table-wrap"><table class="channel-target-table" aria-label="Rubika channel targets"><thead><tr><th>Username / ID <span class="required-mark">*</span><small>Required · e.g. @my_channel</small></th><th>Channel URL<small>Optional · auto-generated</small></th><th>Display name<small>Optional · defaults to username</small></th><th>Source group<small>Optional · choose existing or type a new label</small></th><th></th></tr></thead><tbody id="rubikaTargetRows">${renderChannelTargetRows('rubika',collector.rubika_channels,collector.source_groups||[])}</tbody></table></div>
    <div class="channel-target-actions"><button type="button" class="btn btn-secondary btn-sm" id="addRubikaTarget">＋ Add Rubika target</button><small>One row per public channel. Up to 100 targets.</small></div>
  </section>
</div><div class="collection-policy-card" style="margin-top:14px"><div class="card-head"><div><h3>Workflow-wide collection policy</h3><p class="muted">Applies to Telegram, Rubika, custom web connectors, pasted messages and uploaded files in this workflow. It decides what enters extraction; it never deletes source messages.</p></div><span class="tag green">Raw capture preserved</span></div><div class="form-grid"><div class="field"><label>What should enter the extraction queue?</label><select id="collectionPolicyMode" class="input"><option value="all">Capture all · no content filtering</option><option value="include">Keep only messages matching my rules</option><option value="exclude">Exclude messages matching my rules</option><option value="real_estate">Real-estate preset · built-in classifier</option></select><small class="help">Use Capture all for general-purpose datasets. The real-estate preset is optional and is not applied to other workflows unless selected.</small></div><div class="field"><label>Save source and policy settings</label><button id="saveChannels" class="btn btn-secondary">Save collection settings</button></div></div><div id="collectionPolicyHelp" class="hint-box" style="margin:8px 0 12px"></div><div id="collectionRuleEditor" class="collection-rule-editor"><div class="field"><label>How should the conditions be combined?</label><select id="collectionRuleLogic" class="input"><option value="all">ALL conditions must match</option><option value="any">ANY condition may match</option></select></div><div id="collectionPolicyRules"></div><button class="btn btn-quiet btn-sm" type="button" id="addCollectionRule">＋ Add condition</button></div><div class="collection-retention-note"><b>Important: unmatched messages are held, not thrown away.</b><span>Telegram/Rubika save every message found in the selected channels and date range to complete day archives before applying this policy. Pasted, uploaded and browser-captured items remain in the workflow inbox. Non-matches appear as <code>filtered</code>, stay inspectable and can be manually queued later.</span></div></div><div class="divider"></div><div class="collection-start-requirements"><b>Required to start a collection</b><span>Telegram / Rubika: choose a platform, add at least one target in its table, and enter both start and end dates. Web: choose a saved connector, open its browser session, and enter both dates.</span><small>Optional: Telegram / Rubika channel URL, display name, custom date format and automatic AI extraction. A model is only needed when automatic extraction is enabled; raw message collection does not require one.</small></div><h3>Run collection</h3><div class="form-grid"><div class="field"><label>Platform</label><select id="collectPlatform" class="input"><option value="telegram">Telegram only</option><option value="rubika">Rubika only</option><option value="web">Saved web connector (Eitaa / custom)</option></select></div><div class="field" id="collectWebConnectorField" style="display:none"><label>Web connector</label><select id="collectWebConnector" class="input"><option value="">Choose a saved connector…</option></select><small class="help">Use a saved connector. Open the browser, manually select one channel/page, then collect only that active page.</small></div><div class="field" id="collectWebChannelField" style="display:none"><label>Display name override · optional</label><input id="collectWebChannelName" class="input" placeholder="Leave blank to use saved identity settings"><small class="help">Leave blank to use the connector's saved direct URL, username or platform ID. This field only overrides its display name.</small></div><div class="field" id="collectWebMaxMessagesField" style="display:none"><label>Maximum messages</label><input id="collectWebMaxMessages" class="input" type="number" min="1" max="10000" value="1000"><small class="help">Safety cap for this run.</small></div><div class="field" id="collectWebBrowserField" style="display:none"><label>Saved browser session</label><button id="openCollectWebBrowser" type="button" class="btn btn-primary">1 · Open source browser</button><div id="collectWebBrowserStatus" class="help" role="status">Open the saved website. Sign in if needed, then manually open the one channel/page you want to collect.</div></div><div class="field"><label>Calendar / date system</label><select id="collectDateSystem" class="input"><option value="jalali" ${(!collector.date_system||collector.date_system==='jalali')?'selected':''}>Jalali calendar</option><option value="gregorian" ${collector.date_system==='gregorian'?'selected':''}>Gregorian calendar (ISO)</option><option value="auto" ${collector.date_system==='auto'?'selected':''}>Auto-detect Jalali or Gregorian</option><option value="custom" ${collector.date_system==='custom'?'selected':''}>Custom date format</option></select><small class="help">Choose how YOU enter the date range. Dates are normalized internally for collection.</small></div><div class="field" id="customDateFormatField" style="${collector.date_system==='custom'?'':'display:none'}"><label>Custom date format</label><input id="collectDateFormat" class="input" value="${esc(collector.custom_date_format||'%d/%m/%Y')}" placeholder="%d/%m/%Y"><small class="help">Uses Python date codes, e.g. %d/%m/%Y or %Y.%m.%d.</small></div><div class="field"><label id="collectStartLabel">Start date</label><input id="collectStart" class="input" placeholder="${collector.date_system==='gregorian'?'2026-11-01':collector.date_system==='custom'?'01/11/2026':'1405.08.01'}"></div><div class="field"><label id="collectEndLabel">End date</label><input id="collectEnd" class="input" placeholder="${collector.date_system==='gregorian'?'2026-11-09':collector.date_system==='custom'?'09/11/2026':'1405.08.17'}"></div><div class="field"><label class="toggle-row"><input id="autoProcess" type="checkbox" ${collector.auto_process===true?'checked':''}> After capture, automatically send queued messages to AI</label><small class="help">Off by default: collection stores raw messages in Inbox only. Turn this on only when you want an automatic batch extraction immediately after collection.</small><button id="runCollector" class="btn btn-primary">▶ Start collection</button></div></div><div class="hint-box" id="dateSystemHelp" style="margin-top:10px">Jalali example: 1405.08.01. You can switch to Gregorian or define your own input pattern. The collector's internal dates are normalized so sorting and daily grouping stay consistent.</div><div id="collectorStatus" style="margin-top:14px"></div></div>`;
  wireChannelTargetTables();await renderUniversalConnectors();wireUniversalCollectorUI();
  $('#addPasted').onclick=async()=>{try{const d=await api(`/api/workflows/${workflowId()}/messages/paste`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({text:$('#pasteArea').value,source:$('#pasteSource').value,posted_at:$('#pasteDate').value||null})});toast(`${d.added} captured · ${d.queued||0} queued · ${d.filtered||0} held · ${d.duplicates} duplicates`);$('#pasteArea').value='';await refreshWorkflow();}catch(e){toast(e.message,'error')}};
  const uploadFile=async file=>{if(!file)return;const result=$('#uploadResult');if(file.size>32*1024*1024){result.innerHTML='<div class="warning-box">This file exceeds the 32 MB upload limit.</div>';return}const fd=new FormData();fd.append('file',file);result.innerHTML=`<div class="muted">Importing <b>${esc(file.name)}</b>…</div>`;try{const d=await api(`/api/workflows/${workflowId()}/import`,{method:'POST',body:fd});result.innerHTML=`<div class="success-box">Captured ${d.added} messages · ${d.queued||0} queued · ${d.filtered||0} held for review · ${d.duplicates} duplicates from ${esc(d.filename)}</div>`;await refreshWorkflow()}catch(err){result.innerHTML=`<div class="warning-box">${esc(err.message)}</div>`}};
  const fileInput=$('#fileUpload'),dropzone=$('#dropzone');$('#chooseFile').onclick=e=>{e.stopPropagation();fileInput.click()};dropzone.addEventListener('click',e=>{if(e.target!==$('#chooseFile'))fileInput.click()});dropzone.addEventListener('keydown',e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();fileInput.click()}});fileInput.onchange=e=>{uploadFile(e.target.files[0]);e.target.value=''};
  ['dragenter','dragover'].forEach(type=>dropzone.addEventListener(type,e=>{e.preventDefault();e.stopPropagation();dropzone.classList.add('dragover')}));
  ['dragleave','dragend'].forEach(type=>dropzone.addEventListener(type,e=>{e.preventDefault();dropzone.classList.remove('dragover')}));
  dropzone.addEventListener('drop',e=>{e.preventDefault();e.stopPropagation();dropzone.classList.remove('dragover');const file=e.dataTransfer?.files?.[0];if(file)uploadFile(file)});
  wireCollectionPolicyEditor();const dateSystem=$('#collectDateSystem');const updateDateMode=()=>{const mode=dateSystem.value;$('#customDateFormatField').style.display=mode==='custom'?'':'none';const examples={jalali:['1405.08.01','1405.08.17','Jalali example: 1405.08.01.'],gregorian:['2026-11-01','2026-11-09','Gregorian ISO example: 2026-11-09.'],auto:['1405.08.01 or 2026-11-01','1405.08.17 or 2026-11-09','Auto-detect accepts unambiguous Jalali or Gregorian dates. Ambiguous numeric dates require a custom format.'],custom:['01/11/2026','09/11/2026','Custom format example: %d/%m/%Y.']};const ex=examples[mode]||examples.jalali;$('#collectStart').placeholder=ex[0];$('#collectEnd').placeholder=ex[1];$('#dateSystemHelp').textContent=ex[2]+' The dates are normalized internally for collection and daily grouping.';};dateSystem.onchange=updateDateMode;updateDateMode();
  $('#saveChannels').onclick=saveChannels;$('#runCollector').onclick=runCollector;$('#collectPlatform').onchange=updateCollectionPlatformFields;updateCollectionPlatformFields();
  if(state.collectorPoll)clearInterval(state.collectorPoll);state.collectorPoll=setInterval(pollCollector,3000);await pollCollector();}
function wcPayload(){
  const field=(selector,attribute)=>({selector:$('#'+selector)?.value.trim()||'',attribute:$('#'+attribute)?.value||'textContent'});
  const url=$('#wcUrl').value.trim();
  const saved=wcGetSaved(state.activeWebConnectorId);
  const isEitaa=/^https?:\/\/(?:(?:www|web)\.)?eitaa\.com(?:\/|$)/i.test(url)||saved?.config?.site_preset==='eitaa';
  return {name:$('#wcName').value.trim(),url,description:$('#wcIntent').value.trim(),config:{version:1,...(isEitaa?{site_preset:'eitaa'}:{}),session:{persist:$('#wcPersistSession')?.checked!==false},channel:{name:$('#wcChannelName')?.value.trim()||'',target_url:$('#wcTargetUrl')?.value.trim()||'',target_url_template:($('#wcTargetUrlTemplate')?.value.trim()||(/^https?:\/\/web\.eitaa\.com(?:\/|$)/i.test(url)?'{app_origin}/#@{username}':'')),username:$('#wcChannelUsername')?.value.trim().replace(/^@+/, '')||'',platform_id:$('#wcChannelId')?.value.trim()||'',identity_selector:$('#wcIdentitySelector')?.value.trim()||'',identity_attribute:$('#wcIdentityAttribute')?.value.trim()||'data-peer-id',search_input_selector:$('#wcSearchInput')?.value.trim()||'',search_result_selector:$('#wcSearchResult')?.value.trim()||''},root:{method:'css',selector:$('#wcRoot').value.trim()},fields:{text:field('wcText','wcTextAttr'),sender:field('wcSender','wcSenderAttr'),timestamp:field('wcTimestamp','wcTimestampAttr'),message_id:field('wcMessageId','wcMessageIdAttr'),attachment:field('wcAttachment','wcAttachmentAttr')},navigation:{strategy:$('#wcNavStrategy').value,date_range_mode:$('#wcDateRangeMode').value||'auto',scroll_selector:$('#wcScrollSelector').value.trim(),button_selector:$('#wcButtonSelector').value.trim(),previous_page_selector:$('#wcPreviousPage').value.trim(),next_page_selector:$('#wcNextPage').value.trim(),direction:$('#wcDirection').value,wait_ms:Number($('#wcWait').value||1200),wait_mode:$('#wcWaitMode').value,min_wait_ms:Number($('#wcMinWait').value||250),max_wait_ms:Number($('#wcMaxWait').value||8000),stable_ms:Number($('#wcStableWait').value||350),scroll_step_ratio:Number($('#wcScrollStep').value||0.78),scroll_amount_px:Number($('#wcScrollPx').value||0),max_idle_cycles:Number($('#wcMaxIdle').value||6),timestamp_timezone:$('#wcTimezone').value.trim()||'UTC',max_scrolls:Number($('#wcMaxScrolls').value||30)},deduplication:{method:'message_id_or_fingerprint'}}};
}
function wcSetForm(item){
  const d=item||{name:'',url:'',description:'',config:{root:{selector:''},fields:{},navigation:{strategy:'manual',date_range_mode:'auto',direction:'up',wait_ms:1200,max_scrolls:30}}};
  const c=d.config||{},f=c.fields||{},n=c.navigation||{};
  $('#wcName').value=d.name||'';$('#wcUrl').value=d.url||'';$('#wcIntent').value=d.description||'';$('#wcChannelName').value=c.channel?.name||'';$('#wcTargetUrl').value=c.channel?.target_url||'';$('#wcTargetUrlTemplate').value=c.channel?.target_url_template||((/^https?:\/\/web\.eitaa\.com(?:\/|$)/i.test(d.url||''))?'{app_origin}/#@{username}':'');$('#wcChannelUsername').value=c.channel?.username||'';$('#wcChannelId').value=c.channel?.platform_id||'';$('#wcIdentitySelector').value=c.channel?.identity_selector||'';$('#wcIdentityAttribute').value=c.channel?.identity_attribute||'data-peer-id';$('#wcSearchInput').value=c.channel?.search_input_selector||'';$('#wcSearchResult').value=c.channel?.search_result_selector||'';
  $('#wcRoot').value=c.root?.selector||'';
  const map={text:['wcText','wcTextAttr'],sender:['wcSender','wcSenderAttr'],timestamp:['wcTimestamp','wcTimestampAttr'],message_id:['wcMessageId','wcMessageIdAttr'],attachment:['wcAttachment','wcAttachmentAttr']};
  for(const [key,[selector,attr]] of Object.entries(map)){if($('#'+selector))$('#'+selector).value=f[key]?.selector||'';if($('#'+attr)){const value=f[key]?.attribute||({text:'textContent',sender:'textContent',timestamp:'datetime',message_id:'data-message-id',attachment:'href'}[key]);if([...$('#'+attr).options].some(o=>o.value===value))$('#'+attr).value=value;}}
  $('#wcPersistSession').checked=c.session?.persist!==false;$('#wcNavStrategy').value=n.strategy||'manual';$('#wcDateRangeMode').value=n.date_range_mode||'auto';$('#wcScrollSelector').value=n.scroll_selector||'';$('#wcButtonSelector').value=n.button_selector||'';$('#wcPreviousPage').value=n.previous_page_selector||'';$('#wcNextPage').value=n.next_page_selector||'';$('#wcDirection').value=n.direction||'up';$('#wcWaitMode').value=n.wait_mode||'adaptive';$('#wcWait').value=n.wait_ms||1200;$('#wcMinWait').value=n.min_wait_ms||250;$('#wcMaxWait').value=n.max_wait_ms||8000;$('#wcStableWait').value=n.stable_ms||350;$('#wcScrollStep').value=n.scroll_step_ratio||0.78;$('#wcScrollPx').value=n.scroll_amount_px||0;$('#wcMaxIdle').value=n.max_idle_cycles||6;$('#wcTimezone').value=n.timestamp_timezone||(c.site_preset==='eitaa'?'Asia/Tehran':'UTC');$('#wcMaxScrolls').value=n.max_scrolls||30;
  $('#wcJsonEditor').value=pretty(d);$('#wcValidation').innerHTML='';$('#wcAnalysis').innerHTML='';$('#wcCaptureResult').innerHTML='';$('#wcInspectorStatus').innerHTML='';
  $('#startWebInspector').disabled=!state.activeWebConnectorId;$('#stopWebInspector').disabled=true;$('#captureWebVisible').disabled=true;$('#collectWebHistory').disabled=true;if($('#wcAgentObserve'))$('#wcAgentObserve').disabled=true;if($('#wcAgentStep'))$('#wcAgentStep').disabled=true;
}
function populateWebCollectionOptions(){
  const select=$('#collectWebConnector');if(!select)return;
  const current=select.value;
  select.innerHTML='<option value="">Choose a saved connector…</option>'+((state.webConnectors||[]).map(x=>`<option value="${esc(x.id)}">${esc(x.name)} · ${esc(x.config?.navigation?.strategy||'manual')}</option>`).join(''));
  if((state.webConnectors||[]).some(x=>x.id===current))select.value=current;
  else if(state.activeWebConnectorId&&(state.webConnectors||[]).some(x=>x.id===state.activeWebConnectorId))select.value=state.activeWebConnectorId;
  const selected=(state.webConnectors||[]).find(x=>x.id===select.value);if($('#collectWebChannelName'))$('#collectWebChannelName').value=selected?.config?.channel?.name||'';
}
function updateCollectionPlatformFields(){
  const isWeb=$('#collectPlatform')?.value==='web';
  const connector=$('#collectWebConnectorField'),channel=$('#collectWebChannelField'),limit=$('#collectWebMaxMessagesField'),browser=$('#collectWebBrowserField');
  if(connector)connector.style.display=isWeb?'':'none';
  if(channel)channel.style.display=isWeb?'':'none';
  if(limit)limit.style.display=isWeb?'':'none';
  if(browser)browser.style.display=isWeb?'':'none';
  const button=$('#runCollector');if(button)button.textContent=isWeb?'2 · Collect selected date range':'▶ Start collection';
}
async function refreshWebCollectionBrowserStatus(connectorId=$('#collectWebConnector')?.value){
  const host=$('#collectWebBrowserStatus');
  if(!host||!connectorId){if(host)host.textContent='Choose a saved connector, then open its browser session.';return null;}
  try{
    const d=await api(`/api/web-connectors/${connectorId}/inspect/status`);
    const session=d.session||{};
    const profileNote=session.persistent
      ? (session.has_saved_site_data?'Saved browser profile contains browser site-storage data (cookies, local storage, IndexedDB or session storage). The website may still expire or revoke a login.':'Persistent browser profile exists, but no site-storage database has been detected yet. Sign in once and close the browser normally to retain site data.')
      : 'Temporary profile: sign-in data is removed when the browser closes.';
    host.innerHTML=d.status==='ready'?`<span class="tag green">Browser ready</span> Browser is open. ${esc(profileNote)} Shadi checks the configured target URL, username and platform ID against the active conversation before collecting.`:d.status==='failed'?`<span class="tag red">Browser failed</span> ${esc(d.error||'Open the browser again.')}`:`<span class="tag amber">Browser ${esc(d.status||'idle')}</span> ${esc(profileNote)} Open the saved browser session before collecting.`;
    if(session.profile_directory)host.innerHTML+=`<small class="help">Profile: <code>${esc(session.profile_directory)}</code> · ${Number(session.profile_bytes||0).toLocaleString()} bytes tracked</small>`;
    if(['ready','failed','browser_closed','stopped'].includes(d.status)&&state.webCollectionPoll){clearInterval(state.webCollectionPoll);state.webCollectionPoll=null;}
    return d;
  }catch(e){host.textContent='Open the saved browser session before collecting.';return null;}
}
async function openSelectedWebCollectionBrowser(){
  const connectorId=$('#collectWebConnector')?.value;
  if(!connectorId)throw new Error('Choose a saved web connector first.');
  const current=await api(`/api/web-connectors/${connectorId}/inspect/status`);
  if(current.status==='ready'){await refreshWebCollectionBrowserStatus(connectorId);toast('Saved connector browser is already open');return current;}
  const started=await api(`/api/web-connectors/${connectorId}/inspect/start`,{method:'POST'});
  const host=$('#collectWebBrowserStatus');
  if(host)host.innerHTML=`<span class="tag amber">Browser ${esc(started.status||'starting')}</span> Chromium is opening the saved application. Sign in and open the intended conversation; collection checks its active header and stable identity before reading messages.`;
  if(state.webCollectionPoll)clearInterval(state.webCollectionPoll);
  state.webCollectionPoll=setInterval(()=>refreshWebCollectionBrowserStatus(connectorId),1500);
  await refreshWebCollectionBrowserStatus(connectorId);
  toast('Saved web connector browser opened');
  return started;
}
async function renderUniversalConnectors(){
  const box=$('#webConnectorList');if(!box)return;
  try{const d=await api(`/api/workflows/${workflowId()}/web-connectors`);state.webConnectors=d.items||[];populateWebCollectionOptions();
    if(!state.webConnectors.length){box.innerHTML='<div class="web-empty"><div class="web-empty-icon">⌘</div><b>No custom web connectors yet</b><p>Build your first connector from an HTML sample or inspect a site in the persistent browser. Your saved connector configurations will appear here.</p></div>';return;}
    box.innerHTML=`<div class="web-connector-list">${state.webConnectors.map(x=>`<div class="web-connector-card"><div class="web-connector-icon">◎</div><div class="web-connector-main"><b>${esc(x.name)}</b><small title="${esc(x.url)}">${esc(x.url)}</small><div class="web-connector-meta"><span>v${x.version||1}</span><span>${esc(x.config?.navigation?.strategy||'manual').replaceAll('_',' ')}</span><span>${Object.values(x.config?.fields||{}).filter(v=>v?.selector).length} mapped selectors</span></div></div><div class="web-connector-actions"><button class="btn btn-secondary btn-sm" data-wc-edit="${x.id}">Edit / inspect</button><button class="btn btn-quiet btn-sm" data-wc-export="${x.id}">Export</button><button class="btn btn-quiet btn-sm" data-wc-delete="${x.id}">Delete</button></div></div>`).join('')}</div>`;
  }catch(e){box.innerHTML=`<div class="warning-box">Could not load web connectors: ${esc(e.message)}</div>`;}
}
function openWebConnectorBuilder(item=null){
  state.activeWebConnectorId=item?.id||null;state.webAnalysis=null;state.webInspector=null;state.webPickTarget=null;state.webPickSince=0;state.webPickRevision=0;
  $('#webConnectorBuilder').hidden=false;$('#wcBuilderTitle').textContent=item?'Edit web connector':'Create a web connector';wcSetForm(item);
  if(item)ensureWebInspectorPolling();else{if(state.webInspectorPoll){clearInterval(state.webInspectorPoll);state.webInspectorPoll=null;}}
  $('#webConnectorBuilder').scrollIntoView({behavior:'smooth',block:'start'});
}
function renderWebAnalysis(result){
  state.webAnalysis=result;const box=$('#wcAnalysis');if(!box)return;
  const roots=result.message_candidates||[];const fc=result.field_candidates||{};
  box.innerHTML=`<div class="web-result-head"><b>HTML analysis results</b><span class="tag ${roots.length?'green':'amber'}">${roots.length} repeated selector candidates</span></div><p class="muted">Agent Shadi found these selectors in the HTML you pasted. Candidate counts are measured against the supplied surrounding list HTML.</p>${result.site_preset==='eitaa'?`<div class="success-box">Eitaa channel history detected · exact message timestamps and before/after pagination are available.</div><button class="btn btn-primary btn-sm" type="button" id="applyDetectedSitePreset">Apply Eitaa date-aware connector setup</button>`:''}${roots.length?`<div class="web-candidate-list">${roots.slice(0,12).map((x,i)=>`<button class="web-candidate" data-wc-root-candidate="${esc(x.selector)}"><code>${esc(x.selector)}</code><span>${x.count} matches</span><small>${esc(x.tag)} ${x.evidence?.length?'· '+x.evidence.join(', '):''}</small></button>`).join('')}</div>`:'<div class="warning-box">No repeated message candidate was confirmed. Paste the parent list HTML containing several message elements, not just a single message.</div>'}<details style="margin-top:10px"><summary>Field candidates from the individual message</summary><div class="web-field-candidate-grid">${Object.entries(fc).map(([field,items])=>`<div><b>${esc(field.replace('_',' '))}</b>${items.length?items.slice(0,5).map(x=>`<button class="web-field-candidate" data-wc-field-candidate="${field}" data-selector="${esc(x.selector)}" data-attribute="${esc(x.attribute)}"><code>${esc(x.selector)}</code><small>${esc(x.attribute)} · ${esc(x.sample||'')}</small></button>`).join(''):'<small class="muted">No evidence found</small>'}</div>`).join('')}</div></details>${(result.warnings||[]).map(x=>`<div class="warning-box">${esc(x)}</div>`).join('')}`;
  const presetButton=box.querySelector('#applyDetectedSitePreset');if(presetButton)presetButton.onclick=()=>{wcApplyConfig(result.recommended_config);toast('Eitaa selectors, timestamp extraction and pagination applied. Validate, then save.');};
  box.querySelectorAll('[data-wc-root-candidate]').forEach(b=>b.onclick=()=>{$('#wcRoot').value=b.dataset.wcRootCandidate;toast('Message root selector applied')});
  box.querySelectorAll('[data-wc-field-candidate]').forEach(b=>b.onclick=()=>{const k=b.dataset.wcFieldCandidate, selectorMap={text:'wcText',sender:'wcSender',timestamp:'wcTimestamp',message_id:'wcMessageId',attachment:'wcAttachment'},attrMap={text:'wcTextAttr',sender:'wcSenderAttr',timestamp:'wcTimestampAttr',message_id:'wcMessageIdAttr',attachment:'wcAttachmentAttr'};$('#'+selectorMap[k]).value=b.dataset.selector;const attr=b.dataset.attribute;if([...$('#'+attrMap[k]).options].some(o=>o.value===attr))$('#'+attrMap[k]).value=attr;toast(`${k} selector applied`)});
}
function wcApplyConfig(config){const item={name:$('#wcName').value||'Draft web connector',url:$('#wcUrl').value,description:$('#wcIntent').value,config};wcSetForm(item);$('#wcJsonEditor').value=pretty(item);}
function renderWebValidation(result){
  const box=$('#wcValidation');if(!box)return;
  box.innerHTML=`<div class="web-result-head"><b>Selector validation</b><span class="tag ${result.ready?'green':'amber'}">${result.ready?'Basic checks passed':'Needs attention'}</span></div><div class="web-validation-stats"><div><small>Message roots</small><b>${result.root?.matched??0}</b></div><div><small>Preview rows</small><b>${result.preview?.length??0}</b></div><div><small>Text coverage</small><b>${result.fields?.text?.coverage??0}%</b></div></div><div class="table-wrap"><table class="data-table"><thead><tr><th>Field</th><th>Matches</th><th>Coverage</th><th>Selector</th></tr></thead><tbody>${Object.entries(result.fields||{}).map(([key,v])=>`<tr><td>${esc(key)}</td><td>${v.matched}/${v.total}</td><td><span class="tag ${v.coverage===100&&v.matched?'green':v.matched?'amber':'red'}">${v.coverage}%</span></td><td><code>${esc(v.selector||'Not mapped')}</code></td></tr>`).join('')}</tbody></table></div>${(result.warnings||[]).map(x=>`<div class="warning-box">${esc(x)}</div>`).join('')}<details style="margin-top:10px"><summary>Preview extracted messages (${result.preview?.length||0})</summary>${(result.preview||[]).map((r,i)=>`<div class="message-card"><div class="message-meta">Sample ${i+1} · ${esc(r.sender||'Sender not mapped')} · ${esc(r.timestamp||'Timestamp not mapped')}</div><div class="msg-text">${esc(r.text||'(no text found)')}</div></div>`).join('')}</details>`;
}
function wcGetSaved(id){return state.webConnectors.find(x=>x.id===id)}
async function saveWebConnector(){
  try{const payload=wcPayload();if(!payload.name)throw new Error('Enter a connector name.');if(!payload.url)throw new Error('Enter the website URL.');
    const isEdit=!!state.activeWebConnectorId;const url=isEdit?`/api/web-connectors/${state.activeWebConnectorId}`:`/api/workflows/${workflowId()}/web-connectors`;
    const item=await api(url,{method:isEdit?'PUT':'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)});
    state.activeWebConnectorId=item.id;$('#wcBuilderTitle').textContent='Edit web connector';$('#wcJsonEditor').value=pretty(item);$('#startWebInspector').disabled=false;$('#stopWebInspector').disabled=true;$('#captureWebVisible').disabled=true;$('#collectWebHistory').disabled=true;if($('#wcAgentObserve'))$('#wcAgentObserve').disabled=true;if($('#wcAgentStep'))$('#wcAgentStep').disabled=true;
    await renderUniversalConnectors();toast(`Connector saved · version ${item.version||1}`);return item;
  }catch(e){toast(e.message,'error');throw e;}
}
async function validateWebConnector(){
  try{const html=$('#wcListHtml').value.trim()||$('#wcIndividualHtml').value.trim();if(!html)throw new Error('Paste a surrounding list HTML sample first.');const payload=wcPayload();const d=await api(`/api/workflows/${workflowId()}/web-connectors/validate`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({list_html:html,config:payload.config})});renderWebValidation(d);return d;}catch(e){$('#wcValidation').innerHTML=`<div class="warning-box">${esc(e.message)}</div>`;throw e;}
}
function applyGuidedWebSelection(target, selected){
  const map={root:'wcRoot',text:'wcText',sender:'wcSender',timestamp:'wcTimestamp',message_id:'wcMessageId',attachment:'wcAttachment'};
  const inputId=map[target];if(!inputId)return false;
  const selector=target==='root'?(selected.root_selector||selected.message_root_selector||selected.selector):(selected.field_selector||selected.relative_selector||selected.selector);
  if(!selector)return false;
  const selectorInput=$('#'+inputId);if(!selectorInput){const note=$('#wcPickStatus');if(note)note.textContent=`Selection received, but the ${target} settings field is not currently available. Reopen the connector editor and apply the saved element.`;return false;}
  selectorInput.value=selector;selectorInput.dispatchEvent(new Event('input',{bubbles:true}));selectorInput.dispatchEvent(new Event('change',{bubbles:true}));
  const attrTarget={text:'wcTextAttr',sender:'wcSenderAttr',timestamp:'wcTimestampAttr',message_id:'wcMessageIdAttr',attachment:'wcAttachmentAttr'}[target];
  if(attrTarget){
    const attrs=selected.attributes||{};let attr='textContent';
    if(target==='timestamp')attr=attrs.datetime!==undefined?'datetime':attrs['data-time']!==undefined?'data-time':attrs['data-timestamp']!==undefined?'data-timestamp':attrs.title!==undefined?'title':'textContent';
    if(target==='message_id')attr=attrs['data-message-id']!==undefined?'data-message-id':attrs.id!==undefined?'id':attrs['data-id']!==undefined?'data-id':'textContent';
    if(target==='attachment')attr=attrs.href!==undefined?'href':attrs.src!==undefined?'src':attrs.alt!==undefined?'alt':'textContent';
    if([...$('#'+attrTarget).options].some(o=>o.value===attr))$('#'+attrTarget).value=attr;
  }
  const count=Number(selected.repeated_count||0);
  const note=$('#wcPickStatus');if(note)note.textContent=target==='root'?`Saved element applied to Message root: ${selector} · ${count||'unknown'} repeated matches${count<2?' · select a different enclosing message element if this is not repeated':''}. The draft preview below is updated; press Save connector to persist it.`:`Saved element applied to ${target.replace('_',' ')}: ${selector} · relative to ${selected.root_selector||'the detected message root'}. The draft preview below is updated; press Save connector to persist it.`;
  try{const draft=wcPayload();$('#wcJsonEditor').value=pretty({...draft,id:state.activeWebConnectorId||'draft'});}catch{}
  toast(`${target.replace('_',' ')} selector applied to settings`);
  return true;
}
async function beginWebPick(target){
  // A first Pick click may need to save the draft and launch Chromium. Always
  // return after launch; never try to arm selection against a starting session.
  if(!state.activeWebConnectorId || state.webInspector?.status!=='ready'){
    await startWebInspector();
    const note=$('#wcPickStatus');if(note)note.textContent='Browser opened (or is starting). Sign in, open the intended conversation, wait for Browser: ready, then press this Pick button again.';
    toast('Browser opened. Sign in and open the target conversation, then press Pick again.');
    return;
  }
  ensureWebInspectorPolling(false);
  try{
    const current=await api(`/api/web-connectors/${state.activeWebConnectorId}/inspect/status`);state.webInspector=current;
    state.webPickTarget=target;state.webPickSince=Date.now();state.webPickRevision=Number(current.selection_revision||0);
    await api(`/api/web-connectors/${state.activeWebConnectorId}/inspect/pick`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({target})});
    const note=$('#wcPickStatus');if(note)note.textContent=`Picker armed for ${target.replace('_',' ')}. Click the matching element in the source browser; Shadi will fill this field automatically.`;
    toast(`Pick ${target.replace('_',' ')}: click the element in the source browser`);
  }catch(e){state.webPickTarget=null;const note=$('#wcPickStatus');if(note)note.textContent=e.message;toast(e.message,'error');}
}

function ensureWebInspectorPolling(refresh=true){
  if(!state.activeWebConnectorId)return;
  if(!state.webInspectorPoll)state.webInspectorPoll=setInterval(updateWebInspectorStatus,1200);
  if(refresh)updateWebInspectorStatus();
}
async function startWebInspector(){
  const draft=wcPayload();const saved=wcGetSaved(state.activeWebConnectorId);
  if(!state.activeWebConnectorId||!saved||JSON.stringify({name:saved.name,url:saved.url,description:saved.description,config:saved.config})!==JSON.stringify(draft)){const item=await saveWebConnector();if(!item)return;}
  try{const d=await api(`/api/web-connectors/${state.activeWebConnectorId}/inspect/start`,{method:'POST'});toast('Opening local browser inspector…');$('#wcInspectorStatus').innerHTML=`<div class="hint-box">Browser state: ${esc(d.status)}. The connector's ${draft.config.session.persist?'persistent':'temporary'} local browser profile is opening. Use the guided Pick buttons in Step 3, Click select in the browser toolbar, or right-click an element.</div>`;if(state.webInspectorPoll)clearInterval(state.webInspectorPoll);state.webInspectorPoll=null;ensureWebInspectorPolling();}catch(e){$('#wcInspectorStatus').innerHTML=`<div class="warning-box">${esc(e.message)}</div>`;toast(e.message,'error');}
}
async function updateWebInspectorStatus(){
  if(!state.activeWebConnectorId||state.webInspectorPollBusy)return;
  state.webInspectorPollBusy=true;
  try{const d=await api(`/api/web-connectors/${state.activeWebConnectorId}/inspect/status`);state.webInspector=d;
    const box=$('#wcInspectorStatus');if(!box)return;
    const selected=d.selected;
    if(selected&&Number(d.selection_revision||0)>Number(state.webPickRevision||0)){
      const target=state.webPickTarget;
      state.webPickTarget=null;state.webPickSince=0;state.webPickRevision=Number(d.selection_revision||0);
      if(target&&target!=='element')applyGuidedWebSelection(target,selected);
      else {const note=$('#wcPickStatus');if(note)note.textContent=`Element saved in the browser inspector (${selected.tag||'element'} · ${selected.selector||'selector'}). Choose a guided Pick button before selecting to map it automatically, or use the “Use selected” action beside the target field.`;}
    }
    const session=d.session||{};const sessionNote=session.persistent?`Persistent local profile · ${Number(session.profile_bytes||0).toLocaleString()} bytes tracked · ${session.has_saved_site_data?'cookie, local-storage or IndexedDB/session-storage data detected':'no cookie, local-storage or IndexedDB/session-storage data detected yet'}. A website can still expire or revoke its login.`:'Temporary session · sign-in data will be removed when the browser closes';const uidNote=session.application_effective_uid!=null?`Linux process UID: ${Number(session.application_uid??session.application_effective_uid)} · effective UID: ${Number(session.application_effective_uid)}${session.application_running_as_root?' · ROOT (Chromium sandbox launch blocked)':''}`:'';
    box.innerHTML=`<div class="web-inspector-state"><div><span class="tag ${d.status==='ready'?'green':d.status==='failed'?'red':'amber'}">Browser: ${esc(d.status)}</span><p class="muted">${d.status==='ready'?'Browser connected. In Step 3, choose a Pick button and click the matching element. For message text, avoid emojis and links; for timestamps, click the time element.':d.status==='failed'?esc(d.error||'Browser launch failed'):'Browser session status is being checked.'}</p><small class="help">${esc(sessionNote)}</small>${uidNote?`<small class="help">${esc(uidNote)}</small>`:''}${session.profile_directory?`<small class="help">Profile: <code>${esc(session.profile_directory)}</code></small>`:''}</div>${selected?`<div class="web-selected-element"><b>Last selected element</b><code>${esc(selected.selector)}</code><small>Reusable message root: <code>${esc(selected.root_selector||'not detected')}</code> · ${Number(selected.repeated_count||0)} matches</small><small>Field within message: <code>${esc(selected.field_selector||selected.relative_selector||selected.selector)}</code></small><small>${esc(selected.tag)} · ${esc((selected.text||'').slice(0,160))}</small><div class="page-actions">${[['root','Use as message root'],['text','Use as text'],['sender','Use as sender'],['timestamp','Use as timestamp'],['message_id','Use as message ID'],['attachment','Use as attachment']].map(([k,label])=>`<button class="btn btn-quiet btn-sm" data-wc-apply="${k}">${label}</button>`).join('')}<button class="btn btn-secondary btn-sm" data-wc-html="individual">Use exact HTML as one message</button><button class="btn btn-secondary btn-sm" data-wc-html="list">Use exact HTML as message list</button></div></div>`:''}${d.error?`<div class="warning-box">${esc(d.error)}</div>`:''}</div>`;
    $('#startWebInspector').disabled=d.status==='ready'||!state.activeWebConnectorId;$('#stopWebInspector').disabled=!['ready','starting'].includes(d.status);$('#captureWebVisible').disabled=d.status!=='ready';$('#collectWebHistory').disabled=d.status!=='ready';if($('#wcAgentObserve'))$('#wcAgentObserve').disabled=d.status!=='ready';if($('#wcAgentStep'))$('#wcAgentStep').disabled=d.status!=='ready';
  }catch(e){const box=$('#wcInspectorStatus');if(box)box.innerHTML=`<div class="warning-box">${esc(e.message)}</div>`;}
  finally{state.webInspectorPollBusy=false;}
}
async function webCapture(mode, options={}){
  try{
    const connectorId=options.connectorId||state.activeWebConnectorId;
    if(!connectorId)throw new Error('Choose or save a web connector first.');
    const max=Number(options.maxMessages||$('#wcMaxMessages')?.value||100);
    const savedConnector=wcGetSaved(connectorId);const savedChannel=savedConnector?.config?.channel||{};const channelName=options.channelName||$('#collectWebChannelName')?.value.trim()||savedChannel.name||$('#wcChannelName')?.value.trim()||'';const body={mode,max_messages:max,channel_name:channelName,channel_url:savedChannel.target_url||'',channel_username:savedChannel.username||'',channel_id:savedChannel.platform_id||''};
    if(mode==='collect'){
      if(![body.channel_name,body.channel_url,body.channel_username,body.channel_id].some(x=>String(x||'').trim()))throw new Error('Configure a channel name, direct destination URL, username/handle or platform-specific ID first.');
      body.start_date=$('#collectStart').value.trim();body.end_date=$('#collectEnd').value.trim();
      body.date_system=$('#collectDateSystem').value;body.custom_date_format=$('#collectDateFormat')?.value||'';
      if(!body.start_date||!body.end_date)throw new Error('Enter both Start date and End date in the Run collection section.');
    }
    const status=$('#collectorStatus');if(status)status.innerHTML=`<div class="collection-activity" role="status"><div class="collection-progress"><span></span></div><b>Collecting with ${esc(wcGetSaved(connectorId)?.name||'web connector')}…</b><p class="muted">Reading mapped timestamps, applying the selected date range and following the connector history strategy.</p></div>`;
    const result=await api(`/api/web-connectors/${connectorId}/capture`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
    const range=result.date_range;
    const rangeNote=range?`<div class="hint-box"><b>Date range ${range.complete?'verified':'partially verified'}</b><br>${esc(range.start)} → ${esc(range.end)} · ${Number(range.in_range||0)} in range / ${Number(range.scanned||0)} scanned · oldest ${esc(range.oldest_seen||'unknown')} · newest ${esc(range.newest_seen||'unknown')} · ${esc(range.stop_reason||'')}</div>`:'';
    const rootDiag=result.root_selector_diagnostics;const rootNote=rootDiag?.mode==='relaxed_class_subset'?`<div class="warning-box"><b>Message selector coverage expanded:</b> ${esc(rootDiag.configured)} matched ${Number(rootDiag.exact_count||0)} messages; the collector also used ${esc(rootDiag.used)} and found ${Number(rootDiag.matched_count||0)} messages with the configured text field. Save the broader selector if this matches the source structure.</div>`:'';
    const sd=result.scroll_diagnostics;const sr=sd?.scroller_resolution||{};const cycleSummary=(sd?.last_cycles||[]).slice(-8).map(x=>`#${x.cycle}${x.phase?` · ${x.phase==='newer'?'newer boundary':'older history'} ${esc(x.direction||'')}`:''}: ${x.scroll_moved?'scroll moved':'no scroll movement'} · +${x.new_messages||0} new roots · top ${x.scroll?.top??'?'}/${x.scroll?.maxTop??'?'} · ${x.waited_ms||0} ms wait`).join('<br>');const bt=sd?.boundary_traversal;const boundarySummary=bt?`<br>Boundary traversal: newer ${esc(bt.newer_direction)} / ${esc(bt.newer_stop_reason)} · older ${esc(bt.older_direction)} / ${esc(bt.older_stop_reason)} · up to ${Number(bt.max_steps_per_direction||0)} steps per direction`:'';const scrollFallback=sd?.fallback_from?` · ${esc(sd.fallback_from)} had no usable older-page link; switched to scrolling`:'';const scrollSource=sr.selected_by?` · scroller selected by ${esc(sr.selected_by.replaceAll('_',' '))}`:'';const scrollSelectorStatus=sr.configured_selector_status?` · saved scroll selector ${esc(sr.configured_selector_status)}`:'';const scrollNote=sd?`<div class="hint-box"><b>Navigation diagnostics:</b> ${esc(sd.mode)} · ${esc(sd.scroller||'no scroll container selected')} · ${esc(result.requested_strategy&&result.requested_strategy!==result.strategy?`${result.requested_strategy} → ${result.strategy}`:(result.strategy||'manual'))} strategy${result.auto_navigation?' · automatic date-range navigation':''}${scrollFallback}${scrollSource}${scrollSelectorStatus}${boundarySummary}${cycleSummary?`<br>${cycleSummary}`:''}</div>`:'';
    const candidateRoots=result.message_root_candidates||[];const candidateRootNote=candidateRoots.length?`<div class="hint-box"><b>Potential message roots detected:</b><div class="web-root-candidate-actions">${candidateRoots.map(x=>x.selector?`<button type="button" class="btn btn-quiet btn-sm" data-wc-result-root="${esc(x.selector)}">Use ${esc(x.selector)} · ${Number(x.count||0)} matches · ${Number(x.confidence||0)}% confidence</button>`:`<span class="tag">Structural group · ${Number(x.count||0)} matches · ${Number(x.confidence||0)}% confidence</span>`).join('')}</div></div>`:'';
    const md=result.message_discovery_diagnostics||result.dom_diagnostics;const mdSamples=(md?.sample_nodes||[]).slice(0,10).map(x=>`<div class="message-meta">${esc(x.tag||'node')}${x.classes?.length?` · ${esc(x.classes.join(' '))}`:''}${x.role?` · role=${esc(x.role)}`:''}${x.testid?` · testid=${esc(x.testid)}`:''}${x.timestamp_excerpt?` · timestamp=${esc(x.timestamp_excerpt)}`:''}</div><div class="msg-text">${esc(x.text_excerpt||'')}</div>`).join('');const mdCandidates=(md?.candidate_groups||[]).slice(0,8).map((x,i)=>`<div class="message-meta">Candidate ${i+1}: ${esc(x.selector||'(structural group)')} · ${Number(x.count||0)} matches · score ${Number(x.score||0)} · ${Number(x.confidence||0)}%${x.conversation_context?' · main conversation context':''}${x.generic?' · structural':''}</div><div class="msg-text">${esc(x.sample||'')}${x.sample_timestamp?` · ${esc(x.sample_timestamp)}`:''}</div><small class="help">${esc((x.evidence||[]).join(' · '))} · parent ${esc(x.parent_context||'unknown')}</small>`).join('');const mdScroll=(md?.scroll_containers||[]).slice(0,8).map(x=>`<div class="message-meta">${esc(x.tag||'node')}${x.id?`#${esc(x.id)}`:''}${x.classes?.length?`.${esc(x.classes.join('.'))}`:''} · ${Number(x.client_height||0)}px viewport / ${Number(x.scroll_height||0)}px content${x.role?` · role=${esc(x.role)}`:''}</div><div class="msg-text">${esc(x.text_excerpt||'')}</div>`).join('');const mdNote=md?`<details class="hint-box"><summary><b>Automatic DOM discovery diagnostics</b></summary><div style="margin-top:8px"><div class="message-meta">${esc(md.selected_mode||'unknown mode')} · ${Number(md.selected_root_count||0)} selected roots · ${Number(md.scanned_element_count||0)} DOM elements scanned · ${Number(md.semantic_candidate_count||0)} semantic candidates · ${Number(md.inferred_group_count||0)} repeated groups</div><div class="message-meta">Saved selector: ${esc(md.configured_selector||'(empty)')} · matched ${Number(md.configured_match_count||0)} · usable ${Number(md.configured_usable_match_count??md.configured_nonempty_count??0)} · date-like timestamps ${Number(md.timestamp_mapped_count||0)} · senders ${Number(md.sender_mapped_count||0)}</div>${md.timestamp_samples?.length?`<div class="message-meta">Timestamp samples: ${md.timestamp_samples.map(x=>esc(x||'(empty)')).join(' · ')}</div>`:''}${md.configured_selector_error?`<div class="warning-box">Saved selector error: ${esc(md.configured_selector_error)}</div>`:''}${md.page_url?`<div class="message-meta">Page: ${esc(md.page_url)} · ${esc(md.page_title||'')}</div>`:''}${mdCandidates?`<div style="margin-top:8px"><b>Candidate group evidence</b>${mdCandidates}</div>`:''}${mdScroll?`<div style="margin-top:8px"><b>Scrollable page regions</b>${mdScroll}</div>`:''}${md.message_class_counts?.length?`<div class="message-meta">Message-like class counts: ${md.message_class_counts.map(x=>`${esc(x.class_name)} (${Number(x.count||0)})`).join(' · ')}</div>`:''}${mdSamples}</div></details>`:'';
    const warnings=(result.warnings||[]).map(x=>`<div class="warning-box">${esc(x)}</div>`).join('');
    const route=result.target_url_resolution||{};const safeRoute=url=>{try{const u=new URL(url);return u.origin+u.pathname+u.hash;}catch{return '';}};const routeNote=route.resolved_url?`<div class="hint-box"><b>Target route:</b> ${esc(route.source||route.mode||'direct')} · ${esc(safeRoute(route.resolved_url))}${route.application_url?`<br><b>Authenticated app:</b> ${esc(safeRoute(route.application_url))} · ${esc(route.application_url_source||'connector URL')}`:''}</div>`:'';
    const opened=result.channel_open||{};const identityMethod=opened.identity_method?` · verified by ${esc(opened.identity_method.replaceAll('_',' '))}`:'';const identityNote=opened.identity_verified?`<div class="hint-box"><b>Target identity verified</b>${opened.already_open?' · The requested conversation was already open; no search was performed.':opened.opened?' · The matching result was opened and checked.':''}${identityMethod}${opened.active_title?`<br>Active title: ${esc(opened.active_title)}`:''}${opened.active_ids?.length?`<br>Platform IDs: ${esc(opened.active_ids.join(', '))}`:''}</div>`:'';
    const summary=`<div class="${range&&!range.complete?'warning-box':'success-box'}">${result.added} newly captured · ${result.duplicates} already present · ${result.queued||0} queued · ${result.filtered||0} held · ${result.found} matched · ${result.scroll_cycles} navigation steps</div>${identityNote}${routeNote}${rootNote}${candidateRootNote}${mdNote}<div class="hint-box"><b>Database status:</b> ${result.added} source messages were inserted into this workflow inbox. ${result.queued||0} are queued for extraction; structured records are created only after extraction runs. Open Inbox → Source messages to inspect the raw messages, then process queued items.</div>${rangeNote}${scrollNote}${warnings}${result.sample?.map((x,i)=>`<div class="message-card"><div class="message-meta">Sample ${i+1} · ${esc(x.sender||'Sender not mapped')} · ${esc(x.timestamp||'Timestamp not mapped')}</div><div class="msg-text">${esc(x.text)}</div>${x.attachments?.length?`<small class="muted">Attachments: ${esc(x.attachments.join(', '))}</small>`:''}</div>`).join('')||'<div class="hint-box">No messages matched. Check your date range, timestamp mapping and channel page.</div>'}`;
    const builderResult=$('#wcCaptureResult');if(builderResult)builderResult.innerHTML=summary;
    if(status)status.innerHTML=summary;
    if(options.autoProcess&&result.queued>0){
      try{const extraction=await api(`/api/workflows/${workflowId()}/process`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({include_processed:false,limit:10000,explicit_batch:true})});
        const note=`<div class="hint-box">AI extraction started · ${Number(extraction.total||result.queued)} queued messages · run ${esc(extraction.run_id||'')}</div>`;if(status)status.innerHTML+=note;if(builderResult)builderResult.innerHTML+=note;
      }catch(ex){const note=`<div class="warning-box">Collection succeeded, but automatic extraction did not start: ${esc(ex.message)}</div>`;if(status)status.innerHTML+=note;if(builderResult)builderResult.innerHTML+=note;}
    }
    toast(`${result.added} web messages captured · ${result.queued||0} queued · ${result.duplicates} duplicates`);
    await refreshWorkflow();return result;
  }catch(e){const html=`<div class="warning-box">${esc(e.message)}</div>`;if($('#wcCaptureResult'))$('#wcCaptureResult').innerHTML=html;if($('#collectorStatus'))$('#collectorStatus').innerHTML=html;toast(e.message,'error');throw e;}
}

function downloadWebConnector(item){const payload={format:'structura-web-connector',format_version:1,exported_at:new Date().toISOString(),connector:{name:item.name,url:item.url,description:item.description,config:item.config}};const blob=new Blob([JSON.stringify(payload,null,2)],{type:'application/json'});const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download=(item.name||'web-connector').replace(/[^\w.-]+/g,'_')+'.structura-connector.json';a.click();URL.revokeObjectURL(a.href);}
function wireUniversalCollectorUI(){
  $('#newWebConnector').onclick=()=>{openWebConnectorBuilder();};
  $('#wcCloseBuilder').onclick=()=>{$('#webConnectorBuilder').hidden=true;if(state.webInspectorPoll){clearInterval(state.webInspectorPoll);state.webInspectorPoll=null;}};
  $('#importWebConnector').onclick=()=>$('#webConnectorImportFile').click();
  $('#webConnectorImportFile').onchange=async e=>{const file=e.target.files?.[0];if(!file)return;try{const j=JSON.parse(await file.text());const item=j.connector||j;wcSetForm(item);state.activeWebConnectorId=null;$('#wcBuilderTitle').textContent='Imported connector · review before saving';$('#webConnectorBuilder').hidden=false;toast('Connector JSON imported into the editor. Save it to this workflow.');$('#webConnectorBuilder').scrollIntoView({behavior:'smooth'});}catch(err){toast('Invalid connector JSON: '+err.message,'error')}finally{e.target.value=''}};
  $('#analyzeWebHtml').onclick=async()=>{try{const individual=$('#wcIndividualHtml').value.trim(),list=$('#wcListHtml').value.trim();if(!individual)throw new Error('Paste the outerHTML of one individual message.');const d=await api(`/api/workflows/${workflowId()}/web-connectors/analyze`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({individual_html:individual,list_html:list})});renderWebAnalysis(d);toast('HTML evidence analyzed');}catch(e){$('#wcAnalysis').innerHTML=`<div class="warning-box">${esc(e.message)}</div>`;toast(e.message,'error')}};
  $('#aiWebConnector').onclick=async()=>{try{const isEitaa=/^https?:\/\/(?:(?:www|web)\.)?eitaa\.com(?:\/|$)/i.test($('#wcUrl').value.trim());const consent=$('#wcAiConsent').checked;if(!isEitaa&&!consent)throw new Error('Tick the HTML privacy confirmation before sending samples to your configured model.');const individual=$('#wcIndividualHtml').value.trim();if(!individual)throw new Error('Paste an individual message HTML sample first.');const b=$('#aiWebConnector');b.disabled=true;b.textContent='Analyzing evidence…';const d=await api(`/api/workflows/${workflowId()}/web-connectors/assist`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({name:$('#wcName').value,url:$('#wcUrl').value,intent:$('#wcIntent').value,individual_html:individual,list_html:$('#wcListHtml').value,consent_to_send_html:consent})});wcApplyConfig(d.config);$('#wcJsonEditor').value=pretty({name:$('#wcName').value,url:$('#wcUrl').value,description:$('#wcIntent').value,config:d.config});const si=d.sample_info||{};const sampleNote=si.compacted?`<div class="hint-box">Large page detected. AI inspected a compact excerpt (${Number(si.individual_chars_sent||0)+Number(si.list_chars_sent||0)} of ${Number(si.individual_chars_original||0)+Number(si.list_chars_original||0)} HTML characters)${si.context_retries?` · ${si.context_retries} context-size retry`:''}. Original browser HTML was not changed.</div>`:'';$('#wcAnalysis').innerHTML=`<div class="web-result-head"><b>${d.site_preset==='eitaa'?'Evidence-based Eitaa setup · not yet activated':'AI proposal · not yet activated'}</b><span class="tag amber">Review required</span></div>${sampleNote}${Object.entries(d.explanations||{}).map(([k,v])=>`<p><b>${esc(k)}:</b> ${esc(v)}</p>`).join('')}${(d.warnings||[]).map(x=>`<div class="warning-box">${esc(x)}</div>`).join('')}`;if(d.validation)renderWebValidation(d.validation);toast(d.site_preset==='eitaa'?'Evidence-based Eitaa configuration generated locally; no model call was needed.':'AI proposal generated. Review selectors and run validation before saving.');}catch(e){$('#wcAnalysis').innerHTML=`<div class="warning-box">${esc(e.message)}</div>`;toast(e.message,'error')}finally{const b=$('#aiWebConnector');if(b){b.disabled=false;b.textContent='✦ AI: build configuration'}}};
  $('#validateWebConnector').onclick=validateWebConnector;
  $('#saveWebConnector').onclick=saveWebConnector;
  $('#startWebInspector').onclick=startWebInspector;
  if($('#openCollectWebBrowser'))$('#openCollectWebBrowser').onclick=async()=>{try{await openSelectedWebCollectionBrowser()}catch(e){toast(e.message,'error');const host=$('#collectWebBrowserStatus');if(host)host.innerHTML=`<span class="tag red">Could not open</span> ${esc(e.message)}`;}};
  if($('#collectWebConnector'))$('#collectWebConnector').onchange=()=>{const item=wcGetSaved($('#collectWebConnector').value);$('#collectWebChannelName').value=item?.config?.channel?.name||'';if(state.webCollectionPoll){clearInterval(state.webCollectionPoll);state.webCollectionPoll=null;}refreshWebCollectionBrowserStatus();};
  if($('#wcAgentObserve'))$('#wcAgentObserve').onclick=async()=>{const host=$('#wcAgentResult');try{if(!state.activeWebConnectorId)throw new Error('Save this connector before inspecting its page.');host.innerHTML='<div class=muted>Inspecting visible page structure…</div>';const d=await api(`/api/web-connectors/${state.activeWebConnectorId}/agent/observe`);const groups=(d.repeated_candidates||[]).slice(0,8);host.innerHTML=`<div class=success-box><b>Page observed</b> · ${esc(d.title||d.url)} · ${Number(d.controls?.length||0)} visible controls · ${Number(d.visible_content_count||0)} visible content candidates</div><div class=hint-box><b>Repeated structures</b>${groups.length?groups.map(x=>`<p><code>${esc(x.selector)}</code> · ${x.count} matches<br><small>${esc((x.samples||[])[0]||'')}</small></p>`).join(''):'<p>No repeated structure confidently identified yet. Navigate to the content list and inspect again.</p>'}</div><details><summary>Observation details</summary><pre class=code-block>${esc(JSON.stringify({url:d.url,title:d.title,controls:(d.controls||[]).slice(0,24),scrollables:d.scrollables},null,2))}</pre></details>`;}catch(e){host.innerHTML=`<div class=warning-box>${esc(e.message)}</div>`;toast(e.message,'error')}};
  if($('#wcAgentStep'))$('#wcAgentStep').onclick=async()=>{const host=$('#wcAgentResult'),button=$('#wcAgentStep');try{if(!state.activeWebConnectorId)throw new Error('Save this connector first.');if(!$('#wcAgentConsent').checked)throw new Error('Confirm page-snapshot sharing before using model reasoning.');button.disabled=true;button.textContent='Thinking and observing…';host.innerHTML='<div class=muted>Shadi is selecting one bounded action from the live page evidence…</div>';const d=await api(`/api/web-connectors/${state.activeWebConnectorId}/agent/step`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({goal:$('#wcAgentGoal').value,consent_to_send_page:true})});const o=d.observation||{};host.innerHTML=`<div class=${d.changed?'success-box':'hint-box'}><b>${d.changed?'Page changed after action':'Action executed; no visible change detected'}</b><p>${esc(d.rationale||'')}</p><small>Action: ${esc(JSON.stringify(d.action))}</small></div><div class=hint-box><b>Observed result</b><p>${esc(o.title||o.url||'')}</p><p>${Number(o.controls?.length||0)} controls · ${Number(o.visible_content_count||0)} content candidates</p>${d.needs_user?'<b>Human action required.</b> Complete the sign-in or selection step in the browser, then inspect again.':''}</div><p class=help>One action per step. Review the result, then ask Shadi to take another step if needed.</p>`;}catch(e){host.innerHTML=`<div class=warning-box>${esc(e.message)}</div>`;toast(e.message,'error')}finally{button.disabled=!state.webInspector||state.webInspector.status!=='ready';button.textContent='✦ Ask Shadi to take next step'}};
  $('#stopWebInspector').onclick=async()=>{try{if(state.activeWebConnectorId)await api(`/api/web-connectors/${state.activeWebConnectorId}/inspect/stop`,{method:'POST'});toast('Browser session stopping');setTimeout(updateWebInspectorStatus,500)}catch(e){toast(e.message,'error')}};
  $('#captureWebVisible').onclick=()=>webCapture('visible');$('#collectWebHistory').onclick=()=>webCapture('collect');
  $('#wcApplyJson').onclick=()=>{try{const j=JSON.parse($('#wcJsonEditor').value);const item=j.connector||j;wcSetForm(item);if(item.id)state.activeWebConnectorId=item.id;toast('JSON loaded into editor')}catch(e){toast('Invalid connector JSON: '+e.message,'error')}};
  $('#wcExportJson').onclick=()=>{try{const item=wcPayload();downloadWebConnector({...item,id:state.activeWebConnectorId||'draft'});}catch(e){toast(e.message,'error')}};
  $('#webConnectorList').onclick=async e=>{const edit=e.target.closest('[data-wc-edit]'),del=e.target.closest('[data-wc-delete]'),exp=e.target.closest('[data-wc-export]');if(edit){const item=wcGetSaved(edit.dataset.wcEdit);if(item)openWebConnectorBuilder(item);}else if(del){const item=wcGetSaved(del.dataset.wcDelete);if(item&&confirm(`Delete connector “${item.name}”? This removes its configuration, not any messages already collected.`)){try{await api(`/api/web-connectors/${item.id}`,{method:'DELETE'});if(state.activeWebConnectorId===item.id){state.activeWebConnectorId=null;$('#webConnectorBuilder').hidden=true;}await renderUniversalConnectors();toast('Connector deleted')}catch(err){toast(err.message,'error')}}}else if(exp){const item=wcGetSaved(exp.dataset.wcExport);if(item)downloadWebConnector(item);}};
  $('#webConnectorBuilder').onclick=async e=>{const resultRoot=e.target.closest('[data-wc-result-root]');if(resultRoot){$('#wcRoot').value=resultRoot.dataset.wcResultRoot;const note=$('#wcPickStatus');if(note)note.textContent=`Suggested message root applied: ${resultRoot.dataset.wcResultRoot}. Save the connector after reviewing it.`;toast('Detected message root applied');return;}const pick=e.target.closest('[data-wc-pick]');if(pick){await beginWebPick(pick.dataset.wcPick);return;}const htmlAction=e.target.closest('[data-wc-html]');if(htmlAction){try{if(!state.activeWebConnectorId)throw new Error('Save the connector before opening its browser inspector.');const selected=await api(`/api/web-connectors/${state.activeWebConnectorId}/inspect/selection-html`);const target=htmlAction.dataset.wcHtml==='list'?'wcListHtml':'wcIndividualHtml';$('#'+target).value=selected.outer_html||'';toast(`Exact ${selected.tag||'element'} HTML inserted into ${target==='wcListHtml'?'surrounding list':'individual message'} sample`);}catch(err){toast(err.message,'error')}return;}const apply=e.target.closest('[data-wc-apply]');if(!apply)return;const key=apply.dataset.wcApply,selected=state.webInspector?.selected;if(!selected?.selector){toast('Select an element in the browser first: enable Click select or right-click → Select this element.','error');return;}const map={root:'wcRoot',text:'wcText',sender:'wcSender',timestamp:'wcTimestamp',message_id:'wcMessageId',attachment:'wcAttachment'};const target=map[key];if(!target)return;$('#'+target).value=key==='root'?(selected.root_selector||selected.message_root_selector||selected.selector):(selected.field_selector||selected.relative_selector||selected.selector);toast(`Selected ${selected.tag} applied to ${key}`);};
}
const COLLECTION_RULE_FIELDS=[['text','Message text'],['source','Source name'],['source_ref','Source reference'],['posted_at','Posting date'],['channel','Channel / conversation'],['message_length','Message length (characters)'],['has_link','Contains a link'],['has_attachment','Has an attachment'],['attachment_count','Attachment count'],['sender','Sender / author']];
const COLLECTION_RULE_OPS=[['contains','Contains'],['not_contains','Does not contain'],['equals','Equals'],['not_equals','Does not equal'],['starts_with','Starts with'],['ends_with','Ends with'],['regex','Matches regular expression'],['not_regex','Does not match regular expression'],['greater_than','Greater than'],['less_than','Less than'],['before','Date/text is before'],['after','Date/text is after'],['in_list','Is one of (comma-separated)'],['not_in_list','Is not one of'],['is_empty','Is empty'],['is_not_empty','Is not empty']];
function renderCollectionPolicyEditor(){
  const policy=state.collectionPolicyDraft||{mode:'all',logic:'all',rules:[]};
  const mode=$('#collectionPolicyMode');if(mode)mode.value=policy.mode||'all';
  const logic=$('#collectionRuleLogic');if(logic)logic.value=policy.logic||'all';
  const editor=$('#collectionRuleEditor');if(editor)editor.style.display=['include','exclude'].includes(policy.mode)?'':'none';
  const help=$('#collectionPolicyHelp');if(help){const messages={all:'Every captured message is queued for extraction. No topic assumptions or keyword filters are applied.',include:'Only messages matching your custom conditions are queued. Non-matching messages are preserved in the inbox with a filtered status.',exclude:'Messages matching your custom conditions are held as filtered. Everything else is queued for extraction.',real_estate:'The optional property-listing classifier is used as a preset. All captured messages remain archived, including those it does not accept.'};help.textContent=(messages[policy.mode]||messages.all)+' Conditions can inspect message text, sender, source/channel, date, links, attachment presence/count and message length. Use true/false for yes/no fields, numbers for count/length fields, and comma-separated values for list operators.';}
  const host=$('#collectionPolicyRules');if(!host)return;
  if(!policy.rules?.length){host.innerHTML='<div class="muted collection-no-rules">No conditions yet. Add one or more conditions to define exactly what should match.</div>';return;}
  host.innerHTML=policy.rules.map((r,i)=>`<div class="collection-rule-row" data-rule-row="${i}"><div class="field"><label>Field</label><select class="input" data-rule-index="${i}" data-rule-key="field">${COLLECTION_RULE_FIELDS.map(([v,l])=>`<option value="${v}" ${r.field===v?'selected':''}>${l}</option>`).join('')}</select></div><div class="field"><label>Condition</label><select class="input" data-rule-index="${i}" data-rule-key="operator">${COLLECTION_RULE_OPS.map(([v,l])=>`<option value="${v}" ${r.operator===v?'selected':''}>${l}</option>`).join('')}</select></div><div class="field"><label>Value</label><input class="input" data-rule-index="${i}" data-rule-key="value" value="${esc(r.value||'')}" placeholder="Enter a value"></div><button class="btn btn-quiet btn-sm collection-rule-remove" type="button" data-remove-rule="${i}" title="Remove condition">×</button></div>`).join('');
}
function wireCollectionPolicyEditor(){
  $('#collectionPolicyMode').onchange=()=>{state.collectionPolicyDraft.mode=$('#collectionPolicyMode').value;renderCollectionPolicyEditor()};
  $('#collectionRuleLogic').onchange=()=>{state.collectionPolicyDraft.logic=$('#collectionRuleLogic').value};
  $('#collectionPolicyRules').onchange=e=>{const el=e.target.closest('[data-rule-index][data-rule-key]');if(!el)return;const i=Number(el.dataset.ruleIndex),key=el.dataset.ruleKey;if(state.collectionPolicyDraft.rules[i])state.collectionPolicyDraft.rules[i][key]=el.value};
  $('#collectionPolicyRules').oninput=e=>{const el=e.target.closest('[data-rule-index][data-rule-key="value"]');if(!el)return;const i=Number(el.dataset.ruleIndex);if(state.collectionPolicyDraft.rules[i])state.collectionPolicyDraft.rules[i].value=el.value};
  $('#collectionPolicyRules').onclick=e=>{const b=e.target.closest('[data-remove-rule]');if(!b)return;state.collectionPolicyDraft.rules.splice(Number(b.dataset.removeRule),1);renderCollectionPolicyEditor()};
  $('#addCollectionRule').onclick=()=>{state.collectionPolicyDraft.rules.push({field:'text',operator:'contains',value:''});state.collectionPolicyDraft.mode=['include','exclude'].includes(state.collectionPolicyDraft.mode)?state.collectionPolicyDraft.mode:'include';renderCollectionPolicyEditor()};
  renderCollectionPolicyEditor();
}
async function saveChannels(){try{const rawTelegram=readChannelTargetRows('telegram'),rawRubika=readChannelTargetRows('rubika');const grouped=prepareSourceGroupSettings(state.collectorSourceGroups||[],rawTelegram,rawRubika);const saved=await api(`/api/workflows/${workflowId()}/collector`,{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({...grouped,filter_mode:['all','real_estate'].includes(state.collectionPolicyDraft.mode)?state.collectionPolicyDraft.mode:'all',collection_policy:{version:1,mode:state.collectionPolicyDraft.mode,logic:state.collectionPolicyDraft.logic||'all',rules:state.collectionPolicyDraft.rules||[]},date_system:$('#collectDateSystem').value,custom_date_format:$('#collectDateFormat')?.value||'',auto_process:$('#autoProcess').checked})});state.collectorSourceGroups=saved.source_groups||grouped.source_groups;const list=$('#sourceGroupOptions');if(list)list.innerHTML=state.collectorSourceGroups.map(group=>`<option value="${esc(group.label)}"></option>`).join('');toast('Collection settings saved locally');return true}catch(e){toast(e.message,'error');throw e}}
async function runCollector(){
  try{
    const selectedPlatform=$('#collectPlatform').value;
    const startDate=$('#collectStart').value.trim();
    const endDate=$('#collectEnd').value.trim();
    if(!startDate)throw new Error('Enter a start date before collection.');
    if(!endDate)throw new Error('Enter an end date before collection.');
    if(['telegram','rubika'].includes(selectedPlatform)){
      const configuredTargets=readChannelTargetRows(selectedPlatform);
      if(!configuredTargets.length)throw new Error(`Add at least one ${selectedPlatform==='telegram'?'Telegram':'Rubika'} target before starting collection.`);
    }
    if($('#collectPlatform').value==='web'){
      // Persist the same workflow-wide collection policy and date-system choice
      // used by the Telegram/Rubika collection settings before importing web posts.
      await saveChannels();
      const connectorId=$('#collectWebConnector').value;
      if(!connectorId)throw new Error('Choose a saved connector first.');
      if(!$('#collectStart').value.trim()||!$('#collectEnd').value.trim())throw new Error('Enter both Start date and End date.');
      const browser=await api(`/api/web-connectors/${connectorId}/inspect/status`);
      if(browser.status!=='ready'){
        await refreshWebCollectionBrowserStatus(connectorId);
        throw new Error('The saved browser session is not ready. Press “1 · Open source browser” and complete sign-in if needed. Then manually open the one channel/page you want before starting collection.');
      }
      state.activeWebConnectorId=connectorId;
      const saved=wcGetSaved(connectorId), identity=saved?.config?.channel||{};const channelName=$('#collectWebChannelName')?.value.trim()||identity.name||'';
      await webCapture('collect',{connectorId,channelName,maxMessages:Number($('#collectWebMaxMessages').value||1000),autoProcess:$('#autoProcess').checked});
      return;
    }
    await saveChannels();
    const d=await api(`/api/workflows/${workflowId()}/collect/run`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({platform:$('#collectPlatform').value,start_date:$('#collectStart').value.trim(),end_date:$('#collectEnd').value.trim(),date_system:$('#collectDateSystem').value,custom_date_format:$('#collectDateFormat')?.value||'',auto_process:$('#autoProcess').checked,filter_mode:['all','real_estate'].includes(state.collectionPolicyDraft.mode)?state.collectionPolicyDraft.mode:'all'})});
    toast(`Collection started · ${d.input_start_date} to ${d.input_end_date}`);await pollCollector();
  }catch(e){toast(e.message,'error');const host=$('#collectorStatus');if(host)host.innerHTML=`<div class="warning-box">${esc(e.message)}</div>`;}
}
function collectorSourceBreakdown(manifest){
  if(!manifest||typeof manifest!=='object')return '';
  const counts={};
  if(manifest.run_scope_source_counts&&typeof manifest.run_scope_source_counts==='object'){
    Object.assign(counts,manifest.run_scope_source_counts);
  }else{
    for(const day of (manifest.days||[]))for(const output of Object.values(day.outputs||{}))for(const [source,stats] of Object.entries(output.sources||{})){
      counts[source]=(counts[source]||0)+Number(stats.unique_added??stats.read??0);
    }
  }
  const items=Object.entries(counts).map(([source,count])=>`${source.replace(':',' · ')}: ${count}`);
  for(const failure of (manifest.collector_warnings||[])){
    const key=`${failure.platform||'source'}:${failure.username||failure.channel||'channel'}`;
    if(!counts[key])items.push(`${key.replace(':',' · ')}: failed`);
  }
  return items.join(' · ');
}
async function pollCollector(){
  const box=$('#collectorStatus');
  if(!box||!state.workflowId)return;
  try{
    const d=await api(`/api/workflows/${workflowId()}/collect/status`);
    if(!d||d.status==='idle')return;
    const operatorPaused=d.status==='operator_paused';
    const operatorSelecting=d.status==='running'&&d.phase==='operator_select_channel';
    const resumeRequested=d.status==='resume_requested';
    const legacyInspectorPaused=d.status==='inspector_paused';
    const active=['queued','running','resume_requested'].includes(d.status);
    const partialErrors=d.status==='completed_with_errors';
    const manualHistoryRecovery=operatorPaused&&/MANUAL HISTORY RECOVERY/i.test(String(d.phase_message||''));
    const statusLabel=operatorSelecting?'Select channel in browser':manualHistoryRecovery?'Manual history recovery':operatorPaused?'Confirm selected channel':legacyInspectorPaused?'Legacy Playwright Inspector pause':resumeRequested?'Continuing…':partialErrors?'Completed with collection errors':d.status;
    const operatorPlatform=String(d.platform||'').toLowerCase()==='telegram'?'Telegram':String(d.platform||'').toLowerCase()==='rubika'?'Rubika':esc(d.platform||'source');
    const operatorSelectHint=operatorSelecting?`<div class="hint-box" style="margin:12px 0"><b>Choose the intended ${operatorPlatform} channel in the browser.</b><p style="margin:6px 0 0">The collector found search results but could not safely open one automatically. Click the correct channel row in the open browser (not just a message preview). Keep the browser open. Agent Shadi will detect the active chat and then show the normal <b>Continue collection</b> button.</p><small style="display:block;margin-top:8px">Do not close the browser or use Playwright Inspector controls. Do not press Enter again after the result appears; click the correct channel row once.</small></div>`:'';
    const manualIdentityMismatch=operatorPaused&&!manualHistoryRecovery&&/MISMATCH|NOT PROVEN/i.test(String(d.phase_message||''));
    const operatorHint=operatorPaused?`<div class="hint-box" style="margin:12px 0;border:1px solid ${manualIdentityMismatch?'var(--danger,#c66)':'var(--border,#888)'}"><b>${manualHistoryRecovery?'Automatic history scrolling needs help.':manualIdentityMismatch?'The selected result and active chat header do not match.':'Confirm the selected channel before scanning.'}</b><p style="margin:6px 0 10px">${manualHistoryRecovery?'Keep the same channel open. Hover the actual message list—not the sidebar or page background—and scroll upward until older messages appear. The collector will verify the channel and visible history again after you continue.':`${operatorPlatform} may display a channel title instead of its saved @username. Compare the clicked result and active chat header with the channel you intended. ${manualIdentityMismatch?'<b>Do not continue unless you independently recognize this as the correct channel.</b>':'The displayed title is not independently verified as proof of username ownership; confirm the channel yourself.'} Position history near the requested <b>end date</b> after confirming the channel.`}</p><button class="btn btn-primary" id="continueCollection">${manualHistoryRecovery?'✓ Continue history':manualIdentityMismatch?'⚠ Continue only — I verified this channel':'✓ Confirm channel & continue'}</button><small style="display:block;margin-top:8px">Channel: ${esc(d.waiting_for||d.channel||'configured channel')} · No Playwright Inspector controls are needed.</small></div>`:'';
    const legacyInspectorHint=legacyInspectorPaused?`<div class="hint-box" style="margin:12px 0"><b>This is an older debugger-based collection run.</b><p style="margin:6px 0 0">For this existing run only, use Resume once in Playwright Inspector. New runs use the Continue collection button inside Agent Shadi.</p></div>`:'';
    const phaseLine=d.phase_message?`<div class="collection-activity-label"><b>${esc((d.platform||'Collector').toUpperCase())}${d.channel?' · '+esc(d.channel):''}</b><br>${esc(d.phase_message)}</div>`:'';
    const activity=active?`<div class="collection-activity" role="status" aria-live="polite"><div class="collection-progress"><span></span></div>${phaseLine||'<div class="collection-activity-label">Collection is running. Waiting for the next verified browser phase…</div>'}</div>`:phaseLine?`<div class="hint-box" style="margin:10px 0">${phaseLine}</div>`:'';
    const logLines=(d.logs||[]).slice(-80);
    const pageY=window.scrollY;
    const sourceBreakdown=d.result?.manifest?collectorSourceBreakdown(d.result.manifest):'';
    box.innerHTML=`<div class="card" style="padding:13px"><div class="card-head"><b>Collection status</b><span class="tag ${d.status==='completed'?'green':d.status==='failed'?'red':operatorSelecting||operatorPaused||legacyInspectorPaused?'violet':'amber'}">${esc(statusLabel)}</span></div>${operatorSelectHint}${operatorHint}${legacyInspectorHint}${activity}${d.result?`<div class="success-box">${d.result.manifest?.run_scope_captured_count??d.result.imported} messages found in selected platform(s) · ${d.result.imported} new inbox items · ${d.result.queued??d.result.imported} queued · ${d.result.filtered||0} held · ${d.result.duplicates} duplicates · ${d.result.suppressed||0} previously deleted and suppressed</div>${sourceBreakdown?`<div class="hint-box"><b>Selected-platform sources:</b> ${esc(sourceBreakdown)}. Previously archived messages from platforms not selected in this run are not imported.</div>`:''}`:''}${d.error?`<div class="warning-box">${esc(d.error)}</div>`:''}<div class="log-box" id="collectorLog" aria-label="Live collection output" aria-live="polite">${logLines.map(x=>`<div class="log-line">${esc(x)}</div>`).join('')}</div></div>`;
    // The log panel is re-rendered on each status poll. Always pin it to its
    // newest line so users never have to scroll down manually during a run.
    const log=$('#collectorLog');
    if(log)log.scrollTop=log.scrollHeight;
    const continueButton=$('#continueCollection');
    if(continueButton)continueButton.onclick=async()=>{
      continueButton.disabled=true;
      continueButton.textContent='Continuing…';
      try{
        await api(`/api/workflows/${workflowId()}/collect/resume`,{method:'POST'});
        toast('Continue received · verifying channel and message history');
        await pollCollector();
      }catch(e){
        toast(e.message,'error');
        continueButton.disabled=false;
        continueButton.textContent=manualHistoryRecovery?'✓ Continue history':manualIdentityMismatch?'⚠ Continue only — I verified this channel':'✓ Confirm channel & continue';
      }
    };
    // Preserve the outer page position as the live status card grows.
    if(Math.abs(window.scrollY-pageY)>2)window.scrollTo(0,pageY);
  }catch{}
}
async function renderInbox(){
  const wid=workflowId();
  const [records,messages,summary,quality]=await Promise.all([
    api(`/api/workflows/${wid}/records?status=all&limit=1000&offset=0`),
    api(`/api/workflows/${wid}/messages?limit=1000&offset=0`),
    api(`/api/workflows/${wid}/messages/summary`),
    api(`/api/workflows/${wid}/quality/summary`)
  ]);
  const old=state.explorer||{};const sameWorkflow=old.workflowId===wid;
  state.explorer={workflowId:wid,tab:sameWorkflow?(old.tab||'overview'):'overview',mode:old.mode||'table',records,messages,quality,selected:sameWorkflow?(old.selected||new Set()):new Set(),selectedMessages:sameWorkflow?(old.selectedMessages||new Set()):new Set(),filters:{search:sameWorkflow?(old.filters?.search||''):'',status:sameWorkflow?(old.filters?.status||'active'):'active',issue:sameWorkflow?(old.filters?.issue||'all'):'all',source:sameWorkflow?(old.filters?.source||'all'):'all',sort:sameWorkflow?(old.filters?.sort||'newest'):'newest',fieldName:sameWorkflow?(old.filters?.fieldName||''):'',fieldOp:sameWorkflow?(old.filters?.fieldOp||'contains'):'contains',fieldValue:sameWorkflow?(old.filters?.fieldValue||''):'',dateContains:sameWorkflow?(old.filters?.dateContains||''):'',groupBy:sameWorkflow?(old.filters?.groupBy||'none'):'none'},messageFilters:{search:sameWorkflow?(old.messageFilters?.search||''):'',status:sameWorkflow?(old.messageFilters?.status||'active'):'active',source:sameWorkflow?(old.messageFilters?.source||'all'):'all',sourceGroup:sameWorkflow?(old.messageFilters?.sourceGroup||'all'):'all',sort:sameWorkflow?(old.messageFilters?.sort||'newest'):'newest',groupBy:sameWorkflow?(old.messageFilters?.groupBy||'none'):'none'},visibleFields:sameWorkflow&&old.visibleFields?old.visibleFields.map(String):((state.config.fields||[]).map(f=>f.name)),recordsLoaded:records.length,messagesLoaded:messages.length};
  // The quality endpoint includes dataset-wide numeric outlier checks. Merge its
  // flags into each record so the same assessment is used in every view.
  const qMap=quality.record_quality||{};
  for(const r of records)if(qMap[r.id])r.quality=qMap[r.id];
  state.messages=messages;state.records=records;
  const active=records.filter(r=>r.status!=='deleted'&&r.status!=='duplicate_removed');
  const flagged=active.filter(r=>r.quality?.is_flagged).length;
  const undoButton=quality.latest_undo?`<button class="btn btn-quiet" id="undoLastQuality" title="Restore the latest inbox edit or removal">↶ Undo last change</button>`:'';
  $('#view-inbox').innerHTML=`${pageHead('DATASET QUALITY WORKSPACE','Message inbox & dataset explorer',`${summary.messages} source messages · ${quality.active_records} active records · ${flagged} records need attention. Inspect the dataset from several views, correct problems, and safely remove bad entries.`,`${undoButton}<button class="btn btn-secondary" data-nav="sources">＋ Add data</button><button class="btn btn-danger" id="clearInbox" ${(summary.messages===0||summary.busy)?'disabled':''} title="${esc(summary.busy?summary.busy_reason:'Clear messages in this workflow')}">⌫ Clear inbox…</button><button class="btn btn-primary" id="processInbox" ${summary.pending===0?'disabled':''}>▶ Process queued</button>`)}
  <div class="grid stats-grid explorer-stats">
    ${statCard('Source messages',summary.messages,`${summary.message_status?.queued||0} waiting · ${summary.message_status?.failed||0} failed`,'▤','#8576ff1a','#a99bff')}
    ${statCard('Structured records',quality.active_records,'Not including trashed records','▧','#56c9d51a','#62d5df')}
    ${statCard('Need attention',flagged,`${quality.average_completeness}% average field coverage`,'◉','#f4bd691a','#f4bd69')}
    ${statCard('Approved',quality.status_counts?.approved||0,'Ready for normal export','✓','#45c99a18','#45c99a')}
  </div>
  <div class="explorer-tabs" role="tablist">
    <button class="explorer-tab ${state.explorer.tab==='overview'?'active':''}" data-explorer-tab="overview">◫ Overview</button>
    <button class="explorer-tab ${state.explorer.tab==='records'?'active':''}" data-explorer-tab="records">▦ Dataset records <span>${quality.active_records}</span></button>
    <button class="explorer-tab ${state.explorer.tab==='messages'?'active':''}" data-explorer-tab="messages">▤ Source messages <span>${summary.messages}</span></button>
    <button class="explorer-tab ${state.explorer.tab==='quality'?'active':''}" data-explorer-tab="quality">⚑ Quality checks <span>${flagged}</span></button>
    <button class="explorer-tab ${state.explorer.tab==='fields'?'active':''}" data-explorer-tab="fields">▥ Field coverage</button>
    <button class="explorer-tab ${state.explorer.tab==='activity'?'active':''}" data-explorer-tab="activity">◷ Change history</button>
  </div>
  <div id="explorerTabContent"></div>
  <div id="runProgress" style="margin-top:14px"></div>`;
  $('#processInbox').onclick=startProcessing;$('#clearInbox').onclick=openClearInbox;
  const undo=$('#undoLastQuality');if(undo)undo.onclick=()=>undoQualityAction(quality.latest_undo.batch_id);
  $$('.explorer-tab').forEach(b=>b.onclick=()=>{state.explorer.tab=b.dataset.explorerTab;$$('.explorer-tab').forEach(x=>x.classList.toggle('active',x===b));renderExplorerTab()});
  renderExplorerTab();
  if(state.runId)renderRunProgress();
}

function renderExplorerTab(){
  const host=$('#explorerTabContent');
  if(!host||!state.explorer)return;
  let html='';
  switch(state.explorer.tab){
    case 'overview': html=renderExplorerOverview(); break;
    case 'records': html=renderExplorerRecords(); break;
    case 'messages': html=renderExplorerMessages(); break;
    case 'quality': html=renderExplorerQuality(); break;
    case 'fields': html=renderExplorerFields(); break;
    case 'activity': html=renderExplorerActivity(); break;
    default: state.explorer.tab='overview'; html=renderExplorerOverview();
  }
  host.innerHTML=html;
  wireExplorerTab();
}
function renderExplorerOverview(){
  const q=state.explorer.quality||{}, issues=q.issue_counts||{}, statuses=q.status_counts||{}, msgStatuses=q.message_status||{};
  const records=state.explorer.records||[], messages=state.explorer.messages||[];
  const active=records.filter(r=>!['deleted','duplicate_removed'].includes(r.status));
  const flagged=active.filter(r=>r.quality?.is_flagged).length;
  const totalIssues=Object.values(issues).reduce((a,b)=>a+(Number(b)||0),0);
  const sources=Object.entries(q.source_counts||{}).sort((a,b)=>b[1]-a[1]);
  const fields=(q.field_coverage||[]).slice().sort((a,b)=>a.coverage-b.coverage);
  const maxSource=Math.max(1,...sources.map(x=>x[1]));
  const issueRows=[['no_schema_match','Possibly unrelated'],['missing_required','Missing required fields'],['validation_errors','Validation errors'],['extraction_warnings','Extraction warnings'],['low_completeness','Sparse extraction'],['numeric_outlier','Unusual numeric values']];
  const missingRecords=Math.max(0,(q.records||0)-records.length), missingMessages=Math.max(0,(q.messages||0)-messages.length);
  return `<div class="grid two-col explorer-overview-grid">
    <div class="card"><div class="card-head"><div><h3>Dataset at a glance</h3><p class="muted">A whole-dataset quality summary, alongside the records currently loaded in the browser.</p></div><span class="tag violet">${q.records||0} total records</span></div><div class="overview-metric-grid"><div><small>Active records</small><b>${q.active_records||0}</b></div><div><small>Flagged records</small><b class="${q.flagged_records?'text-warning':''}">${q.flagged_records||0}</b></div><div><small>Average field coverage</small><b>${q.average_completeness||0}%</b></div><div><small>Approved</small><b>${statuses.approved||0}</b></div></div><div class="coverage-track wide"><i style="width:${Math.max(0,Math.min(100,q.average_completeness||0))}%"></i></div><div class="overview-footnote">${records.length.toLocaleString()} of ${(q.records||0).toLocaleString()} records loaded · ${messages.length.toLocaleString()} of ${(q.messages||0).toLocaleString()} source messages loaded</div></div>
    <div class="card"><div class="card-head"><div><h3>Message processing status</h3><p class="muted">See whether source posts have reached extraction.</p></div><span class="tag">${q.messages||0} messages</span></div><div class="overview-status-list">${[['queued','Waiting'],['filtered','Held by collection policy'],['processed','Processed'],['failed','Failed'],['interrupted','Interrupted'],['deleted','Trash']].map(([k,l])=>`<div><span>${l}</span><b>${msgStatuses[k]||0}</b></div>`).join('')}</div><button class="btn btn-secondary btn-sm" data-open-tab="messages">Inspect source messages →</button></div>
    <div class="card"><div class="card-head"><div><h3>Most common quality issues</h3><p class="muted">Click any issue to inspect matching records. Flags are review hints, not automatic decisions.</p></div></div><div class="overview-issue-list">${issueRows.map(([k,label])=>`<button data-open-tab="records" data-preset-issue="${k}"><span>${label}</span><b>${issues[k]||0}</b><i>→</i></button>`).join('')}</div><button class="btn btn-quiet btn-sm" data-open-tab="quality">Open all quality checks →</button></div>
    <div class="card"><div class="card-head"><div><h3>Records by source</h3><p class="muted">Identify source channels that contribute most records.</p></div></div>${sources.length?sources.slice(0,8).map(([name,count])=>`<div class="source-breakdown-row"><span title="${esc(name)}">${esc(name)}</span><div class="coverage-track"><i style="width:${Math.round(count/maxSource*100)}%"></i></div><b>${count}</b></div>`).join(''):empty('No source breakdown yet','Process or import messages first.')}<button class="btn btn-quiet btn-sm" data-open-tab="messages">Inspect source posts →</button></div>
    <div class="card"><div class="card-head"><div><h3>Fields that need attention</h3><p class="muted">Lowest coverage fields appear first.</p></div></div>${fields.length?fields.slice(0,7).map(f=>`<div class="field-health-row"><span>${esc(f.label||f.name)}${f.required?' <em>Required</em>':''}</span><b>${f.coverage}%</b><div class="coverage-track"><i style="width:${f.coverage}%"></i></div><small>${f.filled} filled · ${f.missing} missing</small></div>`).join(''):empty('No fields configured','Add extraction fields in Workflow Builder.')}<button class="btn btn-quiet btn-sm" data-open-tab="fields">View field coverage →</button></div>
    <div class="card"><div class="card-head"><div><h3>Review shortcuts</h3><p class="muted">Jump straight to common review tasks.</p></div></div><div class="review-shortcut-grid"><button data-open-tab="records" data-preset-issue="flagged">Review flagged records</button><button data-open-tab="records" data-preset-issue="no_schema_match">Find unrelated data</button><button data-open-tab="records" data-preset-issue="missing_required">Find missing fields</button><button data-open-tab="activity">Review edits & undo</button></div></div>
    </div>${missingRecords||missingMessages?`<div class="card load-more-notice"><b>Large dataset:</b> ${missingRecords.toLocaleString()} records and ${missingMessages.toLocaleString()} source messages are not loaded into the explorer yet. Open Dataset records or Source messages and use “Load next batch” to inspect older records.</div>`:''}`;
}
async function loadMoreExplorerRecords(){
  const x=state.explorer;if(!x)return;
  try{const batch=await api(`/api/workflows/${workflowId()}/records?status=all&limit=1000&offset=${x.recordsLoaded||0}`);if(!batch.length){toast('No more records to load.');return}const seen=new Set(x.records.map(r=>r.id)),qMap=x.quality?.record_quality||{};for(const r of batch)if(qMap[r.id])r.quality=qMap[r.id];x.records.push(...batch.filter(r=>!seen.has(r.id)));x.recordsLoaded=x.records.length;toast(`Loaded ${batch.length} more records`);renderExplorerTab()}catch(e){toast(e.message,'error')}
}
async function loadMoreExplorerMessages(){
  const x=state.explorer;if(!x)return;
  try{const batch=await api(`/api/workflows/${workflowId()}/messages?limit=1000&offset=${x.messagesLoaded||0}`);if(!batch.length){toast('No more messages to load.');return}const seen=new Set(x.messages.map(m=>m.id));x.messages.push(...batch.filter(m=>!seen.has(m.id)));x.messagesLoaded=x.messages.length;toast(`Loaded ${batch.length} more source messages`);renderExplorerTab()}catch(e){toast(e.message,'error')}
}

function formatExplorerValue(v){if(v===null||v===undefined||v==='')return '<span class="missing-value">—</span>';if(typeof v==='object')return esc(JSON.stringify(v));return esc(String(v))}
function qualityFlagsHtml(q){if(!q?.flags?.length)return '<span class="tag green">No flags</span>';return `<div class="flag-stack">${q.flags.slice(0,3).map(f=>`<span class="quality-flag ${esc(f.severity)}" title="${esc(f.detail)}">${esc(f.label)}</span>`).join('')}${q.flags.length>3?`<span class="tag">+${q.flags.length-3}</span>`:''}</div>`}
function recordHeadline(r){const vals=Object.entries(r.data||{}).filter(([k,v])=>v!==null&&v!==''&&!(Array.isArray(v)&&v.length===0)&&!(typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===0)).slice(0,2).map(([k,v])=>typeof v==='object'?JSON.stringify(v):String(v));return vals.join(' · ')||'No useful fields extracted'}
function filteredExplorerRecords(){
  const f=state.explorer.filters;let rows=[...state.explorer.records];
  if(f.status==='active')rows=rows.filter(r=>!['deleted','duplicate_removed'].includes(r.status));
  else if(f.status!=='all')rows=rows.filter(r=>r.status===f.status);
  if(f.source!=='all')rows=rows.filter(r=>r.source===f.source);
  if(f.issue==='flagged')rows=rows.filter(r=>r.quality?.is_flagged);
  else if(f.issue==='clean')rows=rows.filter(r=>!r.quality?.is_flagged);
  else if(f.issue!=='all')rows=rows.filter(r=>(r.quality?.flags||[]).some(x=>x.code===f.issue));
  const q=(f.search||'').trim().toLocaleLowerCase();
  if(q)rows=rows.filter(r=>`${r.raw_text} ${JSON.stringify(r.data)} ${r.source} ${r.status} ${r.posted_at||''} ${(r.warnings||[]).join(' ')} ${(r.errors||[]).join(' ')}`.toLocaleLowerCase().includes(q));
  const dateNeedle=(f.dateContains||'').trim().toLocaleLowerCase();
  if(dateNeedle)rows=rows.filter(r=>String(r.posted_at||'').toLocaleLowerCase().includes(dateNeedle));
  if(f.fieldName){
    const op=f.fieldOp||'contains',needle=(f.fieldValue||'').trim().toLocaleLowerCase();
    rows=rows.filter(r=>{
      const value=r.data?.[f.fieldName],filled=value!==null&&value!==undefined&&value!==''&&!(Array.isArray(value)&&!value.length)&&!(typeof value==='object'&&!Array.isArray(value)&&!Object.keys(value).length);
      if(op==='empty')return !filled;
      if(op==='not_empty')return filled;
      if(!filled)return false;
      if(op==='equals')return String(value).toLocaleLowerCase()===needle;
      if(op==='contains')return String(typeof value==='object'?JSON.stringify(value):value).toLocaleLowerCase().includes(needle);
      if(op==='gt'||op==='lt'){const a=Number(value),b=Number(f.fieldValue);return Number.isFinite(a)&&Number.isFinite(b)&&(op==='gt'?a>b:a<b)}
      return true;
    });
  }
  const dateValue=r=>{const raw=String(r.posted_at||r.created_at||'').trim();const digits=raw.replace(/[۰-۹]/g,ch=>'۰۱۲۳۴۵۶۷۸۹'.indexOf(ch)).replace(/[٠-٩]/g,ch=>'٠١٢٣٤٥٦٧٨٩'.indexOf(ch));const m=digits.match(/^(\d{4})[.\/\-](\d{1,2})[.\/\-](\d{1,2})(.*)$/);if(m)return `${m[1]}${String(m[2]).padStart(2,'0')}${String(m[3]).padStart(2,'0')}${m[4]}`;const parsed=Date.parse(raw);return Number.isFinite(parsed)?String(parsed).padStart(16,'0'):raw};
  if(f.sort==='oldest')rows.sort((a,b)=>dateValue(a).localeCompare(dateValue(b)));
  else if(f.sort==='coverage-low')rows.sort((a,b)=>(a.quality?.completeness||0)-(b.quality?.completeness||0));
  else if(f.sort==='coverage-high')rows.sort((a,b)=>(b.quality?.completeness||0)-(a.quality?.completeness||0));
  else if(f.sort==='flags')rows.sort((a,b)=>(b.quality?.flag_count||0)-(a.quality?.flag_count||0));
  else if(f.sort==='source')rows.sort((a,b)=>String(a.source||'').localeCompare(String(b.source||'')));
  else rows.sort((a,b)=>dateValue(b).localeCompare(dateValue(a)));
  return rows;
}
function explorerGroupKey(r,groupBy){
  if(!groupBy||groupBy==='none')return 'All matching records';
  if(groupBy==='source')return r.source||'(Unknown source)';
  if(groupBy==='status')return r.status||'(No status)';
  if(groupBy==='date')return r.posted_at||'(No date)';
  if(groupBy==='month')return String(r.posted_at||'').slice(0,7)||'(No date)';
  if(groupBy==='quality')return r.quality?.is_flagged?'Needs attention':'No quality flags';
  if(groupBy.startsWith('field:')){const name=groupBy.slice(6),v=r.data?.[name];return v===null||v===undefined||v===''?'(Empty)':String(typeof v==='object'?JSON.stringify(v):v)}
  return 'All matching records';
}
function renderExplorerRecords(){
  const sources=Object.keys(state.explorer.quality.source_counts||{});const f=state.explorer.filters;const fields=state.config.fields||[];
  const fieldOptions=fields.map(x=>`<option value="${esc(x.name)}" ${f.fieldName===x.name?'selected':''}>${esc(x.label||x.name)}</option>`).join('');
  const groupOptions=[['none','No grouping'],['source','Group by source'],['status','Group by status'],['date','Group by posting date'],['month','Group by month'],['quality','Group by quality signal'],...fields.slice(0,12).map(x=>['field:'+x.name,'Group by '+(x.label||x.name)])];
  return `<div class="card explorer-filter-card">
    <div class="card-head"><div><h3>Explore the complete dataset</h3><p class="muted">Search, filter, sort, group and compare records. Nothing is removed automatically because of a quality warning.</p></div><span class="tag violet">${state.explorer.records.length} loaded records</span></div>
    <div class="explorer-quick-filters"><button class="filter-chip ${f.issue==='all'&&f.status==='active'?'active':''}" data-preset="all">All active</button><button class="filter-chip" data-preset="flagged">Needs attention</button><button class="filter-chip" data-preset="no_schema_match">Possibly unrelated</button><button class="filter-chip" data-preset="missing_required">Missing required fields</button><button class="filter-chip" data-preset="validation_errors">Validation errors</button><button class="filter-chip" data-preset="approved">Approved</button><button class="filter-chip" data-preset="deleted">Trash</button></div>
    <div class="explorer-filters explorer-filters-expanded">
      <div class="field search-field"><label>Search all content</label><input id="explorerSearch" class="input" value="${esc(f.search)}" placeholder="Message text, address, price, source, warning…"></div>
      <div class="field"><label>Record status</label><select id="explorerStatus" class="input"><option value="active" ${f.status==='active'?'selected':''}>Active records</option><option value="needs_review" ${f.status==='needs_review'?'selected':''}>Needs review</option><option value="approved" ${f.status==='approved'?'selected':''}>Approved</option><option value="rejected" ${f.status==='rejected'?'selected':''}>Rejected / unrelated</option><option value="stale" ${f.status==='stale'?'selected':''}>Source edited · re-run</option><option value="deleted" ${f.status==='deleted'?'selected':''}>Trash</option><option value="all" ${f.status==='all'?'selected':''}>All statuses</option></select></div>
      <div class="field"><label>Quality signal</label><select id="explorerIssue" class="input">${[['all','Any quality'],['flagged','Any attention flag'],['clean','No flags'],['no_schema_match','Possibly unrelated'],['missing_required','Missing required fields'],['validation_errors','Validation errors'],['extraction_warnings','Extraction warnings'],['low_completeness','Sparse extraction'],['low_fill_score','Low field-fill score'],['numeric_outlier','Unusual numeric values']].map(([v,l])=>`<option value="${v}" ${f.issue===v?'selected':''}>${l}</option>`).join('')}</select></div>
      <div class="field"><label>Source</label><select id="explorerSource" class="input"><option value="all">All sources</option>${sources.map(v=>`<option value="${esc(v)}" ${f.source===v?'selected':''}>${esc(v)}</option>`).join('')}</select></div>
      <div class="field"><label>Sort records</label><select id="explorerSort" class="input">${[['newest','Newest first'],['oldest','Oldest first'],['coverage-low','Lowest field coverage'],['coverage-high','Highest field coverage'],['flags','Most warning flags'],['source','Source name']].map(([v,l])=>`<option value="${v}" ${f.sort===v?'selected':''}>${l}</option>`).join('')}</select></div>
    </div>
    <details class="advanced-filter-panel" ${f.fieldName||f.dateContains?'open':''}><summary>Advanced filters <span>Filter by date or exact field values</span></summary><div class="advanced-filter-grid">
      <div class="field"><label>Date contains</label><input id="explorerDateContains" class="input" value="${esc(f.dateContains||'')}" placeholder="e.g. 1405.08 or 2026-11"></div>
      <div class="field"><label>Choose a field</label><select id="explorerFieldName" class="input"><option value="">No field filter</option>${fieldOptions}</select></div>
      <div class="field"><label>Condition</label><select id="explorerFieldOp" class="input">${[['contains','Contains'],['equals','Equals exactly'],['empty','Is empty'],['not_empty','Is not empty'],['gt','Greater than (number)'],['lt','Less than (number)']].map(([v,l])=>`<option value="${v}" ${(f.fieldOp||'contains')===v?'selected':''}>${l}</option>`).join('')}</select></div>
      <div class="field"><label>Value</label><input id="explorerFieldValue" class="input" value="${esc(f.fieldValue||'')}" placeholder="Enter a value"></div>
      <div class="field"><label>Group results by</label><select id="explorerGroupBy" class="input">${groupOptions.map(([v,l])=>`<option value="${esc(v)}" ${(f.groupBy||'none')===v?'selected':''}>${esc(l)}</option>`).join('')}</select></div>
      <div class="field filter-actions"><label>Filter actions</label><button class="btn btn-secondary" id="clearExplorerFilters">Reset all filters</button></div>
    </div></details>
    <details class="column-picker-panel"><summary>Choose visible dataset columns <span>${state.explorer.visibleFields.length} of ${fields.length} shown</span></summary><div class="column-picker-list"><label class="column-toggle-all"><input type="checkbox" id="toggleAllColumns" ${state.explorer.visibleFields.length===fields.length?'checked':''}> Show all fields</label>${fields.map(x=>`<label><input type="checkbox" data-field-column="${esc(x.name)}" ${state.explorer.visibleFields.includes(x.name)?'checked':''}> ${esc(x.label||x.name)}</label>`).join('')}</div></details>
    <div class="explorer-results-toolbar"><div class="explorer-view-toggle"><label>Display style</label><div><button class="btn btn-sm ${state.explorer.mode==='table'?'btn-primary':'btn-secondary'}" id="recordTableMode">Table</button><button class="btn btn-sm ${state.explorer.mode==='cards'?'btn-primary':'btn-secondary'}" id="recordCardMode">Cards</button><button class="btn btn-sm ${state.explorer.mode==='compact'?'btn-primary':'btn-secondary'}" id="recordCompactMode">Compact</button></div></div><div id="explorerBulkBar" class="bulk-action-bar"></div></div>
    <div id="explorerResults"></div></div>`;
}
function renderExplorerResults(){
  const host=$('#explorerResults');if(!host)return;const rows=filteredExplorerRecords(),allFields=state.config.fields||[],visible=new Set(state.explorer.visibleFields||allFields.map(f=>f.name)),fields=allFields.filter(f=>visible.has(f.name));const selected=state.explorer.selected;
  const selectedVisible=rows.filter(r=>selected.has(r.id)).length;
  const toolbar=`<div class="results-caption"><b>${rows.length}</b> matching records <span>· ${rows.filter(r=>r.quality?.is_flagged).length} flagged · ${selectedVisible} selected in this view</span><label class="select-visible"><input type="checkbox" id="selectVisibleRecords" ${rows.length&&selectedVisible===rows.length?'checked':''}> Select all ${rows.length} visible</label></div>`;
  const grouped=new Map();for(const r of rows){const key=explorerGroupKey(r,state.explorer.filters.groupBy||'none');if(!grouped.has(key))grouped.set(key,[]);grouped.get(key).push(r)}
  const groupEntries=[...grouped.entries()].sort((a,b)=>String(a[0]).localeCompare(String(b[0]),undefined,{numeric:true,sensitivity:'base'}));
  const renderTable=(items)=>`<div class="table-wrap explorer-table-wrap ${state.explorer.mode==='compact'?'compact-table-wrap':''}"><table class="data-table explorer-table ${state.explorer.mode==='compact'?'compact-table':''}"><thead><tr><th>Select</th><th>Status</th><th>Source / date</th>${fields.map(f=>`<th>${esc(f.label||f.name)}</th>`).join('')}<th>Coverage / issues</th><th>Actions</th></tr></thead><tbody>${items.map(r=>`<tr><td><input type="checkbox" data-select-record="${r.id}" ${selected.has(r.id)?'checked':''}></td><td><span class="tag ${r.status==='approved'?'green':r.status==='deleted'?'red':r.status==='rejected'?'red':'amber'}">${esc(r.status)}</span></td><td><b>${esc(r.source||'Unknown')}</b><small class="table-subline">${esc(r.posted_at||'No date')}</small></td>${fields.map(f=>`<td>${formatExplorerValue(r.data?.[f.name])}</td>`).join('')}<td><div class="coverage-cell"><b>${r.quality?.completeness??0}%</b><div class="coverage-track"><i style="width:${r.quality?.completeness??0}%"></i></div></div>${qualityFlagsHtml(r.quality)}</td><td><div class="table-actions"><button class="btn btn-quiet btn-sm" data-inspect-record="${r.id}">Inspect</button><button class="btn btn-quiet btn-sm" data-edit-record="${r.id}">Edit</button><button class="btn btn-quiet btn-sm danger-text" data-trash-record="${r.id}" ${r.status==='deleted'?'disabled':''}>Delete</button></div></td></tr>`).join('')}</tbody></table></div>`;
  const renderCards=(items)=>`<div class="explorer-card-grid">${items.map(r=>`<article class="record-card explorer-record-card"><div class="record-top"><label class="select-record"><input type="checkbox" data-select-record="${r.id}" ${selected.has(r.id)?'checked':''}> Select</label><span class="tag ${r.status==='approved'?'green':r.status==='deleted'?'red':'amber'}">${esc(r.status)}</span></div><div class="record-card-heading"><b>${esc(recordHeadline(r))}</b><small>${esc(r.source)} · ${esc(r.posted_at||'Date unavailable')}</small></div><div class="record-fields">${fields.map(f=>`<div class="record-field"><small>${esc(f.label||f.name)}</small><b>${formatExplorerValue(r.data?.[f.name])}</b><em>${esc(r.provenance?.[f.name]||'Not supplied')}</em></div>`).join('')}</div><div class="record-quality-line"><span>Field coverage</span><b>${r.quality?.completeness??0}%</b>${qualityFlagsHtml(r.quality)}</div><div class="record-actions"><button class="btn btn-secondary btn-sm" data-inspect-record="${r.id}">Inspect</button><button class="btn btn-secondary btn-sm" data-edit-record="${r.id}">Edit fields</button><button class="btn btn-danger btn-sm" data-trash-record="${r.id}" ${r.status==='deleted'?'disabled':''}>Delete</button></div></article>`).join('')}</div>`;
  const body=groupEntries.map(([label,items])=>`<section class="explorer-group"><div class="explorer-group-head"><b>${esc(label)}</b><span>${items.length} records</span></div>${state.explorer.mode==='cards'?renderCards(items):renderTable(items)}</section>`).join('');
  host.innerHTML=toolbar+(rows.length?body:empty('No records match these filters','Change the filters or import more data.'))+((state.explorer.records.length<(state.explorer.quality?.records||0))?`<div class="load-more-row"><span>${state.explorer.records.length.toLocaleString()} of ${(state.explorer.quality.records||0).toLocaleString()} records loaded</span><button class="btn btn-secondary" id="loadMoreRecords">Load next batch of records</button></div>`:'');
  const bulk=$('#explorerBulkBar');if(bulk){bulk.innerHTML=selected.size?`<span><b>${selected.size}</b> selected</span><div>${selected.size>=2&&selected.size<=4?'<button class="btn btn-secondary btn-sm" id="compareSelectedRecords">Compare selected</button>':''}<button class="btn btn-secondary btn-sm" data-bulk-action="approve">Approve selected</button><button class="btn btn-secondary btn-sm" data-bulk-action="reject">Mark unrelated</button><button class="btn btn-danger btn-sm" data-bulk-action="trash">Move to trash</button><button class="btn btn-quiet btn-sm" id="clearRecordSelection">Clear selection</button></div>`:`<span class="muted">Select records to compare, approve, mark unrelated or move to trash.</span>`;}
  $$('[data-select-record]').forEach(cb=>cb.onchange=()=>{if(cb.checked){if(selected.size>=500){cb.checked=false;toast('Select up to 500 records per bulk action.','error');return}selected.add(cb.dataset.selectRecord)}else selected.delete(cb.dataset.selectRecord);renderExplorerResults()});
  const all=$('#selectVisibleRecords');if(all)all.onchange=()=>{const before=selected.size;let skipped=0;for(const r of rows){if(all.checked&&!selected.has(r.id)){if(selected.size<500)selected.add(r.id);else skipped++}else if(!all.checked)selected.delete(r.id)}if(skipped)toast(`Bulk selection is limited to 500 records; ${skipped} were not selected.`,'error');renderExplorerResults()};
  $('#loadMoreRecords')?.addEventListener('click',loadMoreExplorerRecords);
  $('#clearRecordSelection')?.addEventListener('click',()=>{selected.clear();renderExplorerResults()});
  $('#compareSelectedRecords')?.addEventListener('click',compareSelectedRecords);
  $$('[data-inspect-record]').forEach(b=>b.onclick=()=>openRecordInspector(b.dataset.inspectRecord));
  $$('[data-edit-record]').forEach(b=>b.onclick=()=>openRecordEditor(state.explorer.records.find(r=>r.id===b.dataset.editRecord)));
  $$('[data-trash-record]').forEach(b=>b.onclick=()=>trashExplorerRecord(b.dataset.trashRecord));
  $$('[data-bulk-action]').forEach(b=>b.onclick=()=>runBulkRecordAction(b.dataset.bulkAction));
}
function compareSelectedRecords(){
  const ids=[...state.explorer.selected].slice(0,4),rows=ids.map(id=>state.explorer.records.find(r=>r.id===id)).filter(Boolean);if(rows.length<2)return;
  const fields=state.config.fields||[];
  const values=fields.map(f=>{const vals=rows.map(r=>r.data?.[f.name]);const distinct=new Set(vals.map(v=>JSON.stringify(v??null)));return `<tr class="${distinct.size>1?'compare-different':''}"><th>${esc(f.label||f.name)}</th>${rows.map(r=>`<td>${formatExplorerValue(r.data?.[f.name])}</td>`).join('')}</tr>`}).join('');
  showModal(`<div class="modal-head"><div><div class="eyebrow">SIDE-BY-SIDE DATA REVIEW</div><h2>Compare ${rows.length} selected records</h2><p class="muted">Highlighted rows have different values between the selected records.</p></div><button id="closeCompare">×</button></div><div class="compare-table-wrap"><table class="data-table compare-table"><thead><tr><th>Field</th>${rows.map((r,i)=>`<th>Record ${i+1}<small>${esc(r.source||'Unknown')} · ${esc(r.posted_at||'No date')}</small></th>`).join('')}</tr></thead><tbody>${values}<tr><th>Quality / status</th>${rows.map(r=>`<td>${esc(r.status)} · ${r.quality?.completeness??0}% coverage ${qualityFlagsHtml(r.quality)}</td>`).join('')}</tr></tbody></table></div><div class="modal-actions"><button class="btn btn-secondary" id="closeCompareBottom">Close</button></div>`);
  $('#modal').style.width='min(1100px,100%)';$('#closeCompare').onclick=closeModal;$('#closeCompareBottom').onclick=closeModal;
}
function wireExplorerTab(){
  if(state.explorer.tab==='records'){
    renderExplorerResults();
    const bind=(id,key)=>{const el=$('#'+id);if(el)el.oninput=el.onchange=()=>{state.explorer.filters[key]=el.value;renderExplorerResults()}};
    bind('explorerSearch','search');bind('explorerStatus','status');bind('explorerIssue','issue');bind('explorerSource','source');bind('explorerSort','sort');bind('explorerDateContains','dateContains');bind('explorerFieldName','fieldName');bind('explorerFieldOp','fieldOp');bind('explorerFieldValue','fieldValue');bind('explorerGroupBy','groupBy');
    $('#recordTableMode').onclick=()=>{state.explorer.mode='table';renderExplorerTab()};$('#recordCardMode').onclick=()=>{state.explorer.mode='cards';renderExplorerTab()};$('#recordCompactMode').onclick=()=>{state.explorer.mode='compact';renderExplorerTab()};
    $$('[data-preset]').forEach(b=>b.onclick=()=>{const preset=b.dataset.preset;const f=state.explorer.filters;if(preset==='all'){f.status='active';f.issue='all'}else if(preset==='approved'){f.status='approved';f.issue='all'}else if(preset==='deleted'){f.status='deleted';f.issue='all'}else{f.status='active';f.issue=preset==='flagged'?'flagged':preset}renderExplorerTab()});
    $('#clearExplorerFilters').onclick=()=>{state.explorer.filters={search:'',status:'active',issue:'all',source:'all',sort:'newest',fieldName:'',fieldOp:'contains',fieldValue:'',dateContains:'',groupBy:'none'};renderExplorerTab()};
    $$('[data-field-column]').forEach(cb=>cb.onchange=()=>{const name=cb.dataset.fieldColumn;if(cb.checked&&!state.explorer.visibleFields.includes(name))state.explorer.visibleFields.push(name);else if(!cb.checked)state.explorer.visibleFields=state.explorer.visibleFields.filter(x=>x!==name);if(!state.explorer.visibleFields.length){cb.checked=true;state.explorer.visibleFields.push(name);toast('Keep at least one output field visible.','error')}renderExplorerTab()});
    $('#toggleAllColumns').onchange=()=>{state.explorer.visibleFields=$('#toggleAllColumns').checked?(state.config.fields||[]).map(x=>x.name):[(state.config.fields||[])[0]?.name].filter(Boolean);renderExplorerTab()};
  }
  if(state.explorer.tab==='messages'){
    renderExplorerMessageRows();
    const bind=(id,key)=>{const el=$('#'+id);if(el)el.oninput=el.onchange=()=>{state.explorer.messageFilters[key]=el.value;renderExplorerMessageRows()}};
    bind('messageSearch','search');bind('messageStatus','status');bind('messageSource','source');bind('messageSourceGroup','sourceGroup');bind('messageSort','sort');bind('messageGroupBy','groupBy');
  }
  $$('[data-quick-issue]').forEach(b=>b.onclick=()=>{state.explorer.tab='records';state.explorer.filters.issue=b.dataset.quickIssue;document.querySelectorAll('.explorer-tab').forEach(x=>x.classList.toggle('active',x.dataset.explorerTab==='records'));renderExplorerTab()});
  $$('[data-open-tab]').forEach(b=>b.onclick=()=>{state.explorer.tab=b.dataset.openTab;if(b.dataset.presetIssue)state.explorer.filters.issue=b.dataset.presetIssue;document.querySelectorAll('.explorer-tab').forEach(x=>x.classList.toggle('active',x.dataset.explorerTab===state.explorer.tab));renderExplorerTab()});
  $$('[data-undo-token]').forEach(b=>b.onclick=()=>undoQualityAction(b.dataset.undoToken));
}
function filteredExplorerMessages(){
  const f=state.explorer.messageFilters||{search:'',status:'active',source:'all',sourceGroup:'all',sort:'newest',groupBy:'none'};let rows=[...state.explorer.messages];
  if(f.status==='active')rows=rows.filter(m=>m.status!=='deleted');else if(f.status==='without_record')rows=rows.filter(m=>!m.record_id&&m.status!=='deleted');else if(f.status!=='all')rows=rows.filter(m=>m.status===f.status);
  if(f.source!=='all')rows=rows.filter(m=>m.source===f.source);
  if(f.sourceGroup==='__unassigned__')rows=rows.filter(m=>!m.source_group_id);else if(f.sourceGroup&&f.sourceGroup!=='all')rows=rows.filter(m=>m.source_group_id===f.sourceGroup);
  const q=(f.search||'').trim().toLocaleLowerCase();if(q)rows=rows.filter(m=>`${m.raw_text} ${m.source} ${m.source_ref} ${m.posted_at} ${m.error||''}`.toLocaleLowerCase().includes(q));
  if(f.sort==='oldest')rows.sort((a,b)=>String(a.posted_at||a.created_at||'').localeCompare(String(b.posted_at||b.created_at||'')));
  else if(f.sort==='longest')rows.sort((a,b)=>(b.raw_text||'').length-(a.raw_text||'').length);
  else if(f.sort==='shortest')rows.sort((a,b)=>(a.raw_text||'').length-(b.raw_text||'').length);
  else rows.sort((a,b)=>String(b.posted_at||b.created_at||'').localeCompare(String(a.posted_at||a.created_at||'')));
  return rows;
}
function renderExplorerMessages(){
  const f=state.explorer.messageFilters||{search:'',status:'active',source:'all',sourceGroup:'all',sort:'newest',groupBy:'none'};const sources=[...new Set(state.explorer.messages.map(m=>m.source).filter(Boolean))].sort();const sourceGroups=[...new Map(state.explorer.messages.filter(m=>m.source_group_id&&m.source_group_label).map(m=>[m.source_group_id,{id:m.source_group_id,label:m.source_group_label}])).values()].sort((a,b)=>a.label.localeCompare(b.label));const hasUnassigned=state.explorer.messages.some(m=>!m.source_group_id);
  return `<div class="card explorer-filter-card"><div class="card-head"><div><h3>Original source messages</h3><p class="muted">Inspect, search, sort, group, edit or remove the exact source posts. A source edit queues it for re-extraction.</p></div><span class="tag">${state.explorer.messages.length} loaded</span></div>
    <div class="explorer-filters message-filters message-filters-expanded"><div class="field search-field"><label>Search source content</label><input id="messageSearch" class="input" value="${esc(f.search)}" placeholder="Text, source channel, link, date, error…"></div>
    <div class="field"><label>Message status</label><select id="messageStatus" class="input">${[['active','Active messages'],['all','All statuses'],['queued','Waiting'],['filtered','Held by policy'],['processed','Processed'],['failed','Failed'],['interrupted','Interrupted'],['without_record','No extracted record'],['deleted','Trash']].map(([v,l])=>`<option value="${v}" ${f.status===v?'selected':''}>${l}</option>`).join('')}</select></div>
    <div class="field"><label>Source</label><select id="messageSource" class="input"><option value="all">All sources</option>${sources.map(x=>`<option value="${esc(x)}" ${f.source===x?'selected':''}>${esc(x)}</option>`).join('')}</select></div>
    <div class="field"><label>Source group</label><select id="messageSourceGroup" class="input"><option value="all">All groups</option>${sourceGroups.map(x=>`<option value="${esc(x.id)}" ${f.sourceGroup===x.id?'selected':''}>${esc(x.label)}</option>`).join('')}${hasUnassigned?`<option value="__unassigned__" ${f.sourceGroup==='__unassigned__'?'selected':''}>Unassigned</option>`:''}</select></div>
    <div class="field"><label>Sort messages</label><select id="messageSort" class="input">${[['newest','Newest first'],['oldest','Oldest first'],['longest','Longest messages'],['shortest','Shortest messages']].map(([v,l])=>`<option value="${v}" ${f.sort===v?'selected':''}>${l}</option>`).join('')}</select></div>
    <div class="field"><label>Group messages by</label><select id="messageGroupBy" class="input">${[['none','No grouping'],['source','Source'],['source_group','Source group'],['status','Status'],['date','Posting date']].map(([v,l])=>`<option value="${v}" ${(f.groupBy||'none')===v?'selected':''}>${l}</option>`).join('')}</select></div>
    </div><div class="message-bulk-bar" id="messageBulkBar"></div><div id="explorerMessageResults"></div></div>`;
}
function renderExplorerMessageRows(){
  const host=$('#explorerMessageResults');if(!host)return;const rows=filteredExplorerMessages(),selected=state.explorer.selectedMessages||new Set();
  const toolbar=`<div class="results-caption"><b>${rows.length}</b> matching source messages <label class="select-visible"><input type="checkbox" id="selectVisibleMessages" ${rows.length&&rows.every(m=>selected.has(m.id))?'checked':''}> Select all visible</label></div>`;
  const groupBy=state.explorer.messageFilters?.groupBy||'none';const groups=new Map();for(const m of rows){let key='All source messages';if(groupBy==='source')key=m.source||'(Unknown source)';else if(groupBy==='source_group')key=m.source_group_label||'(Unassigned)';else if(groupBy==='status')key=m.status||'(No status)';else if(groupBy==='date')key=m.posted_at||'(No date)';if(!groups.has(key))groups.set(key,[]);groups.get(key).push(m)}
  const body=[...groups.entries()].sort((a,b)=>String(a[0]).localeCompare(String(b[0]),undefined,{numeric:true})).map(([label,items])=>`<section class="explorer-group"><div class="explorer-group-head"><b>${esc(label)}</b><span>${items.length} messages</span></div><div class="table-wrap"><table class="data-table explorer-table message-table"><thead><tr><th>Select</th><th>Source / date</th><th>Original message</th><th>Processing</th><th>Extracted record</th><th>Actions</th></tr></thead><tbody>${items.map(m=>`<tr><td><input type="checkbox" data-select-message="${m.id}" ${selected.has(m.id)?'checked':''}></td><td><b>${esc(m.source)}</b><small class="table-subline">Group · ${esc(m.source_group_label||'Unassigned')}</small><small class="table-subline">${esc(m.posted_at||'No date')}</small><small class="table-subline">${esc(m.source_ref||'')}</small></td><td><div class="message-preview">${esc(m.raw_text)}</div><small class="table-subline">${(m.raw_text||'').length.toLocaleString()} characters</small></td><td><span class="tag ${m.status==='processed'?'green':m.status==='failed'?'red':m.status==='deleted'?'red':m.status==='filtered'?'violet':'amber'}">${esc(m.status)}</span>${m.error?`<small class="table-subline error-text">${esc(m.error)}</small>`:''}</td><td>${m.record_id?`<span class="tag ${m.record_status==='approved'?'green':'violet'}">${esc(m.record_status)}</span>`:'<span class="muted">No record yet</span>'}</td><td><div class="table-actions"><button class="btn btn-quiet btn-sm" data-open-message="${m.id}">Inspect</button>${m.status==='filtered'?`<button class="btn btn-secondary btn-sm" data-requeue-message="${m.id}">Queue for extraction</button>`:''}<button class="btn btn-quiet btn-sm" data-edit-message="${m.id}" ${m.status==='deleted'?'disabled':''}>Edit source</button><button class="btn btn-quiet btn-sm danger-text" data-delete-message="${m.id}" ${m.status==='deleted'?'disabled':''}>Delete</button></div></td></tr>`).join('')}</tbody></table></div></section>`).join('');
  host.innerHTML=toolbar+(rows.length?body:empty('No source messages match','Change the filters or import more source data.'))+((state.explorer.messages.length<(state.explorer.quality?.messages||0))?`<div class="load-more-row"><span>${state.explorer.messages.length.toLocaleString()} of ${(state.explorer.quality.messages||0).toLocaleString()} messages loaded</span><button class="btn btn-secondary" id="loadMoreMessages">Load next batch of messages</button></div>`:'');
  const bulk=$('#messageBulkBar');if(bulk)bulk.innerHTML=selected.size?`<span><b>${selected.size}</b> selected source messages</span><div><button class="btn btn-danger btn-sm" id="trashSelectedMessages">Delete selected messages</button><button class="btn btn-quiet btn-sm" id="clearMessageSelection">Clear selection</button></div>`:'<span class="muted">Select source posts to remove unrelated or invalid messages together.</span>';
  $$('[data-select-message]').forEach(cb=>cb.onchange=()=>{if(cb.checked){if(selected.size>=500){cb.checked=false;toast('Select up to 500 messages per bulk action.','error');return}selected.add(cb.dataset.selectMessage)}else selected.delete(cb.dataset.selectMessage);renderExplorerMessageRows()});
  const all=$('#selectVisibleMessages');if(all)all.onchange=()=>{let skipped=0;for(const m of rows){if(all.checked&&!selected.has(m.id)){if(selected.size<500)selected.add(m.id);else skipped++}else if(!all.checked)selected.delete(m.id)}if(skipped)toast(`Bulk selection is limited to 500 messages; ${skipped} were not selected.`,'error');renderExplorerMessageRows()};
  $('#loadMoreMessages')?.addEventListener('click',loadMoreExplorerMessages);
  $('#clearMessageSelection')?.addEventListener('click',()=>{selected.clear();renderExplorerMessageRows()});
  $('#trashSelectedMessages')?.addEventListener('click',trashSelectedMessages);
  $$('[data-edit-message]').forEach(b=>b.onclick=()=>openSourceMessageEditor(state.explorer.messages.find(m=>m.id===b.dataset.editMessage)));$$('[data-requeue-message]').forEach(b=>b.onclick=async()=>{try{await api(`/api/workflows/${workflowId()}/messages/${b.dataset.requeueMessage}/requeue`,{method:'POST'});toast('Message moved to extraction queue');await renderInbox()}catch(e){toast(e.message,'error')}});
  $$('[data-delete-message]').forEach(b=>b.onclick=()=>trashExplorerMessage(b.dataset.deleteMessage));
  $$('[data-open-message]').forEach(b=>b.onclick=()=>openMessageInspector(b.dataset.openMessage));
}
async function trashSelectedMessages(){
  const ids=[...(state.explorer.selectedMessages||new Set())];if(!ids.length)return;
  if(!confirm(`Move ${ids.length} selected source messages and their linked records to trash? You can undo the grouped action from Change history.`))return;
  try{const d=await api(`/api/workflows/${workflowId()}/messages/bulk-action`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({ids,action:'trash',reason:'Bulk source cleanup from Dataset Explorer'})});state.explorer.selectedMessages.clear();toast(`${d.updated} source messages moved to trash`);await renderInbox();await refreshWorkflow()}catch(e){toast(e.message,'error')}
}
function renderExplorerQuality(){
  const q=state.explorer.quality,issues=q.issue_counts||{};const entries=[['no_schema_match','Possibly unrelated / no schema match','high'],['missing_required','Missing required fields','high'],['validation_errors','Validation errors','high'],['extraction_warnings','Extraction warnings','medium'],['low_completeness','Sparse extraction','medium'],['low_fill_score','Low field-fill score','medium'],['numeric_outlier','Unusual numeric values','info']];
  return `<div class="card"><div class="card-head"><div><h3>Quality checks</h3><p class="muted">These are review signals. They help you find suspicious data quickly; they do not prove that a record is wrong.</p></div><span class="tag amber">${q.flagged_records} flagged records</span></div><div class="quality-check-grid">${entries.map(([code,label,severity])=>`<button class="quality-check-card" data-quick-issue="${code}"><span class="quality-flag ${severity}">${label}</span><strong>${issues[code]||0}</strong><small>Open matching records →</small></button>`).join('')}</div></div>
    <div class="card" style="margin-top:14px"><div class="card-head"><h3>How to interpret the signals</h3></div><div class="grid two-col"><div><b>Possibly unrelated</b><p class="muted">No configured fields were filled. The message may be off-topic, or the prompt/schema may need adjustment.</p><b>Low field-fill score</b><p class="muted">This is calculated from how many fields are populated. It is not a probability that the LLM is correct.</p></div><div><b>Unusual numeric value</b><p class="muted">The value is far from the rest of the dataset (3× IQR). It may be a legitimate outlier.</p><b>Validation error / warning</b><p class="muted">The extraction or deterministic validation layer reported a concrete issue.</p></div></div></div>`;
}
function renderExplorerFields(){
  const fields=state.explorer.quality.field_coverage||[];return `<div class="card"><div class="card-head"><div><h3>Field completeness</h3><p class="muted">See which fields are consistently extracted and which ones are often empty.</p></div><span class="tag violet">${state.explorer.quality.active_records} records</span></div>${fields.length?`<div class="field-coverage-list">${fields.map(f=>`<div class="field-coverage-card"><div class="field-coverage-head"><div><b>${esc(f.label)}</b><small>${esc(f.name)} · ${esc(f.type)}${f.required?' · required':''}</small></div><strong>${f.coverage}%</strong></div><div class="coverage-track wide"><i style="width:${f.coverage}%"></i></div><div class="field-coverage-meta"><span>${f.filled} filled</span><span>${f.missing} missing</span><span>${f.unique_values} unique values</span></div>${f.top_values?.length?`<div class="top-values"><small>Common values</small>${f.top_values.map(v=>`<span>${esc(v.value)} <b>×${v.count}</b></span>`).join('')}</div>`:''}</div>`).join('')}</div>`:empty('No schema fields configured','Add output fields in Workflow Builder first.')}</div>`;
}
function renderExplorerActivity(){
  const groups=new Map();for(const a of state.explorer.quality.activity||[]){if(!groups.has(a.batch_id))groups.set(a.batch_id,a)}const rows=[...groups.values()];return `<div class="card"><div class="card-head"><div><h3>Change history & recovery</h3><p class="muted">Record edits, source edits, rejections and soft deletions are logged. Undo restores the previous state.</p></div><span class="tag">${rows.length} recent actions</span></div>${rows.length?`<div class="table-wrap"><table class="data-table"><thead><tr><th>Action</th><th>Target</th><th>Reason</th><th>Time</th><th>Recovery</th></tr></thead><tbody>${rows.map(a=>`<tr><td><span class="tag ${a.action==='trash'?'red':a.action==='reject'?'amber':'violet'}">${esc(a.action)}</span></td><td>${esc(a.entity_type)}</td><td>${esc(a.reason||'—')}</td><td>${esc(a.created_at?.slice(0,16)||'')}</td><td>${a.undone_at?'<span class="tag green">Undone</span>':`<button class="btn btn-secondary btn-sm" data-undo-token="${a.batch_id}">Undo</button>`}</td></tr>`).join('')}</tbody></table></div>`:empty('No changes recorded yet','Your edits and removals will appear here.')}</div>`;
}
function openRecordInspector(recordId){
  const r=state.explorer.records.find(x=>x.id===recordId);if(!r)return;const fields=state.config.fields||[];
  showModal(`<div class="modal-head"><div><div class="eyebrow">DATASET INSPECTOR</div><h2>${esc(recordHeadline(r))}</h2><p class="muted">${esc(r.source)} · ${esc(r.posted_at||'No date')} · ${esc(r.status)}</p></div><button id="closeInspector">×</button></div>
    <div class="inspector-summary"><div><small>Field coverage</small><b>${r.quality?.completeness??0}%</b></div><div><small>Quality flags</small><b>${r.quality?.flag_count??0}</b></div><div><small>Extraction engine</small><b>${esc(r.engine||'Unknown')}</b></div></div>
    <div style="margin:14px 0">${qualityFlagsHtml(r.quality)}</div>
    <div class="card inspector-inner"><div class="card-head"><h3>Extracted values & provenance</h3><span class="tag">${fields.length} configured fields</span></div><div class="inspector-field-grid">${fields.map(f=>`<div class="record-field"><small>${esc(f.label||f.name)}</small><b>${formatExplorerValue(r.data?.[f.name])}</b><em>${esc(r.provenance?.[f.name]||'Not supplied by extraction')}</em></div>`).join('')}</div></div>
    <details open class="inspector-details"><summary>Original source message</summary><pre class="source-full-text">${esc(r.raw_text)}</pre></details>
    ${(r.errors||[]).length?`<div class="warning-box" style="margin-top:10px"><b>Validation errors</b><br>${r.errors.map(esc).join('<br>')}</div>`:''}
    ${(r.warnings||[]).length?`<div class="hint-box" style="margin-top:10px"><b>Extraction warnings</b><br>${r.warnings.map(esc).join('<br>')}</div>`:''}
    <div class="modal-actions inspector-actions"><button class="btn btn-secondary" id="inspectorEditFields">Edit extracted fields</button><button class="btn btn-secondary" id="inspectorEditSource">Edit original message</button>${r.status!=='approved'?'<button class="btn btn-success" id="inspectorApprove">Approve</button>':''}<button class="btn btn-quiet" id="inspectorUnrelated">Mark unrelated</button><button class="btn btn-danger" id="inspectorTrash">Delete record</button></div>`);
  $('#modal').style.width='min(980px,100%)';$('#closeInspector').onclick=closeModal;
  $('#inspectorEditFields').onclick=()=>{closeModal();openRecordEditor(r)};
  $('#inspectorEditSource').onclick=()=>{closeModal();openSourceMessageEditor({id:r.message_id,raw_text:r.raw_text,posted_at:r.posted_at})};
  $('#inspectorApprove')?.addEventListener('click',async()=>{try{await api(`/api/records/${r.id}/approve`,{method:'POST'});closeModal();toast('Record approved');await renderInbox();await refreshWorkflow()}catch(e){toast(e.message,'error')}});
  $('#inspectorUnrelated').onclick=async()=>{try{const d=await api(`/api/records/${r.id}/reject`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({reason:'Marked as unrelated during dataset review'})});state.explorer.quality.latest_undo={batch_id:d.undo_token};closeModal();toast('Record marked unrelated. You can undo this in Change history.');await renderInbox()}catch(e){toast(e.message,'error')}};
  $('#inspectorTrash').onclick=()=>{closeModal();trashExplorerRecord(r.id)};
}
function openMessageInspector(messageId){const m=state.explorer.messages.find(x=>x.id===messageId);if(!m)return;showModal(`<div class="modal-head"><div><div class="eyebrow">SOURCE MESSAGE</div><h2>${esc(m.source)}</h2><p class="muted">${esc(m.posted_at||'No date')} · ${esc(m.status)} · Group: ${esc(m.source_group_label||'Unassigned')}</p></div><button id="closeMessageInspector">×</button></div><div class="hint-box">${esc(m.source_ref||'No source reference')}</div><pre class="source-full-text" style="margin-top:12px">${esc(m.raw_text)}</pre>${m.error?`<div class="warning-box" style="margin-top:10px">${esc(m.error)}</div>`:''}<div class="modal-actions"><button class="btn btn-secondary" id="messageInspectorEdit">Edit source message</button><button class="btn btn-danger" id="messageInspectorDelete">Delete message</button></div>`);$('#modal').style.width='min(900px,100%)';$('#closeMessageInspector').onclick=closeModal;$('#messageInspectorEdit').onclick=()=>{closeModal();openSourceMessageEditor(m)};$('#messageInspectorDelete').onclick=()=>{closeModal();trashExplorerMessage(m.id)}}
function openSourceMessageEditor(message){if(!message)return;showModal(`<div class="modal-head"><div><div class="eyebrow">SOURCE CORRECTION</div><h2>Edit original message</h2><p class="muted">The updated message will return to the extraction queue. Its previous structured output is marked stale until you process it again.</p></div><button id="closeSourceEdit">×</button></div><div class="field"><label>Original message text</label><textarea id="sourceEditText" class="input source-edit-area">${esc(message.raw_text||'')}</textarea></div><div class="field" style="margin-top:12px"><label>Posting date (optional)</label><input id="sourceEditDate" class="input" value="${esc(message.posted_at||'')}" placeholder="Keep existing date if blank"></div><div class="modal-actions"><button class="btn btn-quiet" id="cancelSourceEdit">Cancel</button><button class="btn btn-primary" id="saveSourceEdit">Save & queue re-extraction</button></div>`);$('#modal').style.width='min(900px,100%)';$('#closeSourceEdit').onclick=closeModal;$('#cancelSourceEdit').onclick=closeModal;$('#saveSourceEdit').onclick=async()=>{const raw=$('#sourceEditText').value.trim();if(!raw){toast('Message text cannot be empty','error');return}try{const d=await api(`/api/messages/${message.id}`,{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({raw_text:raw,posted_at:$('#sourceEditDate').value.trim()||null})});closeModal();toast(d.message||'Source updated');await renderInbox();await refreshWorkflow()}catch(e){toast(e.message,'error')}}}
async function trashExplorerRecord(id){const r=state.explorer.records.find(x=>x.id===id);if(!r)return;if(!confirm('Move this extracted record to trash? You can restore it from Change history.'))return;try{const d=await api(`/api/records/${id}/trash`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({reason:'Deleted from dataset explorer'})});toast('Record moved to trash');await renderInbox();await refreshWorkflow()}catch(e){toast(e.message,'error')}}
async function trashExplorerMessage(id){const m=state.explorer.messages.find(x=>x.id===id);if(!m)return;if(!confirm('Move this source message and its linked extracted record to trash? You can undo this from Change history.'))return;try{await api(`/api/messages/${id}/trash`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({reason:'Deleted from source-message explorer'})});toast('Message and linked record moved to trash');await renderInbox();await refreshWorkflow()}catch(e){toast(e.message,'error')}}
async function runBulkRecordAction(action){const ids=[...state.explorer.selected];if(!ids.length)return;const label={approve:'approve',reject:'mark unrelated',trash:'move to trash'}[action];if(!confirm(`${label[0].toUpperCase()+label.slice(1)} ${ids.length} selected records?`))return;try{const d=await api(`/api/workflows/${workflowId()}/records/bulk-action`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({ids,action,reason:`Bulk ${label} from Dataset Explorer`})});state.explorer.selected.clear();toast(`${d.updated} records updated`);await renderInbox();await refreshWorkflow()}catch(e){toast(e.message,'error')}}
async function undoQualityAction(token){if(!token)return;try{const d=await api(`/api/workflows/${workflowId()}/quality/undo`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({undo_token:token})});toast(`Restored ${d.restored} item(s)`);await renderInbox();await refreshWorkflow()}catch(e){toast(e.message,'error')}}

async function openClearInbox(){
  try{
    const summary=await api(`/api/workflows/${workflowId()}/messages/summary`);
    if(summary.busy){toast(`${summary.busy_reason} Wait until it finishes before clearing messages.`,'error');return;}
    showModal(`<div class="modal-head"><div><div class="eyebrow">MESSAGE INBOX</div><h2>Clear inbox</h2></div><button id="closeClearInbox" aria-label="Close">×</button></div>
      <p class="muted">Choose what to remove from <b>${esc(selectedWorkflowName())}</b>. This only affects the selected workflow.</p>
      <div class="field"><label for="clearInboxScope">What should be cleared?</label><select id="clearInboxScope" class="input"><option value="pending">All unprocessed messages, including held by policy (${summary.clearable??summary.pending})</option><option value="all">All inbox messages (${summary.messages}) and their extracted results</option></select></div>
      <div id="clearInboxPreview" class="hint-box" style="margin-top:12px"></div>
      <div id="clearInboxAllConfirm" class="warning-box" style="display:none;margin-top:10px"><label class="toggle-row"><input type="checkbox" id="confirmClearAll"> I understand that extracted records and correction history for this workflow will also be deleted.</label></div>
      <div class="modal-actions"><button class="btn btn-quiet" id="cancelClearInbox">Cancel</button><button class="btn btn-danger" id="confirmClearInbox">Clear selected messages</button></div>`);
    const updatePreview=()=>{
      const all=$('#clearInboxScope').value==='all';
      $('#clearInboxPreview').innerHTML=all
        ? `<b>Full workflow inbox reset</b><br>Will remove ${summary.messages} messages, ${summary.records} extracted records and ${summary.corrections} correction entries. Workflow prompt, schema, channel URLs, source archives, exports and browser sessions will be kept. Deleted message fingerprints are suppressed from future collection imports.`
        : `<b>Clear unprocessed messages</b><br>Will remove ${summary.clearable??summary.pending} unprocessed messages, including ${summary.filtered||0} held by collection policy, ${summary.pending} waiting/failed and ${summary.interrupted||0} interrupted messages, plus linked partial results. Successfully processed messages and their extracted records remain. Your separate collector source archives are not deleted, but cleared messages are suppressed from future collection imports.`;
      $('#clearInboxAllConfirm').style.display=all?'block':'none';
      $('#confirmClearInbox').disabled=all&&!$('#confirmClearAll').checked;
      $('#confirmClearInbox').textContent=all?'Clear entire workflow inbox':'Clear unprocessed messages';
    };
    $('#closeClearInbox').onclick=closeModal;$('#cancelClearInbox').onclick=closeModal;
    $('#clearInboxScope').onchange=updatePreview;
    $('#confirmClearAll').onchange=updatePreview;
    updatePreview();
    $('#confirmClearInbox').onclick=async()=>{
      const scope=$('#clearInboxScope').value;
      if(scope==='all'&&!$('#confirmClearAll').checked)return;
      const btn=$('#confirmClearInbox');btn.disabled=true;btn.textContent='Clearing…';
      try{const result=await api(`/api/workflows/${workflowId()}/messages/clear`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({scope})});closeModal();toast(`Removed ${result.messages_deleted} messages, ${result.records_deleted} records and ${result.corrections_deleted} corrections`);await refreshWorkflow();await renderInbox();}
      catch(e){btn.disabled=false;btn.textContent='Try again';toast(e.message,'error')}
    };
  }catch(e){toast(e.message,'error')}
}
function renderMessageRows(rows){if(!rows.length)return empty('No source messages yet','Paste some messages or upload a file to begin.','▤');return rows.map(m=>`<div class="message-card"><div class="message-meta"><span>${esc(m.source)}</span><span>Group · ${esc(m.source_group_label||'Unassigned')}</span><span>${esc(m.posted_at||'Date unavailable')}</span><span class="tag ${m.status==='processed'?'green':m.status==='failed'?'red':'amber'}">${esc(m.status)}</span><span style="margin-left:auto">${esc(m.created_at?.slice(0,16)||'')}</span></div><div class="msg-text">${esc(m.raw_text)}</div>${m.error?`<div class="warning-box" style="margin-top:8px">${esc(m.error)}</div>`:''}</div>`).join('')}
async function startProcessing(){if((state.config?.review_settings||{}).processing_path==='live'){toast('This workflow uses Live AI one by one. Opening Review Studio instead of starting batch extraction.','info');openStandaloneReviewStudio();return;}try{const d=await api(`/api/workflows/${workflowId()}/process`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({include_processed:false,limit:10000})});state.runId=d.run_id;toast(`Extraction started for ${d.total} messages`);if(state.view==='overview'||state.view==='inbox')await renderRunProgress()}catch(e){const box=$('#runProgress');if(box)box.innerHTML=`<div class="warning-box"><b>Extraction was not started.</b><br>${esc(e.message)}<br><button class="btn btn-secondary btn-sm" style="margin-top:9px" data-nav="settings">Open Model & Settings</button></div>`;const settingsButton=box?.querySelector('[data-nav="settings"]');if(settingsButton)settingsButton.onclick=()=>setView('settings');toast(e.message,'error')}}
async function renderRunProgress(){const box=$('#runProgress');if(box)box.innerHTML='<div class="card"><b>Connecting to process monitor…</b></div>';if(state.runPoll)clearInterval(state.runPoll);state.runPoll=setInterval(pollRun,1100);pollRun()}
async function controlBackgroundRun(action){if(!state.runId)return;const labels={pause:'Pause this extraction run?',resume:'Resume extraction?',cancel:'Cancel this extraction run? Messages not yet processed will remain queued.'};if(action==='cancel'&&!confirm(labels.cancel))return;try{const d=await api(`/api/runs/${state.runId}/${action}`,{method:'POST'});toast(d.message||`Run ${action} requested.`, 'success');await pollRun()}catch(e){toast(e.message,'error')}}
async function pollRun(){if(!state.runId)return;try{const d=await api(`/api/runs/${state.runId}`);const pct=d.total?Math.round((d.processed+d.failed)*100/d.total):0;const canPause=d.status==='running',canResume=d.status==='paused',canCancel=['queued','running','paused'].includes(d.status);const controls=`<div class="run-control-row">${canPause?'<button class="btn btn-secondary btn-sm" data-run-action="pause">Ⅱ Pause</button>':''}${canResume?'<button class="btn btn-primary btn-sm" data-run-action="resume">▶ Resume</button>':''}${canCancel?'<button class="btn btn-danger btn-sm" data-run-action="cancel">■ Stop</button>':''}</div>`;const html=`<div class="review-batch-progress-head"><b>Background extraction monitor</b><span class="tag ${['completed','completed_with_errors'].includes(d.status)?'green':d.status==='failed'||d.status==='cancelled'?'red':d.status==='paused'?'amber':'violet'}">${esc(d.status)}</span></div><div class="progress"><span style="width:${pct}%"></span></div><p class="muted" style="margin:9px 0">${d.processed}/${d.total} processed · ${d.failed} failed · ${Math.max(0,(d.total||0)-(d.processed||0)-(d.failed||0))} remaining</p>${controls}<div class="log-box">${(d.logs||[]).slice(-10).map(x=>`<div class="log-line">${esc(x.message)}</div>`).join('')}</div>`;const boxes=[$('#runProgress'),$('#reviewBatchRunLive'),$('#dashboardBatchRunLive')].filter(Boolean);boxes.forEach(box=>{box.innerHTML=html;box.querySelectorAll('[data-run-action]').forEach(btn=>btn.onclick=()=>controlBackgroundRun(btn.dataset.runAction))});const monitor=$('#globalRunMonitor');if(monitor){monitor.hidden=false;monitor.innerHTML=`<div class="global-run-head"><b>⚙ Background process · ${esc(d.kind||'Extraction')}</b><button class="icon-btn" id="hideRunMonitor" title="Hide monitor">×</button></div>${html}`;monitor.querySelector('#hideRunMonitor').onclick=()=>{monitor.hidden=true};monitor.querySelectorAll('[data-run-action]').forEach(btn=>btn.onclick=()=>controlBackgroundRun(btn.dataset.runAction))}if(['completed','completed_with_errors','failed','cancelled'].includes(d.status)){if(state.runPoll)clearInterval(state.runPoll);state.runPoll=null;state.review.lastBatchRun={status:d.status,processed:d.processed||0,failed:d.failed||0,total:d.total||0,logs:d.logs||[]};state.runId=null;await refreshWorkflow();toast(d.status==='cancelled'?`Extraction stopped: ${d.processed} completed; remaining messages kept queued.`:`Extraction finished: ${d.processed} processed, ${d.failed} failed`,d.failed?'error':'success');if(state.view==='review')renderReview();else if(state.view==='overview')renderOverview()}}catch(e){/* keep polling: a transient UI request must not stop a background run */}}

function renderBatchProcessAction(stats={},placement='review'){
  const summary=state.review.lastBatchRun;
  const eligible=Number(stats.queued||0),failed=Number(stats.failed||0),interrupted=Number(stats.interrupted||0),held=Number(stats.held||0);
  const dashboard=placement==='dashboard';
  const buttonId=dashboard?'dashboardProcessAll':'reviewProcessAll';
  const progressId=dashboard?'dashboardBatchRunLive':'reviewBatchRunProgress';
  const label=eligible?`▶ Process all ${compactNumber(eligible)} messages`:'No eligible messages to process';
  const statusLine=eligible?`${compactNumber(eligible-failed-interrupted)} queued · ${compactNumber(failed)} failed · ${compactNumber(interrupted)} interrupted`:'The batch queue is empty.';
  return `<section class="card review-batch-run-card ${dashboard?'dashboard-batch-run-card':''}"><div class="review-batch-run-copy"><span class="section-eyebrow">BATCH EXTRACTION · ONE-CLICK ACTION</span><h3>Process all queued messages</h3><p>One click sends every eligible message through the extraction engine. This is a one-time batch action and does not change your saved Live AI or one-by-one preference. Extracted results still enter human approval when approval is enabled.</p><div class="batch-eligibility-line"><b>${compactNumber(eligible)} eligible</b><span>${statusLine}</span>${held?`<span class="held-count">${compactNumber(held)} held by collection policy</span>`:''}</div></div><div class="review-batch-run-controls"><button class="btn btn-primary" id="${buttonId}" ${eligible?'':'disabled'}>${label}</button>${held?`<button class="btn btn-quiet btn-sm" data-nav="inbox">Inspect / requeue held messages ↗</button>`:''}<span class="muted">Includes queued, failed and interrupted messages · up to 10,000 per run. Held/filtered messages require requeueing first.</span></div><div id="${progressId}" class="review-batch-run-progress" aria-live="polite">${summary?renderBatchRunSummary(summary):''}</div></section>`;
}
function renderBatchRunSummary(summary){
  const pct=summary.total?Math.round((summary.processed+summary.failed)*100/summary.total):100;
  return `<div class="review-batch-progress-head"><b>Last batch run</b><span class="tag ${summary.status==='completed'?'green':summary.status==='failed'?'red':'amber'}">${esc(summary.status)}</span></div><div class="progress"><span style="width:${pct}%"></span></div><p class="muted" style="margin:9px 0">${summary.processed}/${summary.total} processed · ${summary.failed} failed</p>${summary.processed?`<button class="btn btn-secondary btn-sm" data-nav="review">Open Review Studio to approve extracted results one by one →</button>`:''}`;
}
function bindBatchProcessAction(){
  const button=$('#reviewProcessAll');if(button)button.onclick=()=>startExplicitBatchProcessing(button,'#reviewBatchRunProgress');
  const dashboardButton=$('#dashboardProcessAll');if(dashboardButton)dashboardButton.onclick=()=>startExplicitBatchProcessing(dashboardButton,'#dashboardBatchRunLive');
}
async function startExplicitBatchProcessing(button,progressSelector){
  if(state.runId){toast('An extraction run is already active. Wait for it to finish before starting another batch.','warning');return;}
  if(!button)return;
  const progress=$(progressSelector);const idleLabel=button.textContent;button.disabled=true;button.textContent='Starting batch extraction…';
  if(progress)progress.innerHTML='<div class="hint-box">Checking model readiness and starting the batch…</div>';
  try{
    const result=await api(`/api/workflows/${workflowId()}/process`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({include_processed:false,limit:10000,explicit_batch:true})});
    state.runId=result.run_id;state.review.lastBatchRun=null;
    if(progress)progress.innerHTML=`<div class="hint-box"><b>Batch started.</b> ${Number(result.total||0).toLocaleString()} eligible messages queued for extraction. Your saved Live AI preference has not changed.</div><div class="review-batch-run-live" id="reviewBatchRunLive"></div>`;
    toast(`Batch extraction started for ${result.total} queued messages.`, 'success');
    if(!state.runPoll)state.runPoll=setInterval(pollRun,1400);
    pollRun();
  }catch(error){
    if(progress)progress.innerHTML=`<div class="warning-box"><b>Batch was not started.</b><br>${esc(error.message||String(error))}</div>`;
    toast(error.message||'Batch extraction could not be started.','error');
  }finally{
    button.disabled=false;
    button.textContent=idleLabel;
  }
}

async function renderReview(){
  const cfg=state.config||{};const settings=cfg.review_settings||{mode:'guided',processing_path:'processed',auto_advance:true,confirm_bulk:true,page_size:100,sort:'newest'};
  const batchWorkflow=await api(`/api/workflows/${workflowId()}`);const batchStats=batchWorkflow.counts||{};
  const rstate=state.review;rstate.mode=settings.mode||rstate.mode||'guided';rstate.settings=settings;rstate.path=settings.processing_path||rstate.path||'processed';
  if(rstate.path==='live'){await renderLiveReview(settings);return;}
  const data=await api(`/api/workflows/${workflowId()}/review/queue?limit=${settings.page_size||100}&offset=${rstate.offset||0}&q=${encodeURIComponent(rstate.query||'')}&source=${encodeURIComponent(rstate.source||'all')}&issue=${encodeURIComponent(rstate.issue||'all')}&sort=${encodeURIComponent(rstate.sort||settings.sort||'newest')}`);
  rstate.items=data.items||[];rstate.sources=data.sources||[];rstate.summary=data.summary||{};rstate.total=data.total||0;rstate.totalReview=data.total_review||0;rstate.hasMore=!!data.has_more;rstate.pageSize=data.limit||100;rstate.enabled=data.review_enabled!==false;
  if(rstate.awaitingAdvance){
    // Preserve the next-row target after an approval/rejection while the chosen
    // item disappears from the pending queue. Do not collapse the target to 0.
    rstate.selectedId=null;
    rstate.position=Math.max(0,Math.min(Number(rstate.position)||0,Math.max(0,rstate.items.length-1)));
  }else{
    if(!rstate.items.some(x=>x.id===rstate.selectedId))rstate.selectedId=rstate.items[Math.min(rstate.position||0,Math.max(0,rstate.items.length-1))]?.id||rstate.items[0]?.id||null;
    rstate.position=Math.max(0,rstate.items.findIndex(x=>x.id===rstate.selectedId));
  }
  const current=rstate.items.find(x=>x.id===rstate.selectedId)||null;
  const selectedCount=rstate.selected.size;
  const modeLabel=rstate.mode==='guided'?'GUIDED REVIEW':'BATCH REVIEW';
  $('#view-review').innerHTML=`${pageHead('HUMAN-IN-THE-LOOP','Review Studio','Review each source item beside its editable extracted fields. Save corrections, approve or reject, and move through the queue without leaving the browser.',`<button class="btn btn-secondary" data-nav="learning">Corrections library</button>${rstate.undoToken?'<button class="btn btn-quiet" id="reviewUndo">↶ Undo last action</button>':''}`)}
  ${renderReviewPathSwitch('processed')}
  ${renderBatchProcessAction(batchStats,'review')}
  <section class="review-overview-strip">
    <div class="review-kpi"><small>Awaiting review</small><b>${rstate.totalReview}</b><span>Unapproved records</span></div>
    <div class="review-kpi"><small>In this view</small><b>${rstate.total}</b><span>After filters</span></div>
    <div class="review-kpi"><small>Warnings</small><b>${rstate.summary.warnings||0}</b><span>Need attention</span></div>
    <div class="review-kpi"><small>Low confidence</small><b>${rstate.summary.low_confidence||0}</b><span>Below 55%</span></div>
    <div class="review-mode-card"><div><small>Approval requirement</small><b>${rstate.enabled?'Human approval ON':'Automatic approval ON'}</b><span>${rstate.enabled?'New valid results wait for your decision.':'New valid results are approved automatically; validation errors still wait.'}</span></div><label class="review-switch"><input id="reviewApprovalToggle" type="checkbox" ${rstate.enabled?'checked':''}><i></i></label></div>
  </section>
  <section class="review-toolbar card"><div class="review-toolbar-main"><div><span class="section-eyebrow">REVIEW WORKSPACE</span><h3>${modeLabel} <span class="tag ${rstate.mode==='guided'?'violet':'green'}">${rstate.mode==='guided'?'One at a time':'Multi-select'}</span></h3></div><div class="review-toolbar-controls"><div class="segmented-control"><button data-review-mode="guided" class="${rstate.mode==='guided'?'active':''}">Guided</button><button data-review-mode="batch" class="${rstate.mode==='batch'?'active':''}">Batch</button></div><select id="reviewSort" class="input small"><option value="newest" ${rstate.sort==='newest'?'selected':''}>Newest first</option><option value="oldest" ${rstate.sort==='oldest'?'selected':''}>Oldest first</option><option value="confidence_low" ${rstate.sort==='confidence_low'?'selected':''}>Lowest confidence</option><option value="confidence_high" ${rstate.sort==='confidence_high'?'selected':''}>Highest confidence</option><option value="errors_first" ${rstate.sort==='errors_first'?'selected':''}>Errors first</option></select><select id="reviewPageSize" class="input small" aria-label="Rows per page"><option value="50" ${Number(settings.page_size||100)===50?'selected':''}>50 / page</option><option value="100" ${Number(settings.page_size||100)===100?'selected':''}>100 / page</option><option value="250" ${Number(settings.page_size||100)===250?'selected':''}>250 / page</option><option value="500" ${Number(settings.page_size||100)===500?'selected':''}>500 / page</option></select><label class="review-auto-advance"><input id="reviewStudioAutoAdvance" type="checkbox" ${settings.auto_advance!==false?'checked':''}><span>Auto-advance</span></label><label class="review-auto-advance"><input id="reviewConfirmBulk" type="checkbox" ${settings.confirm_bulk!==false?'checked':''}><span>Confirm bulk</span></label></div></div>
    <div class="review-filter-row"><input id="reviewSearch" class="input" placeholder="Search original text, fields, source…" value="${esc(rstate.query)}"><select id="reviewIssue" class="input small"><option value="all" ${rstate.issue==='all'?'selected':''}>All items</option><option value="errors" ${rstate.issue==='errors'?'selected':''}>Has errors</option><option value="warnings" ${rstate.issue==='warnings'?'selected':''}>Has warnings</option><option value="low_confidence" ${rstate.issue==='low_confidence'?'selected':''}>Low confidence</option><option value="missing_required" ${rstate.issue==='missing_required'?'selected':''}>Missing required</option></select><select id="reviewSource" class="input small"><option value="all">All sources</option>${rstate.sources.map(x=>`<option value="${esc(x)}" ${rstate.source===x?'selected':''}>${esc(x)}</option>`).join('')}</select><button class="btn btn-secondary btn-sm" id="reviewSearchApply">Apply filters</button><button class="btn btn-quiet btn-sm" id="reviewFiltersClear">Clear</button></div>
    <div class="review-bulk-row"><div class="review-position">${rstate.total?`Showing ${rstate.offset+1}–${rstate.offset+rstate.items.length} of ${rstate.total} filtered · ${rstate.totalReview} waiting total`:'No records match this view'}</div><div class="review-bulk-actions"><span class="tag">${selectedCount} selected</span><button class="btn btn-success btn-sm" id="reviewApproveSelected" ${selectedCount?'':'disabled'}>✓ Approve selected</button><button class="btn btn-danger btn-sm" id="reviewRejectSelected" ${selectedCount?'':'disabled'}>× Reject selected</button></div></div>
  </section>
  <section class="review-studio-grid">
    <aside class="card review-queue-panel"><div class="review-panel-head"><div><span class="section-eyebrow">NUMBERED QUEUE</span><h3>Records <span class="tag amber">${rstate.total}</span></h3></div><div class="review-page-controls"><button class="btn btn-quiet btn-sm" id="reviewPrevPage" ${rstate.offset<=0?'disabled':''}>‹</button><button class="btn btn-quiet btn-sm" id="reviewNextPage" ${!rstate.hasMore?'disabled':''}>›</button></div></div><div class="review-queue-list" id="reviewQueueList">${renderReviewQueueItems(rstate.items,rstate.selectedId,rstate.offset,rstate.selected,rstate.mode)}</div><div class="review-queue-foot"><small>Keyboard shortcuts: ↑/↓ navigate · A approve · R reject · E edit · S save.</small></div></aside>
    <div class="review-detail-column">${current?renderReviewDetail(current,rstate.offset+rstate.position+1,rstate.total):rstate.awaitingAdvance?`<section class="card review-detail-card review-awaiting-advance"><span class="section-eyebrow">DECISION SAVED</span><h2>Ready for the next record?</h2><p>Your last decision has been saved. Guided auto-advance is disabled, so you control when the next item opens.</p><button class="btn btn-primary" id="reviewContinueNext">Continue to next record →</button></section>`:empty('Review queue is clear','No records are waiting for approval. Run extraction or change the filters to inspect other records.','✓')}
    </div>
  </section>`;
  // List selection and batch checkboxes.
  $$('.review-queue-item').forEach(el=>el.onclick=(ev)=>{if(ev.target.closest('.review-select-check'))return;rstate.selectedId=el.dataset.id;rstate.position=Number(el.dataset.index);rstate.awaitingAdvance=false;renderReview()});
  $$('.review-select-check').forEach(ch=>ch.onchange=()=>{if(ch.checked)rstate.selected.add(ch.value);else rstate.selected.delete(ch.value);renderReview()});
  $('#reviewContinueNext')?.addEventListener('click',()=>moveReviewSelection(1));
  $$('.review-queue-item').forEach(el=>el.onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();rstate.selectedId=el.dataset.id;rstate.position=Number(el.dataset.index);rstate.awaitingAdvance=false;renderReview();}});
  $('#reviewSaveCurrent')?.addEventListener('click',()=>saveReviewRecord(current.id));$('#reviewSaveCurrentBottom')?.addEventListener('click',()=>saveReviewRecord(current.id));
  $('#reviewPrevRecord')?.addEventListener('click',()=>moveReviewSelection(-1));
  $('#reviewSkipRecord')?.addEventListener('click',()=>moveReviewSelection(1));
  $('#reviewApproveCurrent')?.addEventListener('click',()=>current&&executeReviewAction([current.id],'approve'));
  $('#reviewRejectCurrent')?.addEventListener('click',()=>current&&executeReviewAction([current.id],'reject'));
  $('#reviewApprovalToggle').onchange=async()=>{const enabled=$('#reviewApprovalToggle').checked;if(!enabled&&!confirm('Turn off mandatory human approval for NEW extraction results? Existing pending records will remain in Review Studio. Validation errors will still require review.')){renderReview();return;}await saveReviewSettings({enabled});};
  $$('[data-review-mode]').forEach(b=>b.onclick=()=>saveReviewSettings({enabled:rstate.enabled,mode:b.dataset.reviewMode}));
  $('#reviewSort').onchange=()=>{rstate.sort=$('#reviewSort').value;rstate.offset=0;rstate.selected.clear();saveReviewSettings({enabled:rstate.enabled,mode:rstate.mode,sort:rstate.sort})};
  $('#reviewPageSize').onchange=()=>{rstate.offset=0;rstate.selected.clear();saveReviewSettings({enabled:rstate.enabled,mode:rstate.mode,page_size:Number($('#reviewPageSize').value)})};
  $('#reviewStudioAutoAdvance').onchange=()=>saveReviewSettings({enabled:rstate.enabled,mode:rstate.mode,auto_advance:$('#reviewStudioAutoAdvance').checked});
  $('#reviewConfirmBulk').onchange=()=>saveReviewSettings({enabled:rstate.enabled,mode:rstate.mode,confirm_bulk:$('#reviewConfirmBulk').checked});
  $('#reviewSearchApply').onclick=()=>{rstate.query=$('#reviewSearch').value.trim();rstate.issue=$('#reviewIssue').value;rstate.source=$('#reviewSource').value;rstate.offset=0;rstate.selected.clear();renderReview()};
  $('#reviewSearch').onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();$('#reviewSearchApply').click()}};
  $('#reviewIssue').onchange=()=>{rstate.issue=$('#reviewIssue').value;rstate.offset=0;rstate.selected.clear();renderReview()};
  $('#reviewSource').onchange=()=>{rstate.source=$('#reviewSource').value;rstate.offset=0;rstate.selected.clear();renderReview()};
  $('#reviewFiltersClear').onclick=()=>{rstate.query='';rstate.issue='all';rstate.source='all';rstate.offset=0;rstate.selected.clear();renderReview()};
  $('#reviewPrevPage').onclick=()=>{rstate.offset=Math.max(0,rstate.offset-rstate.pageSize);rstate.selected.clear();renderReview()};
  $('#reviewNextPage').onclick=()=>{rstate.offset+=rstate.pageSize;rstate.selected.clear();rstate.selectedId=null;renderReview()};
  $('#reviewApproveSelected').onclick=()=>executeReviewAction([...rstate.selected],'approve');
  $('#reviewRejectSelected').onclick=()=>executeReviewAction([...rstate.selected],'reject');
  bindBatchProcessAction();
  $$('[data-review-path]').forEach(b=>b.onclick=()=>switchReviewPath(b.dataset.reviewPath));
  if($('#reviewUndo'))$('#reviewUndo').onclick=undoReviewLast;
  bindReviewKeyboard();
}
function renderReviewPathSwitch(active){
  return `<div class="review-path-switch card"><div><span class="section-eyebrow">HOW SHOULD SHADI PROCESS?</span><b>Choose your review pipeline</b><small>Switch between reviewing completed AI output and sending each raw message to the model only when you reach it.</small></div><div class="review-path-options"><button data-review-path="processed" class="${active==='processed'?'active':''}"><span>✧</span><b>Review extracted results</b><small>AI has already processed these messages</small></button><button data-review-path="live" class="${active==='live'?'active':''}"><span>◉</span><b>Live AI · one by one</b><small>Send each selected message to AI on demand</small></button></div></div>`;
}
async function switchReviewPath(path){
  if(!['processed','live'].includes(path))return;
  const r=state.review;
  if(r.liveRecord&&path!=='live'&&!confirm('An extracted live-review record is still awaiting your decision. It will remain safely in the normal Review Queue. Switch paths?'))return;
  r.path=path;r.offset=0;r.position=0;r.selectedId=null;r.awaitingAdvance=false;r.selected.clear();
  r.liveRecord=null;r.liveMessage=null;r.liveMessageId=null;
  await saveReviewSettings({enabled:r.enabled,mode:r.mode,processing_path:path});
}
function renderLiveQueueItems(items,selectedId,offset){
  if(!items.length)return empty('No raw messages are waiting','The live queue is empty. Import or collect more messages, or switch to Review extracted results to inspect records already processed by AI.','◉');
  return items.map((m,i)=>{const n=offset+i+1;const issue=m.status==='failed'?'error':m.status==='interrupted'?'warning':'clean';return `<div role="button" tabindex="0" class="review-queue-item ${m.id===selectedId?'active':''}" data-live-id="${m.id}" data-index="${i}"><span class="review-row-number">${n}</span><span class="review-queue-copy"><b dir="auto">${esc((m.raw_text||'').replace(/\s+/g,' ').slice(0,78)||'Empty source message')}</b><small dir="auto">${esc(m.source||'Unknown source')} · ${esc(m.posted_at||'No date')}</small><span class="review-queue-tags"><i class="${issue}"></i>${esc(m.status)}${m.error?` · ${esc(m.error.slice(0,90))}`:''}</span></span></div>`}).join('');
}
function renderLiveProgress(progress){
  const host=$('#liveExtractionProgress');if(!host)return;
  if(!progress||!['processing','completed','failed'].includes(progress.status)){host.innerHTML='';return;}

  const identity=String(progress.message_id||state.review?.selectedId||'current');
  let root=host.querySelector('.live-extraction-progress');
  if(!root||root.dataset.messageId!==identity){
    host.innerHTML=`<div class="live-extraction-progress live-progress-compact" role="status" aria-live="polite">
      <div class="live-progress-top">
        <div class="live-progress-heading"><span class="live-progress-orbit" aria-hidden="true"></span><div><b data-live-heading>Preparing extraction</b><small data-live-message>Starting…</small></div></div>
        <span data-live-percent>0%</span>
      </div>
      <div class="live-progress-track" role="progressbar" aria-label="Extraction progress" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0"><i data-live-bar></i></div>
      <details class="live-progress-details">
        <summary>Technical details <span data-live-event-count>0 checks</span></summary>
        <section class="live-trace-input"><div class="live-trace-section-head"><b>Text sent to model</b><span data-live-input-count>0 characters</span></div><pre data-live-input>No model input preview is available.</pre></section>
        <section class="live-trace-output"><div class="live-trace-section-head"><b>Visible model response</b><span data-live-output-count>Waiting</span></div><pre data-live-output>Waiting for visible response text.</pre></section>
        <section class="live-trace-conditions"><div class="live-trace-event-list" data-live-events></div></section>
      </details>
    </div>`;
    root=host.querySelector('.live-extraction-progress');
    root.dataset.messageId=identity;
  }

  const phaseNames={
    checking_model:'Checking model',preparing:'Preparing input',waiting_for_model:'Waiting for model',
    preprocessing:'Preparing model input',building_prompt:'Building request',streaming:'Generating response',
    rules:'Applying extraction rules',validating:'Validating result',saving:'Saving result',
    completed:'Ready for review',failed:'Extraction failed',recovery:'Recovering interrupted run'
  };
  const heading=progress.status==='completed'?'Ready for review':progress.status==='failed'?'Needs attention':(phaseNames[progress.phase]||'Working');
  const percent=Math.max(0,Math.min(100,Number(progress.percent)||0));
  root.querySelector('[data-live-heading]').textContent=heading;
  root.querySelector('[data-live-message]').textContent=String(progress.message||'Working…');
  root.querySelector('[data-live-percent]').textContent=`${Math.round(percent)}%`;
  const track=root.querySelector('.live-progress-track');
  track.setAttribute('aria-valuenow',String(Math.round(percent)));
  track.setAttribute('aria-valuetext',`${Math.round(percent)} percent · ${heading}`);
  root.querySelector('[data-live-bar]').style.width=`${percent}%`;
  root.classList.toggle('is-failed',progress.status==='failed');
  root.classList.toggle('is-complete',progress.status==='completed');

  const inputPreview=String(progress.input_preview||'');
  const outputPreview=String(progress.output_preview||'');
  root.querySelector('[data-live-input]').textContent=inputPreview||'No model input preview is available.';
  root.querySelector('[data-live-input-count]').textContent=inputPreview?`${inputPreview.length.toLocaleString()} characters`:'Not captured';
  root.querySelector('[data-live-output]').textContent=outputPreview||'No visible model response has arrived yet.';
  root.querySelector('[data-live-output-count]').textContent=outputPreview?`${outputPreview.length.toLocaleString()} characters`:'Waiting';

  // Keep the diagnostic event list incremental so opening Technical details
  // does not reset its scroll position during progress polling.
  const events=(Array.isArray(progress.events)?progress.events:[]).slice(-80);
  const list=root.querySelector('[data-live-events]');
  const previousKeys=(()=>{try{return JSON.parse(list.dataset.eventKeys||'[]')}catch{return []}})();
  const keyOf=item=>String(item.updated_at||'')+'|'+String(item.title||'')+'|'+String(item.message||'')+'|'+String(item.status||'');
  const keys=events.map(keyOf);
  const prefix=previousKeys.length<=keys.length&&previousKeys.every((key,index)=>keys[index]===key);
  const nearBottom=list.scrollHeight-list.scrollTop-list.clientHeight<48;
  if(!prefix)list.replaceChildren();
  const from=prefix?previousKeys.length:0;
  const iconFor=status=>status==='passed'||status==='done'?'✓':status==='skipped'?'–':status==='warning'?'!':status==='active'?'◌':'·';
  for(let index=from;index<events.length;index++){
    const item=events[index],entry=document.createElement('div');
    const status=['passed','done','skipped','warning','active'].includes(item.status)?item.status:'';
    entry.className='live-trace-event '+status;
    const icon=document.createElement('span');icon.textContent=iconFor(item.status);
    const body=document.createElement('div'),title=document.createElement('b'),message=document.createElement('small');
    title.textContent=item.title||'Condition';message.textContent=item.message||'';
    body.append(title,message);entry.append(icon,body);list.append(entry);
  }
  list.dataset.eventKeys=JSON.stringify(keys);
  root.querySelector('[data-live-event-count]').textContent=`${events.length} checks`;
  if(nearBottom&&from<events.length)list.scrollTop=list.scrollHeight;
}
function stopLiveProgressPolling(){const r=state.review;if(r.liveProgressTimer){clearInterval(r.liveProgressTimer);r.liveProgressTimer=null;}r.liveProgressMessageId=null;}
function renderLiveMessageDetail(m,position,total,progress=null){
  const processing=m.status==='processing'||progress?.status==='processing';
  const failed=m.status==='failed'||m.status==='interrupted'||progress?.status==='failed';
  const health=state.modelHealth||{};const ready=health.ok===true||['online','remote_online'].includes(health.status);
  const heading=processing?'Live extraction in progress':failed?'Extraction needs attention':'Ready for AI extraction';
  const action=processing?'Processing…':failed?'Retry with AI':'Extract this message';
  return `<section class="card review-detail-card live-message-card"><div class="review-detail-head"><div><span class="section-eyebrow">LIVE SOURCE ${position} / ${total}</span><h2>${heading}</h2><div class="review-meta"><span>${esc(m.source||'Unknown source')}</span><span>Group · ${esc(m.source_group_label||'Unassigned')}</span><span>${esc(m.posted_at||'Date unavailable')}</span><span>${esc(m.status||'queued')}</span></div></div><span class="tag ${failed?'red':processing?'amber':'violet'}">${failed?'ATTENTION REQUIRED':processing?'AI WORKING':'READY'}</span></div><div class="review-source-panel"><div class="review-section-title"><b>Original source message</b><span>Source text remains unchanged</span></div><div class="review-original-text" dir="auto">${esc(m.raw_text||'')}</div><div class="review-source-meta"><span>Source reference</span><b>${esc(m.source_ref||'Not provided')}</b></div></div>${m.error&&!processing?`<div class="review-alert error">Previous attempt: ${esc(m.error)}</div>`:''}<div id="liveExtractionProgress"></div><div class="live-ai-action"><div><b>${processing?'Working on the selected message':failed?'Review the error and retry':'Send this message to your configured model'}</b><small>${processing?'The message is claimed and will remain visible until the result is saved. Do not switch review paths while this request is running.':'Only this message is sent to the LLM. Its result enters Needs Review; nothing is automatically approved.'}</small></div><button class="btn btn-primary" id="liveExtractCurrent" ${processing||!ready?'disabled':''}>✦ ${action}</button></div></section>`;
}

async function renderLiveReview(settings){
  const r=state.review;r.enabled=state.config?.review_mode!==false;const pageSize=Math.max(10,Math.min(500,Number(settings.page_size)||50));
  const batchWorkflow=await api(`/api/workflows/${workflowId()}`);const batchStats=batchWorkflow.counts||{};
  const data=await api(`/api/workflows/${workflowId()}/review/live/queue?limit=${pageSize}&offset=${r.offset||0}&q=${encodeURIComponent(r.query||'')}&source=${encodeURIComponent(r.source||'all')}`);
  r.items=data.items||[];r.total=data.total||0;r.hasMore=!!data.has_more;r.pageSize=data.limit||pageSize;r.sources=data.sources||[];r.liveExtractedWaiting=data.extracted_waiting||0;
  const activeRecord=!!(r.liveRecord&&r.liveMessage&&r.liveRecord.message_id===r.liveMessage.id);
  if(!activeRecord&&!r.awaitingAdvance){
    if(!r.items.some(x=>x.id===r.selectedId))r.selectedId=r.items[Math.min(r.position||0,Math.max(0,r.items.length-1))]?.id||r.items[0]?.id||null;
    r.position=Math.max(0,r.items.findIndex(x=>x.id===r.selectedId));
  }
  const current=activeRecord?r.liveMessage:(r.awaitingAdvance?null:r.items.find(x=>x.id===r.selectedId)||null);
  const position=activeRecord?r.livePosition:(r.offset+r.position+1);
  let detail='';
  if(activeRecord)detail=renderReviewDetail(r.liveRecord,position,r.total+r.liveExtractedWaiting)+'<div class="card live-trace-retained"><div id="liveExtractionProgress"></div></div>';
  else if(r.awaitingAdvance)detail=`<section class="card review-detail-card review-awaiting-advance"><span class="section-eyebrow">DECISION SAVED</span><h2>Ready for the next message?</h2><p>Your last AI result was approved or rejected. Manual advance is enabled, so Shadi will wait for your instruction.</p><button class="btn btn-primary" id="reviewContinueNext">Continue to next raw message →</button></section>`;
  else if(current){
    r.liveProgress = r.liveProgress?.message_id===current.id ? r.liveProgress : null;
    detail=renderLiveMessageDetail(current,position,r.total,r.liveProgress)
  }
  else detail=empty('Live queue is clear','There are no unprocessed messages available for live AI review.','✓');
  $('#view-review').innerHTML=`${pageHead('HUMAN-IN-THE-LOOP','Review Studio · Live AI','Choose a raw source item, extract it with your configured model, then edit, approve or reject the result here in the browser.',`<button class="btn btn-secondary" data-nav="builder">Extraction schema</button><button class="btn btn-quiet" data-nav="settings">Model settings</button>`)}
  ${renderReviewPathSwitch('live')}
  ${renderBatchProcessAction(batchStats,'review')}
  <section class="review-overview-strip"><div class="review-kpi"><small>Raw messages waiting</small><b>${r.total}</b><span>Not yet sent to AI</span></div><div class="review-kpi"><small>Already extracted</small><b>${r.liveExtractedWaiting}</b><span>Waiting in standard review</span></div><div class="review-kpi"><small>Current source</small><b>${current?esc(current.source||'Unknown'): '—'}</b><span>Selected message</span></div><div class="review-kpi"><small>Model status</small><b class="live-model-state ${state.modelHealth?.status==='online'?'online':'offline'}">${esc(state.modelHealth?.status||'Not checked')}</b><span>${esc(state.modelHealth?.model||'Configure a model')}</span></div><div class="review-mode-card"><div><small>After a decision</small><b>${settings.auto_advance===false?'Manual advance':'Auto-advance'}</b><span>${settings.auto_advance===false?'Wait for your next command':'Select next raw message automatically'}</span></div><label class="review-switch"><input id="reviewStudioAutoAdvance" type="checkbox" ${settings.auto_advance!==false?'checked':''}><i></i></label></div></section>
  <section class="review-toolbar card"><div class="review-toolbar-main"><div><span class="section-eyebrow">SEQUENTIAL LLM PROCESSING</span><h3>Live AI queue <span class="tag violet">One message per call</span></h3></div><div class="review-toolbar-controls"><select id="reviewPageSize" class="input small"><option value="50" ${pageSize===50?'selected':''}>50 / page</option><option value="100" ${pageSize===100?'selected':''}>100 / page</option><option value="250" ${pageSize===250?'selected':''}>250 / page</option><option value="500" ${pageSize===500?'selected':''}>500 / page</option></select><label class="review-auto-advance"><input id="reviewConfirmBulk" type="checkbox" ${settings.confirm_bulk!==false?'checked':''}><span>Confirm decisions</span></label></div></div><div class="review-filter-row"><input id="reviewSearch" class="input" value="${esc(r.query||'')}" placeholder="Search raw message, source or reference"><select id="reviewSource" class="input"><option value="all">All sources</option>${r.sources.map(x=>`<option value="${esc(x)}" ${r.source===x?'selected':''}>${esc(x)}</option>`).join('')}</select><button id="reviewSearchApply" class="btn btn-secondary">Apply</button><button id="reviewFiltersClear" class="btn btn-quiet">Clear filters</button></div></section>
  <section class="review-studio-grid"><aside class="card review-queue-panel"><div class="review-panel-head"><div><span class="section-eyebrow">RAW MESSAGE QUEUE</span><h3>Messages <span class="tag amber">${r.total}</span></h3></div><div class="review-page-controls"><button class="btn btn-quiet btn-sm" id="reviewPrevPage" ${r.offset<=0?'disabled':''}>‹</button><button class="btn btn-quiet btn-sm" id="reviewNextPage" ${!r.hasMore?'disabled':''}>›</button></div></div><div class="review-queue-list">${renderLiveQueueItems(r.items,r.selectedId,r.offset)}</div><div class="review-queue-foot"><small>Processing messages stay visible here while Agent Shadi works. Results are saved for human review.</small></div></aside><div class="review-detail-column">${detail}</div></section>`;

  $('#openFullReviewStudio')?.addEventListener('click',openStandaloneReviewStudio);
  if(activeRecord&&r.liveProgress)renderLiveProgress(r.liveProgress);  $$('[data-review-path]').forEach(b=>b.onclick=()=>switchReviewPath(b.dataset.reviewPath));
  $$('.review-queue-item[data-live-id]').forEach(el=>{el.onclick=()=>{if(r.liveRecord){toast('Approve or reject the current extracted result first. It will remain available in Review extracted results.','info');return;}r.selectedId=el.dataset.liveId;r.position=Number(el.dataset.index);r.awaitingAdvance=false;renderReview()};el.onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();el.click()}}});
  $('#liveExtractCurrent')?.addEventListener('click',()=>current&&runLiveExtraction(current.id));
  if(activeRecord){$('#reviewSaveCurrent')?.addEventListener('click',()=>saveReviewRecord(r.liveRecord.id));$('#reviewSaveCurrentBottom')?.addEventListener('click',()=>saveReviewRecord(r.liveRecord.id));$('#reviewApproveCurrent')?.addEventListener('click',()=>executeReviewAction([r.liveRecord.id],'approve'));$('#reviewRejectCurrent')?.addEventListener('click',()=>executeReviewAction([r.liveRecord.id],'reject'));$('#reviewPrevRecord')?.addEventListener('click',()=>toast('The previous message remains available in the processed review queue.','info'));$('#reviewSkipRecord')?.addEventListener('click',()=>toast('Approve or reject this extraction before continuing.','info'));}
  $('#reviewContinueNext')?.addEventListener('click',()=>moveReviewSelection(1));
  $('#reviewStudioAutoAdvance').onchange=()=>saveReviewSettings({enabled:r.enabled,mode:r.mode,processing_path:'live',auto_advance:$('#reviewStudioAutoAdvance').checked});
  $('#reviewConfirmBulk').onchange=()=>saveReviewSettings({enabled:r.enabled,mode:r.mode,processing_path:'live',confirm_bulk:$('#reviewConfirmBulk').checked});
  $('#reviewPageSize').onchange=()=>saveReviewSettings({enabled:r.enabled,mode:r.mode,processing_path:'live',page_size:Number($('#reviewPageSize').value)});
  $('#reviewSearchApply').onclick=()=>{r.query=$('#reviewSearch').value.trim();r.source=$('#reviewSource').value;r.offset=0;r.selectedId=null;r.selected.clear();renderReview()};
  $('#reviewSearch').onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();$('#reviewSearchApply').click()}};
  $('#reviewSource').onchange=()=>{r.source=$('#reviewSource').value;r.offset=0;r.selectedId=null;renderReview()};
  $('#reviewFiltersClear').onclick=()=>{r.query='';r.source='all';r.offset=0;r.selectedId=null;renderReview()};
  $('#reviewPrevPage').onclick=()=>{r.offset=Math.max(0,r.offset-r.pageSize);r.selectedId=null;renderReview()};
  $('#reviewNextPage').onclick=()=>{r.offset+=r.pageSize;r.selectedId=null;renderReview()};
  bindBatchProcessAction();
  bindReviewKeyboard();
  if(!activeRecord&&!r.awaitingAdvance&&current&&['queued','failed','interrupted'].includes(current.status)&&r.autoExtractedId!==current.id&&!r.autoExtractingId){
    r.autoExtractedId=current.id;
    queueMicrotask(()=>runLiveExtraction(current.id));
  }
}
async function runLiveExtraction(messageId){
  const r=state.review;const message=r.items.find(x=>x.id===messageId)||r.liveMessage;
  if(!message){toast('Select a raw message first.','error');return;}
  r.autoExtractedId=messageId;r.autoExtractingId=messageId;
  stopLiveProgressPolling();
  r.liveProgress={message_id:messageId,status:'processing',phase:'checking_model',percent:3,message:'Sending one extraction request and waiting for the complete result…'};
  message.status='processing';
  const button=$('#liveExtractCurrent');if(button){button.disabled=true;button.textContent='Processing…';}
  const status=$('#reviewCommandState');if(status)status.textContent='AI RUNNING';
  renderLiveProgress(r.liveProgress);
  try{
    const result=await api(`/api/workflows/${workflowId()}/review/live/${messageId}/extract`,{method:'POST'});
    r.autoExtractingId=null;
    r.liveProgress={message_id:messageId,status:'completed',phase:'completed',percent:100,message:'The complete extraction result has arrived. Review the fields below.'};
    r.liveMessage=message;r.liveMessageId=messageId;r.liveRecord=result.record;r.livePosition=r.offset+Math.max(0,r.items.findIndex(x=>x.id===messageId))+1;r.selectedId=messageId;r.awaitingAdvance=false;
    logReviewCommand(`extract ${r.livePosition}`,`LLM extraction completed. ${Object.keys(result.record.data||{}).length} field(s); record is waiting for your decision.`);
    await refreshWorkflow();await renderReview();
  }catch(e){
    r.autoExtractingId=null;
    r.liveProgress={message_id:messageId,status:'failed',phase:'failed',percent:100,message:e.message};
    renderLiveProgress(r.liveProgress);logReviewCommand(`extract ${messageId}`,e.message,true);toast(e.message,'error');
    if(button){button.disabled=false;button.textContent='Retry with AI';}if(status)status.textContent='ERROR';
    // Refresh the raw queue so an interrupted/retryable message is not left looking active.
    await renderReview().catch(()=>{});
  }
}

function renderReviewQueueItems(items,selectedId,offset,selected,mode){
  if(!items.length)return empty('Nothing to review','Try clearing the filters or run another extraction.','✓');
  return items.map((r,i)=>{const n=offset+i+1,primary=Object.values(r.data||{}).filter(v=>v!==null&&v!=='').slice(0,2).map(v=>v&&typeof v==='object'?JSON.stringify(v):String(v)).join(' · ')||'Unclassified record';const flags=(r.errors||[]).length?'error':(r.warnings||[]).length?'warning':'clean';return `<div role="button" tabindex="0" class="review-queue-item ${r.id===selectedId?'active':''}" data-id="${r.id}" data-index="${i}"><span class="review-row-number">${n}</span>${mode==='batch'?`<input class="review-select-check" type="checkbox" value="${r.id}" ${selected.has(r.id)?'checked':''} aria-label="Select row ${n}">`:''}<span class="review-queue-copy"><b dir="auto">${esc(primary)}</b><small dir="auto">${esc(r.source||'Unknown source')} · ${esc(r.source_group_label||'Unassigned')} · ${esc(r.posted_at||'No date')}</small><span class="review-queue-tags"><i class="${flags}"></i>${Math.round((r.confidence||0)*100)}% confidence ${(r.errors||[]).length?`· ${(r.errors||[]).length} errors`:''}</span></span></div>`}).join('');
}
function reviewFallbackFieldType(value){
  if(Array.isArray(value))return 'array';
  if(typeof value==='boolean')return 'boolean';
  if(typeof value==='number')return Number.isInteger(value)?'integer':'number';
  if(value&&typeof value==='object')return 'object';
  return 'string';
}
function reviewFieldEditor(field,value){
  const key=String(field.name||'');
  const type=String(field.type||'string').toLowerCase();
  const label=String(field.label||key);
  const required=!!field.required;
  const valueText=value===null||value===undefined?'':(['object','array'].includes(type)||typeof value==='object'?JSON.stringify(value,null,2):String(value));
  const attrs=`class="review-edit-control" data-review-field="${esc(key)}" data-field-type="${esc(type)}" aria-label="${esc(label)}" dir="auto"`;
  let control='';
  if(type==='boolean'){
    const selected=value===true?'true':value===false?'false':'';
    control=`<select ${attrs}><option value="" ${selected===''?'selected':''}>Not set</option><option value="true" ${selected==='true'?'selected':''}>True</option><option value="false" ${selected==='false'?'selected':''}>False</option></select>`;
  }else if(type==='array'||type==='object'){
    control=`<textarea ${attrs} rows="3" spellcheck="false" placeholder="${type==='array'?'Enter a JSON array':'Enter a JSON object'}">${esc(valueText)}</textarea>`;
  }else if(type==='integer'||type==='number'){
    control=`<input ${attrs} type="text" inputmode="decimal" value="${esc(valueText)}" placeholder="Empty / null">`;
  }else if(type==='date'){
    control=`<input ${attrs} type="text" inputmode="text" value="${esc(valueText)}" placeholder="Jalali or Gregorian date">`;
  }else if(valueText.includes('\n')){
    control=`<textarea ${attrs} rows="2">${esc(valueText)}</textarea>`;
  }else{
    control=`<input ${attrs} type="text" value="${esc(valueText)}" placeholder="Empty / null">`;
  }
  return `<label class="review-edit-field"><span class="review-edit-label"><b dir="auto">${esc(label)}</b><small>${esc(type)}${required?' · required':''}</small></span>${control}<em>${esc(field.description||'')}</em></label>`;
}
function renderReviewDetail(r,position,total){
  const schema=Array.isArray(state.config?.fields)?state.config.fields:[];
  const fieldsByName=new Map(schema.filter(f=>f&&f.name).map(f=>[String(f.name),f]));
  const keys=[...schema.filter(f=>f&&f.name).map(f=>String(f.name)),...Object.keys(r.data||{}).filter(k=>!fieldsByName.has(k))];
  const fields=[...new Set(keys)].map(key=>reviewFieldEditor(fieldsByName.get(key)||{name:key,label:key,type:reviewFallbackFieldType(r.data?.[key])},r.data?.[key])).join('');
  const warnings=(r.warnings||[]).map(x=>`<div class="review-alert warning" dir="auto">${esc(x)}</div>`).join('');
  const errors=(r.errors||[]).map(x=>`<div class="review-alert error" dir="auto">${esc(x)}</div>`).join('');
  const headline=Object.values(r.data||{}).filter(v=>v!==null&&v!==undefined&&v!=='').slice(0,2).map(v=>typeof v==='object'?JSON.stringify(v):String(v)).join(' · ')||'Unclassified item';
  return `<section class="card review-detail-card review-desk-record" data-review-record="${esc(r.id)}"><div class="review-detail-head"><div><span class="section-eyebrow">ITEM ${position} / ${total}</span><h2 dir="auto">${esc(headline)}</h2><div class="review-meta"><span dir="auto">${esc(r.source||'Unknown source')}</span><span dir="auto">${esc(r.source_group_label||'Unassigned')}</span><span dir="auto">${esc(r.posted_at||'Date unavailable')}</span><span>${esc(r.engine||'Extraction engine')}</span><span>Confidence ${Math.round((r.confidence||0)*100)}%</span></div></div><span class="tag amber">NEEDS REVIEW</span></div><div class="review-decision-bar review-desk-actions"><button class="btn btn-secondary" id="reviewSaveCurrent" type="button">✎ Edit &amp; Save</button><button class="btn btn-danger" id="reviewRejectCurrent" type="button">Reject</button><button class="btn btn-success" id="reviewApproveCurrent" type="button">✓ Approve &amp; next</button></div><div class="review-detail-grid review-desk-panels"><div class="review-source-panel"><div class="review-section-title"><b>Original source</b><span>Read-only evidence</span></div><div class="review-original-text" dir="auto">${esc(r.raw_text||'Original source unavailable')}</div><div class="review-source-meta"><span>Source reference</span><b dir="auto">${esc(r.source_ref||'Not provided')}</b></div></div><div class="review-output-panel"><div class="review-section-title"><b>Extracted fields</b><span>${keys.length} editable fields</span></div><div class="review-edit-grid">${fields||empty('No extracted fields','Configure this workflow schema or inspect the original source.')}</div><div class="review-edit-footer"><span>Changes are validated and recorded in the correction history.</span><button class="btn btn-primary" id="reviewSaveCurrentBottom" type="button">Save changes</button></div></div></div>${errors}${warnings}<div class="review-detail-footer"><span>Record ID <code>${esc(r.id)}</code></span><span>Created ${esc((r.created_at||'').slice(0,19).replace('T',' '))}</span></div></section>`;
}
async function saveReviewRecord(recordId){
  const r=state.review;
  const record=r.liveRecord?.id===recordId?r.liveRecord:r.items.find(item=>item.id===recordId);
  if(!record)return;
  const root=[...$('#view-review').querySelectorAll('[data-review-record]')].find(node=>node.dataset.reviewRecord===String(recordId));
  if(!root)return;
  const data={};
  try{
    for(const control of root.querySelectorAll('[data-review-field]')){
      const key=control.dataset.reviewField;
      const type=control.dataset.fieldType||'string';
      const raw=String(control.value??'').trim();
      if(raw===''){data[key]=null;continue;}
      if(type==='boolean'){data[key]=raw==='true';continue;}
      if(type==='integer'||type==='number'){
        const normalized=raw.replace(/[۰-۹٠-٩]/g,d=>String('۰۱۲۳۴۵۶۷۸۹٠١٢٣٤٥٦٧٨٩'.indexOf(d)%10)).replace(/[٬,]/g,'').replace(/٫/g,'.').replace(/\s+/g,'');
        const value=Number(normalized);
        if(!Number.isFinite(value)||(type==='integer'&&!Number.isInteger(value)))throw new Error(`Enter a valid ${type} for ${key}.`);
        data[key]=value;continue;
      }
      if(type==='array'||type==='object'){
        let value;
        try{value=JSON.parse(raw);}catch{throw new Error(`${key} must contain valid JSON.`);}
        if(type==='array'&&!Array.isArray(value))throw new Error(`${key} must be a JSON array.`);
        if(type==='object'&&(!value||Array.isArray(value)||typeof value!=='object'))throw new Error(`${key} must be a JSON object.`);
        data[key]=value;continue;
      }
      data[key]=raw;
    }
  }catch(error){toast(error.message||'Please check the field values.','error');return;}
  const buttons=[root.querySelector('#reviewSaveCurrent'),root.querySelector('#reviewSaveCurrentBottom')].filter(Boolean);
  buttons.forEach(button=>{button.disabled=true;button.dataset.originalText=button.textContent;button.textContent='Saving…';});
  try{
    const result=await api(`/api/records/${recordId}`,{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({data})});
    r.undoToken=result.undo_token||r.undoToken;
    if(r.liveRecord?.id===recordId){r.liveRecord.data=result.data;r.liveRecord.errors=result.errors||[];}
    r.selectedId=recordId;
    toast(result.errors?.length?`Edits saved with ${result.errors.length} validation issue(s) to resolve.`:'Edits saved. The record remains in the review queue.',result.errors?.length?'warning':'success');
    await renderReview();
    await refreshWorkflow();
  }catch(error){
    toast(error.message||'Could not save record edits.','error');
    buttons.forEach(button=>{button.disabled=false;button.textContent=button.dataset.originalText||'Save changes';});
  }
}
function logReviewCommand(command,result,error=false){const h=state.review.history;h.push({command,result,error});if(h.length>30)h.splice(0,h.length-30)}
function parseReviewSelection(spec){const r=state.review,items=r.items;const first=r.offset+1,last=r.offset+items.length;const indexes=new Set();for(const part of String(spec||'').split(',')){const m=part.trim().match(/^(\d+)(?:\s*-\s*(\d+))?$/);if(!m)throw new Error(`Invalid row selection: ${part}`);const a=Number(m[1]),b=Number(m[2]||m[1]);if(a<first||b<a||b>last||b-a>499)throw new Error(`Choose visible row numbers between ${first} and ${last}.`);for(let n=a;n<=b;n++)indexes.add(n-first);}return [...indexes].sort((a,b)=>a-b).map(i=>items[i].id)}
async function executeReviewAction(ids,action){const rstate=state.review;ids=[...new Set(ids)].filter(Boolean);if(!ids.length){toast('Select at least one visible review row.','error');return;}if(ids.length>1&&rstate.settings?.confirm_bulk!==false&&!confirm(`${action==='approve'?'Approve':'Reject'} ${ids.length} selected records? ${action==='reject'?'They will be excluded from approved exports. ':''}This batch can be undone.`))return;const oldPosition=rstate.position;try{let result;if(ids.length===1){result=await api(`/api/records/${ids[0]}/${action}`,action==='reject'?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({reason:'Rejected from Review Studio'})}:{method:'POST'});}else{result=await api(`/api/workflows/${workflowId()}/records/bulk-action`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({ids,action,reason:`Batch ${action} from Review Studio`})});}rstate.undoToken=result.undo_token||rstate.undoToken;if(rstate.liveRecord&&ids.includes(rstate.liveRecord.id)){rstate.liveRecord=null;rstate.liveMessage=null;rstate.liveMessageId=null;}ids.forEach(id=>rstate.selected.delete(id));if(rstate.mode==='guided'&&rstate.settings?.auto_advance===false){rstate.awaitingAdvance=true;rstate.selectedId=null;}else{rstate.awaitingAdvance=false;rstate.selectedId=null;}logReviewCommand(`${action} ${ids.length===1?state.review.items.find(x=>x.id===ids[0])?(state.review.offset+state.review.items.findIndex(x=>x.id===ids[0])+1):'record':'selected'}`,`${result.updated??1} record(s): ${action==='approve'?'approved':'rejected'}.`);rstate.position=oldPosition;await renderReview();await refreshWorkflow();}catch(e){logReviewCommand(action,e.message,true);toast(e.message,'error')}}
async function moveReviewSelection(delta){
  const r=state.review;if(r.path==='live'&&r.liveRecord){toast('Approve, reject or edit the current AI result before moving to another raw message.','info');return;}if(!r.items.length)return;
  let target=r.awaitingAdvance&&delta>0?r.position:r.position+delta;
  if(target>=r.items.length&&r.hasMore){
    r.offset+=r.pageSize;r.position=0;r.selectedId=null;r.awaitingAdvance=false;
    await renderReview();return;
  }
  if(target<0&&r.offset>0){
    r.offset=Math.max(0,r.offset-r.pageSize);r.position=r.pageSize-1;r.selectedId=null;r.awaitingAdvance=false;
    await renderReview();
    if(r.items.length){r.position=r.items.length-1;r.selectedId=r.items[r.position].id;await renderReview();}
    return;
  }
  if(target<0||target>=r.items.length){toast(target<0?'Already at the start of this review queue.':'End of the current review sequence.','info');return;}
  r.awaitingAdvance=false;r.position=target;r.selectedId=r.items[target].id;await renderReview();
}
async function undoReviewLast(){const r=state.review;if(!r.undoToken){toast('There is no review decision available to undo.','info');return false;}try{const d=await api(`/api/workflows/${workflowId()}/quality/undo`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({undo_token:r.undoToken})});r.undoToken=null;r.awaitingAdvance=false;r.selectedId=null;logReviewCommand('undo',`${d.restored} previous decision(s) restored.`);await renderReview();await refreshWorkflow();return true;}catch(e){toast(e.message,'error');return false}}
async function saveReviewSettings(patch){const current=state.review.settings||state.config.review_settings||{};if(patch.mode==='guided')state.review.selected.clear();const body={enabled:patch.enabled??state.review.enabled,mode:patch.mode||current.mode||'guided',processing_path:patch.processing_path||state.review.path||current.processing_path||'processed',auto_advance:patch.auto_advance??current.auto_advance??true,confirm_bulk:patch.confirm_bulk??current.confirm_bulk??true,page_size:patch.page_size??current.page_size??100,sort:patch.sort??state.review.sort??current.sort??'newest'};try{const d=await api(`/api/workflows/${workflowId()}/review/settings`,{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});state.config.review_mode=d.review_mode;state.config.review_settings=d.review_settings;state.review.mode=d.review_settings.mode;state.review.settings=d.review_settings;await refreshWorkflow();await renderReview();toast('Review settings saved. Existing pending items are unchanged.');}catch(e){toast(e.message,'error');await renderReview()}}
function showReviewCommandHelp(){
  showModal(`<div class="modal-head"><div><div class="eyebrow">REVIEW DESK SHORTCUTS</div><h2>Keyboard controls</h2></div><button id="closeReviewHelp" type="button" aria-label="Close">×</button></div><div class="review-shortcut-list"><div><kbd>J</kbd><span>Next item</span></div><div><kbd>K</kbd><span>Previous item</span></div><div><kbd>A</kbd><span>Approve current item</span></div><div><kbd>R</kbd><span>Reject current item</span></div><div><kbd>E</kbd><span>Focus the first editable field</span></div><div><kbd>S</kbd><span>Save current edits</span></div><div><kbd>Ctrl</kbd> + <kbd>Enter</kbd><span>Save current edits</span></div><p>Shortcuts are paused while an input, selector or text editor has focus. Press <kbd>?</kbd> outside an editor to open this guide.</p></div>`);
  $('#closeReviewHelp').onclick=closeModal;
}
function bindReviewKeyboard(){if(state.view!=='review')return;document.onkeydown=async e=>{if(state.view!=='review'||e.altKey||e.metaKey||e.isComposing||e.repeat)return;const tag=document.activeElement?.tagName?.toLowerCase();const editing=['input','textarea','select'].includes(tag)||document.activeElement?.isContentEditable;if(editing)return;if(e.ctrlKey){if(e.key==='Enter'){e.preventDefault();const current=state.review.liveRecord||state.review.items.find(x=>x.id===state.review.selectedId);if(current)saveReviewRecord(current.id);}return;}if(e.key==='j'||e.key==='ArrowDown'){e.preventDefault();moveReviewSelection(1)}else if(e.key==='k'||e.key==='ArrowUp'){e.preventDefault();moveReviewSelection(-1)}else if(e.key.toLowerCase()==='a'){e.preventDefault();if(state.review.liveRecord)executeReviewAction([state.review.liveRecord.id],'approve');else if(state.review.selectedId)executeReviewAction([state.review.selectedId],'approve')}else if(e.key.toLowerCase()==='r'){e.preventDefault();if(state.review.liveRecord)executeReviewAction([state.review.liveRecord.id],'reject');else if(state.review.selectedId)executeReviewAction([state.review.selectedId],'reject')}else if(e.key.toLowerCase()==='e'){e.preventDefault();$('#view-review [data-review-field]')?.focus()}else if(e.key.toLowerCase()==='s'){e.preventDefault();const current=state.review.liveRecord||state.review.items.find(x=>x.id===state.review.selectedId);if(current)saveReviewRecord(current.id)}else if(e.key==='?'){e.preventDefault();showReviewCommandHelp()}else if(/^[1-9]$/.test(e.key)){const i=Number(e.key)-1;if(state.review.items[i]){e.preventDefault();state.review.selectedId=state.review.items[i].id;state.review.position=i;state.review.awaitingAdvance=false;renderReview()}}};}
function openRecordEditor(record){if(!record)return;const fields=state.config.fields;const html=fields.map(f=>`<div class="field"><label>${esc(f.label)} <small class="muted">${esc(f.type)}</small></label><input class="input edit-val" data-key="${esc(f.name)}" value="${esc(record.data[f.name]===null?'':typeof record.data[f.name]==='object'?JSON.stringify(record.data[f.name]):record.data[f.name])}" placeholder="Empty / null"></div>`).join('');showModal(`<div class="modal-head"><div><div class="eyebrow">RECORD CORRECTION</div><h2>Edit extracted fields</h2></div><button id="closeModal">×</button></div><div class="hint-box" style="margin-bottom:13px">Your changes are saved in a correction log. You can promote the corrected source/result pair into this workflow's few-shot examples.</div><div class="form-grid">${html}</div><div class="modal-actions"><button class="btn btn-quiet" id="cancelEdit">Cancel</button><button class="btn btn-primary" id="saveRecordEdit">Save corrections</button></div>`);$('#closeModal').onclick=closeModal;$('#cancelEdit').onclick=closeModal;$('#saveRecordEdit').onclick=async()=>{const data={};$$('.edit-val').forEach(el=>{let v=el.value.trim();const f=fields.find(x=>x.name===el.dataset.key);if(v==='')data[el.dataset.key]=null;else if(['integer','number'].includes(f.type)){data[el.dataset.key]=Number(v)}else if(['array','object'].includes(f.type)){try{data[el.dataset.key]=JSON.parse(v)}catch{data[el.dataset.key]=v}}else data[el.dataset.key]=v});try{await api(`/api/records/${record.id}`,{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({data})});closeModal();toast('Correction saved');if(state.view==='inbox')await renderInbox();else renderReview();await refreshWorkflow()}catch(e){toast(e.message,'error')}}}

async function renderCleanup(){const active=await api(`/api/workflows/${workflowId()}/records?status=all&limit=1500`);const activeClean=active.filter(r=>!['duplicate_removed','rejected'].includes(r.status));$('#view-cleanup').innerHTML=`${pageHead('DATA QUALITY','Duplicate cleanup','Find near-duplicate records by comparing their original full messages. Maximum Recall checks every possible pair; automatic cleanup keeps one copy and verifies the remaining dataset.',`<button class="btn btn-secondary" id="scanDuplicates">Find duplicates</button><button class="btn btn-primary" id="autoClean">Auto-clean & verify</button>`)}<div class="grid two-col"><div class="card"><div class="card-head"><h3>Scan settings</h3><span class="tag green">Text-aware</span></div><div class="form-grid"><div class="field"><label>Similarity threshold</label><select id="dupThreshold" class="input"><option value="98">98% · Very strict</option><option value="95" selected>95% · Recommended</option><option value="92">92% · More matches</option><option value="90">90% · Broad</option></select></div><div class="field"><label>Scan mode</label><select id="dupMode" class="input"><option value="exhaustive">Maximum Recall — every pair</option><option value="fast">Fast — limited candidates</option></select></div><div class="field"><label>Candidate limit (Fast only)</label><input id="dupNeighbors" class="input" type="number" min="5" max="500" value="100"></div><div class="field"><label class="toggle-row"><input id="crossDate" type="checkbox" checked> Compare across dates</label><small class="help">Find the same content posted on different days.</small></div></div><div class="hint-box" style="margin-top:14px"><b>Important:</b> Matching uses the full original message, not extracted price or location fields. The original messages are preserved.</div><div class="divider"></div><div class="grid three-col"><div><small class="muted">Loaded records</small><h2>${activeClean.length}</h2></div><div><small class="muted">Already removed</small><h2>${active.length-activeClean.length}</h2></div><div><small class="muted">Scan threshold</small><h2 id="thresholdLabel">95%</h2></div></div></div><div class="card"><div class="card-head"><h3>Duplicate review guide</h3></div><div class="step-list"><div class="step"><div class="step-num">1</div><div><b>Find duplicates</b><small>Review the detected groups. Similarity below 100% means messages differ—check price, area, dates and other changes.</small></div></div><div class="step"><div class="step-num">2</div><div><b>Choose which copy to keep</b><small>For same-date matches, keep your preferred copy. For different dates, auto-clean retains the newest dated copy.</small></div></div><div class="step"><div class="step-num">3</div><div><b>Rescan remaining records</b><small>After every manual decision, Agent Shadi scans again to reveal hidden or transitive duplicates.</small></div></div><div class="step"><div class="step-num">4</div><div><b>Verify zero remaining groups</b><small>Automatic cleaning is not complete until the final verification finds no duplicate groups.</small></div></div></div></div></div><div id="cleanupWork" style="margin-top:15px"></div>`;
  $('#dupThreshold').onchange=()=>$('#thresholdLabel').textContent=$('#dupThreshold').value+'%';$('#scanDuplicates').onclick=scanDuplicates;$('#autoClean').onclick=autoClean;}
async function scanDuplicates(){try{const d=await api(`/api/workflows/${workflowId()}/cleanup/scan`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({threshold:Number($('#dupThreshold').value),scan_mode:$('#dupMode').value,cross_date:$('#crossDate').checked,neighbors:Number($('#dupNeighbors').value)})});state.cleanupId=d.session_id;state.cleanup=d;localStorage.setItem('structura_cleanup_'+workflowId(),state.cleanupId);showCleanupGroup(d);toast(d.complete?'No duplicates found':'Duplicate scan completed')}catch(e){toast(e.message,'error')}}
function diffText(a,b){const at=a.split(/(\s+)/),bt=b.split(/(\s+)/);let common=0;const aa=[],bb=[];for(let i=0;i<Math.max(at.length,bt.length);i++){if(at[i]===bt[i]&&at[i]!==undefined){aa.push(esc(at[i]));bb.push(esc(bt[i]));continue}const x=at[i]||'',y=bt[i]||'';if(x)aa.push(`<span class="diff-del">${esc(x)}</span>`);if(y)bb.push(`<span class="diff-add">${esc(y)}</span>`)}return [aa.join(''),bb.join('')]}
function showCleanupGroup(d){
  state.cleanup=d;const box=$('#cleanupWork');if(!box)return;
  if(d.complete||!d.group){box.innerHTML=`<div class="success-box">No unresolved duplicate groups in this scan. Final verification is complete for this review session.</div>`;return}
  const members=d.group.members;const options=members.map((m,i)=>`<option value="${m.id}" data-row="${m.row_index}">${i+1}. ${esc((Object.values(m.data).filter(Boolean).slice(0,2).join(' · ')||m.posted_at||'Record'))} · ${esc(m.posted_at||'No date')} · ${Number(m.similarity||0).toFixed(2)}%</option>`).join('');
  const left=members[0],right=members[1];
  box.innerHTML=`<div class="card"><div class="card-head"><div><div class="eyebrow">DUPLICATE GROUP ${d.group_index+1} OF ${d.group_count}</div><h3>${members.length} connected similar records</h3><small class="muted">Compare two versions. Each decision removes only the selected duplicate, then rescans the entire remaining dataset—important when a group contains 3 or more messages.</small></div><span class="tag amber">${Math.max(...members.map(x=>x.similarity||0)).toFixed(2)}% max similarity</span></div><div class="form-grid"><div class="field"><label>Version A</label><select id="leftRecord" class="input">${options}</select></div><div class="field"><label>Version B</label><select id="rightRecord" class="input">${options.replace(`value="${left.id}"`,`value="${left.id}" disabled`)}</select></div></div><div id="pairDiff" class="grid two-col" style="margin-top:14px"><div><div class="card-head"><b>Version A · ${esc(left.posted_at||'No date')}</b></div><div class="diff-pane">${esc(left.raw_text)}</div></div><div><div class="card-head"><b>Version B · ${esc(right.posted_at||'No date')}</b></div><div class="diff-pane">${esc(right.raw_text)}</div></div></div><div class="page-actions" style="margin-top:14px"><button id="skipGroup" class="btn btn-secondary">Skip for now</button><button id="keepLeft" class="btn btn-primary">Keep A · remove B · rescan</button><button id="keepRight" class="btn btn-primary">Keep B · remove A · rescan</button></div></div>`;
  const loadPair=async()=>{const a=$('#leftRecord'),b=$('#rightRecord');if(a.value===b.value){const next=members.find(m=>m.id!==a.value);if(next)b.value=next.id;}const la=members.find(m=>m.id===$('#leftRecord').value),rb=members.find(m=>m.id===$('#rightRecord').value);if(!la||!rb||la.id===rb.id)return;try{const result=await api(`/api/cleanup/${state.cleanupId}/compare?left_index=${la.row_index}&right_index=${rb.row_index}`);$('#pairDiff').innerHTML=`<div><div class="card-head"><b>Version A · ${esc(la.posted_at||'No date')}</b><span class="tag">${result.score.toFixed(2)}%</span></div><div class="diff-pane">${result.left_html}</div></div><div><div class="card-head"><b>Version B · ${esc(rb.posted_at||'No date')}</b><span class="tag">${result.warning}</span></div><div class="diff-pane">${result.right_html}</div></div>`;$('#keepLeft').textContent='Keep A · remove B · rescan';$('#keepRight').textContent='Keep B · remove A · rescan'}catch(e){toast(e.message,'error')}};
  $('#leftRecord').onchange=loadPair;$('#rightRecord').onchange=loadPair;loadPair();
  const decide=async(keep,remove)=>{try{const r=await api(`/api/cleanup/${state.cleanupId}/decision`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({keep_record_id:keep,remove_record_id:remove})});showCleanupGroup(r);toast('One duplicate removed; remaining dataset rescanned')}catch(e){toast(e.message,'error')}};
  $('#keepLeft').onclick=()=>decide($('#leftRecord').value,$('#rightRecord').value);$('#keepRight').onclick=()=>decide($('#rightRecord').value,$('#leftRecord').value);
  $('#skipGroup').onclick=async()=>{try{const r=await api(`/api/cleanup/${state.cleanupId}/skip`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({group_index:d.group_index})});showCleanupGroup(r)}catch(e){toast(e.message,'error')}};
}
async function autoClean(){if(!confirm('Automatically remove duplicates? For different dates the newest dated copy is retained. A final verification scan will run.'))return;try{const scan=await api(`/api/workflows/${workflowId()}/cleanup/scan`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({threshold:Number($('#dupThreshold').value),scan_mode:$('#dupMode').value,cross_date:$('#crossDate').checked,neighbors:Number($('#dupNeighbors').value)})});state.cleanupId=scan.session_id;const d=await api(`/api/cleanup/${scan.session_id}/auto`,{method:'POST'});$('#cleanupWork').innerHTML=`<div class="success-box"><b>Automatic cleanup finished and verified.</b><br>${d.audit.original_rows} original records · ${d.audit.removed_count} duplicates removed · ${d.audit.initial_groups} initial groups · ${d.audit.passes} passes · ${d.audit.final_groups} final groups.</div><pre class="code-box" style="margin-top:12px">${esc(pretty(d.audit.decisions.slice(0,80)))}</pre>`;toast(`${d.audit.removed_count} duplicate records removed`);await refreshWorkflow()}catch(e){toast(e.message,'error')}}

async function renderExport(){const d=await api(`/api/workflows/${workflowId()}/dashboard`);$('#view-export').innerHTML=`${pageHead('OUTPUTS','Export your dataset','Download the records that have been approved, or include all statuses for auditing and further processing.',``)}<div class="grid two-col"><div class="card"><div class="card-head"><h3>Export settings</h3></div><div class="field"><label>Record status</label><select id="exportStatus" class="input"><option value="approved">Approved only (recommended)</option><option value="all">All records, including review and rejected</option><option value="needs_review">Waiting for review</option></select></div><div class="divider"></div><div class="grid three-col"><button class="btn btn-secondary" id="exportXlsx">⇩ Excel .xlsx</button><button class="btn btn-secondary" id="exportCsv">⇩ CSV</button><button class="btn btn-secondary" id="exportJson">⇩ JSON</button></div><div class="hint-box" style="margin-top:14px">Exports include your configured fields, original full message, source date, confidence, per-field provenance, warnings and validation errors.</div></div><div class="card"><div class="card-head"><h3>Dataset summary</h3><span class="tag green">Local database</span></div><div class="step-list"><div class="step"><div class="step-num">1</div><div><b>${d.stats.records} records extracted</b><small>All stored structured outputs</small></div></div><div class="step"><div class="step-num">2</div><div><b>${d.stats.approved} approved records</b><small>Recommended export selection</small></div></div><div class="step"><div class="step-num">3</div><div><b>${d.stats.needs_review} waiting for review</b><small>Review before relying on uncertain fields</small></div></div><div class="step"><div class="step-num">4</div><div><b>${d.stats.duplicate_removed} duplicates removed</b><small>Excluded from normal export unless status=all</small></div></div></div></div></div>`;$('#exportXlsx').onclick=()=>downloadExport('xlsx');$('#exportCsv').onclick=()=>downloadExport('csv');$('#exportJson').onclick=()=>downloadExport('json')}
function downloadExport(format){const status=$('#exportStatus').value;window.location=`/api/workflows/${workflowId()}/export?format=${format}&status=${status}`}

async function renderLearning(){const rows=await api(`/api/workflows/${workflowId()}/corrections`);state.corrections=rows;$('#view-learning').innerHTML=`${pageHead('CONTINUOUS IMPROVEMENT','Corrections library','Every manual edit is stored with the original model output and your corrected result. Promote reliable corrections into examples to help the model handle similar inputs.',`<button class="btn btn-secondary" data-nav="builder">Edit prompt & examples</button>`)}<div class="card"><div class="card-head"><h3>Saved corrections <span class="tag violet">${rows.length}</span></h3></div>${rows.length?rows.map(r=>`<div class="record-card"><div class="record-top"><div><div class="message-meta"><span>${esc(r.created_at.slice(0,16))}</span><span>${Object.keys(JSON.parse(r.changed_json||'{}')).length} fields changed</span></div><b style="font-size:12px">Correction ${esc(r.id.slice(0,8))}</b></div><button class="btn btn-primary btn-sm promote-correction" data-id="${r.id}">＋ Promote as LLM example</button></div><div class="grid two-col" style="margin-top:9px"><div><small class="muted">Original result</small><pre class="code-box">${esc(r.original_json)}</pre></div><div><small class="muted">Corrected result</small><pre class="code-box">${esc(r.corrected_json)}</pre></div></div><details style="margin-top:8px"><summary class="muted">Source message</summary><div class="diff-pane" style="margin-top:7px">${esc(r.raw_text)}</div></details></div>`).join(''):empty('No corrections saved yet','Edit a record in the Review section. Your changes will appear here.','✳')}</div>`;$$('.promote-correction').forEach(b=>b.onclick=async()=>{try{const d=await api(`/api/corrections/${b.dataset.id}/promote`,{method:'POST'});toast(`Correction promoted. Workflow now has ${d.examples} examples.`)}catch(e){toast(e.message,'error')}})}

async function renderCompute({forceHealth=false}={}){
  const [d,model]=await Promise.all([api(`/api/compute/status${forceHealth?'?force=true':''}`),api('/api/settings/model').catch(()=>({}))]);
  const h=d.host||{},c=d.client||{},ch=d.client_health||{};
  const hostStatus=h.stopping?'Finishing active jobs':h.starting?'Starting private server…':h.accepting?'Hosting and accepting jobs':h.enabled?'Stopping':'Not hosting';
  const hostTag=h.stopping||h.starting?'amber':h.accepting?'green':'muted';
  const clientStatus=!c.connected?'Not connected':ch.online?'Connected · ready':ch.auth_expired?'Password needs to be re-entered':'Saved connection · offline';
  const clientTag=!c.connected?'muted':ch.online?'green':'amber';
  const selectedProvider=h.tunnel_provider||'ngrok';
  const traffic=d.traffic||{};
  const workerRequests=Math.max(0,Math.floor(Number(traffic.worker_api_requests_since_start)||0)).toLocaleString();
  const workerRequestMb=(Math.max(0,Number(traffic.worker_request_body_bytes_since_start)||0)/1048576).toFixed(3);
  const workerResponseMb=(Math.max(0,Number(traffic.worker_response_payload_mb_since_start)||0)).toFixed(3);
  const workerTotalMb=(Math.max(0,Number(traffic.worker_application_payload_bytes_since_start)||0)/1048576).toFixed(3);
  const trafficPanel=h.configured?`<div class="compute-facts"><span>Worker API requests since app start <b>${workerRequests}</b></span><span>Forwarded request bodies (Content-Length) <b>${workerRequestMb} MB</b></span><span>Worker response bodies <b>${workerResponseMb} MB</b></span><span>Combined application bodies <b>${workerTotalMb} MB</b></span></div><small class="help">Approximate application-level body counters since Agent Shadi started. They reset on restart and exclude HTTP/TLS framing, retransmissions and provider-specific accounting; use the ngrok dashboard for actual usage.</small>`:'';
  const hostControls=h.stopping?`<div class="compute-stopping"><b>Finishing accepted work</b><br>New jobs are blocked. Agent Shadi will close the public address after active extraction jobs finish.</div>`:
    h.starting?`<div class="compute-stopping">Starting the private extraction API and ${selectedProvider==='ngrok'?'your stable ngrok development domain':'a temporary Cloudflare address'}…</div>`:
    h.accepting?`<div class="compute-address"><small>${h.tunnel_provider==='ngrok'?'Stable ngrok development address':'Temporary Cloudflare Quick Tunnel address'}</small><code id="computePublicAddress">${esc(h.public_address||'Starting address…')}</code><button class="btn btn-secondary btn-sm" id="copyComputeAddress" ${h.public_address?'':'disabled'}>Copy address</button><small>On ngrok Free, this account-assigned address remains the same after restarts. Share it and your Agent Shadi server password only with trusted users.</small></div><div class="compute-actions"><button class="btn btn-danger" id="computeStopHost">Stop Hosting</button></div>`:
    `<div class="field"><label>Tunnel provider</label><select id="computeTunnelProvider" class="input"><option value="ngrok" ${selectedProvider==='ngrok'?'selected':''}>ngrok · stable free address (recommended)</option><option value="cloudflare_quick_tunnel" ${selectedProvider==='cloudflare_quick_tunnel'?'selected':''}>Cloudflare Quick Tunnel · temporary testing address</option></select><small class="help">ngrok uses the permanent development domain assigned to your free account. No purchased domain or manual address is needed.</small></div><div class="field" id="computeNgrokTokenWrap" style="display:${selectedProvider==='ngrok'?'block':'none'}"><label>ngrok authtoken</label><input id="computeNgrokToken" class="input" type="password" maxlength="500" autocomplete="new-password" placeholder="${h.ngrok_configured?'Saved on this computer — leave blank to keep it':'Paste your ngrok authtoken from the dashboard'}"><small class="help">Saved only in this computer's private Agent Shadi data folder. It is not sent to clients and is never placed on the command line. Find it in your ngrok dashboard's getting-started page.</small></div><div class="field"><label>${h.configured?'Server password':'Create server password'}</label><input id="computeHostPassword" class="input" type="password" minlength="16" maxlength="256" autocomplete="new-password" placeholder="${h.configured?'Enter your existing 16+ character passphrase':'Use at least 16 characters'}"><small class="help">This is the password your office laptop and authorized clients will use. Agent Shadi stores only a salted hash.</small></div><div class="field"><label>Maximum simultaneous jobs</label><select id="computeMaxJobs" class="input"><option value="1" selected>1 job · recommended for an 8 GB GPU</option><option value="2">2 jobs · may increase memory pressure</option></select></div><div id="computeProviderWarning" class="warning-box" style="display:none"></div><button class="btn btn-primary" id="computeStartHost">Start Hosting</button>${h.last_error?`<div class="warning-box">${esc(h.last_error)}</div>`:''}`;
  const reconnectControls=c.connected&&!ch.online?`<div class="compute-reconnect"><b>Restore server access</b><p class="muted">The saved address may have changed after the host restarted, or the access token may need refreshing. Confirm the current address and enter the shared password to reconnect.</p><div class="field"><label>Current server internet address</label><input id="computeReconnectAddress" class="input" type="url" value="${esc(c.address||'')}" placeholder="https://your-account.ngrok-free.dev" autocomplete="url"></div><div class="field"><label>Server password</label><input id="computeReconnectPassword" class="input" type="password" minlength="16" maxlength="256" autocomplete="current-password" placeholder="Enter the server password"></div><button class="btn btn-primary btn-sm" id="computeReconnect">Reconnect</button></div>`:'';
  const clientControls=c.connected?`<div class="compute-address"><small>Connected server</small><code>${esc(c.address)}</code><span class="tag ${clientTag}">${esc(clientStatus)}</span><p class="muted">${esc(ch.message||'Your saved access token is stored locally. The server password is not saved.')}</p></div>${reconnectControls}<button class="btn btn-secondary" id="computeDisconnect">Disconnect and use this computer's local model</button>`:
    `<div class="field"><label>Server internet address</label><input id="computeServerAddress" class="input" type="url" placeholder="https://your-account.ngrok-free.dev" autocomplete="url"></div><div class="field"><label>Server password</label><input id="computeServerPassword" class="input" type="password" minlength="16" maxlength="256" autocomplete="current-password" placeholder="Enter the password provided by the host"></div><button class="btn btn-primary" id="computeConnect">Connect to Server</button><small class="help">After connecting, Agent Shadi stores a signed access token on this computer; your password is not saved. Disconnect removes this local token. The host can revoke all issued tokens by changing its server password. Every extraction uses the remote worker until you disconnect.</small>`;
  $('#view-compute').innerHTML=`${pageHead('PRIVATE WORKSPACE','Share and use compute power','Offer this computer as a password-protected GPU server, or connect to another Agent Shadi server over the internet.',`<button class="btn btn-secondary" id="computeRefresh">Refresh status</button>`)}
  <div class="compute-intro"><div class="compute-intro-icon">⇄</div><div><b>Your application. Your choice.</b><p>Hosting starts only when you open Agent Shadi and press Start Hosting. There is no operating-system auto-start and no approval prompt for each extraction job.</p></div></div>
  <div class="grid two-col compute-grid">
    <section class="card compute-card"><div class="card-head"><div><span class="section-eyebrow">SERVER MODE</span><h2>Offer this computer</h2></div><span class="tag ${hostTag}">${esc(hostStatus)}</span></div><div class="compute-device"><div class="compute-device-icon">▣</div><div><b>This computer's local model</b><small>${esc(model.model||'No model configured')} · ${model.enabled?'LLM enabled':'LLM not enabled'}</small></div></div><p class="muted">Other Agent Shadi users with your address and password can submit their own messages for extraction. Their messages are processed in memory and are not added to your workflows or database.</p>${hostControls}<div class="compute-facts"><span>Queue limit <b>20 jobs</b></span><span>Running or queued <b>${h.active_jobs||0}</b></span><span>Parallel jobs <b>${h.max_concurrent_jobs||1}</b></span></div>${trafficPanel}${h.configured?`<details class="compute-password-change"><summary>Change server password and revoke every saved session</summary><div class="field"><label>Current password</label><input id="computeCurrentPassword" class="input" type="password" autocomplete="current-password"></div><div class="field"><label>New password</label><input id="computeNewPassword" class="input" type="password" minlength="16" autocomplete="new-password"></div><button class="btn btn-secondary btn-sm" id="computeChangePassword">Change password and revoke old sessions</button></details>`:''}</section>
    <section class="card compute-card"><div class="card-head"><div><span class="section-eyebrow">CLIENT MODE</span><h2>Use a remote GPU</h2></div><span class="tag ${clientTag}">${esc(clientStatus)}</span></div><div class="compute-device"><div class="compute-device-icon">⌁</div><div><b>Remote extraction engine</b><small>${c.connected?esc(c.label||'Remote Agent Shadi server'):'Connect to another computer'}</small></div></div><p class="muted">Use another person's GPU to process messages from this computer. Your office database remains the source of truth; only the selected message and extraction settings are sent to the remote host.</p>${clientControls}<div class="compute-facts"><span>Saved token <b>${c.connected?'On this computer':'Not connected'}</b></span><span>Job approval <b>Not required</b></span><span>Disconnect <b>Returns to local model</b></span></div></section>
  </div>
  <section class="card compute-privacy"><div class="card-head"><h3>How remote compute is protected</h3><span class="tag green">Restricted service</span></div><div class="grid three-col"><div><b>Only extraction jobs</b><p class="muted">The public tunnel exposes a separate compute API, never the main Agent Shadi app, database, files or terminal.</p></div><div><b>Password, then remembered access</b><p class="muted">The host stores a salted password hash. Clients store a signed, expiring access token in an owner-only file. Changing the host password revokes all issued tokens; disconnect removes only this computer’s saved copy.</p></div><div><b>Client owns its records</b><p class="muted">The host processes each message in memory and returns the structured result. It does not import the client's messages into its own workspace.</p></div></div><div class="warning-box" style="margin-top:12px">Recommended: ngrok Free provides an account-assigned stable development address, so the office client does not need a new URL after a host restart. Current Free-plan quotas include 1 GB of data transfer out and 20,000 HTTP/S requests per month. Agent Shadi shows approximate worker request and response-payload counters above; these are not billing measurements, so check the ngrok dashboard for actual account usage. Cloudflare Quick Tunnel remains available as a temporary fallback. Both providers relay encrypted HTTPS traffic; do not treat the tunnel provider as a provider-blind end-to-end encryption layer. Only send messages you are authorized to process. Agent Shadi must remain open while hosting.</div></section>`;
  $('#computeRefresh').onclick=()=>renderCompute({forceHealth:true}).catch(e=>toast(e.message,'error'));
  const updateProviderUi=()=>{const select=$('#computeTunnelProvider');if(!select)return;const provider=select.value;const tokenWrap=$('#computeNgrokTokenWrap');if(tokenWrap)tokenWrap.style.display=provider==='ngrok'?'block':'none';const warning=$('#computeProviderWarning');const available=provider==='ngrok'?h.ngrok_available:h.cloudflared_available;const button=$('#computeStartHost');if(button)button.disabled=!available;if(warning){warning.style.display=available?'none':'block';warning.textContent=provider==='ngrok'?'The ngrok CLI was not found. Install the official ngrok agent and make sure `ngrok` is available on PATH.':'cloudflared was not found. Install Cloudflare Tunnel or select ngrok.';}};
  $('#computeTunnelProvider')?.addEventListener('change',updateProviderUi);updateProviderUi();
  $('#computeStartHost')?.addEventListener('click',async()=>{const password=$('#computeHostPassword').value;const tunnel_provider=$('#computeTunnelProvider').value;const ngrok_authtoken=$('#computeNgrokToken')?.value.trim()||null;try{if(password.length<16)throw new Error('Use a server password with at least 16 characters.');if(tunnel_provider==='ngrok'&&!h.ngrok_configured&&!ngrok_authtoken)throw new Error('Paste your ngrok authtoken from the ngrok dashboard.');$('#computeStartHost').disabled=true;$('#computeStartHost').textContent='Starting private compute server…';await api('/api/compute/host/start',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({password,max_concurrent_jobs:Number($('#computeMaxJobs').value||1),tunnel_provider,ngrok_authtoken})});toast('Remote Compute hosting is live');await renderCompute()}catch(e){toast(e.message,'error');const b=$('#computeStartHost');if(b){b.disabled=false;b.textContent='Start Hosting'}}});
  $('#computeStopHost')?.addEventListener('click',async()=>{try{const result=await api('/api/compute/host/stop',{method:'POST'});toast(result.host?.stopping?'Stopping new jobs; current jobs will finish':'Hosting stopped');await renderCompute()}catch(e){toast(e.message,'error')}});
  $('#copyComputeAddress')?.addEventListener('click',async()=>{try{await navigator.clipboard.writeText(h.public_address);toast('Server address copied')}catch{toast('Could not access clipboard','error')}});
  const connectServer=async(address,password,button)=>{try{if(password.length<16)throw new Error('Enter the server password.');if(button){button.disabled=true;button.textContent='Connecting…'}await api('/api/compute/client/connect',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({address,password})});toast('Connected. Remote GPU is now selected for extraction.');await checkModelStatus({force:true});await renderCompute()}catch(e){toast(e.message,'error');if(button){button.disabled=false;button.textContent='Reconnect'}}};
  $('#computeConnect')?.addEventListener('click',()=>connectServer($('#computeServerAddress').value.trim(),$('#computeServerPassword').value,$('#computeConnect')));
  $('#computeReconnect')?.addEventListener('click',()=>connectServer($('#computeReconnectAddress').value.trim(),$('#computeReconnectPassword').value,$('#computeReconnect')));
  $('#computeDisconnect')?.addEventListener('click',async()=>{try{await api('/api/compute/client/disconnect',{method:'POST'});toast('Disconnected. Local extraction is active again.');await checkModelStatus({force:true});await renderCompute()}catch(e){toast(e.message,'error')}});
  $('#computeChangePassword')?.addEventListener('click',async()=>{try{const current_password=$('#computeCurrentPassword').value,new_password=$('#computeNewPassword').value;if(new_password.length<16)throw new Error('Use at least 16 characters for the new password.');await api('/api/compute/host/password',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({current_password,new_password})});toast('Password changed. Existing remote sessions have been revoked.');await renderCompute()}catch(e){toast(e.message,'error')}});
  if(renderCompute.pollTimer)clearTimeout(renderCompute.pollTimer);
  if((h.accepting||h.stopping||h.starting)&&state.view==='compute')renderCompute.pollTimer=setTimeout(()=>{if(state.view==='compute')renderCompute().catch(e=>toast(e.message,'error'))},2500);
}

async function renderSettings(){const m=await api('/api/settings/model');state.model=m;$('#view-settings').innerHTML=`${pageHead('MODEL & APPLICATION SETTINGS','Connect your LLM','Agent Shadi uses an OpenAI-compatible API. This works with local runtimes such as LM Studio and Ollama-compatible servers, or a hosted model provider.',``)}<div class="grid two-col"><div class="card"><div class="card-head"><h3>Model connection</h3><span class="tag violet">OpenAI-compatible</span></div><div class="field"><label>API base URL</label><input id="modelBase" class="input" value="${esc(m.base_url||'http://127.0.0.1:1234/v1')}" placeholder="http://127.0.0.1:1234/v1"><small class="help">Use the base endpoint ending in /v1, not /chat/completions.</small></div><div class="field" style="margin-top:12px"><label>Loaded model</label><select id="modelPicker" class="input"><option value="">Discovering models…</option></select><div id="modelManualWrap" style="display:none;margin-top:8px"><input id="modelName" class="input" value="${esc(m.model||'')}" placeholder="Paste the exact model ID returned by your server"></div><small class="help">Choose a readable model name from the server list. Agent Shadi stores the exact API ID automatically; the long filesystem path stays out of the way.</small></div><div class="field" style="margin-top:12px"><label>API key (optional for local models)</label><input id="modelKey" class="input" type="password" placeholder="${m.api_key_set?'Saved key — leave blank to keep it':'Paste API key if required'}" autocomplete="new-password"></div><div class="form-grid" style="margin-top:12px"><div class="field"><label>Model input</label><select id="modelInputMode" class="input"><option value="raw" ${m.input_mode==='raw'?'selected':''}>Original raw message (recommended)</option><option value="preprocessed" ${m.input_mode==='preprocessed'?'selected':''}>Preprocessed copy</option></select></div><div class="field"><label>Timeout (seconds)</label><input id="modelTimeout" class="input" type="number" min="10" max="900" value="${m.timeout||150}"></div></div><label class="toggle-row" style="margin-top:13px"><input id="modelEnabled" type="checkbox" ${m.enabled?'checked':''}> Enable LLM extraction</label><div class="hint-box" style="margin-top:8px">When enabled, Agent Shadi checks the live endpoint and confirms the selected model is listed before extraction. Saving connection details triggers a fresh check.</div><label class="toggle-row" style="margin-top:12px"><input id="allowRulesOnly" type="checkbox" ${m.allow_rules_only?'checked':''}> Allow rules-only extraction without an LLM</label><small class="help">Optional fallback. This only applies deterministic rules and explicit label/value matching; it does not understand arbitrary free-form messages. Leave off unless you intentionally want this limited mode.</small><div class="model-live-card" id="modelConnectionSummary" style="margin-top:12px"><div class="model-live-row"><b>Live connection status</b><span class="tag amber">Checking…</span></div><p>Checking whether the configured model server is actually responding.</p></div><div class="page-actions" style="margin-top:16px"><button class="btn btn-secondary" id="saveModel">Save model settings</button><button class="btn btn-quiet" id="refreshModelStatus">Refresh status</button><button class="btn btn-primary" id="testModel">Test connection</button></div><div id="modelTestResult" style="margin-top:13px"></div></div>
<div class="card"><div class="card-head"><h3>How it works</h3></div><div class="step-list"><div class="step"><div class="step-num">01</div><div><b>Local LLM</b><small>LM Studio example: start the local server, load a model, then use <code>http://127.0.0.1:1234/v1</code>.</small></div></div><div class="step"><div class="step-num">02</div><div><b>Other local runtimes</b><small>Ollama or another server may expose an OpenAI-compatible endpoint. Use the exact URL and model identifier it provides.</small></div></div><div class="step"><div class="step-num">03</div><div><b>Hosted providers</b><small>Enter the provider's compatible API base URL, model name and API key. Your source messages are sent to that provider.</small></div></div><div class="step"><div class="step-num">04</div><div><b>Live connection checks</b><small>Agent Shadi checks the endpoint automatically. Use Test connection for an immediate diagnostic, then test your workflow prompt with one real message.</small></div></div></div><div class="warning-box" style="margin-top:14px">API keys are stored in the local application database with owner-only file permissions. They are not encrypted by this preview build. Do not expose this local server to a public network.</div></div></div><div class="card" style="margin-top:15px"><div class="card-head"><h3>Workflow privacy & storage</h3><span class="tag green">Local-first</span></div><p class="muted">Projects, raw messages, extracted records, correction logs, channel configuration and browser sessions are stored under the application's private <code>data/</code> directory. Nothing is uploaded unless you configure a hosted LLM endpoint or use Telegram/Rubika collection.</p></div>`;
  populateModelPicker(m.available_models||[],m.model||'');$('#modelPicker').onchange=()=>{const value=$('#modelPicker').value;if(value==='__manual_model__'){$('#modelManualWrap').style.display='block';$('#modelName').focus();}else{if(value)$('#modelName').value=value;$('#modelManualWrap').style.display='none';if(state.model)state.model.model=value;}};$('#modelName').oninput=()=>{if(state.model)state.model.model=$('#modelName').value;};$('#saveModel').onclick=saveModel;$('#refreshModelStatus').onclick=()=>checkModelStatus({force:true});$('#testModel').onclick=async()=>{try{await saveModel({notify:false,refresh:false});$('#modelTestResult').innerHTML='<div class="muted">Testing live endpoint and selected model…</div>';const d=await api('/api/settings/model/test',{method:'POST'});$('#modelTestResult').innerHTML=`<div class="success-box">${esc(d.message)}<br>${(d.models||[]).map(name=>esc(modelShortLabel(name))).join(', ')||'Endpoint returned no model list.'}</div>`;state.model=await api('/api/settings/model');await checkModelStatus({force:true});}catch(e){$('#modelTestResult').innerHTML=`<div class="warning-box">${esc(e.message)}</div>`;await checkModelStatus({force:true});}};await checkModelStatus({force:true});}
async function saveModel({notify=true,refresh=true}={}){const payload={enabled:$('#modelEnabled').checked,allow_rules_only:$('#allowRulesOnly').checked,base_url:$('#modelBase').value,model:$('#modelName').value,api_key:$('#modelKey').value,input_mode:$('#modelInputMode').value,temperature:0,timeout:Number($('#modelTimeout').value)};const d=await api('/api/settings/model',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)});state.model=d;state.modelHealth={status:'checking',message:'Settings saved. Checking the new endpoint…'};updateModelStatus();renderModelConnectionSummary();if(notify)toast('Model settings saved locally');if(refresh)await checkModelStatus({force:true});return d}

function showModal(html){$('#modal').style.width='min(680px,100%)';$('#modal').innerHTML=html;$('#modalBackdrop').classList.add('show')}
function closeModal(){$('#modalBackdrop').classList.remove('show')}
async function newWorkflow(){
  showModal(`<div class="modal-head"><div><div class="eyebrow">NEW WORKFLOW</div><h2>Create a data workflow</h2><p class="muted">Choose an example close to your data. It gives you a starter schema and extraction setup that you can edit.</p></div><button id="closeModal" aria-label="Close">×</button></div>
    <div class="field"><label>Workflow name</label><input id="newWfName" class="input" placeholder="e.g. Used car listings in Tehran" autocomplete="off"></div>
    <div class="field template-picker-field" style="margin-top:15px"><label>Choose a starting example</label>
      <div class="template-choice-grid" role="group" aria-label="Workflow starting examples">
        <button type="button" class="template-choice is-selected" data-template="real_estate_fa" aria-pressed="true"><span class="template-choice-icon">⌂</span><span class="template-choice-copy"><b>Property listings</b><small>Price, area, rooms, location and property details</small></span><i>✓</i></button>
        <button type="button" class="template-choice" data-template="jobs" aria-pressed="false"><span class="template-choice-icon">▣</span><span class="template-choice-copy"><b>Job listings</b><small>Role, employer, salary, work type and experience</small></span><i>✓</i></button>
        <button type="button" class="template-choice" data-template="vehicles" aria-pressed="false"><span class="template-choice-icon">◈</span><span class="template-choice-copy"><b>Car classifieds</b><small>Make, model, year, mileage, price and condition</small></span><i>✓</i></button>
        <button type="button" class="template-choice template-choice-blank" data-template="custom" aria-pressed="false"><span class="template-choice-icon">＋</span><span class="template-choice-copy"><b>Start from blank</b><small>Build a schema for any other kind of information</small></span><i>✓</i></button>
      </div>
      <select id="newWfTemplate" class="template-choice-value" aria-hidden="true" tabindex="-1"><option value="real_estate_fa" selected>Property listings</option><option value="jobs">Job listings</option><option value="vehicles">Car classifieds</option><option value="custom">Start from blank</option></select>
      <small class="help template-picker-help">A template is only a starting point. You can rename fields, change instructions and add or remove anything before collecting data.</small>
    </div>
    <div class="modal-actions"><button class="btn btn-quiet" id="cancelNew">Cancel</button><button class="btn btn-primary" id="createNew">Create workflow</button></div>`);
  $('#closeModal').onclick=closeModal;$('#cancelNew').onclick=closeModal;
  const templateSelect=$('#newWfTemplate');
  $$('[data-template]').forEach(choice=>choice.addEventListener('click',()=>{
    templateSelect.value=choice.dataset.template;
    $$('[data-template]').forEach(item=>{const selected=item===choice;item.classList.toggle('is-selected',selected);item.setAttribute('aria-pressed',String(selected));});
  }));
  $('#createNew').onclick=async()=>{try{const name=$('#newWfName').value.trim();if(!name)throw new Error('Enter a workflow name');const w=await api('/api/workflows',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({name,template:templateSelect.value})});state.workflowId=w.id;closeModal();await refreshBootstrap();toast('New workflow created');setView('builder')}catch(e){toast(e.message,'error')}}
}
// Open the dedicated Review Studio at the available display size. This remains
// synchronous when called from a user click so browsers treat it as a valid popup.
function openStandaloneReviewStudio(){
  const target=new URL('/review-studio',window.location.origin);
  if(workflowId())target.searchParams.set('workflow',workflowId());
  const width=Math.max(900,Number(window.screen?.availWidth)||1500);
  const height=Math.max(650,Number(window.screen?.availHeight)||980);
  const features=`popup=yes,width=${width},height=${height},left=0,top=0,resizable=yes,scrollbars=yes`;
  const opened=window.open(target.toString(),'AgentShadiReviewStudio',features);
  if(!opened)toast('Your browser blocked the new window. Allow pop-ups for this local Agent Shadi address.','error');
  else { try{opened.focus();}catch{} }
  return opened;
}

// Command palette and keyboard-first navigation.
const commandViews=[
  ['overview','Dashboard','⌂','Workspace overview'],['compute','Private Workspace','⇄','Offer this GPU or connect to a remote server'],['builder','Workflow Builder','⌘','Schema, prompt and extraction rules'],
  ['sources','Sources & Collection','◎','Connect Telegram, Rubika, web and files'],['inbox','Dataset Explorer','▤','Inspect source messages and extracted records'],
  ['review','Review Studio','◉','Dedicated full-window source and field review workspace'],['cleanup','Quality & Duplicates','⌁','Find near-duplicates and data issues'],
  ['export','Exports & Share','⇧','Download structured data'],['agent','Ask Agent Shadi','✳','Get LLM-powered workflow assistance'],['settings','Model & Settings','⚙','Configure your LLM connection']
];
function openCommandPalette(query=''){
  showModal(`<div class="modal-head"><div><div class="eyebrow">COMMAND PALETTE · CTRL / CMD + K</div><h2>Where should we go?</h2></div><button id="closeCommand">×</button></div><input id="commandSearch" class="input" placeholder="Search pages and actions…" value="${esc(query)}" autofocus><div class="command-list" id="commandResults"></div><div class="agent-privacy-note">Use the keyboard to navigate your workspace. Search does not send anything to the model.</div>`);
  const render=()=>{const q=$('#commandSearch').value.trim().toLowerCase();const rows=commandViews.filter(x=>!q||`${x[1]} ${x[3]}`.toLowerCase().includes(q));$('#commandResults').innerHTML=rows.map(x=>`<button class="command-item" data-nav="${x[0]}"><span>${x[2]}</span><b>${x[1]}</b><small>${x[3]}</small></button>`).join('')||'<div class="empty">No matching workspace command.</div>';};
  $('#commandSearch').oninput=render;$('#closeCommand').onclick=closeModal;render();setTimeout(()=>$('#commandSearch')?.focus(),30);
}
document.addEventListener('click',e=>{const b=e.target.closest('[data-nav], [data-view]');if(!b)return;const view=b.dataset.nav||b.dataset.view;if(view){e.preventDefault();if(b.classList.contains('command-item'))closeModal();if(view==='review'){openStandaloneReviewStudio();return;}setView(view)}},true);
$('#workflowSelect').addEventListener('change',async e=>{state.workflowId=e.target.value;await loadWorkflow();setView('overview')});
$('#newWorkflowBtn').onclick=newWorkflow;ensureWorkflowDeleteButton();$('#mobileMenu').onclick=()=>$('#sidebar').classList.toggle('open');$('#modalBackdrop').onclick=e=>{if(e.target.id==='modalBackdrop')closeModal()};
$('#globalSearch')?.addEventListener('focus',()=>openCommandPalette($('#globalSearch').value));
$('#globalSearch')?.addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();openCommandPalette(e.target.value)}});
document.addEventListener('keydown',e=>{if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='k'){e.preventDefault();openCommandPalette()}if(e.key==='Escape')closeModal()});
$('#openDiagnostics')?.addEventListener('click',openDiagnostics);
document.body.classList.add('dashboard-view-active');
$('#themeToggle')?.addEventListener('click',()=>{document.body.classList.toggle('shadi-light');const theme=document.body.classList.contains('shadi-light')?'light':'dark';try{localStorage.setItem('agentShadiTheme',theme)}catch{}toast(theme==='light'?'Light appearance enabled':'Dark appearance enabled')});
try{if(localStorage.getItem('agentShadiTheme')==='light')document.body.classList.add('shadi-light')}catch{}
startModelStatusMonitor();
(async()=>{try{await refreshBootstrap();setView('overview')}catch(e){$('#content').innerHTML=`<div class="warning-box">Application could not initialize: ${esc(e.message)}. Check the server terminal for details.</div>`}})();
