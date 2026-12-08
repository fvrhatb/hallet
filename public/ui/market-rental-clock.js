'use strict';

(() => {
  function watch(rentals,serverNow,onChange){
    const parsed=Date.parse(serverNow);
    const reference=Number.isFinite(parsed)?parsed:Date.now();
    const receivedAt=performance.now();
    const currentTime=()=>reference+performance.now()-receivedAt;
    const deadlines=Object.fromEntries(rentals.flatMap(({id,startsAt,endsAt})=>[
      [id+'-start',Date.parse(startsAt)],[id+'-end',Date.parse(endsAt)]
    ].filter(([,time])=>time>reference)));
    const timer=globalThis.halletActionDeadlines.watchActionDeadlines(deadlines,()=>{
      const now=currentTime();
      let changed=false;
      for(const rental of rentals){
        const status=now<Date.parse(rental.startsAt)?'scheduled':now<Date.parse(rental.endsAt)?'active':'expired';
        if(status===rental.status)continue;
        rental.status=status;
        changed=true;
      }
      if(changed)onChange();
    },{now:currentTime});
    const resume=()=>{if(!document.hidden)timer.refresh();};
    document.addEventListener('visibilitychange',resume);
    return {stop(){timer.stop();document.removeEventListener('visibilitychange',resume);}};
  }

  globalThis.halletMarketRentalClock={watch};
})();
