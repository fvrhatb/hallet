const {test}=require('node:test');
const assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const http=require('node:http');
const {PNG}=require('pngjs');
const {createServer}=require('../app.cjs');

const secret='fixture-only-service-image-secret-32-bytes';
const ownerPath='/api/v1/owner/services/41/image';
const publicPath='/api/v1/salons/fixture/service-images/41';
const ownerStaffPath='/api/v1/owner/staff/61/image';
const publicStaffPath='/api/v1/salons/fixture/staff-images/61';
const galleryPath='/api/v1/platform/service-gallery';
const galleryCategoriesPath=galleryPath+'/categories';
const ownerGalleryPath='/api/v1/owner/service-gallery';
const token=Buffer.alloc(32,1).toString('base64url');
const browser=Buffer.alloc(32,2).toString('base64url');
const centralHost='hallet.example.com';
const domain='reservations.example.net';
const description='Makine veya makasla kesim.';

function croppedImage(width=512,fill=205) {
  const png=new PNG({width,height:512});
  png.data.fill(fill);
  return PNG.sync.write(png);
}

async function fixture(t,{custom=false,maintenance=false}={}) {
  const state={businessId:9n,hostBusinessId:9n,role:'owner',grant:'full',grantAfterLock:null,businessActive:true,serviceActive:true,
    offerActive:true,branchActive:true,description:null,image:null,
    staffActive:true,staffAssigned:true,staffOffered:true,staffImage:null,gallery:null,platformGrant:'write'};
  const galleryUploads=new Map();
  const galleryCategories=new Map([['haircut','Saç kesimi'],['beard','Sakal bakımı']]
    .map(([id,label])=>[id,{id,label,revision:1n,active:1}]));
  let uploadSnapshot;
  const db={
    async end(){},
    async beginTransaction(){uploadSnapshot=[...galleryUploads].map(([key,row])=>[key,{...row}]);},
    async commit(){uploadSnapshot=undefined;},
    async rollback(){
      if(!uploadSnapshot)return;
      galleryUploads.clear();
      for(const [key,row] of uploadSnapshot)galleryUploads.set(key,row);
      uploadSnapshot=undefined;
    },
    async query(sql,args){
      if(sql.includes('FROM platform_general_settings'))return [{maintenanceEnabled:Number(maintenance)}];
      if(sql.includes('FROM platform_admin_sessions'))return [{id:7n,email:'gallery.fixture@gmail.com',name:'Galeri Yetkilisi',
        permissions:state.platformGrant?{'fotograf-galerisi':state.platformGrant}:{}}];
      if(sql.startsWith('INSERT INTO service_gallery_categories')){
        const [id,label]=args;
        if([...galleryCategories.values()].some(row=>row.active && row.label.toLocaleLowerCase('tr')===label.toLocaleLowerCase('tr'))){
          throw Object.assign(new Error('Duplicate category'),{errno:1062});
        }
        galleryCategories.set(id,{id,label,revision:1n,active:1});
        return {affectedRows:1};
      }
      if(sql.startsWith('UPDATE service_gallery_categories')){
        const removing=sql.includes('SET active=0');
        const [first,second]=args;
        const row=galleryCategories.get(removing?first:second);
        if(!row || !row.active)return {affectedRows:0};
        if(!removing && [...galleryCategories.values()].some(other=>other!==row && other.active && other.label.toLocaleLowerCase('tr')===first.toLocaleLowerCase('tr'))){
          throw Object.assign(new Error('Duplicate category'),{errno:1062});
        }
        Object.assign(row,removing?{active:0}:{label:first});
        row.revision++;
        return {affectedRows:1};
      }
      if(sql.includes('FROM service_gallery_categories')){
        return [...galleryCategories.values()].filter(row=>(!sql.includes('active=1') || row.active) &&
          (!sql.includes('id=?') || row.id===args[0])).map(row=>({...row}));
      }
      if(sql.startsWith('INSERT INTO service_gallery_uploads')){
        if(!galleryUploads.has(args[0]))galleryUploads.set(args[0],{requestHash:args[1],photoId:null});
        return {affectedRows:1};
      }
      if(sql.includes('FROM service_gallery_uploads'))return [galleryUploads.get(args[0])];
      if(sql.startsWith('UPDATE service_gallery_uploads')){
        galleryUploads.get(args[1]).photoId=args[0];
        return {affectedRows:1};
      }
      if(sql.startsWith('INSERT INTO service_gallery_photos')){
        assert.equal(state.gallery,null,'the same upload must not create another photo');
        const [name,category,published,png,digest]=args;
        state.gallery={id:88n,revision:1n,name,category,published,png,digest};
        return {insertId:88n};
      }
      if(sql.startsWith('UPDATE service_gallery_photos')){
        const [name,category,published,itemId,revision]=args;
        const row=state.gallery;
        if(!row || String(row.id)!==String(itemId) || String(row.revision)!==String(revision))return {affectedRows:0};
        Object.assign(row,{name,category,published,revision:row.revision+1n});
        return {affectedRows:1};
      }
      if(sql.includes('FROM service_gallery_photos')){
        if(sql.startsWith('SELECT digest FROM service_gallery_photos'))assert.match(sql,/FOR UPDATE$/);
        const row=state.gallery;
        if(sql.startsWith('SELECT COUNT(*)'))return [{photoCount:Number(row?.category===args[0])}];
        if(sql.includes('category=?'))return row?.category===args[0]?[row]:[];
        if(!row || (sql.includes('id=?') && String(row.id)!==String(args[0])) || (sql.includes('published=1') && !row.published))return [];
        return [row];
      }
      if(sql.includes('FROM business_subscription_periods t'))return [{eligible:1}];
      if(sql.includes('FROM staff_auth_sessions'))return [{id:12n,business_id:state.businessId,role:state.role}];
      if(sql.includes('FROM business_admin_grants')){
        const grant=sql.endsWith('FOR UPDATE') && state.grantAfterLock!==null?state.grantAfterLock:state.grant;
        if(grant==='none')return [];
        return [{primaryGrant:0,scopedGrant:Number(grant==='branch'),branchId:31n,agenda:1,cash:0,reports:0}];
      }
      if(sql.startsWith('SELECT id FROM businesses'))return state.businessActive?[{id:state.businessId}]:[];
      if(sql.includes('b.created_at createdAt'))return [{id:9n,name:'Salon',slug:'fixture',zone:'Europe/Istanbul',createdAt:new Date('2025-01-01Z')}];
      if(sql.includes('FROM branches br JOIN businesses'))return [{id:31n,name:'Şube'}];
      if(sql.includes('FROM offerings o JOIN services'))return [{id:51n,branchId:31n,serviceId:41n,name:'Kesim',
        description:state.description,imageVersion:state.image?.digest??null,durationMinutes:30,priceMode:'fixed',price:'300.00',currency:'TRY',priceNote:null}];
      if(sql.includes('LEFT JOIN business_profiles'))return [{name:'Salon',profileBusinessId:null}];
      if(sql.includes('SELECT r.id,r.name,er.offering_id offeringId'))return state.staffActive && state.staffAssigned && state.staffOffered
        ? [{id:61n,name:'Deneme Kuaförü',offeringId:51n,imageVersion:state.staffImage?.digest??null}]:[];
      if(sql.startsWith('SELECT id FROM resources WHERE'))return String(args[0])==='9'&&String(args[1])==='61'?[{id:61n}]:[];
      if(sql.startsWith('INSERT INTO staff_images')){
        const [businessId,resourceId,png,digest]=args;
        state.staffImage={businessId:String(businessId),resourceId:String(resourceId),png,digest};
        return {affectedRows:1};
      }
      if(sql.startsWith('DELETE FROM staff_images')){
        if(state.staffImage?.businessId===String(args[0])&&state.staffImage.resourceId===String(args[1]))state.staffImage=null;
        return {affectedRows:1};
      }
      if(sql.includes('FROM staff_images')){
        const image=state.staffImage;
        if(!image)return [];
        if(sql.includes('JOIN businesses')){
          assert.match(sql,/r\.kind='staff'/);
          for(const table of ['b','r','er','br','o','s','ba'])assert.ok(sql.includes(table+'.is_active'),table);
          if(args.length===3 && image.businessId!==String(args[2]))return [];
          return args[0]==='fixture'&&image.resourceId===String(args[1])&&state.businessActive&&state.staffActive&&state.staffAssigned&&
            state.staffOffered&&state.serviceActive&&state.offerActive&&state.branchActive?[image]:[];
        }
        return image.businessId===String(args[0])&&image.resourceId===String(args[1])?[image]:[];
      }
      if(/FROM (offering_resources|platform_badge_overrides|market_wallets|market_rental_periods|market_inventory|business_special_badges)/.test(sql))return [];
      if(sql.startsWith('SELECT id FROM services WHERE'))return String(args[0])==='9'&&String(args[1])==='41'?[{id:41n}]:[];
      if(sql.startsWith('SELECT id,branch_id branchId FROM offerings'))return [];
      if(sql.startsWith('UPDATE services SET')){
        if(sql.includes('description'))state.description=args[2];
        return {affectedRows:1};
      }
      if(sql.startsWith('UPDATE offerings SET is_active=0'))return {affectedRows:0};
      if(sql.startsWith('INSERT INTO service_images')){
        const [businessId,serviceId,png,digest]=args;
        state.image={businessId:String(businessId),serviceId:String(serviceId),png,digest};
        return {affectedRows:1};
      }
      if(sql.startsWith('DELETE FROM service_images')){
        if(state.image?.businessId===String(args[0])&&state.image.serviceId===String(args[1]))state.image=null;
        return {affectedRows:1};
      }
      if(sql.includes('FROM service_images')){
        const image=state.image;
        if(!image)return [];
        if(sql.includes('JOIN businesses')){
          assert.match(sql,/b\.is_active/);
          assert.match(sql,/s\.is_active/);
          assert.match(sql,/o\.is_active/);
          assert.match(sql,/br\.is_active/);
          if(args.length===3 && image.businessId!==String(args[2]))return [];
          return args[0]==='fixture'&&image.serviceId===String(args[1])&&state.businessActive&&state.serviceActive&&
            state.offerActive&&state.branchActive?[image]:[];
        }
        return image.businessId===String(args[0])&&image.serviceId===String(args[1])?[image]:[];
      }
      assert.fail('Unexpected query '+sql);
    }
  };
  const domainService=custom?{
    configured:true,allowedMain:new Set([centralHost,'127.0.0.1']),origin:'https://'+centralHost,
    host:async(_db,hostname)=>hostname===domain?{businessId:state.hostBusinessId,businessSlug:'fixture'}:null,
    isActive:()=>true
  }:undefined;
  const app=createServer({secret,open:async()=>db,domainService,domainEnv:{},integrationEnv:{},
    platformEnv:{HALLET_PLATFORM_ADMIN_EMAIL:'primary.fixture@gmail.com',HALLET_PLATFORM_ADMIN_GOOGLE_SUB:'gallery-primary-fixture'},settingsEnabled:maintenance});
  await new Promise(resolve=>app.listen(0,'127.0.0.1',resolve));
  t.after(()=>new Promise(resolve=>app.close(resolve)));
  const origin='http://127.0.0.1:'+app.address().port;
  const request=(path,{method='GET',payload,authenticated=false,withCookie=authenticated,hostname,headers={}}={})=>{
    const requestHeaders={...(authenticated?{Authorization:'Bearer '+token}:{}),...(withCookie?{Cookie:'hallet_browser_session='+browser}:{}),...headers};
    if(hostname)return new Promise((resolve,reject)=>{
      const req=http.request(origin+path,{method,headers:{...requestHeaders,Host:hostname}},res=>{
        const chunks=[];
        res.on('data',chunk=>chunks.push(chunk));
        res.on('end',()=>resolve({status:res.statusCode,json:()=>JSON.parse(Buffer.concat(chunks))}));
        res.on('error',reject);
      });
      req.on('error',reject);
      req.end();
    });
    if(payload!==undefined){
      requestHeaders.Origin??=origin;
      requestHeaders['Content-Type']=Buffer.isBuffer(payload)?'image/png':'application/json';
    }
    return fetch(origin+path,{method,headers:requestHeaders,
      body:payload===undefined||Buffer.isBuffer(payload)?payload:JSON.stringify(payload)});
  };
  return {state,request,upload:(payload=croppedImage())=>request(ownerPath,{method:'PUT',payload,authenticated:true})};
}

