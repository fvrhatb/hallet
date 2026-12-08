const {Resolver}=require('node:dns/promises');
const {request}=require('node:https');
const {domainToASCII}=require('node:url');
const {BlockList,isIP}=require('node:net');
const {checkServerIdentity}=require('node:tls');
const {createHmac,randomBytes,timingSafeEqual}=require('node:crypto');
const {fail,id,transaction}=require('./common.cjs');
const {hasActiveMultiPlan}=require('./plan-benefits.cjs');

const badV4=new BlockList();
for(const [network,bits] of [['0.0.0.0',8],['10.0.0.0',8],['100.64.0.0',10],['127.0.0.0',8],['169.254.0.0',16],
  ['172.16.0.0',12],['192.0.0.0',24],['192.0.2.0',24],['192.168.0.0',16],['198.18.0.0',15],['198.51.100.0',24],
  ['203.0.113.0',24],['224.0.0.0',3]])badV4.addSubnet(network,bits);
const hostnameLabel=/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const privateSuffix=new Set(['localhost','local','internal','lan','test','invalid','onion']);
const localHosts=new Set(['localhost','127.0.0.1','[::1]']);
const select=`d.id,d.business_id businessId,d.hostname,d.verification_token token,d.dns_status dnsStatus,
  d.routing_status routingStatus,d.https_status httpsStatus,d.verified_at_utc verifiedAt,
  d.checked_at_utc checkedAt,d.revision,b.name businessName,b.slug businessSlug,b.is_active businessActive`;
const tables='FROM business_custom_domains d JOIN businesses b ON b.id=d.business_id';
const proofPath='/.well-known/hallet-domain';
const pageSize=25;

