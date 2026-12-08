'use strict';

(() => {
  const palettes=['ember','copper','gold','amethyst','aurora','crown'];

  function create({number,total,earned=true,visual='auto'}){
    const mark=document.createElement('span');
    mark.className='level-emblem';
    mark.setAttribute('aria-hidden','true');
    const position=Math.max(0,Math.min(1,(number-1)/Math.max(1,total-1)));
    const custom=palettes.includes(visual);
    mark.dataset.palette=custom?visual:palettes[Math.ceil(position*(palettes.length-1))];
    mark.dataset.visual=custom?visual:'auto';
    mark.dataset.earned=String(earned);
    mark.dataset.advanced=String(earned&&number>1&&position>=.55);
    const face=document.createElement('span');
    face.className='level-emblem-face';
    const numeral=document.createElement('span');
    numeral.textContent=String(number);
    face.append(numeral);
    mark.append(face);
    return mark;
  }

  globalThis.halletLevelBadges={create};
})();