test('a cropped image round trips through owner and public endpoints with an ETag and HEAD metadata',async t=>{
  const {request,upload}=await fixture(t);
  const input=croppedImage();
  const put=await upload(input);
  assert.equal(put.status,200);
  const {imageVersion}=await put.json();
  const owner=await request(ownerPath,{authenticated:true});
  assert.equal(owner.status,200);
  assert.match(owner.headers.get('cache-control'),/no-store/);
  const bytes=Buffer.from(await owner.arrayBuffer());
  assert.deepEqual(PNG.sync.read(bytes).data,PNG.sync.read(input).data);
  assert.equal(imageVersion,createHash('sha256').update(bytes).digest('hex'));
  const path=publicPath+'?v='+imageVersion;
  const head=await request(path,{method:'HEAD'});
  assert.equal(head.status,200);
  assert.equal(head.headers.get('etag'),'"'+imageVersion+'"');
  assert.equal(head.headers.get('content-type'),'image/png');
  assert.equal(head.headers.get('content-length'),String(bytes.length));
  assert.equal((await head.arrayBuffer()).byteLength,0);
  assert.equal((await request(path,{headers:{'If-None-Match':'"'+imageVersion+'"'}})).status,304);
  const publicImage=await request(path);
  assert.equal(publicImage.status,200);
  assert.equal(publicImage.headers.get('cache-control'),'no-cache');
  assert.deepEqual(Buffer.from(await publicImage.arrayBuffer()),bytes);
  const replacement=croppedImage(512,92);
  const replaced=await upload(replacement);
  assert.equal(replaced.status,200);
  const nextVersion=(await replaced.json()).imageVersion;
  assert.notEqual(nextVersion,imageVersion);
  assert.equal((await request(path,{headers:{'If-None-Match':'"'+imageVersion+'"'}})).status,404);
  const nextPath=publicPath+'?v='+nextVersion;
  const nextImage=await request(nextPath);
  assert.equal(nextImage.status,200);
  assert.deepEqual(PNG.sync.read(Buffer.from(await nextImage.arrayBuffer())).data,PNG.sync.read(replacement).data);
  const removed=await request(ownerPath,{method:'DELETE',payload:{},authenticated:true});
  assert.equal(removed.status,200);
  assert.equal((await removed.json()).imageVersion,null);
  assert.equal((await request(nextPath)).status,404);
});

