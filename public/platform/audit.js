'use strict';

(() => {
  const timezone = 'Europe/Istanbul';
  const timestamp = new Intl.DateTimeFormat('tr-TR', {
    day:'numeric', month:'short', year:'numeric', hour:'2-digit', minute:'2-digit', second:'2-digit', timeZone:timezone
  });
  const count = new Intl.NumberFormat('tr-TR');
  const categoryIcons = new Map([
    ['business','business'],['subscription','card'],['plan','box'],['billing','receipt'],
    ['users','users'],['permissions','shield'],['badges','medal'],['notifications','bell'],
    ['announcements','announce'],['support','support'],['integrations','plug']
  ]);
  const environments = new Map([['local','Yerel ortam'],['production','Yayın ortamı']]);
  const idPattern = /^[1-9]\d{0,19}$/;

  function node(tag, className, text) {
    const item = document.createElement(tag);
    if (className) item.className = className;
    if (text) item.textContent = text;
    return item;
  }

  function icon(name) {
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns,'svg');
    const use = document.createElementNS(ns,'use');
    svg.setAttribute('aria-hidden','true');
    svg.setAttribute('viewBox','0 0 24 24');
    use.setAttribute('href','#icon-' + name);
    svg.append(use);
    return svg;
  }

  function time(value) {
    const date = new Date(value);
    if (!value || !Number.isFinite(+date)) return node('span','muted','Tarih bilinmiyor');
    const result = node('time','audit-time',timestamp.format(date));
    result.dateTime = date.toISOString();
    return result;
  }

  function option(value, label) {
    const item = node('option','',label);
    item.value = value;
    return item;
  }

  function fact(list,label,value) {
    const item=node('div');
    const detail=node('dd');
    detail.append(value);
    item.append(node('dt','',label),detail);
    list.append(item);
  }

  function filterButton(label, accessibleLabel, run) {
    const item=node('button','audit-filter-link',label);
    item.type='button';
    item.setAttribute('aria-label',accessibleLabel);
    item.addEventListener('click',run);
    return item;
  }

  function comparisonSide(change, key, label) {
    const side=node('div','audit-diff-side audit-diff-'+key);
    const value=Object.hasOwn(change,key)?change[key]:undefined;
    const text=value===undefined?'Kaydedilmedi':value===null||value===''?'Boş':String(value);
    side.append(node('span','audit-diff-label',label),
      node('span',value==null||value===''?'audit-diff-value audit-diff-unset':'audit-diff-value',text));
    return side;
  }

  function comparison(changes) {
    const table=node('dl','audit-diff');
    for (const change of changes) {
      const row=node('div','audit-diff-field');
      const values=node('dd','audit-diff-values');
      values.append(comparisonSide(change,'before','Eski değer'),comparisonSide(change,'after','Yeni değer'));
      row.append(node('dt','',change.field),values);
      table.append(row);
    }
    return table;
  }

  function create({request,onExpired}) {
    const el = name => document.getElementById('audit-' + name);
    const form = el('filters');
    const typeSelect=el('type');
    const scopeSelect=el('scope');
    const actorField=el('actor');
    const businessField=el('business');
    const list=el('events');
    const download=el('download');
    const limit=el('limit');
    const categoryLabels=new Map();
    const detailRequests=new Set();
    let detailSequence=0;
    let running;
    let active=false;
    let businessId;
    let actorEmail;
    let applied=new URLSearchParams();
    let page=0;
    let pageCursors=[null];
    let nextCursor=null;
    let total=null;
    let resultsReady=false;
    let retry;
    let checkingDownload;

    function report(message) { el('status').textContent=message; }

    function formError(message) {
      el('form-error').textContent=message;
      el('form-error').hidden=!message;
    }

    function setScope() {
      const platform=scopeSelect.value==='platform';
      if (platform) {
        businessField.value='';
        businessId=undefined;
      }
      businessField.disabled=platform;
    }

    function updateTypes(categories,types) {
      if (!Array.isArray(categories) || !Array.isArray(types)) return;
      const current=typeSelect.value;
      categoryLabels.clear();
      const options=[option('all','Tüm işlemler')];
      for (const {key,label} of categories) {
        categoryLabels.set(key,label);
        const group=node('optgroup');
        group.label=label;
        group.append(option(key,label + ' · Tümü'));
        for (const item of types) if (item.category===key) group.append(option(item.key,item.label));
        options.push(group);
      }
      typeSelect.replaceChildren(...options);
      typeSelect.value=[...typeSelect.options].some(item=>item.value===current)?current:'all';
    }

    function readFilters() {
      const from=el('from').value;
      const to=el('to').value;
      if (from && to && from>to) {
        formError('Bitiş tarihi başlangıç tarihinden önce olamaz.');
        el('to').focus();
        return null;
      }
      const query=new URLSearchParams();
      const actor=actorField.value.trim();
      const business=businessField.value.trim();
      if (actorEmail) query.set('actorEmail',actorEmail);
      else if (actor) query.set('actor',actor);
      if (scopeSelect.value!=='all') query.set('scope',scopeSelect.value);
      if (scopeSelect.value!=='platform') {
        if (businessId) query.set('businessId',businessId);
        else if (business) query.set('business',business);
      }
      if (typeSelect.value!=='all') query.set('type',typeSelect.value);
      if (from) query.set('from',from);
      if (to) query.set('to',to);
      formError('');
      return query;
    }

    function applyFilters({focus=false}={}) {
      const query=readFilters();
      if (!active || !query) return;
      applied=query;
      restart({focus});
    }

    function clearFilters({focus = true}={}) {
      form.reset();
      businessId=undefined;
      actorEmail=undefined;
      setScope();
      applyFilters({focus});
    }

    function cancelDetails() {
      for (const controller of detailRequests) controller.abort();
      detailRequests.clear();
    }

    function eventDetail(event, item) {
      const detailId='audit-detail-'+(++detailSequence);
      const trigger=node('button','audit-detail-toggle');
      trigger.type='button';
      trigger.setAttribute('aria-controls',detailId);
      trigger.setAttribute('aria-expanded','false');
      const toggleMark=node('span','audit-detail-chevron');
      toggleMark.append(icon('chevron'));
      trigger.append(node('span','',event.label||'Yönetim işlemi'),toggleMark);

      const panel=node('section','audit-detail');
      panel.id=detailId;
      panel.hidden=true;
      const heading=node('h4','audit-detail-title','Değişen alanlar');
      heading.id=detailId+'-title';
      heading.tabIndex=-1;
      panel.setAttribute('aria-labelledby',heading.id);
      const status=node('p','sr-only');
      status.setAttribute('role','status');
      const content=node('div','audit-detail-content');
      panel.append(heading,status,content);

      let pending;
      let loaded=false;

      async function showChanges(restoreFocus=false) {
        const controller=new AbortController();
        pending=controller;
        detailRequests.add(controller);
        if (restoreFocus) heading.focus();
        content.setAttribute('aria-busy','true');
        content.replaceChildren(node('p','audit-detail-note','Değişiklikler yükleniyor.'));
        status.textContent='Değişiklikler yükleniyor.';
        try {
          const result=await request('/audit?'+new URLSearchParams({event:event.id}),{signal:controller.signal});
          if (controller.signal.aborted) return;
          const {changes,captured}=result;
          if (!Array.isArray(changes)) throw new Error('Invalid audit detail');
          const summary=changes.length
            ? count.format(changes.length)+' alan değişikliği gösteriliyor.'
            : captured?'Bu işlemde alan değeri değişmedi.':'Bu kayıt için alan değerleri saklanmamış.';
          content.replaceChildren(changes.length?comparison(changes):node('p','audit-detail-note',summary));
          status.textContent=summary;
          loaded=true;
        } catch (error) {
          if (controller.signal.aborted || onExpired(error)) return;
          const retryButton=node('button','button','Tekrar dene');
          retryButton.type='button';
          retryButton.addEventListener('click',()=>void showChanges(true));
          const fallback=node('div','audit-detail-error');
          const message=error.status===404?'Bu işlem kaydı artık bulunamıyor.':'Değişiklikler yüklenemedi.';
          fallback.append(node('p','audit-detail-note',message),retryButton);
          content.replaceChildren(fallback);
          status.textContent=message;
        } finally {
          detailRequests.delete(controller);
          if (pending===controller) {
            pending=null;
            content.removeAttribute('aria-busy');
          }
        }
      }

      function toggle() {
        panel.hidden=!panel.hidden;
        trigger.setAttribute('aria-expanded',String(!panel.hidden));
        item.classList.toggle('is-expanded',!panel.hidden);
        if (panel.hidden) {
          pending?.abort();
        } else if (!loaded) {
          void showChanges();
        }
      }

      trigger.addEventListener('click',toggle);
      item.addEventListener('click',click=>{
        const selection=window.getSelection();
        if (click.target.closest('button,a,.audit-detail') || (!selection?.isCollapsed&&item.contains(selection?.anchorNode))) return;
        toggle();
      });
      item.addEventListener('keydown',key=>{
        if (key.key!=='Escape' || panel.hidden || (!panel.contains(key.target) && key.target!==trigger)) return;
        key.preventDefault();
        toggle();
        trigger.focus();
      });
      return {trigger,panel};
    }

    function eventRow(event) {
      const item=node('li','audit-event');
      const mark=node('div','audit-event-icon');
      mark.append(icon(categoryIcons.get(event.category) || 'history'));
      const body=node('div','audit-event-body');
      const header=node('header','audit-event-header');
      const action=node('div','audit-event-title');
      const title=node('h3');
      const detail=eventDetail(event,item);
      title.append(detail.trigger);
      const label = categoryLabels.get(event.category);
      if (label) action.append(node('span','audit-category',label));
      action.append(title);
      header.append(action,time(event.createdAt));
      body.append(header);
      if (event.target) body.append(node('p','audit-target',event.target));

      const info=node('dl','audit-event-info');
      if (event.actorEmail) {
        const actorLabel=event.actorName?event.actorName+' · '+event.actorEmail:event.actorEmail;
        fact(info,'Yönetici',filterButton(actorLabel,event.actorEmail+' yöneticisinin işlemlerini filtrele',()=>{
          actorField.value=event.actorEmail;
          actorEmail=event.actorEmail;
          applyFilters({focus:true});
        }));
      } else {
        fact(info,'Yönetici','Kayıtlı değil');
      }
      const id=String(event.businessId??'');
      const businessName=event.businessName||event.businessSlug||(idPattern.test(id)?'İşletme #'+id:'');
      if (businessName && idPattern.test(id)) {
        fact(info,'İşletme',filterButton(businessName,businessName+' işlemlerini filtrele',()=>{
          scopeSelect.value='business';
          setScope();
          businessField.value=businessName;
          businessId=id;
          applyFilters({focus:true});
        }));
      } else {
        const scopeLabel={business:'İşletme işlemi',selected:'Seçili işletmeler',platform:'Platform geneli'};
        fact(info,'Kapsam',scopeLabel[event.businessScope]||'Platform geneli');
      }
      if (event.environmentScope) fact(info,'Ortam',environments.get(event.environmentScope)||event.environmentScope);
      body.append(info);
      if (event.reason) {
        const reason=node('div','audit-reason');
        reason.append(node('strong','','Gerekçe'),node('p','',event.reason));
        body.append(reason);
      }
      item.append(mark,body,detail.panel);
      return item;
    }

    function syncControls() {
      el('footer').hidden=!resultsReady || (page===0 && !list.children.length);
      el('page').textContent='Sayfa '+count.format(page+1);
      el('previous').disabled=Boolean(running)||page===0;
      el('next').disabled=Boolean(running)||!nextCursor;
      el('refresh').setAttribute('aria-disabled',String(Boolean(running)));
      if (resultsReady) {
        download.href='/api/v1/platform/audit/export'+(applied.size?'?'+applied:'');
        if (checkingDownload) download.setAttribute('aria-disabled','true');
        else download.removeAttribute('aria-disabled');
      } else {
        download.removeAttribute('href');
        download.setAttribute('aria-disabled','true');
      }
    }

    function resetPages() {
      page=0;
      pageCursors=[null];
      nextCursor=null;
      total=null;
      resultsReady=false;
      checkingDownload?.abort();
      checkingDownload=null;
      el('export-error').hidden=true;
      cancelDetails();
      list.replaceChildren();
      el('result-count').hidden=true;
    }

    function restart({focus=false}={}) {
      resetPages();
      void load(0,{before:null,focus});
    }

    async function startDownload(event) {
      event.preventDefault();
      if (!active||!resultsReady||checkingDownload) return;
      const href=download.href;
      const controller=new AbortController();
      checkingDownload=controller;
      el('export-error').hidden=true;
      report('CSV indirme bağlantısı hazırlanıyor.');
      syncControls();
      try {
        const {operator}=await request('/session',{signal:controller.signal});
        if (controller.signal.aborted) return;
        if (!operator) throw Object.assign(new Error(),{status:401});
        if (operator.id) throw Object.assign(new Error(),{status:403});
        window.location.assign(href);
      } catch (error) {
        if (controller.signal.aborted||onExpired(error)) return;
        el('export-error').textContent=error.status===403?'CSV indirmek için ana yönetici olarak giriş yap.':
          'CSV indirme bağlantısı açılamadı. Tekrar dene.';
        el('export-error').hidden=false;
      } finally {
        if (checkingDownload===controller) {
          checkingDownload=null;
          report('');
          syncControls();
        }
      }
    }

    async function load(targetPage,{before,focus=false}) {
      running?.abort();
      const controller=new AbortController();
      running=controller;
      retry=undefined;
      el('error').hidden=true;
      if (!resultsReady) el('empty').hidden=true;
      syncControls();
      el('results').setAttribute('aria-busy','true');
      el('loading').hidden=resultsReady;
      report('Sayfa '+count.format(targetPage+1)+' yükleniyor.');
      const query=new URLSearchParams(applied);
      query.set('limit',limit.value);
      if (before) query.set('before',before);
      try {
        const data=await request('/audit'+(query.size?'?'+query:''),{signal:controller.signal});
        if (running!==controller || controller.signal.aborted || !active) return;
        const events=Array.isArray(data.events)?data.events:[];
        updateTypes(data.categories,data.types);
        cancelDetails();
        list.replaceChildren(...events.map(eventRow));
        page=targetPage;
        pageCursors[targetPage]=before;
        pageCursors.length=targetPage+1;
        nextCursor=data.nextCursor || null;
        if (Number.isSafeInteger(data.total) && data.total>=0) total=data.total;
        resultsReady=true;
        const pageLabel='Sayfa '+count.format(page+1);
        const shown='Bu sayfada '+count.format(events.length)+' kayıt';
        const summary=total===null?shown:'Toplam '+count.format(total)+' kayıt';
        const countLine=el('result-count');
        countLine.replaceChildren(node('strong','audit-result-total',summary));
        if (total!==null && events.length) countLine.append(' · '+shown);
        countLine.hidden=false;
        const empty=!events.length;
        el('empty').hidden=!empty;
        el('empty-title').textContent=page?'Bu sayfada kayıt yok':applied.size?'Eşleşen işlem yok':'İşlem kaydı yok';
        el('empty-message').textContent=page?'Bir önceki sayfaya dönebilirsin.':applied.size?
          'Başka bir tarih aralığı veya filtre ile tekrar ara.':'Yönetim işlemleri kaydedildikçe burada görünecek.';
        el('empty-reset').hidden=Boolean(page)||!applied.size;
        report(pageLabel+'. '+countLine.textContent+'.');
        if (focus) el('results-title').focus();
      } catch (error) {
        if (running!==controller || controller.signal.aborted || !active || onExpired(error)) return;
        retry={targetPage,before};
        el('error-message').textContent=error.publicMessage || 'İşlem geçmişi yüklenemedi.';
        el('error').hidden=false;
        report('');
        if (focus) el('retry').focus();
      } finally {
        if (running===controller) {
          running=null;
          el('loading').hidden=true;
          syncControls();
          el('results').setAttribute('aria-busy','false');
        }
      }
    }

    form.addEventListener('submit', event=>{event.preventDefault();applyFilters({focus:true});});
    actorField.addEventListener('input',()=>{actorEmail=undefined;});
    businessField.addEventListener('input',()=>{businessId=undefined;});
    scopeSelect.addEventListener('change',setScope);
    limit.addEventListener('change',()=>{if(active)restart();});
    el('reset').addEventListener('click',()=>clearFilters());
    el('empty-reset').addEventListener('click',()=>clearFilters());
    el('refresh').addEventListener('click',()=>{if(active&&!running)restart();});
    download.addEventListener('click',startDownload);
    el('retry').addEventListener('click',()=>{
      if(active&&!running&&retry)void load(retry.targetPage,{before:retry.before,focus:true});
    });
    el('previous').addEventListener('click',()=>{
      if(active&&!running&&page>0)void load(page-1,{before:pageCursors[page-1],focus:true});
    });
    el('next').addEventListener('click',()=>{
      if(active&&!running&&nextCursor)void load(page+1,{before:nextCursor,focus:true});
    });

    return {
      open() {
        if (active) return;
        active=true;
        restart();
      },
      clear() {
        active=false;
        running?.abort();
        running=null;
        retry=undefined;
        resetPages();
        form.reset();
        limit.selectedIndex=0;
        categoryLabels.clear();
        typeSelect.replaceChildren(option('all','Tüm işlemler'));
        businessId=undefined;
        actorEmail=undefined;
        applied=new URLSearchParams();
        setScope();
        formError('');
        for (const name of ['loading','empty','error','footer']) el(name).hidden=true;
        el('results').setAttribute('aria-busy','false');
        syncControls();
        report('');
      }
    };
  }

  globalThis.halletPlatformAudit={create};
})();
