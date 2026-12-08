const {connect}=require('./connection.cjs');
const {transaction}=require('../api/common.cjs');
const {saveMarketProduct}=require('../api/market.cjs');

const look=(name,badgeStyle,themeStyle)=>({name,badgeStyle,themeStyle});
const presets=[
  {key:'bayram-vitrini',name:'Bayram Vitrini',price:90,duration:'week',scheduled:false,
    description:'Bayram haftası için sıcak kehribar tonlu işletme kartı ve altın taç rozeti.',
    looks:[look('Bayram Işığı','crown','ember')]},
  {key:'yildonumu-koleksiyonu',name:'Yıldönümü Koleksiyonu',price:110,duration:'week',scheduled:true,
    description:'İşletmenizin yıldönümünü yedi gün boyunca ametist bir kart ve uyumlu kutlama rozetiyle gösterin.',
    looks:[look('Ametist Yıldönümü','amethyst','plum')]},
  {key:'vitrin-kulubu',name:'Vitrin Kulübü',price:240,duration:'month',scheduled:false,
    description:'Bir ay boyunca üç tema ve rozet eşleşmesini dilediğiniz zaman değiştirerek kullanın.',
    looks:[look('Gece Bahçesi','crown','forest'),look('Bakır Işık','copper','ember'),look('Ametist Akşamı','amethyst','plum')]}
];

async function run(){
  if(process.argv.slice(2).join(' ')!=='--apply')throw Error('Kullanım: node seed-market-rentals.cjs --apply');
  const conn=await connect();
  try{
    const [lock]=await conn.query("SELECT GET_LOCK(CONCAT('hallet.market.seed.',DATABASE()),10) locked");
    if(Number(lock.locked)!==1)throw Error('Market kurulum kilidi alınamadı.');
    const products=await transaction(conn,async()=>{
      const results=[];
      for(const {key,name,description,price,duration,scheduled,looks} of presets){
        const [existing]=await conn.query('SELECT product_id id FROM market_timed_products WHERE preset_key=?',[key]);
        if(existing){results.push({name,id:String(existing.id),created:false});continue;}
        const product=await saveMarketProduct(conn,null,{kind:'theme',name,description,price,badgeStyle:null,
          themeStyle:looks[0].themeStyle,enabled:true,startsAt:null,endsAt:null,rental:{duration,scheduled,looks}},'hallet-market-setup');
        await conn.query('UPDATE market_timed_products SET preset_key=? WHERE product_id=?',[key,BigInt(product.id)]);
        results.push({name,id:product.id,created:true});
      }
      return results;
    });
    console.log(JSON.stringify(products));
  }finally{await conn.end();}
}

run().catch(error=>{
  console.error(error.code||'MARKET_SEED_ERROR',error.text||error.message);
  process.exitCode=1;
});
