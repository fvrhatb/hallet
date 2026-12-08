'use strict';

(() => {
  const kinds={badge:'Koleksiyon rozeti',theme:'İşletme kartı teması',limited:'Sınırlı koleksiyon',rental:'Süreli vitrin'};
  const rentalDurations={week:'1 hafta',month:'1 ay'};
  const rentalStatuses={active:'Etkin',scheduled:'Planlandı',expired:'Süresi doldu'};
  const maxLooks=3;
  const number=new Intl.NumberFormat('tr-TR');
  const signed=new Intl.NumberFormat('tr-TR',{signDisplay:'exceptZero'});
  const zone='Europe/Istanbul';
  const time=new Intl.DateTimeFormat('tr-TR',{dateStyle:'medium',timeStyle:'short',timeZone:zone});
  const wallTime=new Intl.DateTimeFormat('en-CA',{year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23',timeZone:zone});

  function node(tag,text,className){
    const result=document.createElement(tag);
    if(className)result.className=className;
    if(text!==undefined)result.textContent=text;
    return result;
  }

  function button(text,action){
    const control=node('button',text,'button');
    control.type='button';
    control.addEventListener('click',action);
    return control;
  }

  function skeleton(id,className){
    const placeholder=node('div',undefined,className+' loading-sheen');
    placeholder.id='market-'+id;
    placeholder.hidden=true;
    placeholder.setAttribute('aria-hidden','true');
    return placeholder;
  }

  function shape(className=''){
    return node('span',undefined,className?'booking-sheen '+className:'booking-sheen');
  }

  function businessSkeleton(){
    const placeholder=skeleton('business-loading','platform-market-list platform-market-business-loading');
    for(let index=0;index<3;index++){
      const row=node('div',undefined,'platform-market-row platform-market-placeholder');
      const identity=node('span',undefined,'platform-market-identity');
      identity.append(shape(),shape());
      row.append(identity,shape());
      placeholder.append(row);
    }
    return placeholder;
  }

  function detailSkeleton(){
    const placeholder=skeleton('detail-loading','platform-market-form platform-market-detail-loading');
    const heading=node('div',undefined,'platform-market-head');
    heading.append(shape('platform-market-detail-name'),shape('platform-market-detail-balance'));
    const field=(className)=>{
      const group=node('div',undefined,'platform-market-detail-group');
      group.append(shape('platform-market-detail-label'),shape(className));
      return group;
    };
    placeholder.append(
      heading,
      field('platform-market-editor-input'),
      field('platform-market-editor-textarea'),
      shape('platform-market-editor-action'),
      field('platform-market-detail-line'),
      field('platform-market-detail-line')
    );
    return placeholder;
  }

  function renderPreview(preview,{name,badgeStyle,themeStyle}){
    if(themeStyle)preview.dataset.marketTheme=themeStyle;
    else delete preview.dataset.marketTheme;
    const badge=preview.querySelector('.market-collectible');
    badge.hidden=!badgeStyle;
    if(badgeStyle)badge.dataset.marketBadge=badgeStyle;
    else delete badge.dataset.marketBadge;
    badge.querySelector('[data-preview-badge-name]').textContent=name;
  }

  function dateLabel(value){
    const label=node('time',time.format(new Date(value)));
    label.dateTime=value;
    return label;
  }

  function toInput(value){
    const parts=Object.fromEntries(wallTime.formatToParts(new Date(value)).map(({type,value:part})=>[type,part]));
    return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}`;
  }

  function parseIstanbul(value){
    const base=Date.parse(`${value}:00Z`);
    if(!Number.isFinite(base))return null;
    // Derive the local offset from browser time zone data at nearby instants.
    const candidates=new Set();
    for(const sample of [base-86400000,base+86400000]){
      const delta=Date.parse(`${toInput(sample)}:00Z`)-sample;
      const instant=base-delta;
      if(toInput(instant)===value)candidates.add(instant);
    }
    if(candidates.size!==1)return null;
    return new Date(candidates.values().next().value).toISOString();
  }

  function create({request,onExpired}){
    const el=key=>document.getElementById('market-'+key);
    const operations=new Map();
    const productFields=el('product-fields');
    const saveLoading=el('product-save-loading'), saveProgress=el('product-save-progress');
    const businessLoading=businessSkeleton(), detailLoading=detailSkeleton();
    const businessList=el('businesses'), creditDetail=el('credit-detail'), more=el('more');
    businessList.after(businessLoading);
    creditDetail.after(detailLoading);
    status('business-state');
    status('detail-feedback');
    const preview=createPreview();
    el('preview').append(preview);
    let products=new Map(),businesses=new Map();
    let editing=null,selected=null,cursor=null,query='',creditAttempt=null;
    let active=false,appendingBusinesses=false,rentalClock;

    function createPreview(label='Koleksiyon'){
      const card=el('preview-template').content.firstElementChild.cloneNode(true);
      card.querySelector('[data-preview-label]').textContent=label;
      return card;
    }

    function status(key,text='',error=false,{visuallyHidden=false}={}){
      const target=el(key);
      // Keep these live regions mounted so changes to their loading text can be announced.
      const creditStatus=key==='business-state'||key==='detail-feedback';
      target.textContent=text;
      target.hidden=!creditStatus&&!text;
      if(creditStatus)target.classList.toggle('sr-only',visuallyHidden||!text);
      target.classList.toggle('error-text',error);
    }

    async function perform(key,path,options,success,failure,{replace=true}={}){
      if(!active||(!replace&&operations.has(key)))return;
      operations.get(key)?.abort();
      const controller=new AbortController();
      operations.set(key,controller);
      try{
        const data=await request(path,{...options,signal:controller.signal});
        if(!controller.signal.aborted&&active)success(data);
      }catch(error){
        if(!controller.signal.aborted&&active&&!onExpired(error))failure(error);
      }finally{
        if(operations.get(key)===controller){operations.delete(key);sync();}
      }
    }

    function sync(){
      const catalogLoading=operations.has('catalog');
      const savingProduct=operations.has('save-product');
      const loadingBusinesses=operations.has('businesses');
      const loadingDetail=operations.has('detail');
      productFields.disabled=productFields.hidden=savingProduct;
      saveLoading.hidden=!savingProduct;
      el('new').disabled=savingProduct;
      el('credit-fields').disabled=operations.has('save-credit')||loadingDetail;
      el('catalog-reload').disabled=catalogLoading||savingProduct;
      el('catalog-loading').hidden=!catalogLoading;
      el('products').hidden=catalogLoading;
      el('product-results').setAttribute('aria-busy',String(catalogLoading));
      businessList.hidden=loadingBusinesses&&!appendingBusinesses;
      businessList.setAttribute('aria-busy',String(loadingBusinesses));
      businessLoading.hidden=!loadingBusinesses;
      businessLoading.toggleAttribute('data-appending',appendingBusinesses);
      more.hidden=!cursor;
      more.setAttribute('aria-disabled',String(loadingBusinesses));
      detailLoading.hidden=!loadingDetail;
      creditDetail.setAttribute('aria-busy',String(loadingDetail));
    }

    function productState(product){
      if(!product.enabled)return 'Yayında değil';
      if(product.available)return 'Satışta';
      return product.kind==='limited'&&Date.parse(product.startsAt)>Date.now()?'Planlandı':'Satış sona erdi';
    }

    function renderProducts(){
      el('products').replaceChildren(...[...products.values()].map(product=>{
        const item=node('li');
        const edit=button(undefined,()=>showEditor(product));
        edit.className='platform-market-row';
        edit.setAttribute('aria-pressed',String(editing?.id===String(product.id)));
        const identity=node('span',undefined,'platform-market-identity');
        const meta=[kinds[product.rental?'rental':product.kind]];
        if(product.rental)meta.push(rentalDurations[product.rental.duration],`${product.rental.looks.length} görünüm`);
        meta.push(`${number.format(product.price)} kredi`,productState(product));
        if(product.kind==='limited'){
          const dateRange=[product.startsAt,product.endsAt].filter(Boolean).map(value=>time.format(new Date(value))).join(' – ');
          if(dateRange)meta.push(dateRange);
        }
        identity.append(node('strong',product.name),node('small',meta.join(' · '),'muted'));
        edit.append(identity,node('span','Düzenle','platform-market-row-action'));
        item.append(edit);
        return item;
      }));
    }

    async function loadProducts(){
      const reload=el('catalog-reload');
      const restoreFocus=document.activeElement===reload;
      status('catalog-state','Katalog yükleniyor…');
      const pending=perform('catalog','/market',{},data=>{
        products=new Map(data.products.map(row=>[String(row.id),row]));
        renderProducts();
        status('catalog-state',products.size?'':'Katalogda henüz ürün yok.');
      },error=>status('catalog-state',error.publicMessage||'Katalog yüklenemedi. Yenile ile tekrar deneyebilirsin.',true));
      sync();
      await pending;
      if(active&&restoreFocus&&!reload.disabled&&document.activeElement===document.body)reload.focus({preventScroll:true});
    }

    function lookValues(look){
      return {
        name:look.querySelector('input').value.trim(),
        badgeStyle:look.querySelector('[data-look-art="badge"]').value,
        themeStyle:look.querySelector('[data-look-art="theme"]').value
      };
    }

    function syncLookControls(){
      const looks=[...el('rental-looks').children];
      el('rental-add-look').hidden=looks.length>=maxLooks;
      looks.forEach((look,index)=>{
        look.querySelector('legend').textContent=`${index+1}. görünüm`;
        const remove=look.querySelector('button');
        remove.hidden=looks.length===1;
        remove.setAttribute('aria-label',`${index+1}. görünümü kaldır`);
      });
    }

    function appendLook(data={name:''}){
      const look=el('look-template').content.firstElementChild.cloneNode(true);
      const name=look.querySelector('input');
      name.value=data.name;
      for(const style of ['badge','theme']){
        const select=look.querySelector(`[data-look-art="${style}"]`);
        const options=Array.from(el(`${style}-style`).options,option=>option.cloneNode(true));
        select.append(...options);
        select.value=data[style+'Style']||options[0].value;
      }
      const card=createPreview('Süreli vitrin');
      look.insertBefore(card,look.querySelector('button'));
      const update=()=>{
        const values=lookValues(look);
        renderPreview(card,{...values,name:values.name||'Görünüm önizleme'});
      };
      look.addEventListener('input',update);
      look.querySelector('button').addEventListener('click',()=>{
        const adjacent=look.nextElementSibling||look.previousElementSibling;
        if(!adjacent)return;
        look.remove();
        syncLookControls();
        adjacent.querySelector('input').focus();
      });
      update();
      el('rental-looks').append(look);
      return name;
    }

    function syncProductFields(){
      const kind=el('kind').value,limited=kind==='limited',rental=kind==='rental';
      el('art-fields').hidden=rental;
      el('badge-field').hidden=kind==='theme';
      el('theme-field').hidden=kind==='badge';
      el('date-fields').hidden=!limited;
      el('start').required=limited;
      el('end').required=limited;
      el('rental-fields').hidden=!rental;
      el('rental-fields').disabled=!rental;
      el('rental-edit-note').hidden=!editing;
      el('preview').hidden=rental;
      if(rental){
        if(!el('rental-looks').childElementCount)appendLook();
        syncLookControls();
      }else{
        renderPreview(preview,{
          name:el('name').value.trim()||'Rozet önizleme',
          badgeStyle:kind==='theme'?null:el('badge-style').value,
          themeStyle:kind==='badge'?null:el('theme-style').value
        });
      }
    }

    function showEditor(product=null,{focus=true,feedback=''}={}){
      if(operations.has('save-product')&&!feedback)return;
      editing=product?{id:String(product.id),revision:product.revision}:null;
      el('product-form').reset();
      el('rental-looks').replaceChildren();
      el('kind').disabled=Boolean(editing);
      el('editor-title').textContent=editing?'Ürünü düzenle':'Yeni ürün';
      el('product-save').textContent=editing?'Değişiklikleri kaydet':'Ürünü oluştur';
      el('new').hidden=!editing;
      if(product){
        el('kind').value=product.rental?'rental':product.kind;
        el('name').value=product.name;
        el('price').value=product.price;
        el('description').value=product.description||'';
        el('enabled').checked=product.enabled;
        if(product.badgeStyle)el('badge-style').value=product.badgeStyle;
        if(product.themeStyle)el('theme-style').value=product.themeStyle;
        if(product.startsAt)el('start').value=toInput(product.startsAt);
        if(product.endsAt)el('end').value=toInput(product.endsAt);
        if(product.rental){
          el('rental-duration').value=product.rental.duration;
          el('rental-scheduled').checked=product.rental.scheduled;
          for(const look of product.rental.looks)appendLook(look);
        }
      }
      syncProductFields();
      renderProducts();
      status('product-feedback',feedback);
      if(focus)el('name').focus();
    }

    async function saveProduct(event){
      event.preventDefault();
      if(!active||operations.has('save-product'))return;
      const kind=el('kind').value;
      const limited=kind==='limited',rental=kind==='rental';
      const name=el('name').value.trim();
      const startsAt=limited?parseIstanbul(el('start').value):null;
      const endsAt=limited?parseIstanbul(el('end').value):null;
      if(!name){status('product-feedback','Ürün adını yaz.',true);el('name').focus();return;}
      if(limited&&(!startsAt||!endsAt||endsAt<=startsAt)){
        status('product-feedback','Bitişi, geçerli bir başlangıç saatinden sonraya ayarla.',true);
        el(!startsAt?'start':'end').focus();
        return;
      }
      const body={kind:rental?'theme':kind,name,description:el('description').value.trim(),price:el('price').valueAsNumber,
        badgeStyle:kind==='theme'||rental?null:el('badge-style').value,themeStyle:kind==='badge'?null:el('theme-style').value,
        startsAt,endsAt,enabled:el('enabled').checked};
      if(rental){
        const looks=Array.from(el('rental-looks').children,lookValues);
        const unnamed=looks.findIndex(look=>!look.name);
        if(unnamed>=0){
          status('product-feedback','Her görünüm için bir ad yaz.',true);
          el('rental-looks').children[unnamed].querySelector('input').focus();
          return;
        }
        body.themeStyle=looks[0].themeStyle;
        body.rental={duration:el('rental-duration').value,scheduled:el('rental-scheduled').checked,looks};
      }
      const previous=editing;
      if(previous)body.revision=previous.revision;
      const previousFocus=document.activeElement;
      const restoreFocus=productFields.contains(previousFocus);
      saveLoading.style.minBlockSize=productFields.getBoundingClientRect().height+'px';
      saveLoading.toggleAttribute('data-extended',limited||rental);
      status('product-feedback');
      const pending=perform('save-product','/market/products'+(previous?'/'+encodeURIComponent(previous.id):''),{method:previous?'PUT':'POST',body},data=>{
        operations.get('catalog')?.abort();
        products.set(String(data.product.id),data.product);
        showEditor(data.product,{focus:false,feedback:previous?'Ürün güncellendi.':'Ürün oluşturuldu.'});
        status('catalog-state');
      },error=>status('product-feedback',error.publicMessage||'Ürün kaydedilemedi. Tekrar deneyebilirsin.',true),{replace:false});
      const signal=operations.get('save-product')?.signal;
      sync();
      if(signal&&restoreFocus)saveProgress.focus({preventScroll:true});
      await pending;
      if(active&&signal&&!signal.aborted&&restoreFocus&&[saveProgress,document.body].includes(document.activeElement)){
        const target=previousFocus.getClientRects().length&&!previousFocus.matches(':disabled')?previousFocus:el('product-save');
        target.focus({preventScroll:true});
      }
    }

    function businessControl(id){
      return id?businessList.querySelector(`[data-market-business-id="${CSS.escape(id)}"]`):null;
    }

    function renderBusinesses(){
      const focusedId=document.activeElement?.dataset.marketBusinessId;
      businessList.replaceChildren(...[...businesses.values()].map(business=>{
        const item=node('li');
        const control=button(undefined,event=>{
          event.currentTarget.focus({preventScroll:true});
          void loadDetail(business.id);
        });
        control.className='platform-market-row';
        control.dataset.marketBusinessId=String(business.id);
        control.setAttribute('aria-pressed',String(String(business.id)===selected));
        const identity=node('span',undefined,'platform-market-identity');
        identity.append(node('strong',business.name),node('small','/s/'+business.slug,'muted'));
        control.append(identity,node('span',number.format(business.balance)+' kredi','platform-market-row-action'));
        item.append(control);
        return item;
      }));
      if(focusedId)businessControl(focusedId)?.focus({preventScroll:true});
    }

    function loadBusinesses(before=null){
      const params=new URLSearchParams();
      if(query)params.set('q',query);
      if(before)params.set('before',before);
      appendingBusinesses=Boolean(before);
      status('business-state','İşletmeler yükleniyor…',false,{visuallyHidden:true});
      void perform('businesses','/market/businesses'+(params.size?'?'+params:''),{},data=>{
        if(!before)businesses.clear();
        let firstAdded;
        for(const business of data.businesses){
          const id=String(business.id);
          if(before&&!firstAdded&&!businesses.has(id))firstAdded=id;
          businesses.set(id,business);
        }
        cursor=data.nextCursor;
        renderBusinesses();
        if(businesses.size){
          status('business-state',`${number.format(businesses.size)} işletme listelendi.`,false,{visuallyHidden:true});
        }else status('business-state','Aramana uyan işletme bulunamadı.');
        if(before&&!cursor&&document.activeElement===more){
          (businessControl(firstAdded)||el('search')).focus({preventScroll:true});
        }
      },error=>status('business-state',error.publicMessage||'İşletmeler yüklenemedi. Ara ile tekrar deneyebilirsin.',true));
      sync();
    }

    function renderRentals(rentals){
      const items=rentals.map(rental=>{
        const item=node('li',undefined,'platform-market-rental');
        const heading=node('div',undefined,'platform-market-head');
        heading.append(node('strong',rental.name),node('span',rentalStatuses[rental.status],'platform-market-rental-status'));
        const dates=node('div',undefined,'platform-market-rental-dates muted');
        dates.append(dateLabel(rental.startsAt),' – ',dateLabel(rental.endsAt));
        item.append(heading,dates);
        const current=rental.status==='active'?rental.looks[rental.lookIndex]:null;
        if(current){
          const card=createPreview('Etkin görünüm');
          renderPreview(card,current);
          item.append(card);
        }
        return item;
      });
      el('rentals').replaceChildren(...(items.length?items:[node('li','Henüz süreli vitrin kaydı yok.','muted')]));
    }

    function renderDetail({business,history,rentals=[],serverNow}){
      const key=String(business.id);
      if(businesses.has(key))businesses.set(key,business);
      renderBusinesses();
      el('business-title').textContent=business.name;
      el('credit-balance').textContent=number.format(business.balance)+' kredi';
      renderRentals(rentals);
      rentalClock?.stop();
      rentalClock=globalThis.halletMarketRentalClock.watch(rentals,serverNow,()=>renderRentals(rentals));
      const items=history.map(row=>{
        const item=node('li',undefined,'platform-market-history-row');
        const identity=node('span',undefined,'platform-market-identity');
        const stamp=row.createdAt?time.format(new Date(row.createdAt)):'';
        const text=row.productName?`Satın alma · ${row.productName}`:row.reason;
        identity.append(node('strong',text),node('small',[stamp,row.actorEmail].filter(Boolean).join(' · '),'muted'));
        const delta=node('span',signed.format(row.delta)+' kredi','platform-market-history-delta');
        delta.dataset.positive=String(row.delta>0);
        item.append(identity,delta);
        return item;
      });
      el('history').replaceChildren(...(items.length?items:[node('li','Henüz kredi hareketi yok.','muted')]));
      creditDetail.hidden=false;
    }

    async function loadDetail(id){
      if(operations.has('save-credit'))return;
      rentalClock?.stop();
      const businessId=selected=String(id);
      creditDetail.hidden=true;
      el('credit-form').reset();
      creditAttempt=null;
      status('credit-feedback');
      status('detail-feedback','İşletme market bilgileri yükleniyor…',false,{visuallyHidden:true});
      for(const control of businessList.querySelectorAll('[data-market-business-id]')){
        control.setAttribute('aria-pressed',String(control.dataset.marketBusinessId===businessId));
      }
      const pending=perform('detail','/market/businesses/'+encodeURIComponent(businessId),{},data=>{
        renderDetail(data);
        status('detail-feedback');
      },error=>status('detail-feedback',error.publicMessage||'İşletme market bilgileri yüklenemedi. İşletmeyi tekrar seçebilirsin.',true));
      sync();
      await pending;
      if(active&&selected===businessId&&!creditDetail.hidden&&document.activeElement===businessControl(businessId)){
        el('business-title').focus();
      }
    }

    function saveCredits(event){
      event.preventDefault();
      if(!selected||operations.has('save-credit'))return;
      const reason=el('reason').value.trim(),delta=el('delta').valueAsNumber;
      if(!Number.isInteger(delta)||delta===0||!reason){
        status('credit-feedback','Sıfırdan farklı bir kredi değişimi ve işlem gerekçesi gir.',true);
        el(!delta?'delta':'reason').focus();
        return;
      }
      const fingerprint=JSON.stringify([selected,delta,reason]);
      if(creditAttempt?.fingerprint!==fingerprint)creditAttempt={fingerprint,requestId:crypto.randomUUID()};
      status('credit-feedback','Kredi işlemi kaydediliyor…');
      void perform('save-credit','/market/businesses/'+encodeURIComponent(selected)+'/credits',{
        method:'POST',body:{delta,reason,requestId:creditAttempt.requestId}
      },data=>{
        renderDetail(data);
        creditAttempt=null;
        el('credit-form').reset();
        status('credit-feedback','Kredi işlemi kaydedildi.');
      },error=>status('credit-feedback',error.publicMessage||'Kredi işlemi tamamlanamadı. Tekrar deneyebilirsin.',true),{replace:false});
      sync();
    }

    el('catalog-reload').addEventListener('click',loadProducts);
    el('new').addEventListener('click',()=>showEditor());
    el('product-form').addEventListener('submit',saveProduct);
    for(const field of ['kind','name','badge-style','theme-style'])el(field).addEventListener('input',syncProductFields);
    el('rental-add-look').addEventListener('click',()=>{
      if(el('rental-looks').childElementCount>=maxLooks)return;
      const name=appendLook();
      syncLookControls();
      name.focus();
    });
    el('search-form').addEventListener('submit',event=>{
      event.preventDefault();
      query=el('search').value.trim();
      cursor=null;
      loadBusinesses();
    });
    more.addEventListener('click',()=>{if(cursor&&!operations.has('businesses'))loadBusinesses(cursor);});
    el('credit-form').addEventListener('submit',saveCredits);

    return {
      open(){if(active)return;active=true;showEditor(null,{focus:false});loadProducts();loadBusinesses();},
      clear(){
        active=false;
        rentalClock?.stop();
        rentalClock=null;
        for(const controller of operations.values())controller.abort();
        operations.clear();
        appendingBusinesses=false;
        products.clear();businesses.clear();
        editing=selected=cursor=creditAttempt=null;query='';
        for(const key of ['products','businesses','history','rentals','rental-looks'])el(key).replaceChildren();
        for(const key of ['catalog-state','business-state','credit-feedback','detail-feedback','product-feedback'])status(key);
        for(const key of ['product-form','search-form','credit-form'])el(key).reset();
        creditDetail.hidden=true;
        sync();
      }
    };
  }

  globalThis.halletPlatformMarket={create};
})();