test('service image routes require a bound session and a full grant in the service tenant',async t=>{
  const {request,state,upload}=await fixture(t);
  assert.equal((await upload()).status,200);
  assert.equal((await request(ownerPath)).status,401);
  assert.equal((await request(ownerPath,{authenticated:true,withCookie:false})).status,401);
  state.role='staff';
  assert.equal((await request(ownerPath,{authenticated:true})).status,200);
  for(const grant of ['branch','none']){
    state.grant=grant;
    assert.equal((await request(ownerPath,{authenticated:true})).status,403);
    assert.equal((await upload()).status,403);
    assert.equal((await request(ownerPath,{method:'DELETE',payload:{},authenticated:true})).status,403);
  }
  state.grant='full';
  state.grantAfterLock='branch';
  assert.equal((await upload()).status,403);
  state.businessId=10n;
  state.role='owner';
  assert.equal((await request(ownerPath,{authenticated:true})).status,404);
  assert.equal((await upload()).status,404);
  assert.equal((await request(ownerPath,{method:'DELETE',payload:{},authenticated:true})).status,404);
  assert.ok(state.image);
});

test('public images require an active tenant, service, offer, and branch and stay on the matching custom host',async t=>{
  const {request,state,upload}=await fixture(t,{custom:true});
  assert.equal((await upload()).status,200);
  assert.equal((await request(publicPath,{hostname:domain})).status,200);
  assert.equal((await request(publicPath.replace('fixture','other'),{hostname:domain})).status,404);
  assert.equal((await request(publicPath.replace('fixture','other'),{hostname:centralHost})).status,404);
  assert.equal((await request(ownerPath,{hostname:domain,authenticated:true})).status,404);
  state.hostBusinessId=10n;
  assert.equal((await request(publicPath,{hostname:domain})).status,404);
  for(const key of ['businessActive','serviceActive','offerActive','branchActive']){
    state[key]=false;
    assert.equal((await request(publicPath)).status,404,key);
    if(key!=='businessActive')assert.equal((await request(ownerPath,{authenticated:true})).status,200,key);
    state[key]=true;
  }
});