function normalizeDomain(value){
  if(typeof value!=='string' || value.length>512 || /[\s:/?#@%\\*[\]]/u.test(value.trim())){
    fail(400,'Alan adını protokol, port veya yol olmadan yazın.');
  }
  const hostname=domainToASCII(value.trim()).toLowerCase().replace(/\.$/,'');
  const labels=hostname.split('.'),suffix=labels.at(-1);
  if(hostname.length>253 || labels.length<2 || !labels.every(label=>hostnameLabel.test(label)) ||
    !/[a-z]/.test(suffix) || privateSuffix.has(suffix) || isIP(hostname)){
    fail(400,'Geçerli bir alan adı veya alt alan adı yazın.');
  }
  return hostname;
}

function publicOrigin(value){
  try{
    const url=new URL(value);
    if(url.protocol==='https:' && url.href===url.origin+'/' && normalizeDomain(url.hostname)===url.hostname &&
      !url.port && !url.username && !url.password)return url;
  }catch{}
  return null;
}

function readRequestHostname(value){
  const match=typeof value==='string' && /^([a-z0-9.-]+|\[::1\])(?::[0-9]{1,5})?$/i.exec(value);
  return match && match[1].toLowerCase().replace(/\.$/,'');
}

function probeHttps(hostname,address,proof){
  return new Promise(resolve=>{
    const probe=request({hostname:address,servername:hostname,port:443,path:proofPath,method:'HEAD',
      checkServerIdentity:(_name,certificate)=>checkServerIdentity(hostname,certificate),
      headers:{Host:hostname},agent:false,timeout:2600},response=>{
      response.resume();
      resolve(response.statusCode===204 && response.headers['x-hallet-domain-proof']===proof?'ready':'misrouted');
    });
    probe.once('timeout',()=>probe.destroy(new Error('HTTPS timeout')));
    probe.once('error',()=>resolve('failed'));
    probe.end();
  });
}

async function dnsRecords(resolver,method,hostname){
  try{return await resolver[method](hostname);}
  catch(error){
    if(['ENODATA','ENOTFOUND'].includes(error.code))return [];
    fail(503,'DNS hizmetinden yanıt alınamadı. Biraz sonra yeniden kontrol edin.');
  }
}

function createDomainService({env=process.env,secret,dns=new Resolver({timeout:1400,tries:1}),probe=probeHttps,now=()=>new Date()}={}){
  const origin=publicOrigin(env.HALLET_DOMAIN_ORIGIN);
  const address=env.HALLET_DOMAIN_IPV4?.trim();
  const configured=Boolean(origin && isIP(address)===4 && !badV4.check(address));
  const allowedMain=new Set([...localHosts,origin?.hostname,...(env.HALLET_DOMAIN_PLATFORM_HOSTS??'').split(',')
    .map(value=>readRequestHostname(value.trim())).filter(Boolean)]);
  const edgeKey=env.HALLET_DOMAIN_EDGE_KEY;
  const proofFor=row=>createHmac('sha256',secret).update('custom domain\0'+row.hostname+'\0'+row.token).digest('hex');
  const isActive=row=>row.dnsStatus==='verified' && row.routingStatus==='ready' && row.httpsStatus==='ready';
  const asId=value=>BigInt(id(value));

  function dto(row,owner=false){
    const active=configured && Number(row.businessActive)!==0 && isActive(row);
    const data={id:String(row.id),hostname:row.hostname,status:active?'active':row.dnsStatus==='verified'?'verified':'pending',
      dnsStatus:row.dnsStatus,routingStatus:configured?row.routingStatus:'pending',
      httpsStatus:configured?row.httpsStatus:'pending',checkedAt:row.checkedAt??null,
      verifiedAt:row.verifiedAt??null,url:active?'https://'+row.hostname:null};
    if(!owner)return {...data,businessName:row.businessName,businessSlug:row.businessSlug};
    const records=[{type:'TXT',name:'_hallet.'+row.hostname,value:'hallet-verification='+row.token}];
    if(configured)records.push({type:'A',name:row.hostname,value:address});
    return {...data,records};
  }

  async function listOwner(conn,businessId){
    const rows=await conn.query(`SELECT ${select} ${tables} WHERE d.business_id=? ORDER BY d.id DESC`,[businessId]);
    return {domains:rows.map(row=>dto(row,true)),configured};
  }

  function writeOwnerDomain(conn,businessId,authorize,write){
    return transaction(conn,async()=>{
      const [business]=await conn.query('SELECT id FROM businesses WHERE id=? AND is_active FOR UPDATE',[businessId]);
      if(!business)fail(404,'İşletme bulunamadı.');
      await authorize?.();
      return write();
    });
  }

  async function add(conn,businessId,input,{authorize}={}){
    const hostname=normalizeDomain(input.hostname);
    if(hostname.length>245)fail(400,'Alan adı DNS doğrulama kaydı için çok uzun.');
    const reserved=[...allowedMain];
    if(reserved.some(main=>main && (hostname===main || hostname.endsWith('.'+main)))){
      fail(400,'Bu adres Hallet altyapısı için ayrılmış.');
    }
    return writeOwnerDomain(conn,businessId,authorize,async()=>{
      const [existing]=await conn.query('SELECT business_id businessId FROM business_custom_domains WHERE hostname=?',[hostname]);
      if(existing){
        if(String(existing.businessId)===String(businessId))return listOwner(conn,businessId);
        fail(409,'Bu alan adı başka bir bağlantıya kayıtlı.');
      }
      const [count]=await conn.query('SELECT COUNT(*) total FROM business_custom_domains WHERE business_id=?',[businessId]);
      if(Number(count.total)>=5)fail(409,'Bir işletme en fazla 5 alan adı bağlayabilir.');
      try{
        await conn.query('INSERT INTO business_custom_domains (business_id,hostname,verification_token) VALUES (?,?,?)',
          [businessId,hostname,randomBytes(32).toString('base64url')]);
      }catch(error){
        if(error.errno===1062)fail(409,'Bu alan adı başka bir bağlantıya kayıtlı.');
        throw error;
      }
      return listOwner(conn,businessId);
    });
  }

  async function remove(conn,businessId,value,{authorize}={}){
    return writeOwnerDomain(conn,businessId,authorize,async()=>{
      const deleted=await conn.query('DELETE FROM business_custom_domains WHERE id=? AND business_id=?',[asId(value),businessId]);
      if(Number(deleted.affectedRows)!==1)fail(404,'Alan adı bulunamadı.');
      return listOwner(conn,businessId);
    });
  }

  async function nextState(conn,row,state){
    const {dnsStatus,routingStatus,httpsStatus,verifiedAt,checkedAt}=state;
    const result=await conn.query(`UPDATE business_custom_domains SET dns_status=?,routing_status=?,https_status=?,
      verified_at_utc=?,checked_at_utc=?,revision=revision+1 WHERE id=? AND revision=?`,
    [dnsStatus,routingStatus,httpsStatus,verifiedAt,checkedAt,row.id,row.revision]);
    if(Number(result.affectedRows)!==1)fail(409,'Alan adı bağlantısı değişti. Listeyi yenileyin.');
    return {...row,...state,revision:Number(row.revision)+1};
  }

  async function check(conn,value,businessId,{requireEntitlement=false,authorize}={}){
    const key=asId(value);
    const [row]=await conn.query(`SELECT ${select} ${tables} WHERE d.id=?${businessId===undefined?'':' AND d.business_id=?'} AND b.is_active`,
      businessId===undefined?[key]:[key,businessId]);
    if(!row)fail(404,'Alan adı bulunamadı.');
    if(requireEntitlement && !await hasActiveMultiPlan(conn,row.businessId)){
      fail(403,'Özel alan adı için aktif Çok Şubeli paketi gerekiyor.');
    }
    const persist=(previous,state)=>authorize
      ?writeOwnerDomain(conn,previous.businessId,authorize,()=>nextState(conn,previous,state))
      :nextState(conn,previous,state);
    const checkedAt=now();
    const txt=await dnsRecords(dns,'resolveTxt','_hallet.'+row.hostname);
    const verified=txt.some(chunks=>chunks.join('')==='hallet-verification='+row.token);
    if(!verified)return dto(await persist(row,{dnsStatus:'pending',routingStatus:'pending',httpsStatus:'pending',verifiedAt:null,checkedAt}),businessId!==undefined);
    if(!configured){
      const {routingStatus,httpsStatus}=row;
      return dto(await persist(row,{dnsStatus:'verified',routingStatus,httpsStatus,
        verifiedAt:row.verifiedAt??checkedAt,checkedAt}),businessId!==undefined);
    }
    const answers=await Promise.all([dnsRecords(dns,'resolve4',row.hostname),dnsRecords(dns,'resolve6',row.hostname)]);
    const routed=answers[0].length>0 && answers[0].every(ip=>ip===address) && !answers[1].length;
    const settled=await persist(row,{dnsStatus:'verified',routingStatus:routed?'ready':'missing',
      httpsStatus:routed && isActive(row)?'ready':'pending',verifiedAt:row.verifiedAt??checkedAt,checkedAt});
    if(!routed)return dto(settled,businessId!==undefined);
    const tls=await probe(row.hostname,address,proofFor(row));
    const final=await persist(settled,{dnsStatus:'verified',routingStatus:tls==='misrouted'?'missing':'ready',
      httpsStatus:tls==='failed'?'failed':'ready',verifiedAt:settled.verifiedAt,checkedAt:now()});
    return dto(final,businessId!==undefined);
  }

  async function listPlatform(conn,{q='',before}){
    if(typeof q!=='string' || q.trim().length>160)fail(400,'En fazla 160 karakter arayın.');
    const filters=[],args=[],search=q.trim();
    if(search){
      filters.push('(LOCATE(?,d.hostname)>0 OR LOCATE(?,b.name)>0 OR LOCATE(?,b.slug)>0)');
      args.push(search.toLowerCase(),search,search.toLowerCase());
    }
    if(before!==undefined){filters.push('d.id<?');args.push(asId(before));}
    const rows=await conn.query(`SELECT ${select} ${tables}${filters.length?' WHERE '+filters.join(' AND '):''}
      ORDER BY d.id DESC LIMIT ${pageSize+1}`,args);
    const domains=rows.slice(0,pageSize).map(row=>dto(row));
    return {domains,nextCursor:rows.length>pageSize?domains.at(-1).id:null,configured};
  }

  async function host(conn,hostname){
    const [row]=await conn.query(`SELECT ${select} ${tables} WHERE d.hostname=? AND b.is_active`,[hostname]);
    return row;
  }

  function edgeAuthorized(value){
    if(typeof edgeKey!=='string' || edgeKey.length<32 || typeof value!=='string')return false;
    const left=Buffer.from(edgeKey),right=Buffer.from(value);
    return left.length===right.length && timingSafeEqual(left,right);
  }

  return {configured,origin:origin?.origin,allowedMain,listOwner,listPlatform,check,add,remove,host,isActive,edgeAuthorized,proofFor};
}

function customRequestPath(pathname,slug){
  if(pathname==='/' || pathname==='/s/'+slug || pathname==='/s/'+slug+'/')return '/s/'+slug;
  if(/^\/api\/v1\/(?:me\/booking(?:\/availability)?|phone\/(?:status|start|check))$/.test(pathname))return pathname;
  const bookingApi=/^\/api\/v1\/salons\/([a-z0-9-]+)(?:\/(?:availability|bookings|quote|logo|cover|(?:service|staff)-images\/[1-9]\d{0,19}))?$/.exec(pathname);
  return bookingApi?.[1]===slug?pathname:null;
}

function isCustomPublicAsset(pathname){
  return /^\/brand\/hallet-(?:favicon\.ico|(?:apple-touch-icon|wordmark)\.png)$/.test(pathname) ||
    pathname==='/ui/profile-avatar.js' ||
    /^\/(?:favicon\.ico|hallet-logo\.png|ui\/(?:motion\.js|panel-shortcuts\.(?:js|css)|transitions\.(?:js|css)|market\.css)|maintenance\/style\.css)$/.test(pathname) ||
    /^\/booking\/[a-z0-9_./-]+$/i.test(pathname);
}

module.exports={normalizeDomain,readRequestHostname,createDomainService,customRequestPath,isCustomPublicAsset,proofPath};
