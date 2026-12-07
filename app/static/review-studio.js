(() => {
  'use strict';
  const $ = (selector, root=document) => root.querySelector(selector);
  const esc = value => String(value ?? '').replace(/[&<>"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
  const state = {
    workflows: [], workflowId: '', workflow: null, settings: {},
    path: 'live', items: [], total: 0, offset: 0, pageSize: 500, hasMore: false,
    query: '', source: 'all', issue: 'all', sort: 'newest',
    selectedId: null, liveMessage: null, liveRecord: null, prefetchCache: null,
    lastReviewedMessage: null, lastReviewedRecord: null,
    busy: false, awaitingAdvance: false, undoToken: null, toastTimer: null
  };

  async function api(path, options={}) {
    const headers = new Headers(options.headers || {});
    if (options.body && !headers.has('Content-Type')) headers.set('Content-Type','application/json');
    const response = await fetch(path,{...options,headers,cache:'no-store'});
    const type = response.headers.get('content-type') || '';
    let data;
    if (type.includes('application/json')) data = await response.json();
    else data = await response.text();
    if (!response.ok) {
      const message = data && typeof data === 'object' ? (data.detail || data.message) : data;
      throw new Error(String(message || `Request failed (${response.status})`));
    }
    return data;
  }

  function toast(message, error=false) {
    const node=$('#rsToast');
    node.textContent=String(message||'');
    node.classList.toggle('error',!!error);
    node.classList.add('show');
    clearTimeout(state.toastTimer);
    state.toastTimer=setTimeout(()=>node.classList.remove('show'),3600);
  }

  function currentRecord() {
    if (state.path==='live') return state.liveRecord;
    return state.items.find(item=>item.id===state.selectedId) || null;
  }
  function currentMessage() {
    if (state.path==='live' && state.liveRecord && state.liveMessage) return state.liveMessage;
    return state.items.find(item=>item.id===state.selectedId) || null;
  }
  function countLabel(n) { return Number(n||0).toLocaleString(); }
  function directionFor(text) {
    const match=String(text||'').match(/[\u0590-\u08ff]/);
    return match ? 'rtl' : 'ltr';
  }
  function getSchema() {
    return Array.isArray(state.workflow?.config?.fields) ? state.workflow.config.fields : [];
  }
  function setStatus(message, kind='') {
    const node=$('#rsStatus');
    node.textContent=message;
    node.style.color=kind==='error'?'#ff9da7':kind==='good'?'#69e0b7':'';
  }

  async function boot() {
    try {
      state.workflows=await api('/api/workflows');
      if(!state.workflows.length) {
        setStatus('No workflows are available. Create one from the dashboard.','error');
        $('#rsQueueList').innerHTML='<div class="rs-empty-queue">Create a workflow before reviewing messages.</div>';
        return;
      }
      const requested=new URLSearchParams(location.search).get('workflow') || '';
      state.workflowId=state.workflows.some(w=>w.id===requested)?requested:state.workflows[0].id;
      renderWorkflowOptions();
      await loadWorkflow(true);
      bindControls();
    } catch (error) {
      setStatus(error.message,'error');
      toast(error.message,true);
    }
  }

  function renderWorkflowOptions() {
    $('#rsWorkflow').innerHTML=state.workflows.map(w=>`<option value="${esc(w.id)}" ${w.id===state.workflowId?'selected':''}>${esc(w.name)}</option>`).join('');
  }

  async function loadWorkflow(autoStart=false) {
    state.workflow=await api(`/api/workflows/${encodeURIComponent(state.workflowId)}`);
    const settings=state.workflow.config?.review_settings || {};
    state.settings={
      mode:settings.mode==='batch'?'batch':'guided',
      processing_path:settings.processing_path==='live'?'live':'processed',
      auto_advance:settings.auto_advance!==false,
      confirm_bulk:settings.confirm_bulk!==false,
      page_size:Math.max(10,Math.min(500,Number(settings.page_size)||500)),
      sort:settings.sort||'newest'
    };
    state.path=state.settings.processing_path;
    state.pageSize=state.settings.page_size;
    state.sort=state.settings.sort;
    $('#rsWorkflow').value=state.workflowId;
    $('#rsPath').value=state.path;
    $('#rsAdvance').value=String(state.settings.auto_advance);
    $('#rsPageSize').value=String(state.pageSize);
    $('#rsMode').textContent=state.path==='live'?'AUTO-EXTRACT':'REVIEW RESULTS';
    await loadQueue({autoExtract:autoStart && state.path==='live'});
  }

  async function saveSettings(patch={}) {
    state.settings={...state.settings,...patch};
    const body={
      enabled:state.workflow.config?.review_mode!==false,
      mode:state.settings.mode||'guided',
      processing_path:state.path,
      auto_advance:state.settings.auto_advance!==false,
      confirm_bulk:state.settings.confirm_bulk!==false,
      page_size:state.pageSize,
      sort:state.sort
    };
    await api(`/api/workflows/${encodeURIComponent(state.workflowId)}/review/settings`,{
      method:'PUT',body:JSON.stringify(body)
    });
  }

  function queueKey(offset) {
    return [state.workflowId,state.path,offset,state.pageSize,state.query,state.source,state.issue,state.sort].join('|');
  }
  function queueRequestUrl(offset) {
    if(state.path==='live') {
      const params=new URLSearchParams({limit:String(state.pageSize),offset:String(offset),q:state.query,source:state.source});
      return `/api/workflows/${encodeURIComponent(state.workflowId)}/review/live/queue?${params}`;
    }
    const params=new URLSearchParams({
      limit:String(state.pageSize),offset:String(offset),q:state.query,source:state.source,
      issue:state.issue,sort:state.sort
    });
    return `/api/workflows/${encodeURIComponent(state.workflowId)}/review/queue?${params}`;
  }
  async function fetchQueuePage(offset) {
    return api(queueRequestUrl(offset));
  }
  function prefetchNextPage() {
    if(!state.hasMore) { state.prefetchCache=null; return; }
    const offset=state.offset+state.pageSize;
    const key=queueKey(offset);
    if(state.prefetchCache?.key===key) return;
    state.prefetchCache={key,promise:fetchQueuePage(offset).catch(error=>({__prefetchError:error}))};
  }

  async function loadQueue({autoExtract=false,keepSelection=false}={}) {
    if(!state.workflowId) return;
    const currentKey=queueKey(state.offset);
    let data;
    if(state.prefetchCache?.key===currentKey) {
      data=await state.prefetchCache.promise;
      state.prefetchCache=null;
      if(data?.__prefetchError) data=await fetchQueuePage(state.offset);
    } else {
      state.prefetchCache=null;
      data=await fetchQueuePage(state.offset);
    }
    if(state.path==='live') {
      state.items=data.items||[];
      state.total=Number(data.total||0);
      state.hasMore=!!data.has_more;
      state.sources=data.sources||[];
      if(!keepSelection || !state.items.some(x=>x.id===state.selectedId)) {
        state.selectedId=state.awaitingAdvance?null:(state.items[0]?.id||null);
      }
    } else {
      state.items=data.items||[];
      state.total=Number(data.total||0);
      state.hasMore=!!data.has_more;
      state.sources=data.sources||[];
      if(!keepSelection || !state.items.some(x=>x.id===state.selectedId)) {
        state.selectedId=state.items[0]?.id||null;
      }
    }
    const sourceSelect=$('#rsSource');
    const oldSource=state.source;
    sourceSelect.innerHTML='<option value="all">All sources</option>'+(state.sources||[]).map(source=>`<option value="${esc(source)}">${esc(source)}</option>`).join('');
    sourceSelect.value=(state.sources||[]).includes(oldSource)?oldSource:'all';
    if(sourceSelect.value==='all') state.source='all';
    await refreshStats();
    render();
    prefetchNextPage();
    if(autoExtract && state.path==='live' && !state.awaitingAdvance) {
      const message=currentMessage();
      if(message && ['queued','failed','interrupted'].includes(message.status)) await extractSelected();
    }
  }

  async function refreshStats() {
    const counts=state.workflow?.counts||{};
    $('#rsNeedsReview').textContent=countLabel(counts.review);
    $('#rsApproved').textContent=countLabel(counts.approved);
    $('#rsMessages').textContent=countLabel(counts.messages);
    $('#rsQueueCount').textContent=countLabel(state.total);
    $('#rsQueueLabel').textContent=state.path==='live'?'RAW QUEUE':'REVIEW QUEUE';
    $('#rsQueueHint').textContent=state.path==='live'?'Not yet extracted':'Filtered pending records';
    $('#rsQueueTitle').textContent=state.path==='live'?'Raw messages':'Records';
  }

  function renderQueue() {
    const list=$('#rsQueueList');
    if(!state.items.length) {
      list.innerHTML='<div class="rs-empty-queue">No items in this queue.<br>Clear filters or choose another pipeline.</div>';
      return;
    }
    list.innerHTML=state.items.map((item,index)=>{
      const active=state.path==='live'
        ? (state.liveRecord && state.liveMessage?.id===item.id) || state.selectedId===item.id
        : state.selectedId===item.id;
      const title=state.path==='live' ? item.raw_text : Object.entries(item.data||{}).filter(([,v])=>v!==null&&v!=='').slice(0,2).map(([k,v])=>`${k}: ${typeof v==='object'?JSON.stringify(v):v}`).join(' · ');
      const status=state.path==='live'?(item.status||'queued'):`${Math.round((Number(item.confidence)||0)*100)}% confidence`;
      const dot=state.path==='live'
        ? (item.status==='failed'||item.status==='interrupted'?'error':item.status==='processing'?'busy':'')
        : ((item.errors||[]).length?'error':(item.warnings||[]).length?'warning':'success');
      return `<button type="button" class="rs-queue-item ${active?'active':''}" data-item-id="${esc(item.id)}" data-index="${index}">
        <span class="rs-row-number">${String(state.offset+index+1).padStart(2,'0')}</span>
        <span class="rs-row-copy"><b dir="auto">${esc(title||'Unclassified / empty message')}</b>
          <small dir="auto">${esc(item.source||'Unknown source')} · ${esc(item.source_group_label||'No group')} · ${esc(item.posted_at||'No date')}</small>
          <span class="rs-row-tags"><i class="rs-dot ${dot}"></i>${esc(status)}${item.error?` · ${esc(item.error.slice(0,64))}`:''}</span>
        </span>
      </button>`;
    }).join('');
    list.querySelectorAll('[data-item-id]').forEach(button=>{
      button.addEventListener('click',()=>selectItem(button.dataset.itemId));
    });
  }

  function renderSource(message) {
    $('#rsSourceMeta').innerHTML=message?[
      message.source||'Unknown source',message.source_group_label||'No group',
      message.posted_at||'Date unavailable',message.status||''
    ].filter(Boolean).map(x=>`<span dir="auto">${esc(x)}</span>`).join(''):'';
    const raw=message?.raw_text||'';
    const textNode=$('#rsSourceText');
    textNode.textContent=raw||'Choose a message from the queue.';
    textNode.setAttribute('dir','auto');
    textNode.classList.toggle('empty',!raw);
    $('#rsSourceReference').textContent=message?.source_ref?`Source reference · ${message.source_ref}`:'';
    $('#rsSourceState').textContent=message?(message.status==='processing'?'PROCESSING':message.status==='failed'?'RETRY NEEDED':'SOURCE LOADED'):'No item selected';
  }

  function fieldValueText(value,type) {
    if(value===null||value===undefined) return '';
    if(type==='object'||type==='array'||typeof value==='object') return JSON.stringify(value,null,2);
    return String(value);
  }
  function renderField(field,key,value,provenance) {
    const type=String(field.type||'string').toLowerCase();
    const label=field.label||key;
    const required=field.required?' · required':'';
    const valueText=fieldValueText(value,type);
    const source=provenance?.[key]||'Not attributed';
    let control='';
    if(type==='boolean') {
      const selected=value===true?'true':value===false?'false':'';
      control=`<select data-field="${esc(key)}" data-type="${esc(type)}"><option value="" ${selected===''?'selected':''}>Not set</option><option value="true" ${selected==='true'?'selected':''}>True</option><option value="false" ${selected==='false'?'selected':''}>False</option></select>`;
    } else if(type==='array'||type==='object') {
      control=`<textarea data-field="${esc(key)}" data-type="${esc(type)}" spellcheck="false" dir="auto">${esc(valueText)}</textarea>`;
    } else {
      control=`<input data-field="${esc(key)}" data-type="${esc(type)}" type="text" inputmode="${type==='number'||type==='integer'?'decimal':'text'}" dir="auto" value="${esc(valueText)}">`;
    }
    return `<label class="rs-field"><span class="rs-field-head"><b dir="auto">${esc(label)}${required}</b><span class="rs-field-source" title="${esc(source)}">${esc(source)}</span></span>${control}${field.description?`<small class="rs-field-description">${esc(field.description)}</small>`:''}</label>`;
  }

  function renderFields(record) {
    const list=$('#rsFieldsList');
    if(!record) {
      list.innerHTML='<div class="rs-empty-fields">Waiting for the extracted result.<br>Raw source text stays visible while Shadi processes it.</div>';
      $('#rsFieldsTitle').textContent='Extracted fields';
      $('#rsConfidence').textContent='—';
      $('#rsSave').disabled=true;$('#rsReject').disabled=true;$('#rsApprove').disabled=true;
      return;
    }
    const schema=getSchema();
    const schemaMap=new Map(schema.filter(f=>f?.name).map(f=>[String(f.name),f]));
    const keys=[...schema.filter(f=>f?.name).map(f=>String(f.name)),...Object.keys(record.data||{}).filter(k=>!schemaMap.has(k))];
    list.innerHTML=keys.length?keys.map(key=>renderField(
      schemaMap.get(key)||{name:key,label:key,type:Array.isArray(record.data?.[key])?'array':typeof record.data?.[key]},
      key,record.data?.[key],record.provenance||{}
    )).join(''):'<div class="rs-empty-fields">This workflow has no configured fields.</div>';
    $('#rsFieldsTitle').textContent=`Extracted fields · ${keys.length}`;
    $('#rsConfidence').textContent=`${Math.round((Number(record.confidence)||0)*100)}% confidence`;
    $('#rsSave').disabled=false;$('#rsReject').disabled=false;$('#rsApprove').disabled=false;
  }

  function renderAlerts(record) {
    const messages=[];
    for(const error of record?.errors||[]) messages.push(`<div class="rs-alert error" dir="auto">${esc(error)}</div>`);
    for(const warning of record?.warnings||[]) messages.push(`<div class="rs-alert warning" dir="auto">${esc(warning)}</div>`);
    $('#rsAlerts').innerHTML=messages.join('');
  }

  function render() {
    const message=currentMessage();
    const record=currentRecord();
    renderQueue();
    renderSource(message);
    renderFields(record);
    renderAlerts(record);
    $('#rsMode').textContent=state.path==='live'?'AUTO-EXTRACT':'REVIEW RESULTS';
    $('#rsPath').value=state.path;
    $('#rsAdvance').value=String(state.settings.auto_advance!==false);
    $('#rsPageSize').value=String(state.pageSize);
    $('#rsUndo').disabled=!state.undoToken;
    $('#rsPrev').disabled=state.offset<=0;
    $('#rsNext').disabled=!state.hasMore;
    $('#rsQueuePosition').textContent=state.total?`${countLabel(state.offset+1)}–${countLabel(state.offset+state.items.length)} of ${countLabel(state.total)}`:'0 items';
    const work=$('#rsWorkState');
    if(state.busy) {
      work.hidden=false;work.className='rs-work-state busy';work.textContent='Shadi is extracting this message. One request is in flight; the complete result will appear here when the worker finishes.';
    } else if(state.awaitingAdvance) {
      work.hidden=false;work.className='rs-work-state';work.textContent='Decision saved. Auto-advance is off; continue when you are ready.';
    } else if(state.error) {
      work.hidden=false;work.className='rs-work-state error';work.innerHTML=`${esc(state.error)} ${state.path==='live'?'<button type="button" class="rs-button rs-secondary" id="rsRetry">Retry with AI <kbd>X</kbd></button>':''}`;
      $('#rsRetry')?.addEventListener('click',extractSelected);
    } else {
      work.hidden=true;work.textContent='';
    }
    const isLive=state.path==='live';
    const hasRecord=!!record;
    $('#rsSave').disabled=!hasRecord||state.busy;
    $('#rsReject').disabled=!hasRecord||state.busy;
    $('#rsApprove').disabled=!hasRecord||state.busy;
    $('#rsContinue').hidden=!(isLive&&state.awaitingAdvance);
    $('#rsContinue').disabled=state.busy;
    $('#rsSave').innerHTML='Save edits <kbd>S</kbd>';
    $('#rsReject').innerHTML=`Reject <kbd>R</kbd>`;
    $('#rsApprove').innerHTML=`Approve <kbd>A</kbd>`;
  }

  async function selectItem(id) {
    if(state.busy) { toast('The current extraction is still running.','error');return; }
    if(state.path==='live' && state.liveRecord) { toast('Approve or reject the extracted result before moving to another message.','error');return; }
    const item=state.items.find(x=>x.id===id);
    if(!item) return;
    state.selectedId=id;state.awaitingAdvance=false;state.error='';
    state.liveMessage=null;state.liveRecord=null;
    render();
    if(state.path==='live' && ['queued','failed','interrupted'].includes(item.status)) await extractSelected();
  }

  async function extractSelected() {
    if(state.busy||state.path!=='live'||state.liveRecord) return;
    const message=state.items.find(x=>x.id===state.selectedId);
    if(!message) { setStatus('Queue is empty.','');return; }
    if(message.status==='processing') {
      state.error='This message is already marked as processing. Refresh the workspace after the active request finishes.';
      render();return;
    }
    state.busy=true;state.error='';state.liveMessage=message;message.status='processing';render();
    setStatus('AI extraction running · waiting for complete result');
    try {
      const result=await api(`/api/workflows/${encodeURIComponent(state.workflowId)}/review/live/${encodeURIComponent(message.id)}/extract`,{method:'POST'});
      state.liveRecord=result.record;
      state.liveMessage=message;
      state.lastReviewedRecord=result.record;
      state.lastReviewedMessage=message;
      state.busy=false;state.error='';
      message.status='processed';
      setStatus('Extraction complete · review the fields','good');
      render();
    } catch(error) {
      state.busy=false;state.error=error.message;
      message.status='failed';message.error=error.message;
      setStatus('Extraction failed · retry is available','error');
      render();
      toast(error.message,true);
    }
  }

  function readFormData(record) {
    const data={...(record.data||{})};
    for(const control of $('#rsFieldsList').querySelectorAll('[data-field]')) {
      const key=control.dataset.field,type=control.dataset.type||'string',raw=String(control.value??'').trim();
      if(!raw) { data[key]=null;continue; }
      if(type==='boolean') { data[key]=raw==='true';continue; }
      if(type==='array'||type==='object') {
        let parsed;
        try { parsed=JSON.parse(raw); } catch { throw new Error(`${key}: enter valid JSON.`); }
        if(type==='array'&&!Array.isArray(parsed)) throw new Error(`${key}: enter a JSON array.`);
        if(type==='object'&&(!parsed||Array.isArray(parsed)||typeof parsed!=='object')) throw new Error(`${key}: enter a JSON object.`);
        data[key]=parsed;continue;
      }
      if(type==='integer'||type==='number') {
        const normalized=raw.replace(/[۰-۹٠-٩]/g,d=>String('۰۱۲۳۴۵۶۷۸۹٠١٢٣٤٥٦٧٨٩'.indexOf(d)%10));
        const number=Number(normalized);
        if(!Number.isFinite(number)) throw new Error(`${key}: enter a valid number.`);
        if(type==='integer'&&!Number.isInteger(number)) throw new Error(`${key}: enter a whole number.`);
        data[key]=number;continue;
      }
      data[key]=raw;
    }
    return data;
  }

  async function saveRecord() {
    const record=currentRecord();
    if(!record||state.busy) return;
    try {
      const data=readFormData(record);
      const result=await api(`/api/records/${encodeURIComponent(record.id)}`,{method:'PUT',body:JSON.stringify({data})});
      record.data=result.data||data;
      record.errors=result.errors||[];
      record.provenance={...(record.provenance||{})};
      Object.keys(result.changed||{}).forEach(key=>record.provenance[key]='Manual correction');
      state.undoToken=result.undo_token||state.undoToken;
      state.lastReviewedRecord=record;
      render();
      toast(`Saved ${Object.keys(result.changed||{}).length} field correction(s).`,'');
      setStatus('Changes saved to correction history','good');
    } catch(error) {
      toast(error.message,true);setStatus(error.message,'error');
    }
  }

  async function decide(action) {
    const record=currentRecord();
    if(!record||state.busy) return;
    try {
      const result=await api(`/api/records/${encodeURIComponent(record.id)}/${action}`,{
        method:'POST',
        ...(action==='reject'?{body:JSON.stringify({reason:'Rejected from standalone Review Studio'})}:{})
      });
      state.undoToken=result.undo_token||state.undoToken;
      state.lastReviewedRecord=record;
      state.lastReviewedMessage=currentMessage();
      state.error='';state.busy=false;
      toast(action==='approve'?'Record approved.':'Record rejected.');
      if(state.path==='live') {
        state.liveRecord=null;state.liveMessage=null;state.selectedId=null;
        if(state.settings.auto_advance!==false) {
          state.awaitingAdvance=false;state.offset=0;
          await loadQueue({autoExtract:true});
        } else {
          state.awaitingAdvance=true;
          await loadQueue({autoExtract:false});
        }
      } else {
        state.selectedId=null;
        await loadQueue({autoExtract:false});
      }
      await refreshWorkflowStats();
    } catch(error) {
      toast(error.message,true);setStatus(error.message,'error');
    }
  }

  async function refreshWorkflowStats() {
    state.workflow=await api(`/api/workflows/${encodeURIComponent(state.workflowId)}`);
    await refreshStats();
    $('#rsQueueCount').textContent=countLabel(state.total);
    render();
  }

  async function continueNext() {
    if(state.busy) return;
    state.awaitingAdvance=false;
    state.liveRecord=null;state.liveMessage=null;state.selectedId=null;
    state.error='';state.offset=0;
    await loadQueue({autoExtract:true});
  }

  async function undoLast() {
    if(!state.undoToken) return;
    try {
      const result=await api(`/api/workflows/${encodeURIComponent(state.workflowId)}/quality/undo`,{
        method:'POST',body:JSON.stringify({undo_token:state.undoToken})
      });
      state.undoToken=null;
      toast(`Undo restored ${result.restored||0} previous change(s).`);
      if(state.path==='live' && state.lastReviewedRecord && state.lastReviewedMessage) {
        state.liveRecord=state.lastReviewedRecord;
        state.liveMessage=state.lastReviewedMessage;
        state.selectedId=state.lastReviewedMessage.id;
        state.awaitingAdvance=false;
        state.error='';
        await refreshWorkflowStats();
      } else {
        state.selectedId=null;state.awaitingAdvance=false;
        await loadQueue({autoExtract:false});
        await refreshWorkflowStats();
      }
      setStatus('Last action undone','good');
    } catch(error) {
      toast(error.message,true);setStatus(error.message,'error');
    }
  }

  async function changePath(path) {
    if(!['live','processed'].includes(path) || path===state.path) return;
    if(state.busy) { $('#rsPath').value=state.path;toast('Wait for the current extraction to finish.','error');return; }
    if(state.liveRecord) {
      $('#rsPath').value=state.path;
      toast('Approve or reject the current extracted result before changing pipelines.','error');return;
    }
    state.path=path;state.offset=0;state.selectedId=null;state.awaitingAdvance=false;state.liveMessage=null;state.liveRecord=null;state.error='';
    try {
      await saveSettings({processing_path:path});
      state.workflow.config.review_settings={...state.workflow.config.review_settings,processing_path:path};
      $('#rsMode').textContent=path==='live'?'AUTO-EXTRACT':'REVIEW RESULTS';
      await loadQueue({autoExtract:path==='live'});
    } catch(error) {
      toast(error.message,true);
    }
  }

  async function applyFilters() {
    state.query=$('#rsSearch').value.trim();
    state.source=$('#rsSource').value||'all';
    state.issue=$('#rsIssue').value||'all';
    state.offset=0;state.selectedId=null;
    await loadQueue({autoExtract:state.path==='live'});
  }

  function bindControls() {
    $('#rsWorkflow').addEventListener('change',async event=>{
      if(state.busy||state.liveRecord){$('#rsWorkflow').value=state.workflowId;toast('Finish the current review before switching workflows.','error');return;}
      state.workflowId=event.target.value;state.offset=0;state.selectedId=null;state.liveMessage=null;state.liveRecord=null;state.awaitingAdvance=false;
      await loadWorkflow(true);
      const url=new URL(location.href);url.searchParams.set('workflow',state.workflowId);history.replaceState(null,'',url);
    });
    $('#rsPath').addEventListener('change',event=>changePath(event.target.value));
    $('#rsAdvance').addEventListener('change',async event=>{
      state.settings.auto_advance=event.target.value==='true';
      try { await saveSettings({auto_advance:state.settings.auto_advance});toast('Advance preference saved.'); }
      catch(error){toast(error.message,true);}
    });
    $('#rsPageSize').addEventListener('change',async event=>{
      state.pageSize=Number(event.target.value)||500;state.offset=0;
      try{await saveSettings({});await loadQueue({autoExtract:false});}catch(error){toast(error.message,true);}
    });
    $('#rsApply').addEventListener('click',applyFilters);
    $('#rsSearch').addEventListener('keydown',event=>{if(event.key==='Enter'){event.preventDefault();applyFilters();}});
    $('#rsClear').addEventListener('click',async()=>{
      state.query='';state.source='all';state.issue='all';state.offset=0;state.selectedId=null;
      $('#rsSearch').value='';$('#rsSource').value='all';$('#rsIssue').value='all';
      await loadQueue({autoExtract:state.path==='live'});
    });
    $('#rsPrev').addEventListener('click',async()=>{if(state.offset<=0)return;state.offset=Math.max(0,state.offset-state.pageSize);state.selectedId=null;await loadQueue({autoExtract:state.path==='live'});});
    $('#rsNext').addEventListener('click',async()=>{if(!state.hasMore)return;state.offset+=state.pageSize;state.selectedId=null;await loadQueue({autoExtract:state.path==='live'});});
    $('#rsUndo').addEventListener('click',undoLast);
    $('#rsRefresh').addEventListener('click',async()=>{state.error='';await loadWorkflow(state.path==='live'&&!state.liveRecord);});
    $('#rsSave').addEventListener('click',saveRecord);
    $('#rsReject').addEventListener('click',()=>decide('reject'));
    $('#rsApprove').addEventListener('click',()=>decide('approve'));
    $('#rsContinue').addEventListener('click',continueNext);
  }

  function isTypingTarget(target) {
    if(!target) return false;
    const tag=target.tagName?.toLowerCase();
    return ['input','textarea','select'].includes(tag)||target.isContentEditable;
  }
  document.addEventListener('keydown',event=>{
    if(event.altKey||event.isComposing||event.repeat) return;
    if(isTypingTarget(document.activeElement)) {
      if((event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==='s') { event.preventDefault();saveRecord(); }
      else if((event.ctrlKey||event.metaKey)&&event.key==='Enter') { event.preventDefault();saveRecord(); }
      return;
    }
    if(event.ctrlKey||event.metaKey) {
      if(event.key.toLowerCase()==='s'||event.key==='Enter') { event.preventDefault();saveRecord(); }
      return;
    }
    const key=event.key.toLowerCase();
    if(key==='j'||event.key==='ArrowDown') { event.preventDefault();moveSelection(1); }
    else if(key==='k'||event.key==='ArrowUp') { event.preventDefault();moveSelection(-1); }
    else if(key==='a') { event.preventDefault();decide('approve'); }
    else if(key==='r') { event.preventDefault();decide('reject'); }
    else if(key==='s') { event.preventDefault();saveRecord(); }
    else if(key==='e') { event.preventDefault();$('#rsFieldsList [data-field]')?.focus(); }
    else if(key==='u') { event.preventDefault();undoLast(); }
    else if(key==='n'&&state.awaitingAdvance) { event.preventDefault();continueNext(); }
    else if(key==='x'&&state.path==='live'&&state.error) { event.preventDefault();extractSelected(); }
    else if(key==='Enter'&&state.awaitingAdvance) { event.preventDefault();continueNext(); }
  });

  async function moveSelection(delta) {
    if(state.busy||state.liveRecord||!state.items.length) return;
    let index=state.items.findIndex(item=>item.id===state.selectedId);
    index=index<0?0:index+delta;
    if(index>=state.items.length) {
      if(state.hasMore){state.offset+=state.pageSize;state.selectedId=null;await loadQueue({autoExtract:state.path==='live'});}
      return;
    }
    if(index<0) {
      if(state.offset>0){state.offset=Math.max(0,state.offset-state.pageSize);state.selectedId=null;await loadQueue({autoExtract:state.path==='live'});}
      return;
    }
    await selectItem(state.items[index].id);
  }

  boot();
})();