test('public catalogue offers include description and a same-host image URL only when configured',async t=>{
  const {request,state,upload}=await fixture(t,{custom:true});
  const offer=async()=>{
    const result=await request('/api/v1/salons/fixture',{hostname:domain});
    assert.equal(result.status,200);
    return (await result.json()).branches[0].offerings[0];
  };
  const original=await offer();
  assert.equal(original.id,'51');
  assert.equal(original.description,null);
  assert.equal(original.image,null);
  state.description=description;
  const {imageVersion}=await (await upload()).json();
  const updated=await offer();
  assert.equal(updated.description,description);
  assert.equal(updated.image,publicPath+'?v='+imageVersion);
  assert.equal((await request(updated.image,{hostname:domain})).status,200);
});

test('a platform editor can manage gallery photos while owners see only published photos and retain copies',async t=>{
  const {request,state,upload}=await fixture(t);
  const headers={Cookie:'hallet_browser_session='+browser+'; hallet_platform_session='+token};
  const image=croppedImage();
  const input={name:'Portre · makas',category:'haircut',published:true,image:'data:image/png;base64,'+image.toString('base64'),
    requestId:'363bdd5d-49f4-4c1e-9a1e-782c052d4199'};
  const admin=(path=galleryPath,method='GET',payload)=>request(path,{headers,method,payload});
  const create=record=>admin(galleryPath,'POST',record);
  const owners=()=>request(ownerGalleryPath,{authenticated:true});
  assert.equal((await request(galleryPath)).status,401);
  assert.equal((await request(ownerGalleryPath)).status,401);
  assert.equal((await request('/owner/service-gallery/sac-kesimi.jpg')).status,404);
  state.platformGrant=null;
  assert.equal((await admin()).status,403);
  state.platformGrant='read';
  assert.equal((await admin()).status,200);
  assert.equal((await create(input)).status,403);
  state.platformGrant='write';
  assert.equal((await create({...input,category:'invented'})).status,400);
  assert.equal((await create({...input,image:'data:image/png;base64,YQ=='})).status,400);
  assert.equal((await create({...input,image:'data:image/png;base64,'+croppedImage(256).toString('base64')})).status,400);
  assert.equal((await create({...input,image:'data:image/png;base64,'+'A'.repeat(2_800_000)})).status,413);
  assert.equal((await request(galleryPath,{method:'POST',payload:input,headers:{...headers,Origin:'https://example.test'}})).status,403);
  const result=await create(input);
  assert.equal(result.status,201);
  const {photo}=await result.json();
  assert.equal(photo.revision,'1');
  assert.deepEqual((await (await create(input)).json()).photo,photo);
  assert.equal((await create({...input,name:'Değişmiş istek'})).status,409);
  const {photos,categories}=await (await owners()).json();
  assert.ok(categories.some(category=>category.id==='haircut'));
  assert.equal(photos.length,1);
  assert.equal(photos[0].name,input.name);
  const publicImage=await request(photos[0].image);
  assert.equal(publicImage.status,200);
  assert.match(publicImage.headers.get('cache-control'),/no-store/);
  assert.deepEqual(PNG.sync.read(Buffer.from(await publicImage.arrayBuffer())).data,PNG.sync.read(image).data);
  assert.equal((await request(photos[0].image+'&v='+'a'.repeat(64))).status,400);
  assert.equal((await request(photo.image)).status,401);
  assert.equal((await admin(photo.image)).status,200);
  const galleryVersion=new URL(photos[0].image,'https://hallet.example.com').searchParams.get('v');
  const sourcePath=ownerPath+'?galleryId='+photo.id+'&galleryVersion='+galleryVersion;
  const saveGalleryChoice=(payload=image)=>request(sourcePath,{method:'PUT',payload,authenticated:true});
  assert.equal((await saveGalleryChoice()).status,200);
  const editPath=galleryPath+'/'+photo.id;
  const patch={name:photo.name,category:'beard',published:false,revision:photo.revision};
  state.platformGrant='read';
  assert.equal((await admin(editPath,'PATCH',patch)).status,403);
  state.platformGrant='write';
  const updated=await admin(editPath,'PATCH',patch);
  assert.equal(updated.status,200);
  const withdrawn=(await updated.json()).photo;
  assert.equal(withdrawn.published,false);
  assert.equal(withdrawn.category,'beard');
  assert.deepEqual((await (await create(input)).json()).photo,withdrawn);
  assert.equal((await admin(editPath,'PATCH',patch)).status,409);
  assert.deepEqual((await (await owners()).json()).photos,[]);
  assert.equal((await request(photos[0].image)).status,404);
  assert.equal((await request(photos[0].image,{headers:{'If-None-Match':publicImage.headers.get('etag')}})).status,404);
  const lateSave=await saveGalleryChoice(croppedImage(512,60));
  assert.equal(lateSave.status,409);
  assert.equal((await lateSave.json()).code,'GALLERY_PHOTO_UNPUBLISHED');
  assert.equal((await admin(photo.image)).status,200);
  const validCopy=await request(ownerPath,{authenticated:true});
  assert.equal(validCopy.status,200);
  assert.deepEqual(PNG.sync.read(Buffer.from(await validCopy.arrayBuffer())).data,PNG.sync.read(image).data);
  assert.equal((await admin(editPath,'PATCH',{...patch,published:true,revision:withdrawn.revision})).status,200);
  assert.equal((await request(photos[0].image,{method:'HEAD'})).status,200);
  state.role='staff';state.grant='branch';
  assert.equal((await owners()).status,403);
});

