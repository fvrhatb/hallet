const {readFile}=require('node:fs/promises');
const path=require('node:path');
const {fail}=require('./common.cjs');

const directory=path.join(__dirname,'..','public','_hallet-errors');
const assets={
  'style.css':'text/css; charset=utf-8',
  'hallet-logo.png':'image/png',
  'hallet-wordmark.png':'image/png',
  'favicon.ico':'image/x-icon'
};
const htmlType='text/html; charset=utf-8';
const pagePolicy="default-src 'none'; style-src 'self'; img-src 'self'; font-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'";
const statusFile=/^[45]\d{2}\.html$/;

function wantsHttpErrorPage(req,pathname=''){
  if(/^\/(?:api(?:\/|$)|\.well-known(?:\/|$)|_edge(?:\/|$)|healthz\/?$)/.test(pathname))return false;
  const accept=req.headers.accept?.trim();
  if(!accept || accept==='*/*')return true;
  const qualities=new Map();
  for(const part of accept.split(',')){
    const [media,...parameters]=part.trim().toLowerCase().split(';').map(value=>value.trim());
    if(media!=='text/html' && media!=='application/json')continue;
    const quality=parameters.find(value=>/^q\s*=/.test(value));
    const value=quality===undefined?1:Number(quality.split('=')[1]);
    if(Number.isFinite(value) && value>=0 && value<=1)qualities.set(media,value);
  }
  const html=qualities.get('text/html')??0;
  return html>0 && html>=(qualities.get('application/json')??0);
}

async function sendFile(req,res,name,status,preview=false){
  const html=statusFile.test(name);
  const type=html?htmlType:assets[name];
  const content=await readFile(path.join(directory,name)).catch(()=>null);
  if(!content)return false;
  res.writeHead(status,{
    'Content-Type':type,
    'Content-Length':content.length,
    'Cache-Control':html?'no-store':'no-cache',
    'Referrer-Policy':'no-referrer',
    'X-Content-Type-Options':'nosniff',
    ...(html?{'X-Robots-Tag':'noindex','Content-Security-Policy':pagePolicy}:{}),
    ...(html&&!preview?{Vary:'Accept'}:{})
  });
  res.end(req.method==='HEAD'?undefined:content);
  return true;
}

async function serveHttpError(req,res,status){
  if(!Number.isInteger(status) || status<400 || status>599)return false;
  return sendFile(req,res,status+'.html',status);
}

async function serveHttpErrorResource(pathname,req,res){
  const prefix='/_hallet-errors/';
  if(!pathname.startsWith(prefix))return false;
  const name=pathname.slice(prefix.length);
  if(!Object.hasOwn(assets,name) && !statusFile.test(name))return false;
  if(req.method!=='GET' && req.method!=='HEAD'){
    res.setHeader('Allow','GET, HEAD');
    fail(405,'Yöntem desteklenmiyor.');
  }
  return sendFile(req,res,name,200,true);
}

module.exports={wantsHttpErrorPage,serveHttpError,serveHttpErrorResource};
