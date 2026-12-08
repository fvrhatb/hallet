const {createHash,randomBytes}=require('node:crypto');
const {fail}=require('./common.cjs');

const browserCookie='hallet_browser_session';
const browserLifetime=30*24*3600;
const sessionDigest=token=>createHash('sha256').update(token).digest();

function directHttpLoopback(req){
  const {host,forwarded,'x-forwarded-host':forwardedHost,'x-forwarded-proto':forwardedProto}=req.headers;
  const {encrypted,remoteAddress}=req.socket??{};
  return !encrypted && !forwarded && !forwardedHost && !forwardedProto &&
    ['127.0.0.1','::1','::ffff:127.0.0.1'].includes(remoteAddress) &&
    /^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d{1,5})?$/i.test(host??'');
}
function cookieName(req,name){
  return directHttpLoopback(req)?name:'__Host-'+name;
}
function readCookieToken(req,name){
  const raw=req.headers.cookie;
  if(typeof raw!=='string')return null;
  const prefix=cookieName(req,name)+'=';
  const cookies=raw.split(';').map(value=>value.trim()).filter(value=>value.startsWith(prefix));
  if(cookies.length!==1)return null;
  const token=cookies[0].slice(prefix.length);
  return /^[A-Za-z0-9_-]{43}$/.test(token) && Buffer.from(token,'base64url').toString('base64url')===token?token:null;
}
function writeCookie(req,res,name,token,maxAge){
  const key=cookieName(req,name);
  const cookie=key+'='+token+'; Path=/; HttpOnly; SameSite=Lax; Max-Age='+maxAge+(key===name?'':'; Secure');
  const previous=res.getHeader('Set-Cookie');
  res.setHeader('Set-Cookie',previous?[].concat(previous,cookie):cookie);
  return cookie;
}
function browserId(req){
  const token=readCookieToken(req,browserCookie);
  return token?sessionDigest(token):null;
}
async function readBrowser(conn,id,lock=false){
  if(!id)return null;
  const [browser]=await conn.query('SELECT customer_token_hash customerTokenHash FROM browser_auth_sessions WHERE id=? AND expires_at>UTC_TIMESTAMP(6)'+
    (lock?' FOR UPDATE':''),[id]);
  return browser||null;
}
async function requireBrowser(conn,id,lock=false){
  const browser=await readBrowser(conn,id,lock);
  if(!browser)fail(401,'Tarayıcı oturumu sona erdi. Yeniden giriş yapın.');
  return browser;
}
function clearBrowserCookie(req,res){
  return writeCookie(req,res,browserCookie,'',0);
}
async function ensureBrowser(conn,req,res,{replaceExpired=false}={}){
  const token=readCookieToken(req,browserCookie);
  if(token){
    const id=sessionDigest(token);
    const renewed=await conn.query('UPDATE browser_auth_sessions SET expires_at=TIMESTAMPADD(SECOND,?,UTC_TIMESTAMP(6)) WHERE id=? AND expires_at>UTC_TIMESTAMP(6)',
      [browserLifetime,id]);
    if(renewed.affectedRows){
      writeCookie(req,res,browserCookie,token,browserLifetime);
      return id;
    }
    if(!replaceExpired){
      clearBrowserCookie(req,res);
      fail(401,'Tarayıcı oturumu sona erdi. Yeniden giriş yapın.');
    }
  }
  const fresh=randomBytes(32).toString('base64url'), id=sessionDigest(fresh);
  await conn.query('DELETE FROM browser_auth_sessions WHERE expires_at<=UTC_TIMESTAMP(6) LIMIT 100');
  await conn.query('INSERT INTO browser_auth_sessions (id,expires_at) VALUES (?,TIMESTAMPADD(SECOND,?,UTC_TIMESTAMP(6)))',[id,browserLifetime]);
  writeCookie(req,res,browserCookie,fresh,browserLifetime);
  return id;
}

module.exports={sessionDigest,readCookieToken,writeCookie,browserId,readBrowser,requireBrowser,clearBrowserCookie,ensureBrowser};
