'use strict';

(() => {
  const defaults={name:'Hallet',message:'Kısa bir bakım yapıyoruz. Lütfen biraz sonra tekrar gel.'};
  const scopes={local:'Yerel ortam',production:'Yayın ortamı'};
  const sections=['profile','maintenance','schedule'];
  const phases={empty:'Plan yok',waiting:'Bekliyor',active:'Planlı bakım aktif',finished:'Tamamlandı'};
  const zone='Europe/Istanbul';
  const dateFormat=new Intl.DateTimeFormat('tr-TR',{
    dateStyle:'medium',timeStyle:'short',timeZone:zone
  });
  const inputFormat=new Intl.DateTimeFormat('en-CA',{
    year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23',timeZone:zone
  });

  function inputTime(value){
    if(!value)return '';
    const {year,month,day,hour,minute}=Object.fromEntries(inputFormat.formatToParts(new Date(value)).map(({type,value})=>[type,value]));
    return `${year}-${month}-${day}T${hour}:${minute}`;
  }

  function timeLabel(value){
    const date=new Date(value);
    const item=document.createElement('time');
    item.dateTime=date.toISOString();
    item.textContent=dateFormat.format(date);
    return item;
  }

  function create({request,onExpired}) {
    const el=key=>document.getElementById('settings-'+key);
    const dialog=el('confirm');
    const maintenanceSwitch=el('maintenance-enabled');
    let active=false;
    let pending;
    let current;
    let conflict=false;
    let confirmation;
    let clockAt;
    let timer;

    function report(message){el('status').textContent=message;}

    function feedback(section,message='',error=false){
      const item=el(section+'-feedback');
      item.hidden=!message;
      item.classList.toggle('error-text',error);
      item.textContent=message;
    }

    function syncControls(){
      for(const section of sections){
        el(section+'-fields').disabled=Boolean(pending)||conflict;
        el(section+'-form').setAttribute('aria-busy',String(Boolean(pending)));
      }
    }

    function preview(){
      el('preview-message').textContent=el('maintenance-message').value.trim()||defaults.message;
    }

    function update(updatedAt,updatedBy){
      const target=el('updated');
      target.replaceChildren();
      if(!updatedAt||!Number.isFinite(Date.parse(updatedAt)))return;
      target.append('Son değişiklik ',timeLabel(updatedAt));
      if(updatedBy)target.append(' · ',updatedBy);
    }

    function schedulePhase(){
      const schedule=current.maintenanceSchedule;
      if(!schedule)return {phase:'empty'};
      const now=clockAt.server+performance.now()-clockAt.received;
      const start=Date.parse(schedule.startsAt),end=Date.parse(schedule.endsAt);
      if(now<start)return {phase:'waiting',remaining:start-now};
      if(now<end)return {phase:'active',remaining:end-now};
      return {phase:'finished'};
    }

    function syncMode(){
      clearTimeout(timer);
      if(!active||!current)return;
      const {phase,remaining}=schedulePhase();
      const enabled=current.maintenanceEnabled||phase==='active';
      const badge=el('schedule-mode');
      badge.dataset.phase=phase;
      badge.dataset.enabled=String(phase==='active');
      if(badge.textContent!==phases[phase])badge.textContent=phases[phase];
      el('mode').dataset.enabled=String(enabled);
      el('mode').textContent=enabled?'Bakım açık':'Bakım kapalı';
      if(remaining>0)timer=setTimeout(syncMode,Math.min(Math.ceil(remaining),2147483647));
    }

    function showSchedule(schedule,updateInputs){
      const range=el('schedule-window');
      range.replaceChildren();
      range.hidden=!schedule;
      el('schedule-remove').hidden=!schedule;
      if(schedule)range.append(timeLabel(schedule.startsAt),' – ',timeLabel(schedule.endsAt));
      if(updateInputs){
        el('schedule-start').value=inputTime(schedule?.startsAt);
        el('schedule-end').value=inputTime(schedule?.endsAt);
      }
    }

    function show(settings,section){
      current=settings;
      clockAt={server:Number.isFinite(settings.serverTime)?settings.serverTime:Date.now(),received:performance.now()};
      if(!section||section==='profile'){
        el('name').value=settings.name??defaults.name;
        el('description').value=settings.description??'';
        el('support-email').value=settings.supportEmail??'';
      }
      if(!section||section==='maintenance'){
        maintenanceSwitch.checked=settings.maintenanceEnabled;
        el('maintenance-message').value=settings.maintenanceMessage??'';
        preview();
      }
      showSchedule(settings.maintenanceSchedule,!section||section==='schedule');
      el('scope').textContent=scopes[settings.environmentScope]??'Bu ortam';
      syncMode();
      update(settings.updatedAt,settings.updatedBy);
      el('content').hidden=false;
    }

    async function load({focus=false}={}){
      if(pending)return;
      const controller=new AbortController();
      pending=controller;
      el('content').hidden=true;
      el('load-error').hidden=true;
      el('conflict').hidden=true;
      el('loading').hidden=false;
      report('Genel ayarlar yükleniyor.');
      syncControls();
      try{
        const {settings}=await request('/settings',{signal:controller.signal});
        if(controller.signal.aborted)return;
        conflict=false;
        for(const section of sections)feedback(section);
        show(settings);
        report('Genel ayarlar yüklendi.');
        if(focus)el('title').focus();
      }catch(error){
        if(controller.signal.aborted||onExpired(error))return;
        el('load-message').textContent=error.publicMessage||'Genel ayarlar yüklenemedi.';
        el('load-error').hidden=false;
        report('');
        if(focus)el('retry').focus();
      }finally{
        if(pending===controller){
          pending=null;
          el('loading').hidden=true;
          syncControls();
        }
      }
    }

    async function save(section,values,focusTarget=el(section+'-save')){
      if(!active||!current||pending||conflict)return;
      const controller=new AbortController();
      const focused=document.activeElement===focusTarget;
      const modeChanged=section==='maintenance'&&values.maintenanceEnabled!==current.maintenanceEnabled;
      pending=controller;
      feedback(section,'Kaydediliyor…');
      syncControls();
      try{
        const body={section,revision:current.revision,...values};
        const {settings}=await request('/settings',{signal:controller.signal,method:'PUT',body});
        if(controller.signal.aborted)return;
        show(settings,section);
        if(section==='schedule')feedback(section,settings.maintenanceSchedule?'Bakım planı kaydedildi.':'Bakım planı kaldırıldı.');
        else if(section==='profile')feedback(section,'Platform bilgileri kaydedildi.');
        else if(modeChanged){
          const stillActive=!settings.maintenanceEnabled&&schedulePhase().phase==='active';
          feedback(section,settings.maintenanceEnabled?'Bakım modu açıldı.':
            stillActive?'Elle bakım kapatıldı. Planlı bakım devam ediyor.':'Bakım modu kapatıldı.');
        }else feedback(section,'Bakım mesajı kaydedildi.');
      }catch(error){
        if(controller.signal.aborted||onExpired(error))return;
        if(error.status===409){
          conflict=true;
          feedback(section);
          el('conflict').hidden=false;
          el('reload').focus();
        }else feedback(section,error.publicMessage||'Ayarlar kaydedilemedi. Tekrar dene.',true);
      }finally{
        if(pending===controller){
          pending=null;
          syncControls();
          if(focused&&!conflict&&document.activeElement===document.body){
            (focusTarget.hidden?el(section+'-save'):focusTarget).focus();
          }
        }
      }
    }

    function maintenanceValues(maintenanceEnabled){
      return {maintenanceEnabled,maintenanceMessage:el('maintenance-message').value.trim()};
    }

    function confirmAction(section,values,focusTarget,{title,description,action}){
      confirmation={section,values,focusTarget};
      el('confirm-title').textContent=title;
      el('confirm-description').textContent=description;
      el('confirm-action').textContent=action;
      dialog.returnValue='';
      dialog.showModal();
    }

    el('retry').addEventListener('click',()=>{if(active)void load({focus:true});});
    el('reload').addEventListener('click',()=>{if(active)void load({focus:true});});
    el('maintenance-message').addEventListener('input',preview);
    document.addEventListener('visibilitychange',()=>{if(!document.hidden)syncMode();});
    el('profile-form').addEventListener('submit',event=>{
      event.preventDefault();
      const name=el('name').value.trim();
      if(!name){
        feedback('profile','Platform adını gir.',true);
        el('name').focus();
        return;
      }
      void save('profile',{
        name,description:el('description').value.trim(),supportEmail:el('support-email').value.trim()
      });
    });
    el('maintenance-form').addEventListener('submit',event=>{
      event.preventDefault();
      if(current)void save('maintenance',maintenanceValues(current.maintenanceEnabled));
    });
    maintenanceSwitch.addEventListener('change',()=>{
      if(!active||!current||pending||conflict)return;
      const enabled=maintenanceSwitch.checked;
      maintenanceSwitch.checked=current.maintenanceEnabled;
      confirmAction('maintenance',maintenanceValues(enabled),maintenanceSwitch,{
        title:enabled?'Bakım modu açılsın mı?':'Elle bakım kapatılsın mı?',
        description:enabled?
          'Bu ortam ziyaretçilere kapanır. Hallet Yönetim’den elle bakımı kapatabilirsin.':
          'Varsa devam eden planlı bakım, bitiş saatine kadar açık kalır.',
        action:enabled?'Bakım modunu aç':'Elle bakımı kapat'
      });
    });
    el('schedule-form').addEventListener('submit',event=>{
      event.preventDefault();
      const startsAt=el('schedule-start').value,endsAt=el('schedule-end').value;
      if(endsAt<=startsAt){
        feedback('schedule','Bitiş, başlangıçtan sonra olmalı.',true);
        el('schedule-end').focus();
        return;
      }
      void save('schedule',{startsAt,endsAt});
    });
    el('schedule-remove').addEventListener('click',event=>{
      if(!active||!current?.maintenanceSchedule||pending||conflict)return;
      confirmAction('schedule',{startsAt:null,endsAt:null},event.currentTarget,{
        title:'Bakım planı kaldırılsın mı?',
        description:'Bu plana bağlı otomatik açılış ve kapanış iptal edilir. Elle bakım açıksa devam eder.',
        action:'Planı kaldır'
      });
    });
    dialog.addEventListener('close',()=>{
      const action=confirmation;
      confirmation=null;
      if(!active||!action)return;
      action.focusTarget.focus();
      if(dialog.returnValue==='confirm')void save(action.section,action.values,action.focusTarget);
    });

    return {
      open(){
        if(active)return;
        active=true;
        void load();
      },
      clear(){
        active=false;
        clearTimeout(timer);
        pending?.abort();
        pending=null;
        confirmation=null;
        if(dialog.open)dialog.close();
        current=null;
        conflict=false;
        for(const key of ['content','loading','load-error','conflict'])el(key).hidden=true;
        for(const section of sections){
          el(section+'-form').reset();
          feedback(section);
        }
        report('');
        syncControls();
      }
    };
  }

  globalThis.halletPlatformSettings={create};
})();
