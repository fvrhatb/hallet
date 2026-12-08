'use strict';

(() => {
  const format = new Intl.NumberFormat('tr-TR');
  const number = value => format.format(value ?? 0);

  function node(tag,text,className){
    const item=document.createElement(tag);
    if(text!==undefined)item.textContent=text;
    if(className)item.className=className;
    return item;
  }

  function button(text,callback,theme='secondary'){
    const control=node('button',text,'button '+theme);
    control.type='button';
    control.addEventListener('click',callback);
    return control;
  }

  function appendFact(list,label,value){
    const fact=node('div');
    fact.append(node('dt',label),node('dd',value));
    list.append(fact);
  }

  function levelName(record){
    return record.level ? `Seviye ${number(record.level.number)} · ${record.level.name}` : 'Seviye bilgisi yok';
  }

  function badgeIdentity(name,record,total){
    const badge=record.level&&globalThis.halletLevelBadges?.create({number:record.level.number,total});
    if(!badge)return name;
    const identity=node('div',undefined,'owner-levels-badge-identity');
    identity.append(badge,name);
    return identity;
  }

  function businessProgress(business,total){
    const summary=node('section',undefined,'owner-levels-progress');
    const head=node('div',undefined,'owner-levels-progress-head');
    const name=node('div');
    name.append(node('p','İşletme seviyesi'),node('h3',levelName(business)));
    head.append(badgeIdentity(name,business,total),node('strong',number(business.points)+' puan','owner-levels-points'));
    summary.append(head);
    if(business.level?.nextPoints!=null){
      const {minimumPoints,nextPoints}=business.level;
      const remaining=Math.max(0,nextPoints-business.points);
      const progress=node('progress');
      progress.max=nextPoints-minimumPoints;
      progress.value=Math.max(0,business.points-minimumPoints);
      progress.setAttribute('aria-label','Sonraki seviyeye ilerleme');
      summary.append(progress,node('p',`Sonraki seviyeye ${number(remaining)} puan kaldı.`,'owner-levels-next'));
    }else if(business.level){
      summary.append(node('p','En yüksek seviyeye ulaştınız.','owner-levels-next'));
    }
    const facts=node('dl',undefined,'owner-levels-metrics');
    appendFact(facts,'Tamamlanan randevu',number(business.completedAppointments));
    appendFact(facts,'Aktif gün',number(business.activeDays));
    if(business.adjustmentPoints)appendFact(facts,'Puan düzeltmesi',number(business.adjustmentPoints));
    summary.append(facts);
    return summary;
  }

  function teamRanks(staff,total){
    const section=node('section',undefined,'owner-levels-team');
    const title=node('h3','Ekip sıralaması');
    section.append(title,node('p','Puanlar tamamlanan randevu ve aktif gün üzerinden hesaplanır.','muted'));
    if(!staff.length){
      section.append(node('p','Henüz sıralamada gösterilecek personel yok.','owner-levels-empty'));
      return section;
    }
    const list=node('ol',undefined,'owner-levels-ranks');
    list.setAttribute('role','list');
    for(const person of staff){
      const row=node('li',undefined,'owner-levels-rank');
      const personInfo=node('div',undefined,'owner-levels-person');
      personInfo.append(node('strong',person.name),node('span',levelName(person),'owner-levels-person-level'));
      if(!person.active)personInfo.append(node('span','Pasif personel','owner-levels-person-state'));
      const facts=node('dl',undefined,'owner-levels-person-facts');
      appendFact(facts,'Puan',number(person.points));
      appendFact(facts,'Tamamlanan randevu',number(person.completedAppointments));
      appendFact(facts,'Aktif gün',number(person.activeDays));
      row.append(badgeIdentity(personInfo,person,total),facts);
      list.append(row);
    }
    section.append(list);
    return section;
  }

  function scoringRules(config){
    const details=node('details',undefined,'owner-levels-rules');
    details.append(node('summary','Puanlar nasıl hesaplanıyor?'));
    const rules=node('dl');
    for(const [label,rule] of [['İşletme',config.business],['Personel',config.staff]]){
      if(rule)appendFact(rules,label,`${number(rule.appointmentPoints)} puan / tamamlanan randevu · ${number(rule.activeDayPoints)} puan / aktif gün`);
    }
    details.append(rules,node('p','Tamamlanan en az bir randevunun olduğu gün aktif gün sayılır.','muted'));
    return details;
  }

  function mount(section,{request}){
    const byId=id=>section.querySelector('#levels-'+id);
    const body=byId('body'),feedback=byId('feedback'),dialog=byId('confirm');
    let controller,current,selected,returnFocus;

    function note(message='',error=false){
      feedback.textContent=message;
      feedback.hidden=!message;
      feedback.classList.toggle('is-error',error);
    }

    function skeleton(){
      const state=node('div',undefined,'owner-levels-loading');
      const indicator=node('p','Seviyeler yükleniyor…','muted');
      indicator.setAttribute('role','status');
      const lines=node('div',undefined,'owner-levels-skeleton');
      lines.setAttribute('aria-hidden','true');
      lines.append(node('i'),node('i'),node('i'));
      state.append(indicator,lines);
      return state;
    }

    function askPreference(trigger){
      if(!current||controller)return;
      selected=!current.business.enabled;
      returnFocus=trigger;
      byId('confirm-title').textContent=selected?'Seviye sistemi açılsın mı?':'Seviye sistemi kapatılsın mı?';
      byId('confirm-copy').textContent=selected
        ? 'İşletme seviyesi ve ekip sıralaması tamamlanan randevulara göre hesaplanır.'
        : 'İşletme seviyesi ve ekip sıralaması gizlenir. Tekrar açtığınızda mevcut randevu geçmişinden yeniden hesaplanır.';
      byId('confirm-save').textContent=selected?'Sistemi aç':'Sistemi kapat';
      dialog.returnValue='';
      dialog.showModal();
    }

    function render(){
      const {business,staff,config}=current;
      const isEnabled=config.enabled&&business.enabled;
      const settings=node('div',undefined,'owner-levels-settings');
      const label=node('div');
      const status=config.enabled?(business.enabled?'Açık':'Kapalı'):'Platformda kapalı';
      const badge=node('span',status,'owner-levels-status'+(isEnabled?' is-active':''));
      label.append(node('h3','İşletmenin seviye ayarı'),badge);
      if(!config.enabled)label.append(node('p',business.enabled?
        'İşletmenizin tercihi açık. Platform açıldığında seviyeler görünür.' :
        'İşletme tercihinizi kaydedebilirsiniz. Seviyeler platform açıldığında görünür.','muted'));
      const toggle=button(business.enabled?'Seviye sistemini kapat':'Seviye sistemini aç',()=>askPreference(toggle),business.enabled?'secondary':'primary');
      toggle.id='levels-toggle';
      toggle.disabled=Boolean(controller);
      settings.append(label,toggle);
      if(!isEnabled){
        const disabled=node('p',config.enabled?'İşletme seviyesini ve ekip sıralamasını görmek için seviye sistemini açın.':
          'Hallet seviye sistemini platform genelinde kapattı.','owner-levels-empty');
        body.replaceChildren(settings,disabled);
        return;
      }
      body.replaceChildren(settings,businessProgress(business,config.business.thresholds.length),
        teamRanks(staff,config.staff.thresholds.length),scoringRules(config));
    }

    async function run(change,{focusHeading=false}={}){
      if(controller)return;
      const active=controller=new AbortController();
      const keepFocus=change!==undefined&&document.activeElement?.id==='levels-toggle';
      note(change!==undefined?'İşletme tercihi kaydediliyor…':'');
      body.setAttribute('aria-busy','true');
      if(current)render();else body.replaceChildren(skeleton());
      try{
        const next=await request('owner/levels',change===undefined?{signal:active.signal}:{
          method:'PUT',signal:active.signal,body:{enabled:change,revision:current.business.revision}
        });
        if(!active.signal.aborted){
          current=next;
          note(change===undefined?'':'İşletme tercihi kaydedildi.');
        }
      }catch(error){
        if(active.signal.aborted)return;
        if(!current||error.status===409){
          current=null;
          const message=error.status===409?'İşletmenin seviye ayarı değişti. Güncel bilgileri yeniden yükleyin.':error.message;
          const block=node('div',undefined,'owner-levels-error');
          const description=node('p',message);
          description.setAttribute('role','alert');
          const retry=button('Yeniden dene',()=>void run(undefined,{focusHeading:true}));
          block.append(description,retry);
          body.replaceChildren(block);
          if(keepFocus||focusHeading)retry.focus();
          note();
        }else note(error.message,true);
      }finally{
        if(controller===active){
          controller=null;
          body.setAttribute('aria-busy','false');
          if(current){
            render();
            if(keepFocus&&!section.hidden)byId('toggle').focus();
            else if(focusHeading&&!section.hidden)byId('title').focus();
          }
        }
      }
    }

    function load(){return run();}

    function clear(){
      controller?.abort();
      controller=null;
      current=selected=returnFocus=undefined;
      if(dialog.open)dialog.close();
      body.removeAttribute('aria-busy');
      body.replaceChildren();
      note();
    }

    dialog.addEventListener('close',()=>{
      if(selected===undefined)return;
      const enabled=selected;
      selected=undefined;
      returnFocus?.focus();
      returnFocus=undefined;
      if(dialog.returnValue==='save')void run(enabled);
    });

    return {load,clear};
  }

  globalThis.halletOwnerLevels={mount};
})();
