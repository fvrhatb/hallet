(() => {
  'use strict';

  const MiB = 1024 * 1024;
  const formats = {
    logo: {name:'Logo', title:'Logoyu kırp', width:512, height:512, minWidth:256, minHeight:256, inputMiB:3, outputMiB:2},
    cover: {name:'Kapak görseli', title:'Kapak görselini kırp', width:960, height:720, minWidth:960, minHeight:720, inputMiB:5, outputMiB:3},
    service: {name:'Hizmet fotoğrafı', title:'Hizmet fotoğrafını kırp', width:512, height:512, minWidth:256, minHeight:256, inputMiB:3, outputMiB:2},
    staff: {name:'Personel fotoğrafı', title:'Personel fotoğrafını kırp', width:512, height:512, minWidth:256, minHeight:256, inputMiB:3, outputMiB:2,
      usageHint:'Bu fotoğraf randevu sayfasında görünür.'}
  };
  const acceptedTypes = 'image/png,image/jpeg,image/webp';
  const maxSide = 4096;
  const maxPixels = 12_000_000;
  const invalidImage = () => new Error('Geçerli bir PNG, JPEG veya WebP dosyası seçin.');
  const galleryImagePath = /^\/api\/v1\/service-gallery\/([1-9]\d{0,19})\/image\?v=([a-f0-9]{64})$/;
  const unavailableGalleryPhoto = 'Bu fotoğraf artık galeride yok. Başka bir fotoğraf seçebilirsiniz.';

  function buildServiceGallery({el, api, isOpen, choose}) {
    const root = el('details', undefined, 'service-gallery');
    const summary = el('summary');
    summary.setAttribute('autofocus', '');
    const caption = el('small');
    summary.append(el('strong', 'Hallet galerisinden seç'), caption);
    const filter = el('label', undefined, 'field service-gallery-filter');
    const category = el('select');
    filter.append(el('span', 'Kategori'), category);
    const notice = el('p', '', 'service-gallery-status');
    notice.setAttribute('role', 'status');
    const status = el('p', '', 'service-gallery-status');
    status.setAttribute('role', 'status');
    const retry = el('button', 'Yeniden dene', 'button secondary service-gallery-retry');
    retry.type = 'button';
    const grid = el('div', undefined, 'service-gallery-grid');

    let photos = [];
    let loaded = false;
    let selected;
    let filterValue = '';
    let request;

    function setSelection(item) {
      selected = item;
      for (const button of grid.querySelectorAll('button')) {
        button.setAttribute('aria-pressed', String(button.dataset.photoId === selected?.id));
      }
      caption.textContent = selected ? `Seçilen fotoğraf · ${selected.name}` :
        loaded && photos.length ? `${photos.length} hazır hizmet fotoğrafı` : '';
      caption.hidden = !caption.textContent;
    }

    function photoButton(photo) {
      const button = el('button', undefined, 'service-gallery-option');
      button.type = 'button';
      button.dataset.photoId = photo.id;
      const thumbnail = el('span', undefined, 'service-gallery-thumb');
      thumbnail.setAttribute('aria-hidden', 'true');
      const image = el('img');
      image.alt = '';
      image.loading = 'lazy';
      image.decoding = 'async';
      image.addEventListener('error', () => {
        thumbnail.replaceChildren(el('span', 'Önizleme yok'));
      }, {once:true});
      image.src = photo.image;
      thumbnail.append(image);
      button.append(thumbnail, el('span', photo.name, 'service-gallery-name'));
      button.onclick = () => {
        notice.textContent = '';
        root.open = false;
        summary.focus();
        void choose(photo);
      };
      return button;
    }

    function renderPhotos() {
      const visible = filterValue ? photos.filter(photo => photo.category === filterValue) : photos;
      status.textContent = photos.length === 0 ? 'Galeride henüz fotoğraf yok. Kendi fotoğrafınızı yükleyebilirsiniz.' :
        visible.length === 0 ? 'Bu kategoride fotoğraf yok.' : '';
      grid.hidden = !visible.length;
      grid.replaceChildren(...visible.map(photoButton));
      grid.scrollTop = 0;
      setSelection(selected);
    }

    function abort() {
      request?.abort();
      request = undefined;
      grid.removeAttribute('aria-busy');
    }

    async function load() {
      abort();
      if (!isOpen() || !root.open) return;
      const current = new AbortController();
      request = current;
      const valid = () => request === current && root.open && isOpen();
      loaded = false;
      setSelection(selected);
      filter.hidden = retry.hidden = true;
      status.textContent = 'Galeri yükleniyor…';
      grid.hidden = false;
      grid.setAttribute('aria-busy', 'true');
      grid.replaceChildren(...Array.from({length:3}, () => {
        const skeleton = el('div', undefined, 'service-gallery-skeleton');
        skeleton.setAttribute('aria-hidden', 'true');
        return skeleton;
      }));
      try {
        const result = await api('owner/service-gallery', {signal:current.signal});
        if (!valid()) return;
        photos = result.photos.filter(photo => typeof photo?.name === 'string' && typeof photo.id === 'string' &&
          typeof photo.image === 'string' && galleryImagePath.exec(photo.image)?.[1] === photo.id);
        const options = [{id:'', label:'Tüm kategoriler'}, ...result.categories];
        category.replaceChildren(...options.map(({id, label}) => Object.assign(el('option', label), {value:id})));
        category.value = options.some(({id}) => id === filterValue) ? filterValue : '';
        filterValue = category.value;
        filter.hidden = options.length === 1 || !photos.length;
        loaded = true;
        renderPhotos();
      } catch {
        if (!valid()) return;
        grid.hidden = true;
        grid.replaceChildren();
        status.textContent = 'Galeri yüklenemedi. Kendi fotoğrafınızı yükleyebilirsiniz.';
        retry.hidden = false;
      } finally {
        if (request === current) {
          request = undefined;
          grid.removeAttribute('aria-busy');
        }
      }
    }

    category.addEventListener('change', () => {
      filterValue = category.value;
      notice.textContent = '';
      renderPhotos();
    });
    retry.onclick = () => {
      summary.focus();
      void load();
    };
    root.addEventListener('toggle', () => {
      if (!root.open) {
        notice.textContent = '';
        abort();
        return;
      }
      if (!request) void load();
    });

    function refreshAfterMissing(message = '') {
      notice.textContent = message;
      loaded = false;
      setSelection();
      if (root.open) void load();
      else if (message) root.open = true;
    }

    retry.hidden = filter.hidden = grid.hidden = true;
    root.append(summary, filter, notice, status, grid, retry);
    setSelection();
    return {root, setSelection, abort, refreshAfterMissing};
  }

  function hasBytes(view, offset, ...values) {
    return offset + values.length <= view.byteLength &&
      values.every((value, index) => view.getUint8(offset + index) === value);
  }

  function jpegDimensions(view) {
    let offset = 2;
    while (offset + 4 <= view.byteLength && view.getUint8(offset++) === 0xff) {
      while (offset < view.byteLength && view.getUint8(offset) === 0xff) offset++;
      if (offset + 3 > view.byteLength) break;
      const marker = view.getUint8(offset++);
      if (marker === 0xda || marker === 0xd9) break;
      const length = view.getUint16(offset);
      if (length < 2 || offset + length > view.byteLength) break;
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
        if (length < 8 || length !== 8 + 3 * view.getUint8(offset + 7)) break;
        return {width:view.getUint16(offset + 5), height:view.getUint16(offset + 3)};
      }
      offset += length;
    }
    throw invalidImage();
  }

  function uint24(view, offset) {
    return view.getUint16(offset, true) + view.getUint8(offset + 2) * 65536;
  }

  function* webpChunks(view, offset, end) {
    while (offset + 8 <= end) {
      const tag = view.getUint32(offset);
      const size = view.getUint32(offset + 4, true);
      const start = offset + 8;
      const next = start + size + (size % 2);
      if (next > end) throw invalidImage();
      yield {tag, start, size};
      offset = next;
    }
    if (offset !== end) throw invalidImage();
  }

  const VP8 = 0x56503820;
  const VP8L = 0x5650384c;
  const VP8X = 0x56503858;
  const ANMF = 0x414e4d46;

  function webpBitstream(view, {tag, start, size}) {
    if (tag === VP8L && size >= 5 && view.getUint8(start) === 0x2f) {
      const bits = view.getUint32(start + 1, true);
      return {width:(bits & 0x3fff) + 1, height:((bits >>> 14) & 0x3fff) + 1};
    }
    if (tag === VP8 && size >= 10 && !(view.getUint8(start) & 1) && hasBytes(view, start + 3, 0x9d, 0x01, 0x2a)) {
      return {width:view.getUint16(start + 6, true) & 0x3fff, height:view.getUint16(start + 8, true) & 0x3fff};
    }
    throw invalidImage();
  }

  function sameDimensions(first, second) {
    return first.width === second.width && first.height === second.height;
  }

  function webpDimensions(view) {
    if (view.getUint32(4, true) + 8 !== view.byteLength) throw invalidImage();
    let canvas;
    let hasImage = false;
    for (const chunk of webpChunks(view, 12, view.byteLength)) {
      const {tag, start, size} = chunk;
      if (tag === VP8X) {
        if (start !== 20 || size !== 10) throw invalidImage();
        canvas = {width:uint24(view, start + 4) + 1, height:uint24(view, start + 7) + 1};
      } else if (tag === VP8 || tag === VP8L) {
        const image = webpBitstream(view, chunk);
        if (hasImage || (canvas && !sameDimensions(canvas, image))) throw invalidImage();
        canvas = image;
        hasImage = true;
      } else if (tag === ANMF) {
        if (!canvas || size < 16) throw invalidImage();
        const frame = {width:uint24(view, start + 6) + 1, height:uint24(view, start + 9) + 1};
        if (2 * uint24(view, start) + frame.width > canvas.width ||
            2 * uint24(view, start + 3) + frame.height > canvas.height) throw invalidImage();
        let hasFrame = false;
        for (const subchunk of webpChunks(view, start + 16, start + size)) {
          if (subchunk.tag !== VP8 && subchunk.tag !== VP8L) continue;
          if (hasFrame || !sameDimensions(frame, webpBitstream(view, subchunk))) throw invalidImage();
          hasFrame = true;
        }
        if (!hasFrame) throw invalidImage();
        hasImage = true;
      }
    }
    if (!hasImage) throw invalidImage();
    return canvas;
  }

  async function readHeader(file) {
    // The caller bounds the file size before reading raster metadata.
    const view = new DataView(await file.arrayBuffer());
    let type;
    let dimensions;
    if (view.byteLength >= 33 && hasBytes(view, 0, 137, 80, 78, 71, 13, 10, 26, 10) &&
        view.getUint32(8) === 13 && view.getUint32(12) === 0x49484452) {
      type = 'image/png';
      dimensions = {width:view.getUint32(16), height:view.getUint32(20)};
    } else if (hasBytes(view, 0, 0xff, 0xd8, 0xff)) {
      type = 'image/jpeg';
      dimensions = jpegDimensions(view);
    } else if (hasBytes(view, 0, 82, 73, 70, 70) && hasBytes(view, 8, 87, 69, 66, 80)) {
      type = 'image/webp';
      dimensions = webpDimensions(view);
    }
    if (!dimensions || (file.type && file.type !== type)) throw invalidImage();
    return dimensions;
  }

  const clamp = value => Math.max(0, Math.min(100, value));

  function editBusinessImage(kind, {openEditor, api, el, field, control, path = 'owner/' + kind, onSaved, remove}) {
    const {name, title, width, height, minWidth, minHeight, inputMiB, outputMiB, usageHint} = formats[kind];
    const ratio = width / height;
    const exceedsSize = ({width, height}) => Math.max(width, height) > maxSide || width * height > maxPixels;
    const fits = (width, height) => width >= minWidth && height >= minHeight;
    const tooSmall = () => new Error(`${name} en az ${minWidth} × ${minHeight} piksel olmalı.`);
    const input = control('crop-file', '', 'file');
    input.id = 'crop-file';
    input.accept = acceptedTypes;
    input.autofocus = true;
    input.setAttribute('aria-describedby', 'crop-file-rules crop-file-error' + (usageHint ? ' crop-file-usage' : ''));

    const rules = el('p', `PNG, JPEG veya WebP · En fazla ${inputMiB} MB · En az ${minWidth} × ${minHeight} piksel. Her kenar en fazla 4096 piksel, toplam en fazla 12 megapiksel.`, 'image-crop-hint');
    rules.id = 'crop-file-rules';
    const status = el('p', '', 'image-crop-hint');
    status.setAttribute('role', 'status');
    const error = el('p', '', 'notice error');
    error.id = 'crop-file-error';
    error.setAttribute('role', 'alert');

    const tools = el('div', undefined, 'image-crop-tools');
    tools.hidden = true;
    const frame = el('div', undefined, 'image-crop-frame');
    const preview = el('canvas', undefined, 'image-crop-preview');
    preview.width = 384;
    preview.height = Math.round(preview.width / ratio);
    preview.setAttribute('role', 'img');
    preview.setAttribute('aria-label', `${name} kırpma önizlemesi`);
    frame.append(preview);

    const adjustments = el('div', undefined, 'image-crop-adjustments');
    const note = el('p', `Önizlemeyi sürükleyin veya ayarları kullanın. Çıktı ${width} × ${height} piksel PNG (en fazla ${outputMiB} MB).`, 'image-crop-hint');
    const range = (name, label, value) => {
      const input = control(name, value, 'range');
      input.max = '100';
      input.step = 'any';
      adjustments.append(field(label, input));
      return input;
    };
    const zoom = range('crop-zoom', 'Yakınlaştırma', '0');
    const horizontal = range('crop-x', 'Yatay konum', '50');
    const vertical = range('crop-y', 'Dikey konum', '50');
    adjustments.append(note);
    tools.append(frame, adjustments);

    const panel = el('div', undefined, 'image-crop');
    panel.append(field(`${name} dosyası`, input), rules, status, error, tools);
    if (usageHint) {
      const usage = el('p', usageHint, 'image-crop-hint');
      usage.id = 'crop-file-usage';
      rules.after(usage);
    }
    if (remove) panel.append(remove);
    panel.addEventListener('keydown', event => {
      if (event.key === 'Enter' && event.target.type === 'range') event.preventDefault();
    });

    const dialog = document.getElementById('editor');
    const formError = document.getElementById('editor-error');
    const isOpen = () => dialog.open && panel.isConnected;
    let bitmap;
    let selectedGalleryPhoto;
    let revision = 0;
    let drag;
    let busy = false;
    let pendingSelection;
    let removalObserver;
    const gallery = kind === 'service' ? buildServiceGallery({el, api, isOpen, choose:chooseGalleryPhoto}) : null;
    if (gallery) {
      input.autofocus = false;
      panel.prepend(gallery.root);
    }

    function cropBounds() {
      const baseWidth = Math.min(bitmap.width, bitmap.height * ratio);
      const maxZoom = baseWidth / minWidth;
      const scale = 1 + (maxZoom - 1) * zoom.valueAsNumber / 100;
      const cropWidth = baseWidth / scale;
      return {cropWidth, cropHeight:cropWidth / ratio, scale, maxZoom};
    }

    function cropArea() {
      const {cropWidth, cropHeight, scale, maxZoom} = cropBounds();
      const travelX = Math.max(0, bitmap.width - cropWidth);
      const travelY = Math.max(0, bitmap.height - cropHeight);
      return {cropWidth, cropHeight, scale, maxZoom, travelX, travelY,
        x:travelX * horizontal.valueAsNumber / 100, y:travelY * vertical.valueAsNumber / 100};
    }

    function draw(canvas, {x, y, cropWidth, cropHeight}) {
      const context = canvas.getContext('2d');
      if (!context) throw new Error('Görsel önizlemesi hazırlanamadı.');
      context.clearRect(0, 0, canvas.width, canvas.height);
      context.imageSmoothingQuality = 'high';
      context.drawImage(bitmap, x, y, cropWidth, cropHeight, 0, 0, canvas.width, canvas.height);
    }

    function updateControls({travelX, travelY, scale, maxZoom}) {
      zoom.disabled = busy || maxZoom <= 1;
      horizontal.disabled = busy || travelX < 0.01;
      vertical.disabled = busy || travelY < 0.01;
      zoom.setAttribute('aria-valuetext', `%${Math.round(scale * 100)}`);
      frame.classList.toggle('can-pan', !horizontal.disabled || !vertical.disabled);
    }

    function renderPreview() {
      const area = cropArea();
      draw(preview, area);
      updateControls(area);
    }

    function clearImage() {
      bitmap?.close();
      bitmap = undefined;
      selectedGalleryPhoto = undefined;
      gallery?.setSelection();
      if (drag && frame.hasPointerCapture(drag.id)) frame.releasePointerCapture(drag.id);
      drag = undefined;
      frame.classList.remove('is-dragging');
      preview.getContext('2d')?.clearRect(0, 0, preview.width, preview.height);
      tools.hidden = true;
    }

    input.addEventListener('change', () => {
      const file = input.files[0];
      void prepareSelection(file && (() => file));
    });

    function chooseGalleryPhoto(item) {
      if (busy) return;
      input.value = '';
      return prepareSelection(async signal => {
        const failure = new Error('Galeri fotoğrafı açılamadı. Yeniden seçmeyi deneyin.');
        try {
          const response = await fetch(item.image, {signal, cache:'no-store', redirect:'error'});
          if (response.ok) return await response.blob();
          failure.status = response.status;
        } catch { /* Error text is shown only for the current selection. */ }
        throw failure;
      }, item);
    }

    async function prepareSelection(loadFile, galleryItem) {
      if (busy) return;
      pendingSelection?.abort();
      pendingSelection = undefined;
      const selection = ++revision;
      const validSelection = () => isOpen() && selection === revision;
      clearImage();
      setSaveDisabled(true);
      input.removeAttribute('aria-invalid');
      error.textContent = '';
      if (formError) formError.textContent = '';
      status.textContent = '';
      if (!loadFile) return;
      const request = new AbortController();
      pendingSelection = request;
      status.textContent = 'Görsel hazırlanıyor…';
      try {
        const file = await loadFile(request.signal);
        if (!validSelection()) return;
        if (file.size > inputMiB * MiB) throw new Error(`${inputMiB} MB veya daha küçük bir dosya seçin.`);
        const header = await readHeader(file);
        if (!validSelection()) return;
        if (exceedsSize(header)) throw new Error('Her kenarı en fazla 4096 piksel, toplamı en fazla 12 megapiksel olan bir görsel seçin.');
        if (!fits(header.width, header.height) && !fits(header.height, header.width)) throw tooSmall();
        let decoded;
        try { decoded = await createImageBitmap(file); }
        catch { throw new Error('Görsel açılamadı. Başka bir dosya seçin.'); }
        if (!validSelection()) { decoded.close(); return; }
        bitmap = decoded;
        if (exceedsSize(bitmap) || (!sameDimensions(bitmap, header) &&
            !sameDimensions(bitmap, {width:header.height, height:header.width}))) throw invalidImage();
        if (!fits(bitmap.width, bitmap.height)) throw tooSmall();
        zoom.value = '0';
        horizontal.value = vertical.value = '50';
        renderPreview();
        tools.hidden = false;
        selectedGalleryPhoto = galleryItem;
        gallery?.setSelection(galleryItem);
        status.textContent = galleryItem ? 'Önizleme hazır. Fotoğrafı isterseniz kırpıp kaydedebilirsiniz.' : 'Görsel kırpmaya hazır.';
        setSaveDisabled(false);
      } catch (failure) {
        if (!validSelection()) return;
        clearImage();
        status.textContent = '';
        if (!galleryItem) input.setAttribute('aria-invalid', 'true');
        if (galleryItem && failure.status === 404) gallery.refreshAfterMissing(unavailableGalleryPhoto);
        else error.textContent = failure.message;
      } finally {
        if (pendingSelection === request) pendingSelection = undefined;
      }
    }

    for (const slider of [zoom, horizontal, vertical]) slider.addEventListener('input', () => {
      if (!busy && bitmap) renderPreview();
    });

    frame.addEventListener('pointerdown', event => {
      if (event.button !== 0 || !event.isPrimary || !frame.classList.contains('can-pan')) return;
      const rect = preview.getBoundingClientRect();
      const area = cropArea();
      drag = {id:event.pointerId, left:event.clientX, top:event.clientY,
        scaleX:area.cropWidth / rect.width, scaleY:area.cropHeight / rect.height, ...area};
      frame.setPointerCapture(event.pointerId);
      frame.classList.add('is-dragging');
    });
    frame.addEventListener('pointermove', event => {
      if (busy || drag?.id !== event.pointerId) return;
      if (drag.travelX > 0) horizontal.value = clamp(100 * (drag.x - (event.clientX - drag.left) * drag.scaleX) / drag.travelX);
      if (drag.travelY > 0) vertical.value = clamp(100 * (drag.y - (event.clientY - drag.top) * drag.scaleY) / drag.travelY);
      renderPreview();
    });
    frame.addEventListener('lostpointercapture', event => {
      if (drag?.id !== event.pointerId) return;
      drag = undefined;
      frame.classList.remove('is-dragging');
    });

    async function upload() {
      if (!bitmap || busy || !isOpen()) throw new Error('Yüklemeden önce kırpılacak bir görsel seçin.');
      busy = input.disabled = true;
      const area = cropArea();
      updateControls(area);
      const output = el('canvas');
      output.width = width;
      output.height = height;
      const source = selectedGalleryPhoto;
      try {
        draw(output, area);
        const png = await new Promise(resolve => output.toBlob(resolve, 'image/png'));
        if (!isOpen()) return;
        if (!png) throw new Error('Kırpılan görsel kayda hazırlanamadı.');
        if (png.size > outputMiB * MiB) throw new Error(`Kırpılan PNG ${outputMiB} MB'ı aşıyor. Başka bir görsel seçin.`);
        let target = path;
        if (source) {
          const [, galleryId, galleryVersion] = galleryImagePath.exec(source.image);
          target += '?' + new URLSearchParams({galleryId, galleryVersion});
        }
        return await api(target, {method:'PUT', body:png});
      } catch (failure) {
        if (source && isOpen() && failure.status === 409 && failure.code === 'GALLERY_PHOTO_UNPUBLISHED') {
          clearImage();
          status.textContent = '';
          setSaveDisabled(true);
          gallery.refreshAfterMissing();
          gallery.root.querySelector('summary').focus({preventScroll:true});
          throw new Error(unavailableGalleryPhoto);
        }
        throw failure;
      } finally {
        output.width = output.height = 0;
        busy = input.disabled = false;
        if (isOpen() && bitmap) updateControls(cropArea());
      }
    }

    function cleanUp() {
      if (isOpen()) return;
      dialog.removeEventListener('close', cleanUp);
      removalObserver?.disconnect();
      gallery?.abort();
      revision++;
      pendingSelection?.abort();
      clearImage();
      input.value = '';
    }

    dialog.addEventListener('close', cleanUp);
    const {setSaveDisabled} = openEditor(title, [panel], upload, {label:'Kırpmayı onayla ve yükle', disabled:true, onSaved});
    if (gallery && panel.parentElement) {
      removalObserver = new MutationObserver(cleanUp);
      removalObserver.observe(panel.parentElement, {childList:true});
    }
  }

  window.editBusinessImage = editBusinessImage;
  globalThis.halletReadImageHeader = readHeader;
})();