test('maintenance applies to public image reads',async t=>{
  const {request}=await fixture(t,{maintenance:true});
  assert.equal((await request(publicPath)).status,503);
  assert.equal((await request(publicStaffPath)).status,503);
});

test('gallery categories can be added and renamed, and only unused categories can be removed',async t=>{
  const {request,state}=await fixture(t);
  const headers={Cookie:'hallet_browser_session='+browser+'; hallet_platform_session='+token};
  const admin=(path,method='GET',payload)=>request(path,{headers,method,payload});
  const create=label=>admin(galleryCategoriesPath,'POST',{label});
  const createPhoto=(category,requestId)=>admin(galleryPath,'POST',{name:'Fotoğraf',category,published:false,
    image:'data:image/png;base64,'+croppedImage().toString('base64'),requestId});
  state.platformGrant='read';
  assert.equal((await create('Yaz stili')).status,403);
  assert.equal((await admin(galleryCategoriesPath+'/haircut','PATCH',{label:'Kış stili',revision:'1'})).status,403);
  assert.equal((await admin(galleryCategoriesPath+'/haircut','DELETE',{revision:'1'})).status,403);
  state.platformGrant='write';
  assert.equal((await create('   ')).status,400);
  assert.equal((await create('X'.repeat(81))).status,400);
  const result=await create('  Yaz stili  ');
  assert.equal(result.status,201);
  const {category}=await result.json();
  assert.equal(category.label,'Yaz stili');
  assert.equal(category.photoCount,0);
  const duplicate=await create('yaz stili');
  assert.equal(duplicate.status,409);
  assert.equal((await duplicate.json()).code,'GALLERY_CATEGORY_EXISTS');
  const categoryPath=galleryCategoriesPath+'/'+category.id;
  const changed=await admin(categoryPath,'PATCH',{label:'Erkek bakımı',revision:category.revision});
  assert.equal(changed.status,200);
  const renamed=(await changed.json()).category;
  assert.equal(renamed.id,category.id);
  assert.notEqual(renamed.revision,category.revision);
  assert.equal((await admin(categoryPath,'PATCH',{label:'Kış stili',revision:category.revision})).status,409);
  const stale=await admin(categoryPath,'DELETE',{revision:category.revision});
  assert.equal(stale.status,409);
  assert.equal((await stale.json()).code,'GALLERY_CATEGORY_CHANGED');
  const owner=await request(ownerGalleryPath,{authenticated:true});
  assert.deepEqual((await owner.json()).categories.find(item=>item.id===category.id),{id:category.id,label:'Erkek bakımı'});
  const added=await createPhoto(category.id,'47ad82a7-37a7-4dde-96ef-0abb6d6e42cc');
  assert.equal(added.status,201);
  const {photo}=await added.json();
  const overview=await admin(galleryPath);
  assert.equal((await overview.json()).categories.find(item=>item.id===category.id).photoCount,1);
  const usedCategory=await admin(categoryPath,'PATCH',{label:'Barber stilleri',revision:renamed.revision});
  assert.equal(usedCategory.status,200);
  const selected=(await usedCategory.json()).category;
  assert.equal(selected.photoCount,1);
  const galleries=await (await admin(galleryPath)).json();
  assert.equal(galleries.photos.find(item=>item.id===photo.id).category,selected.id);
  const inUse=await admin(categoryPath,'DELETE',{revision:selected.revision});
  assert.equal(inUse.status,409);
  assert.equal((await inUse.json()).code,'GALLERY_CATEGORY_IN_USE');
  const move=await admin(galleryPath+'/'+photo.id,'PATCH',{name:photo.name,category:'haircut',published:photo.published,revision:photo.revision});
  assert.equal(move.status,200);
  const removed=await admin(categoryPath,'DELETE',{revision:selected.revision});
  assert.equal(removed.status,200);
  assert.deepEqual(await removed.json(),{removed:true,id:category.id});
  const list=await admin(galleryPath);
  assert.equal((await list.json()).categories.some(item=>item.id===category.id),false);
  const latePhoto=await createPhoto(category.id,'b4db1c0a-5c36-4cb0-8ce9-99a841235c2f');
  assert.equal(latePhoto.status,409);
  assert.equal((await latePhoto.json()).code,'GALLERY_CATEGORY_UNAVAILABLE');
  assert.equal((await create('Barber stilleri')).status,201);
});

