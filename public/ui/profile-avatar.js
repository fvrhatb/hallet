'use strict';

(() => {
  const fallback = '/booking/customer-avatar.jpg';
  const png = /^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/;

  function set(image, avatar) {
    const source = typeof avatar === 'string' && avatar.length <= 700000 && png.test(avatar) ? avatar : fallback;
    if (image.getAttribute('src') === source) return;
    image.onerror = source === fallback ? null : () => set(image);
    image.src = source;
  }

  function create(avatar) {
    const image = document.createElement('img');
    image.alt = '';
    set(image, avatar);
    return image;
  }

  globalThis.halletProfileAvatar = {fallback, set, create};
})();
