'use strict';

(() => {
  const format=new Intl.NumberFormat('tr-TR');

  function node(tag,className,text){
    const item=document.createElement(tag);
    if(className)item.className=className;
    if(text!==undefined)item.textContent=text;
    return item;
  }

  function render(score,badges,levelCount){
    const {level,points,completedAppointments,activeDays,adjustmentPoints}=score;
    const total=levelCount??Math.max(level.number,badges.length);
    const summary=node('div','staff-level-summary');
    const head=node('div','staff-level-summary-head');
    const current=node('div');
    current.append(node('p','staff-level-kicker','Seviye '+format.format(level.number)),node('h3','',level.name));
    head.append(halletLevelBadges.create({number:level.number,total}),current,node('strong','staff-level-points',format.format(points)+' puan'));
    const target=level.nextPoints===null?'En üst seviyedesin':
      'Sonraki seviyeye '+format.format(Math.max(0,level.nextPoints-points))+' puan kaldı';
    const progress=node('progress','staff-level-progress');
    progress.max=level.nextPoints===null?1:level.nextPoints-level.minimumPoints;
    progress.value=level.nextPoints===null?1:points-level.minimumPoints;
    progress.setAttribute('aria-label',target);
    const metrics=node('dl','staff-level-metrics');
    for(const [label,value] of [['Tamamlanan randevu',completedAppointments],['Aktif gün',activeDays],['Puan düzeltmesi',adjustmentPoints]]){
      const metric=node('div');
      metric.append(node('dt','',label),node('dd','',format.format(value)));
      metrics.append(metric);
    }
    summary.append(head,progress,node('p','staff-level-target',target),metrics);
    const guide=node('section','staff-level-guide');
    guide.append(node('h3','','Seviye rozetlerim'));
    const list=node('ul','staff-level-badge-grid');
    list.setAttribute('role','list');
    for(const badge of badges){
      const item=node('li','staff-level-badge');
      item.dataset.current=String(badge.number===level.number);
      item.dataset.earned=String(badge.earned);
      const descriptor=node('div','staff-level-badge-text');
      const condition=`Seviye ${format.format(badge.number)} · ${format.format(badge.points)} puan`;
      const remaining=format.format(Math.max(0,badge.points-points));
      descriptor.append(node('strong','',badge.name),node('span','',condition),node('span','staff-level-badge-state',
        badge.earned?'Kazanıldı':`Kilitli · ${remaining} puan kaldı`));
      item.append(halletLevelBadges.create({...badge,total}),descriptor);
      list.append(item);
    }
    guide.append(list);
    return [summary,guide];
  }

  function create({fetchScore,loading}){
    const target=document.getElementById('staff-level-content');
    const status=document.getElementById('staff-level-status');
    let pending;

    function clear(){
      pending?.abort();
      pending=null;
      target.removeAttribute('aria-busy');
      target.replaceChildren();
      status.textContent='';
    }

    async function load({focus=false}={}){
      clear();
      const controller=new AbortController();
      pending=controller;
      target.setAttribute('aria-busy','true');
      status.textContent='Seviye bilgilerin yükleniyor.';
      target.append(loading.cloneNode(true));
      try{
        const data=await fetchScore(controller.signal);
        if(controller.signal.aborted)return;
        if(data.available){
          target.replaceChildren(...render(data.score,data.badges,data.levelCount));
          status.textContent=`Seviyen ${data.score.level.number}. ${format.format(data.score.points)} puan.`;
        }else{
          target.replaceChildren(node('p','staff-level-loading','İşletmende seviye sistemi şu anda kullanılamıyor.'));
          status.textContent='Seviye bilgisi kullanılamıyor.';
        }
        if(focus)document.getElementById('levels-title').focus();
      }catch{
        if(controller.signal.aborted)return;
        const retry=node('button','button secondary','Tekrar dene');
        retry.type='button';
        retry.addEventListener('click',()=>void load({focus:true}));
        const message=node('div','staff-level-loading','Seviye bilgilerin yüklenemedi.');
        message.append(retry);
        target.replaceChildren(message);
        status.textContent='Seviye bilgilerin yüklenemedi.';
        if(focus)retry.focus();
      }finally{
        if(pending===controller){
          pending=null;
          target.removeAttribute('aria-busy');
        }
      }
    }

    return {load,clear};
  }

  globalThis.halletStaffLevels={create};
})();