test('staff portraits appear in the selected offering and can be replaced and removed',async t=>{
  const {request}=await fixture(t,{custom:true});
  const readPortrait=async()=>{
    const response=await request('/api/v1/salons/fixture',{hostname:domain});
    assert.equal(response.status,200);
    return (await response.json()).branches[0].offerings[0].staff[0].image;
  };
  const upload=payload=>request(ownerStaffPath,{method:'PUT',payload,authenticated:true});
  assert.equal(await readPortrait(),null);
  assert.equal((await upload(croppedImage(256))).status,400);
  assert.equal((await upload(Buffer.alloc(2*1024*1024+1))).status,413);
  const input=croppedImage();
  const saved=await upload(input);
  assert.equal(saved.status,200);
  const {imageVersion}=await saved.json();
  const original=publicStaffPath+'?v='+imageVersion;
  assert.equal(await readPortrait(),original);
  const portrait=await request(ownerStaffPath,{authenticated:true});
  assert.match(portrait.headers.get('cache-control'),/no-store/);
  assert.deepEqual(PNG.sync.read(Buffer.from(await portrait.arrayBuffer())).data,PNG.sync.read(input).data);
  assert.equal((await request(original,{hostname:domain})).status,200);
  const head=await request(original,{method:'HEAD'});
  assert.equal(head.status,200);
  assert.equal(head.headers.get('etag'),'"'+imageVersion+'"');
  assert.equal((await head.arrayBuffer()).byteLength,0);
  const replacement=await upload(croppedImage(512,75));
  assert.equal(replacement.status,200);
  assert.equal((await request(original)).status,404);
  const current=await readPortrait();
  assert.notEqual(current,original);
  assert.equal((await request(current)).status,200);
  assert.equal((await request(ownerStaffPath,{method:'DELETE',payload:{},authenticated:true})).status,200);
  assert.equal(await readPortrait(),null);
  assert.equal((await request(current)).status,404);
});

