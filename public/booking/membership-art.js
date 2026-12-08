'use strict';

(() => {
  const effectCounts={6:7,8:3,12:5};
  function element(tag,className) {
    const node=document.createElement(tag);
    node.className=className;
    return node;
  }

  function medal(months) {
    const node=element('span','membership-medal level-'+months);
    node.setAttribute('aria-hidden','true');
    node.append(element('span','membership-emblem'));
    return node;
  }

  function artwork(months) {
    const node=element('div','badge-artwork level-'+months);
    node.setAttribute('aria-hidden','true');
    if(effectCounts[months]){
      const effect=element('span','badge-effect');
      for(let i=0;i<effectCounts[months];i++)effect.append(document.createElement('i'));
      node.append(effect);
    }
    node.append(medal(months));
    return node;
  }

  globalThis.halletBadgeArt={medal,artwork,hasEffects:months=>Boolean(effectCounts[months])};
})();
