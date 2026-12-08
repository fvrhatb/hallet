'use strict';

(() => {
  const scopes = {business:'İşletme',staff:'Personel'};
  const badgeVisuals={auto:'Otomatik',ember:'Kor',copper:'Bakır',gold:'Altın',amethyst:'Ametist',aurora:'Kuzey ışığı',crown:'Taç'};
  const number = new Intl.NumberFormat('tr-TR');
  const timestamp = new Intl.DateTimeFormat('tr-TR',{dateStyle:'medium',timeStyle:'short',timeZone:'Europe/Istanbul'});
  const idPattern = /^[1-9]\d{0,19}$/;

  function node(tag,className,text){
    const item=document.createElement(tag);
    if(className)item.className=className;
    if(text!==undefined)item.textContent=text;
    return item;
  }

  function button(text,className='button'){
    const item=node('button',className,text);
    item.type='button';
    return item;
  }

  function input(type,{min,max,value,readonly=false,label}){
    const item=node('input');
    item.type=type;
    item.required=true;
    item.value=value;
    if(type==='number'){
      item.min=min;
      item.max=max;
      item.step=1;
      item.readOnly=readonly;
    }else{
      item.maxLength=max;
      item.placeholder='Seviye adı';
    }
    if(label)item.setAttribute('aria-label',label);
    return item;
  }

  function labeled(text,control){
    const label=node('label');
    label.append(node('span','',text),control);
    return label;
  }

  function option(value,text){
    const item=node('option','',text);
    item.value=String(value);
    return item;
  }

  function displayBadge(target,text,enabled){
    target.textContent=text;
    target.dataset.enabled=String(enabled);
  }

  function scoreCard(row,total,business=false){
    const card=node('div',business?'levels-score levels-score-business':'levels-score');
    const head=node('div','levels-score-head');
    const identity=node('div','levels-score-identity');
    identity.append(node(business?'h3':'strong','',business?'İşletme puanı':row.name));
    if(!business&&!row.active)identity.append(node('span','muted','Pasif personel'));
    const rank=node('div','levels-score-rank');
    const badge=globalThis.halletLevelBadges?.create({number:row.level.number,total});
    if(badge)rank.append(badge);
    rank.append(node('span','levels-rank',`Seviye ${number.format(row.level.number)} · ${row.level.name}`));
    head.append(identity,rank);
    const points=node('strong','levels-points',number.format(row.points)+' puan');
    const facts=node('dl','levels-score-facts');
    const values=[['Tamamlanan randevu',row.completedAppointments],['Aktif gün',row.activeDays],['Puan düzeltmesi',row.adjustmentPoints]];
    for(const [label,value] of values){
      const fact=node('div');
      fact.append(node('dt','',label),node('dd','',number.format(value)));
      facts.append(fact);
    }
    card.append(head,points,facts);
    const {minimumPoints,nextPoints}=row.level;
    if(nextPoints==null){
      card.append(node('p','levels-progress-note','En üst seviyede'));
    }else{
      const progress=node('progress');
      progress.max=nextPoints-minimumPoints;
      progress.value=Math.max(0,row.points-minimumPoints);
      const target='Sonraki seviyeye '+number.format(Math.max(0,nextPoints-row.points))+' puan';
      progress.setAttribute('aria-label',target);
      card.append(progress,node('p','levels-progress-note',target));
    }
    return card;
  }

  function historyRow(row){
    const li=node('li','levels-history-row');
    const value=node('strong','',`${row.points>0?'+':''}${number.format(row.points)} puan`);
    const content=node('div');
    const date=new Date(row.createdAt);
    const meta=node('p','muted');
    if(Number.isFinite(+date)){
      const time=node('time','',timestamp.format(date));
      time.dateTime=date.toISOString();
      meta.append(time,' · ');
    }
    meta.append(row.actorEmail||'');
    content.append(node('strong','',row.staffName||(row.staffId?'Personel #'+row.staffId:'İşletme')),node('p','',row.reason),meta);
    li.append(content,value);
    return li;
  }

  function create({request,onExpired}){
    const el=key=>document.getElementById('levels-'+key);
    const ruleForms=new Map();
    const badgeForms=new Map();
    const businesses=new Map();
    const list=el('business-list');
    let active=false,config,detail,selected,query='',nextCursor=null,failedList;
    let listRequest,detailRequest,mutationRequest,adjustmentRetry;
    let badgeCatalog,badgeRequest;

    function report(text){el('status').textContent=text;}

    function feedback(key,text='',isError=false){
      const target=el(key+'-feedback');
      target.textContent=text;
      target.hidden=!text;
      target.classList.toggle('error-text',isError);
    }

    function errorMessage(error,fallback){return error.publicMessage||fallback;}

    function badgeValues(badge){
      const fields=badgeForms.get(badge.id);
      return {id:badge.id,name:fields.name.value.trim(),visual:fields.visual.value,unlockLevel:Number(fields.unlock.value)};
    }

    function badgeDrafts(){
      const drafts=new Map();
      for(const badge of badgeCatalog?.badges??[]){
        const draft=badgeValues(badge);
        const fields=['name','visual','unlockLevel'].filter(key=>draft[key]!==badge[key]);
        if(fields.length)drafts.set(badge.id,Object.fromEntries(fields.map(key=>[key,draft[key]])));
      }
      return drafts;
    }

    function renderBadge(badge,draft){
      const values={...badge,...draft};
      const label='Rozet '+number.format(badge.id);
      const card=node('div','levels-badge-editor-card');
      const preview=node('div','levels-badge-preview');
      const name=input('text',{max:40,value:values.name,label:label+' adı'});
      name.placeholder='Rozet adı';
      const visual=node('select');
      visual.setAttribute('aria-label',label+' görseli');
      visual.append(...Object.entries(badgeVisuals).map(([key,title])=>option(key,title)));
      visual.value=values.visual;
      const unlock=node('select');
      unlock.required=true;
      unlock.setAttribute('aria-label',label+' açılma seviyesi');
      unlock.append(option('','Seviye seç'),...badgeCatalog.levels.map(level=>option(level.number,`Seviye ${number.format(level.number)} · ${level.name}`)));
      unlock.value=String(values.unlockLevel);

      function updatePreview(){
        const level=badgeCatalog.levels.find(entry=>entry.number===Number(unlock.value));
        const graphic=globalThis.halletLevelBadges?.create({number:level?.number??badge.unlockLevel,
          total:badgeCatalog.levels.length,visual:visual.value,earned:true});
        const identity=node('div','levels-badge-preview-label');
        identity.append(node('strong','',name.value.trim()||label),node('span','',
          level?`Seviye ${number.format(level.number)} · ${number.format(level.points)} puan`:'Açılma seviyesi seç'));
        preview.replaceChildren(...(graphic?[graphic,identity]:[identity]));
      }

      name.addEventListener('input',updatePreview);
      visual.addEventListener('change',updatePreview);
      unlock.addEventListener('change',updatePreview);
      card.append(preview,labeled('Rozet adı',name),labeled('Görsel',visual),labeled('Açılma seviyesi',unlock));
      badgeForms.set(badge.id,{name,visual,unlock});
      updatePreview();
      return card;
    }

    function showBadges(result,drafts=new Map()){
      badgeCatalog=result;
      badgeForms.clear();
      el('badge-editor').replaceChildren(...result.badges.map(badge=>renderBadge(badge,drafts.get(badge.id))));
      el('badges-empty').hidden=result.badges.length>0;
      el('badges-save').hidden=!result.badges.length;
      el('badges-error').hidden=true;
      el('badges-conflict').hidden=true;
      el('badges-form').hidden=false;
    }

    async function loadBadges({focus=false,preserveRevision}={}){
      badgeRequest?.abort();
      const controller=new AbortController();
      badgeRequest=controller;
      const drafts=preserveRevision===undefined?new Map():badgeDrafts();
      el('badges-loading').hidden=false;
      el('badges-error').hidden=true;
      el('badges-panel').setAttribute('aria-busy','true');
      sync();
      try{
        const result=await request('/levels/badges',{signal:controller.signal});
        if(controller.signal.aborted)return;
        showBadges(result,result.revision===preserveRevision?drafts:undefined);
        if(focus)el('badges-title').focus();
      }catch(error){
        if(controller.signal.aborted||onExpired(error))return;
        el('badges-error-text').textContent=errorMessage(error,'Rozetler yüklenemedi.');
        el('badges-error').hidden=false;
        if(focus)el('badges-retry').focus();
      }finally{
        if(badgeRequest===controller){
          badgeRequest=null;
          el('badges-loading').hidden=true;
          el('badges-panel').removeAttribute('aria-busy');
          sync();
        }
      }
    }

    function showList(){
      list.replaceChildren(...[...businesses.values()].map(business=>{
        const item=node('li');
        const select=button('','levels-business-button');
        select.dataset.id=String(business.id);
        select.setAttribute('aria-controls','levels-detail');
        select.setAttribute('aria-pressed',String(String(business.id)===selected));
        const identity=node('span','levels-business-label');
        identity.append(node('strong','',business.name),node('span','muted','/s/'+business.slug));
        const state=node('span','levels-badge');
        displayBadge(state,business.enabled?'Seviye açık':'Seviye kapalı',business.enabled);
        select.append(identity,state);
        item.append(select);
        return item;
      }));
    }

    function renderRules(group){
      const block=node('section','levels-rule-box');
      const heading=node('h3','',scopes[group]);
      heading.id='levels-rule-'+group;
      block.setAttribute('aria-labelledby',heading.id);
      const weights=node('div','levels-weights');
      const rule=config[group];
      const appointments=input('number',{min:0,max:1000,value:rule.appointmentPoints});
      const days=input('number',{min:0,max:1000,value:rule.activeDayPoints});
      weights.append(labeled('Randevu başına puan',appointments),labeled('Aktif gün başına puan',days));
      const thresholds=node('ol','levels-thresholds');
      const add=button('Seviye ekle','button levels-add');

      function renderControls(){
        const items=[...thresholds.children];
        add.disabled=items.length>=12;
        items.forEach((row,index)=>{
          const fields=row.querySelectorAll('input');
          row.querySelector('span').textContent=String(index+1);
          fields[0].setAttribute('aria-label',`${scopes[group]} ${index+1}. seviye adı`);
          fields[1].setAttribute('aria-label',`${scopes[group]} ${index+1}. seviye puan eşiği`);
          const remove=row.querySelector('button');
          remove.setAttribute('aria-label',`${scopes[group]} ${index+1}. seviyeyi kaldır`);
          remove.disabled=index===0||items.length<=2;
        });
      }

      function appendThreshold(value){
        const row=node('li','levels-threshold');
        const name=input('text',{max:40,value:value.name});
        const points=input('number',{min:0,max:1000000000,value:value.points,readonly:!thresholds.children.length});
        const remove=button('×','levels-remove');
        remove.addEventListener('click',()=>{
          const target=row.nextElementSibling?.querySelector('input')??add;
          row.remove();
          renderControls();
          target.focus();
        });
        row.append(node('span','levels-step'),name,points,remove);
        thresholds.append(row);
        return name;
      }

      for(const value of rule.thresholds)appendThreshold(value);
      renderControls();
      add.addEventListener('click',()=>{
        const last=thresholds.lastElementChild.querySelector('input[type=number]').valueAsNumber;
        const name=appendThreshold({name:'',points:Number.isFinite(last)?Math.min(last+100,1000000000):''});
        renderControls();
        name.focus();
      });
      const legend=node('div','levels-threshold-legend');
      legend.setAttribute('aria-hidden','true');
      legend.append(node('span','','Seviye adı'),node('span','','Puan eşiği'));
      block.append(heading,weights,legend,thresholds,add);
      ruleForms.set(group,{appointments,days,thresholds});
      return block;
    }

    function showConfig(value){
      config=value;
      el('global-enabled').checked=value.enabled;
      displayBadge(el('global-state'),value.enabled?'Platformda açık':'Platformda kapalı',value.enabled);
      ruleForms.clear();
      el('rules').replaceChildren(...Object.keys(scopes).map(renderRules));
      el('config-conflict').hidden=true;
    }

    function readRules(group){
      const {appointments,days,thresholds}=ruleForms.get(group);
      const entries=[];
      const names=new Set();
      for(const row of thresholds.children){
        const [name,points]=row.querySelectorAll('input');
        const text=name.value.trim();
        if(!text){feedback('config',`${scopes[group]} için seviye adını yaz.`,true);name.focus();return null;}
        const normalized=text.toLocaleLowerCase('tr');
        if(names.has(normalized)){
          feedback('config',`${scopes[group]} için her seviye farklı bir ad taşımalı.`,true);
          name.focus();
          return null;
        }
        if(entries.length&&points.valueAsNumber<=entries.at(-1).points){
          feedback('config',`${scopes[group]} seviye eşikleri artan sırada olmalı.`,true);
          points.focus();
          return null;
        }
        names.add(normalized);
        entries.push({name:text,points:points.valueAsNumber});
      }
      return {appointmentPoints:appointments.valueAsNumber,activeDayPoints:days.valueAsNumber,thresholds:entries};
    }

    function sync(){
      el('config-fields').disabled=Boolean(mutationRequest)||!el('config-conflict').hidden;
      el('badges-fields').disabled=Boolean(mutationRequest||badgeRequest)||!el('badges-conflict').hidden||!el('badges-error').hidden;
      el('adjust-fields').disabled=Boolean(mutationRequest||detailRequest);
      el('detail-switch').disabled=Boolean(mutationRequest||detailRequest);
      el('detail-refresh').disabled=Boolean(mutationRequest||detailRequest);
      el('more').disabled=Boolean(listRequest);
      for(const item of list.querySelectorAll('button'))item.disabled=Boolean(mutationRequest);
    }

    async function loadList({before=null,replaceConfig=false}={}){
      listRequest?.abort();
      const controller=new AbortController();
      listRequest=controller;
      failedList=null;
      const needsConfig=!config||replaceConfig;
      el('loading').hidden=Boolean(config);
      el('load-error').hidden=true;
      el('list-error').hidden=true;
      el('list-empty').hidden=true;
      list.setAttribute('aria-busy','true');
      report('İşletmeler yükleniyor.');
      sync();
      const params=new URLSearchParams();
      if(query)params.set('q',query);
      if(before)params.set('before',before);
      try{
        const result=await request('/levels'+(params.size?'?'+params:''),{signal:controller.signal});
        if(controller.signal.aborted)return;
        if(needsConfig)showConfig(result.config);
        const retained=businesses.size;
        if(!before)businesses.clear();
        for(const business of result.businesses)businesses.set(String(business.id),business);
        nextCursor=result.nextCursor;
        showList();
        el('list-empty').hidden=businesses.size>0;
        el('more').hidden=!nextCursor;
        el('main').hidden=false;
        if(before&&document.activeElement===el('more')&&businesses.size>retained)list.children[retained]?.querySelector('button')?.focus();
        report(businesses.size?`${number.format(businesses.size)} işletme listeleniyor.`:'Eşleşen işletme bulunamadı.');
        if(replaceConfig){
          void loadBadges();
          if(detail)void loadDetail(detail.business.id);
        }
      }catch(error){
        if(controller.signal.aborted||onExpired(error))return;
        failedList={before,replaceConfig};
        const kind=config?'list':'load';
        el(kind+'-message').textContent=errorMessage(error,'Seviye bilgileri yüklenemedi.');
        el(kind+'-error').hidden=false;
        el('more').hidden=true;
      }finally{
        if(listRequest===controller){
          listRequest=null;
          list.setAttribute('aria-busy','false');
          el('loading').hidden=true;
          sync();
        }
      }
    }

    function renderDetail(result){
      detail=result;
      el('detail-refresh').hidden=true;
      const {business,staff,adjustments,config}=result;
      el('detail-title').textContent=business.name;
      el('detail-slug').textContent='/s/'+business.slug+(business.active?'':' · Pasif işletme');
      displayBadge(el('detail-state'),business.enabled?'Seviye açık':'Seviye kapalı',business.enabled);
      el('detail-state').hidden=false;
      el('detail-switch').textContent=business.enabled?'İşletmede seviyeyi kapat':'İşletmede seviyeyi aç';
      el('detail-switch').hidden=false;
      const note=el('detail-note');
      note.textContent=config.enabled?'Bu işletmenin seviye verilerini yalnız yönetimden önizliyorsun.':'Platformda sistem kapalı. Puanlar yönetim için önizleniyor.';
      note.hidden=Boolean(config.enabled&&business.enabled);
      el('business-score').replaceChildren(scoreCard(business,config.business.thresholds.length,true));
      el('staff').replaceChildren(...staff.map(row=>{
        const item=node('li');item.append(scoreCard(row,config.staff.thresholds.length));return item;
      }));
      el('staff-empty').hidden=staff.length>0;
      const choose=el('adjust-target');
      const saved=choose.value;
      choose.replaceChildren(...[{id:'',name:'İşletme puanı'},...staff].map(row=>{
        const option=node('option','',row.name);
        option.value=row.id;
        return option;
      }));
      if([...choose.options].some(item=>item.value===saved))choose.value=saved;
      el('history').replaceChildren(...adjustments.map(historyRow));
      el('history-empty').hidden=adjustments.length>0;
      el('detail-content').hidden=false;
      if(businesses.has(String(business.id))){
        const key=String(business.id);
        businesses.set(key,{...businesses.get(key),enabled:business.enabled});
        const status=list.querySelector(`[data-id="${key}"] .levels-badge`);
        if(status)displayBadge(status,business.enabled?'Seviye açık':'Seviye kapalı',business.enabled);
      }
    }

    async function loadDetail(id,{focus=false}={}){
      const key=String(id);
      if(!idPattern.test(key)||mutationRequest)return;
      detailRequest?.abort();
      const changed=key!==selected;
      selected=key;
      if(changed){
        detail=null;
        adjustmentRetry=null;
        el('adjust-form').reset();
        feedback('detail');
        el('detail-refresh').hidden=true;
      }
      const controller=new AbortController();
      detailRequest=controller;
      el('detail').hidden=false;
      el('detail-loading').hidden=Boolean(detail);
      el('detail-error').hidden=true;
      if(!detail){
        el('detail-title').textContent=businesses.get(key)?.name||'İşletme seviyesi';
        el('detail-slug').textContent='';
        el('detail-state').hidden=true;
        el('detail-switch').hidden=true;
        el('detail-content').hidden=true;
      }
      for(const item of list.querySelectorAll('button'))item.setAttribute('aria-pressed',String(item.dataset.id===selected));
      sync();
      report('İşletme seviyesi yükleniyor.');
      try{
        const result=await request('/levels/'+key,{signal:controller.signal});
        if(controller.signal.aborted)return;
        renderDetail(result);
        report(result.business.name+' seviyesi yüklendi.');
        if(focus)el('detail-title').focus();
      }catch(error){
        if(controller.signal.aborted||onExpired(error))return;
        el('detail-message').textContent=errorMessage(error,'İşletme seviyesi yüklenemedi.');
        el('detail-error').hidden=false;
        if(focus)el('detail-retry').focus();
      }finally{
        if(detailRequest===controller){
          detailRequest=null;
          el('detail-loading').hidden=true;
          sync();
        }
      }
    }

    async function mutate(path,options,key,onSuccess){
      if(!active||mutationRequest)return;
      const controller=new AbortController();
      mutationRequest=controller;
      feedback(key,'Kaydediliyor…');
      sync();
      try{
        const result=await request(path,{...options,signal:controller.signal});
        if(controller.signal.aborted)return;
        onSuccess(result);
      }catch(error){
        if(controller.signal.aborted||onExpired(error))return;
        feedback(key,errorMessage(error,'Değişiklik kaydedilemedi. Tekrar dene.'),true);
        if(error.status===409&&key==='config'){
          el('config-conflict').hidden=false;
          el('config-reload').focus();
        }
        if(error.status===409&&key==='detail')el('detail-refresh').hidden=false;
        if(error.status===409&&key==='badges'){
          el('badges-conflict').hidden=false;
          el('badges-reload').focus();
        }
      }finally{
        if(mutationRequest===controller){mutationRequest=null;sync();}
      }
    }

    el('config-form').addEventListener('submit',async event=>{
      event.preventDefault();
      if(!config||mutationRequest)return;
      const business=readRules('business');
      if(!business)return;
      const staff=readRules('staff');
      if(!staff)return;
      const body={enabled:el('global-enabled').checked,revision:config.revision,business,staff};
      let saved=false;
      await mutate('/levels',{method:'PUT',body},'config',result=>{
        showConfig(result.config);
        feedback('config','Puan kuralları kaydedildi.');
        void loadBadges({preserveRevision:result.config.revision});
        saved=true;
      });
      if(saved&&selected)void loadDetail(selected);
    });
    el('config-reload').addEventListener('click',()=>void loadList({replaceConfig:true}));
    el('badges-retry').addEventListener('click',()=>void loadBadges({focus:true}));
    el('badges-reload').addEventListener('click',()=>{
      feedback('badges');
      void loadBadges({focus:true});
    });
    el('badges-form').addEventListener('submit',event=>{
      event.preventDefault();
      if(!badgeCatalog?.badges.length||badgeRequest||mutationRequest)return;
      const {revision}=badgeCatalog;
      const badges=badgeCatalog.badges.map(badgeValues);
      const blank=badges.find(badge=>!badge.name);
      if(blank){
        feedback('badges','Her rozet için bir ad gir.',true);
        badgeForms.get(blank.id).name.focus();
        return;
      }
      void mutate('/levels/badges',{method:'PUT',body:{revision,badges}},'badges',result=>{
        if(config?.revision===revision)config.revision=result.revision;
        else if(config&&config.revision!==result.revision)el('config-conflict').hidden=false;
        showBadges(result);
        feedback('badges','Personel rozetleri kaydedildi.');
      });
    });
    el('load-retry').addEventListener('click',()=>void loadList(failedList||{}));
    el('list-retry').addEventListener('click',()=>void loadList(failedList||{}));
    el('search-form').addEventListener('submit',event=>{
      event.preventDefault();query=el('search').value.trim();void loadList();
    });
    el('more').addEventListener('click',()=>{if(nextCursor&&!listRequest)void loadList({before:nextCursor});});
    list.addEventListener('click',event=>{
      const item=event.target.closest('button[data-id]');
      if(item)void loadDetail(item.dataset.id,{focus:true});
    });
    el('detail-retry').addEventListener('click',()=>{if(selected)void loadDetail(selected,{focus:true});});
    el('detail-refresh').addEventListener('click',()=>{
      if(!selected)return;
      feedback('detail');
      void loadDetail(selected,{focus:true});
    });
    el('detail-switch').addEventListener('click',async()=>{
      if(!detail||detailRequest||mutationRequest)return;
      const {business}=detail;
      const body={enabled:!business.enabled,revision:business.revision};
      let updated=false;
      await mutate('/levels/'+business.id,{method:'PUT',body},'detail',result=>{
        renderDetail(result);
        feedback('detail',result.business.enabled?'İşletmede seviye sistemi açıldı.':'İşletmede seviye sistemi kapatıldı.');
        updated=true;
      });
      if(updated)el('detail-switch').focus();
    });
    el('adjust-form').addEventListener('submit',event=>{
      event.preventDefault();
      if(!detail||detailRequest||mutationRequest)return;
      const staffId=el('adjust-target').value||null,points=el('adjust-points').valueAsNumber,reason=el('adjust-reason').value.trim();
      if(!Number.isInteger(points)||points===0){feedback('detail','Puan farkı sıfır olamaz.',true);el('adjust-points').focus();return;}
      if(!reason){feedback('detail','Puan düzeltmesi için gerekçe yaz.',true);el('adjust-reason').focus();return;}
      const key=JSON.stringify([detail.business.id,staffId,points,reason]);
      if(adjustmentRetry?.key!==key)adjustmentRetry={key,id:globalThis.crypto.randomUUID()};
      const body={staffId,points,reason,requestId:adjustmentRetry.id};
      void mutate('/levels/'+detail.business.id+'/adjustments',{method:'POST',body},'detail',result=>{
        adjustmentRetry=null;
        renderDetail(result);
        el('adjust-points').value='';
        el('adjust-reason').value='';
        feedback('detail','Puan düzeltmesi kaydedildi.');
      });
    });

    return {
      open(){if(active)return;active=true;void loadList();void loadBadges();},
      clear(){
        active=false;
        for(const controller of [listRequest,detailRequest,mutationRequest,badgeRequest])controller?.abort();
        listRequest=detailRequest=mutationRequest=badgeRequest=badgeCatalog=null;
        config=detail=selected=failedList=nextCursor=adjustmentRetry=null;
        query='';
        ruleForms.clear();badgeForms.clear();businesses.clear();list.replaceChildren();
        el('rules').replaceChildren();
        el('badge-editor').replaceChildren();
        el('badges-panel').removeAttribute('aria-busy');
        el('search-form').reset();el('config-form').reset();el('adjust-form').reset();
        for(const key of ['main','loading','load-error','detail','config-conflict','badges-form','badges-loading','badges-error','badges-conflict'])el(key).hidden=true;
        feedback('config');feedback('detail');feedback('badges');report('');
      }
    };
  }

  globalThis.halletPlatformLevels={create};
})();