test('staff portraits respect the current tenant, assignment, full grant and public host scope',async t=>{
  const {request,state}=await fixture(t,{custom:true});
  const upload=(headers)=>request(ownerStaffPath,{method:'PUT',payload:croppedImage(),authenticated:true,headers});
  assert.equal((await upload()).status,200);
  assert.equal((await upload({Origin:'https://other.example.net'})).status,403);
  assert.equal((await request(ownerStaffPath)).status,401);
  assert.equal((await request(ownerStaffPath,{hostname:domain,authenticated:true})).status,404);
  assert.equal((await request(publicStaffPath.replace('fixture','other'),{hostname:domain})).status,404);
  assert.equal((await request('/booking/private/ornek-personel.jpg',{hostname:domain})).status,404);
  assert.equal((await request('/booking/private/ornek-personel.jpg',{hostname:centralHost})).status,404);
  state.hostBusinessId=10n;
  assert.equal((await request(publicStaffPath,{hostname:domain})).status,404);
  for(const key of ['businessActive','staffActive','staffAssigned','staffOffered','serviceActive','offerActive','branchActive']){
    state[key]=false;
    assert.equal((await request(publicStaffPath)).status,404,key);
    state[key]=true;
  }
  state.role='staff';
  state.grant='branch';
  assert.equal((await request(ownerStaffPath,{authenticated:true})).status,403);
  assert.equal((await upload()).status,403);
  state.grant='full';
  state.grantAfterLock='branch';
  assert.equal((await upload()).status,403);
  state.role='owner';
  state.businessId=10n;
  assert.equal((await request(ownerStaffPath,{authenticated:true})).status,404);
});

