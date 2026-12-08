'use strict';

(() => {
  const catalog=globalThis.halletMembershipMilestones;
  const ageLevels=globalThis.halletAccountAgeLevels;
  const specials=globalThis.halletSpecialBadges;
  const art=globalThis.halletBadgeArt;
  const categories=[
    {id:'tenure',label:'Kıdem',description:'Hallet üyeliğiyle açılan kıdem rozetleri.'},
    {id:'age',label:'Hesap yaşı',description:'İşletmenin Hallet’e katıldığı günden bu yana geçen süre.'},
    {id:'special',label:'Özel',description:'Başarı, katkı ve özel dönem rozetleri.'},
    {id:'market',label:'Market',description:'İşletmenin Hallet Market koleksiyonu.'}
  ];
  const tenureRarity={2:'common',4:'rare',6:'epic',8:'epic',12:'legendary'};
  const specialRarity={'early-supporter':'legendary','hundred-bookings':'rare','returning-customers':'epic','pilot-partner':'legendary'};
  const marketRarity={copper:'rare',amethyst:'epic',crown:'epic'};
  const marketDescriptions={
    copper:'Bakırın sıcak tonlarını taşıyan bu rozet, klasik berber aletlerinden ilham alır.',
    amethyst:'Ametistin mor tonlarından ilham alan bu rozet, işletme kartına mücevher görünümü katar.',
    crown:'Altın tonlu taç, işletme kartında sergilenebilen bir koleksiyon parçasıdır.'
  };
  const rarityLabels={common:'Yaygın',rare:'Nadir',epic:'Epik',legendary:'Efsanevi'};
  const rentalEndFormat=new Intl.DateTimeFormat('tr-TR',{
    day:'numeric',month:'long',year:'numeric',hour:'2-digit',minute:'2-digit',timeZoneName:'short'
  });

  function element(tag,className='',label) {
    const node=document.createElement(tag);
    if(className)node.className=className;
    if(label!==undefined)node.textContent=label;
    return node;
  }

  function button(className,label) {
    const node=element('button',className,label);
    node.type='button';
    return node;
  }

  function artwork(item,large=false) {
    if(item.category==='tenure')return large?art.artwork(item.months):art.medal(item.months);
    if(item.category==='age'){
      const crest=element('span','badge-gallery-age-art');
      crest.dataset.rarity=item.rarity;
      crest.setAttribute('aria-hidden','true');
      const numeral=item.years===ageLevels.at(-1).years?item.years+'+':String(item.years);
      crest.append(element('span','',item.years?numeral:'✦'));
      return crest;
    }
    const node=item.category==='special'
      ? element('span','special-badge-mark '+item.code,item.mark)
      : element('span','market-collectible badge-gallery-market-art');
    if(item.category==='market'){
      node.dataset.marketBadge=item.style;
      node.append(element('span','market-collectible-mark'));
    }
    node.setAttribute('aria-hidden','true');
    return node;
  }

  function badgeEntries(profile) {
    const current=profile.membershipBadge;
    const showTenure=level=>Array.isArray(profile.earnedTenureMonths)
      ? profile.earnedTenureMonths.includes(level.months)
      : level.months===current?.months || (!current?.honorary && level.months<current?.months);
    const tenure=catalog.map(level=>{
      const onDisplay=level.months===current?.months;
      const unlockedBy=catalog.find(badge=>badge.months===profile.tenureUnlockedBy?.[level.months]);
      return {
        ...level,key:'tenure-'+level.months,category:'tenure',rarity:tenureRarity[level.months],
        earned:onDisplay || showTenure(level),onDisplay,unlockedBy,
        honorary:onDisplay && Boolean(current?.honorary),award:onDisplay?current.description:null
      };
    });
    const special=specials.map(item=>({
      ...item,key:'special-'+item.code,category:'special',rarity:specialRarity[item.code],
      earned:Boolean(profile.specialBadges?.includes(item.code))
    }));
    const ageYears=profile.accountAge?.years;
    const ageCurrent=Math.min(ageYears,ageLevels.at(-1).years);
    const age=Number.isInteger(ageYears) && ageYears>=0?ageLevels.map(level=>({
      ...level,key:'age-'+level.years,category:'age',earned:level.years<=ageYears,
      onDisplay:level.years===ageCurrent
    })):[];
    return {tenure,age,special,market:marketEntries(profile)};
  }

  function marketEntries(profile) {
    const {badge,rental}=profile?.marketAppearance || {};
    const displayed=badge?{...badge,id:badge.id ?? 'displayed',equipped:true}:null;
    if(displayed?.temporary)Object.assign(displayed,{kind:'rental',description:rental?.description,endsAt:rental?.endsAt});
    const marketItems=Array.isArray(profile?.marketBadges)?profile.marketBadges:displayed?[displayed]:[];
    return marketItems
      .filter(item=>item && Object.hasOwn(marketRarity,item.style) && typeof item.name==='string' && item.name.trim())
      .map(item=>({
        ...item,key:'market-'+item.id,category:'market',rarity:item.kind==='limited'?'legendary':marketRarity[item.style],
        earned:true,onDisplay:Boolean(item.equipped)
      }));
  }

  function displayStatus(item) {
    if(item.onDisplay && (item.category==='tenure' || item.category==='age'))return 'Şu anki rozet';
    if(item.honorary)return 'Onursal rozet';
    if(item.onDisplay)return 'Vitrinde';
    if(item.category==='market')return 'Koleksiyonda';
    if(item.unlockedBy)return 'Açıldı';
    return item.earned?'Kazanıldı':'Kilitli';
  }

  function ageDuration({years,months,days}) {
    return [years?years+' yıl':'',months?months+' ay':'',!years && days?days+' gün':''].filter(Boolean).join(' ') || 'Bugün katıldı';
  }

  function ageThreshold(years) {
    if(years===0)return 'Katılımda';
    return years+(years===ageLevels.at(-1).years?'+':'')+' yıl';
  }

  function highestRarity(items) {
    const rank=Object.keys(rarityLabels);
    const score=item=>rank.indexOf(item.rarity)*2+Number(Boolean(item.onDisplay));
    return items.filter(item=>item.earned).reduce((best,item)=>!best || score(item)>score(best)?item:best,null);
  }

  function showcase(awards,dialog,openGallery) {
    let active, closeTimer;
    const actions=awards.querySelector('.salon-awards-actions');
    function close() {
      clearTimeout(closeTimer);
      if(active)active.tip.hidden=true;
      active=null;
    }
    function position() {
      if(!active)return;
      const {button:trigger,tip}=active;
      const {top,bottom,right}=trigger.getBoundingClientRect();
      const {clientWidth,clientHeight}=document.documentElement;
      const headerBottom=document.querySelector('.booking-header').getBoundingClientRect().bottom;
      if(bottom<=headerBottom || top>=clientHeight){close();return;}
      const below=bottom+5, above=top-tip.offsetHeight-5;
      tip.style.top=(below+tip.offsetHeight<=clientHeight-8?below:Math.max(8,above))+'px';
      tip.style.left=Math.max(12,Math.min(right-tip.offsetWidth,clientWidth-tip.offsetWidth-12))+'px';
    }
    function show(entry) {
      if(entry.button.hidden || dialog.open || entry.button.getAttribute('aria-expanded')==='true')return;
      close();
      active=entry;
      entry.tip.hidden=false;
      position();
    }
    function scheduleClose(entry) {
      if(active!==entry)return;
      clearTimeout(closeTimer);
      closeTimer=setTimeout(()=>{
        if(document.activeElement!==entry.button && !entry.button.matches(':hover') && !entry.tip.matches(':hover'))close();
      },200);
    }
    const entries=categories.map(({id,label})=>{
      const trigger=button('salon-award');
      trigger.hidden=true;
      trigger.setAttribute('aria-haspopup','dialog');
      trigger.setAttribute('aria-controls',dialog.id);
      trigger.setAttribute('aria-expanded','false');
      const tip=element('div','salon-award-tooltip');
      tip.id='salon-award-tip-'+id;
      tip.hidden=true;
      tip.setAttribute('role','tooltip');
      trigger.setAttribute('aria-describedby',tip.id);
      const heading=element('strong');
      const meta=element('span','salon-award-meta');
      const detail=element('p');
      tip.append(heading,meta,detail);
      const entry={id,label,button:trigger,tip,heading,meta,detail};
      trigger.addEventListener('pointerenter',event=>{if(event.pointerType!=='touch')show(entry);});
      trigger.addEventListener('pointerleave',()=>scheduleClose(entry));
      trigger.addEventListener('focus',()=>show(entry));
      trigger.addEventListener('blur',()=>scheduleClose(entry));
      trigger.addEventListener('click',()=>openGallery(trigger,entry.key));
      tip.addEventListener('pointerenter',()=>clearTimeout(closeTimer));
      tip.addEventListener('pointerleave',()=>scheduleClose(entry));
      actions.append(trigger);
      document.body.append(tip);
      return entry;
    });
    document.addEventListener('pointerdown',event=>{
      if(active && !active.button.contains(event.target) && !active.tip.contains(event.target))close();
    });
    document.addEventListener('keydown',event=>{
      if(event.key==='Escape' && active){event.preventDefault();close();}
    });
    window.addEventListener('scroll',position,{capture:true,passive:true});
    window.addEventListener('resize',position);

    function update(profile) {
      const groups=badgeEntries(profile || {});
      const displayed={
        tenure:groups.tenure.findLast(item=>item.earned),
        age:groups.age.findLast(item=>item.earned),
        special:highestRarity(groups.special),
        market:highestRarity(groups.market)
      };
      for(const entry of entries){
        const {id,label,button:trigger,heading,meta,detail}=entry;
        const item=displayed[id];
        if(active===entry && entry.key!==item?.key)close();
        entry.key=item?.key;
        trigger.hidden=!item;
        if(!item)continue;
        trigger.replaceChildren(artwork(item));
        const duration=id==='tenure'?item.months+' aylık kıdem'+(item.honorary?' · Onursal':'')
          :id==='age'?ageDuration(profile.accountAge):item.kind==='rental'?'Süreli vitrin rozeti':label;
        heading.textContent=item.name;
        meta.textContent=duration+' · '+rarityLabels[item.rarity];
        detail.textContent=item.award || item.description?.trim() || (id==='age'
          ? item.years?'İşletme Hallet’te '+item.years+'. yılını tamamladığında kazanılır.':'Hallet’e katılınca kazanılır.'
          : marketDescriptions[item.style]);
        trigger.setAttribute('aria-label',item.name+' · '+label+' rozeti');
      }
      awards.hidden=entries.every(entry=>entry.button.hidden);
      position();
    }
    function resetExpanded() {
      for(const entry of entries)entry.button.setAttribute('aria-expanded','false');
    }
    return {update,close,resetExpanded};
  }

  function nextMilestone(progress, isSelected) {
    const next=catalog.find(level=>level.months===progress?.nextMonths);
    if(!next || !Number.isFinite(progress.daysUntil) || !Number.isFinite(progress.elapsedDays) ||
       !Number.isFinite(progress.totalDays) || progress.totalDays<=0)return null;
    const card=element('div','badge-gallery-progress');
    const caption=element('div','badge-gallery-progress-caption');
    caption.append(element('strong','',isSelected?'Kıdemle açılmasına':next.name+' rozetine doğru'),
      element('span','',progress.daysUntil>0?progress.daysUntil+' gün kaldı':'Bugün açılıyor'));
    const meter=element('progress');
    meter.max=progress.totalDays;
    meter.value=Math.max(0,Math.min(progress.elapsedDays,progress.totalDays));
    meter.setAttribute('aria-label',next.name+' rozetine ilerleme');
    card.append(caption,meter);
    return card;
  }

  function create(profile,{preferredKey}={}) {
    const entries=badgeEntries(profile);
    const featured=entries.market.find(item=>item.onDisplay) || entries.market[0];
    let selected=Object.values(entries).flat().find(item=>item.key===preferredKey) || entries.tenure.find(item=>item.onDisplay) ||
      entries.special.find(item=>item.earned) || featured || entries.age.find(item=>item.onDisplay) || entries.tenure[0];
    let category=selected.category;
    const root=element('div','badge-gallery');
    const index=element('div','badge-gallery-index');
    const controls=element('div','badge-gallery-categories');
    controls.setAttribute('role','group');
    controls.setAttribute('aria-label','Rozet kategorileri');
    const description=element('p','badge-gallery-index-description');
    const currentBadge=element('div','badge-gallery-current');
    const tiles=element('div','badge-gallery-tiles');
    tiles.id='badge-gallery-tiles';
    const spotlight=element('section','badge-gallery-spotlight');
    spotlight.id='badge-gallery-spotlight';
    spotlight.setAttribute('aria-label','Rozet ayrıntısı');
    const live=element('p','sr-only');
    live.setAttribute('role','status');
    const filters=categories.filter(group=>group.id!=='age' || entries.age.length).map(group=>{
      const filter=button('badge-gallery-category',group.label);
      filter.setAttribute('aria-controls',tiles.id);
      filter.addEventListener('click',()=>{
        if(category===group.id)return;
        category=group.id;
        selected=entries[category].find(item=>item.onDisplay) || entries[category].find(item=>item.earned) || entries[category][0];
        renderIndex();
        renderSpotlight(true);
      });
      return {filter,group};
    });

    function syncTiles() {
      for(const tile of tiles.querySelectorAll('button')){
        tile.setAttribute('aria-pressed',String(tile.dataset.badgeKey===selected?.key));
      }
    }

    function renderIndex() {
      for(const {filter,group} of filters)filter.setAttribute('aria-pressed',String(category===group.id));
      root.dataset.badgeCategory=category;
      description.textContent=categories.find(group=>group.id===category).description;
      const group=entries[category];
      const current=(category==='tenure' || category==='age')?group.find(item=>item.onDisplay):null;
      currentBadge.hidden=category!=='tenure' && category!=='age';
      if(!currentBadge.hidden){
        const label=category==='age'?'Şu anki hesap yaşı rozeti':'Şu anki kıdem rozeti';
        const name=current?current.name:'Henüz kıdem rozeti yok';
        const detail=category==='age'?ageDuration(profile.accountAge)
          :current?.honorary?'Onursal rozet':current?current.months+' aylık kıdem':'İlk rozet 2 ayda açılır';
        currentBadge.replaceChildren(element('span','',label),element('strong','',name),element('small','',detail));
      }
      const buttons=group.map(item=>{
        const tile=button('badge-gallery-tile');
        tile.dataset.badgeKey=item.key;
        tile.dataset.earned=String(item.earned);
        if(item===current)tile.dataset.current='true';
        tile.setAttribute('aria-controls',spotlight.id);
        const status=item.category==='age'?ageThreshold(item.years)+' · '+(item===current?'Şu anki':displayStatus(item))
          :item.kind==='rental'?'Süreli vitrin rozeti':displayStatus(item);
        tile.append(artwork(item),element('strong','',item.name),element('small','',status));
        tile.addEventListener('click',()=>{
          if(selected?.key===item.key)return;
          selected=item;
          syncTiles();
          renderSpotlight(true);
        });
        return tile;
      });
      tiles.replaceChildren(...buttons);
      syncTiles();
    }

    function renderSpotlight(announce=false) {
      if(!selected){
        spotlight.replaceChildren(element('h3','','Market koleksiyonu boş'),
          element('p','','İşletme bir market rozeti aldığında burada görünür.'));
        live.textContent=announce?'Market koleksiyonu boş':'';
        return;
      }
      const {name,months,rarity,earned,kind}=selected;
      const stage=element('div','badge-gallery-stage');
      stage.dataset.rarity=rarity;
      stage.append(artwork(selected,true));
      const content=element('div','badge-gallery-content');
      const marks=element('div','badge-gallery-marks');
      const rarityTag=element('span','badge-gallery-tag',rarityLabels[rarity]);
      rarityTag.dataset.rarity=rarity;
      const status=element('span','badge-gallery-tag badge-gallery-status',displayStatus(selected));
      status.dataset.earned=String(earned);
      marks.append(rarityTag,status);
      if(selected.honorary)marks.append(element('span','badge-gallery-tag','Onursal'));
      const note=element('div','badge-gallery-note');
      if(selected.category==='tenure'){
        const highest=earned && months===catalog.at(-1).months;
        const title=highest?'En yüksek kıdem rozeti':selected.honorary?'Onursal kıdem rozeti'
          :selected.unlockedBy?'Üst rozetle açıldı':months+' aylık kıdem · '+selected.title;
        const description=selected.honorary?selected.award || 'Hallet tarafından onursal olarak verildi.'
          :selected.unlockedBy?selected.unlockedBy.name+' rozetiyle birlikte açıldı.':selected.description;
        note.append(element('strong','',title),element('p','',description));
        const next=profile.tenureProgress;
        const selectedIsNext=!earned && next?.nextMonths===months;
        if(selectedIsNext || (selected.onDisplay && next?.nextMonths>months)){
          const progress=nextMilestone(next,selectedIsNext);
          if(progress)note.append(progress);
        }
      }else if(selected.category==='age'){
        const {years}=selected;
        const age=profile.accountAge;
        note.append(element('strong','',years===0?'İlk günden açık':ageThreshold(years)+' · Hesap yaşı'),
          element('p','',years===0?'İşletme Hallet’e katıldığında açılır.'
            :'İşletme Hallet’te '+years+'. yılını tamamladığında açılır.'));
        const next=entries.age.find(item=>!item.earned);
        if(next && Number.isInteger(age.daysUntilNext))note.append(element('p','badge-gallery-next',
          'Sıradaki rozet '+next.name+' · '+age.daysUntilNext+' gün kaldı'));
      }else if(selected.category==='special'){
        note.append(element('strong','',kind),element('p','',selected.description));
      }else if(kind==='rental'){
        note.append(element('strong','','Süreli vitrin rozeti'));
        const description=selected.description?.trim();
        if(description)note.append(element('p','',description));
        note.append(element('p','','Hallet Market üzerinden süreli olarak etkinleştirildi.'));
        const endsAt=Date.parse(selected.endsAt);
        if(Number.isFinite(endsAt)){
          const expiry=element('p','badge-gallery-next','Vitrin süresi ');
          const time=element('time','',rentalEndFormat.format(endsAt));
          time.dateTime=selected.endsAt;
          expiry.append(time,' tarihinde sona erer.');
          note.append(expiry);
        }
      }else{
        const description=selected.description?.trim() || marketDescriptions[selected.style];
        note.append(element('strong','',kind==='limited'?'Sınırlı koleksiyon':'Koleksiyon rozeti'),
          element('p','',description));
        if(kind==='limited')note.append(element('p','badge-gallery-next','Bu rozet yalnızca koleksiyonun satış döneminde edinilebilir.'));
      }
      content.append(element('h3','',name),marks,note);
      spotlight.replaceChildren(stage,content);
      live.textContent=announce?name+', '+rarityLabels[rarity]+', '+displayStatus(selected):'';
    }

    function refreshMarket(profile) {
      entries.market=marketEntries(profile);
      if(category!=='market')return;
      const focusedKey=tiles.contains(document.activeElement)?document.activeElement.dataset.badgeKey:null;
      selected=entries.market.find(item=>item.key===selected?.key)
        || entries.market.find(item=>item.onDisplay) || entries.market[0];
      renderIndex();
      renderSpotlight(true);
      if(focusedKey){
        const buttons=Array.from(tiles.querySelectorAll('button'));
        const focused=buttons.find(tile=>tile.dataset.badgeKey===focusedKey)
          || buttons.find(tile=>tile.dataset.badgeKey===selected?.key)
          || filters.find(({group})=>group.id==='market').filter;
        focused.focus({preventScroll:true});
      }
    }

    controls.append(...filters.map(({filter})=>filter));
    index.append(controls,description,currentBadge,tiles);
    root.append(index,spotlight,live);
    renderIndex();
    renderSpotlight();
    return {root,refreshMarket};
  }

  globalThis.halletBadgeGallery={create,showcase};
})();