test('image uploads reject other dimensions, malformed PNG data and oversized bodies',async t=>{
  const {state,upload}=await fixture(t);
  assert.equal((await upload(croppedImage(256))).status,400);
  assert.equal((await upload(Buffer.from('not a PNG'))).status,400);
  assert.equal((await upload(Buffer.alloc(2*1024*1024+1))).status,413);
  assert.equal(state.image,null);
});

test('image uploads reject duplicate PNG headers and incomplete or trailing chunk data',async t=>{
  const {state,upload}=await fixture(t);
  const image=croppedImage();
  const duplicateHeader=Buffer.concat([image.subarray(0,33),image.subarray(8,33),image.subarray(33)]);
  const trailingData=Buffer.concat([image,Buffer.from('unexpected trailing data')]);
  for(const invalid of [duplicateHeader,image.subarray(0,-2),trailingData]){
    assert.equal((await upload(invalid)).status,400);
  }
  assert.equal(state.image,null);
});

test('service descriptions are optional, trimmed on save, and cleared by blank text',async t=>{
  const {request,state}=await fixture(t);
  const save=payload=>request('/api/v1/owner/services',{method:'PUT',authenticated:true,
    payload:{id:'41',name:'Kesim',active:true,offers:[],...payload}});
  assert.equal((await save({description:'  '+description+'  '})).status,200);
  assert.equal(state.description,description);
  assert.equal((await save()).status,200);
  assert.equal(state.description,description);
  assert.equal((await save({description:'a'.repeat(281)})).status,400);
  assert.equal(state.description,description);
  assert.equal((await save({description:'   '})).status,200);
  assert.equal(state.description,null);
});
