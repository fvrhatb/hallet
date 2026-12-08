'use strict';

(() => {
  const endpoint = '/service-gallery';
  const categoryEndpoint = endpoint + '/categories';
  const canWrite = () => globalThis.halletPlatformCan?.('fotograf-galerisi', 'write') === true;
  const mib = 1024 * 1024;
  const minSide = 256;
  const outputSide = 512;
  const beyondImageLimit = ({width, height}) => Math.max(width, height) > 4096 || width * height > 12_000_000;
  const count = new Intl.NumberFormat('tr-TR');
  const categoryOrder = new Intl.Collator('tr-TR');

  function node(tag, className, text) {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (text) element.textContent = text;
    return element;
  }

  function button(text, name, action) {
    const control = node('button', 'button', text);
    control.type = 'button';
    control.setAttribute('aria-label', text + ' · ' + name);
    control.addEventListener('click', action);
    return control;
  }

  function fillCategories(select, categories, label, value = '') {
    select.replaceChildren(new Option(label, ''), ...Array.from(categories.values(), ({id, label}) => new Option(label, id)));
    select.value = categories.has(value) ? value : '';
  }

  function create({request, onExpired}) {
    const el = name => document.getElementById('service-gallery-' + name);
    const title = el('title');
    const add = el('add');
    const list = el('list');
    const categoryFilter = el('category-filter');
    const categoryPanel = el('categories');
    const categorySummary = el('category-summary');
    const categoryAdd = el('category-add');
    const categoryList = el('category-list');
    const categoryDialog = el('category-dialog');
    const categoryForm = el('category-form');
    const categoryName = el('category-name');
    const categoryCancel = el('category-cancel');
    const categorySave = el('category-save');
    const statusFilter = el('status-filter');
    const editor = el('editor');
    const publication = el('publication');
    const editName = el('name');
    const editCategory = el('category');
    const categoryRefresh = el('category-refresh');
    const file = el('file');
    const preview = el('preview');
    const zoom = el('zoom');
    const horizontal = el('horizontal');
    const vertical = el('vertical');
    const cards = new Map();
    const categoryRename = new Map();
    let active = false;
    let ready = false;
    let photos = [];
    let categories = new Map();
    let categoryAction;
    let editPhoto;
    let publicationPhoto;
    let createRequestId;
    let listRequest;
    let mutationRequest;
    let bitmap;
    let fileRevision = 0;

    function card(photo) {
      const item = node('li', 'service-gallery-card');
      const media = node('div', 'service-gallery-media');
      const image = node('img');
      const missing = node('span', 'muted', 'Fotoğraf açılamadı.');
      image.alt = photo.name;
      image.loading = 'lazy';
      image.decoding = 'async';
      missing.hidden = true;
      image.addEventListener('error', () => {
        image.hidden = true;
        missing.hidden = false;
      }, {once:true});
      image.src = photo.image;
      media.append(image, missing);
      const details = node('div', 'service-gallery-card-content');
      const heading = node('h2', '', photo.name);
      const category = node('p', 'muted', categories.get(photo.category)?.label || photo.category);
      const status = node('span', 'service-gallery-published', photo.published ? 'Yayında' : 'Yayın dışı');
      status.dataset.published = String(photo.published);
      details.append(heading, category, status);
      const controls = {heading};
      heading.tabIndex = -1;
      if (canWrite()) {
        const actions = node('div', 'service-gallery-card-actions');
        controls.edit = button('Düzenle', photo.name, () => openEditor(photo));
        controls.publication = button(photo.published ? 'Yayından kaldır' : 'Yayına al', photo.name, () => openPublication(photo));
        actions.append(controls.edit, controls.publication);
        details.append(actions);
      }
      cards.set(photo.id, controls);
      item.append(media, details);
      return item;
    }

    function render() {
      cards.clear();
      const category = categoryFilter.value;
      const publicationState = statusFilter.value;
      const matches = (ready ? photos : []).filter(photo => (!category || photo.category === category) &&
        (!publicationState || photo.published === (publicationState === 'published')));
      list.replaceChildren(...matches.map(card));
      list.hidden = !ready || !matches.length;
      el('toolbar').hidden = !ready || !photos.length;
      el('empty').hidden = !ready || Boolean(matches.length);
      el('empty-message').textContent = photos.length ? 'Filtrelere uyan fotoğraf yok.' : 'Galeride henüz fotoğraf yok.';
      if (!photos.length && !categories.size && canWrite()) {
        el('empty-message').textContent = 'Fotoğraf eklemek için önce Kategoriler bölümünden bir kategori oluşturun.';
      }
      el('reset').hidden = !category && !publicationState;
      add.hidden = !ready || !categories.size || !canWrite();
      el('status').textContent = ready ? count.format(matches.length) + ' fotoğraf gösteriliyor.' : '';
    }

    function categoryRow(category, writable) {
      const row = node('li', 'service-gallery-category-row');
      const details = node('div', 'service-gallery-category-details');
      details.append(node('strong', '', category.label), node('p', 'muted', count.format(category.photoCount) + ' fotoğraf'));
      row.append(details);
      if (writable) {
        const actions = node('div', 'service-gallery-category-actions');
        const rename = button('Yeniden adlandır', category.label, () => openCategory('rename', category));
        const remove = button('Kaldır', category.label, () => openCategory('remove', category));
        remove.classList.add('service-gallery-category-remove');
        remove.disabled = category.photoCount > 0;
        categoryRename.set(category.id, rename);
        actions.append(rename, remove);
        row.append(actions);
      }
      return row;
    }

    function renderCategories() {
      const writable = ready && canWrite();
      const entries = ready ? [...categories.values()] : [];
      categoryPanel.hidden = !ready;
      categoryAdd.hidden = !writable;
      categoryList.hidden = !entries.length;
      el('category-empty').hidden = Boolean(entries.length);
      el('category-hint').hidden = !writable || !entries.some(category => category.photoCount > 0);
      categoryRename.clear();
      categoryList.replaceChildren(...entries.map(category => categoryRow(category, writable)));
    }

    function setCategories(entries) {
      categories = new Map(entries.sort((left, right) => categoryOrder.compare(left.label, right.label))
        .map(category => [category.id, category]));
      fillCategories(categoryFilter, categories, 'Tüm kategoriler', categoryFilter.value);
      fillCategories(editCategory, categories, 'Kategori seçin', editCategory.value);
    }

    async function load({background = false} = {}) {
      listRequest?.abort();
      const controller = listRequest = new AbortController();
      if (!background) {
        ready = false;
        render();
        renderCategories();
        el('loading').hidden = false;
        el('error').hidden = true;
        el('status').textContent = 'Galeri yükleniyor.';
      }
      list.setAttribute('aria-busy', 'true');
      try {
        const result = await request(endpoint, {signal:controller.signal});
        if (controller.signal.aborted) return;
        photos = result.photos;
        setCategories(result.categories);
        ready = true;
        render();
        renderCategories();
        return true;
      } catch (error) {
        if (controller.signal.aborted || onExpired(error) || background) return false;
        el('status').textContent = '';
        el('error').hidden = false;
        return false;
      } finally {
        if (listRequest === controller) {
          listRequest = null;
          el('loading').hidden = true;
          list.removeAttribute('aria-busy');
        }
      }
    }

    function resetFile() {
      fileRevision++;
      bitmap?.close();
      bitmap = null;
      preview.getContext('2d')?.clearRect(0, 0, preview.width, preview.height);
      el('crop').hidden = true;
      el('file-status').textContent = '';
      el('file-error').textContent = '';
      file.removeAttribute('aria-invalid');
    }

    function crop() {
      const base = Math.min(bitmap.width, bitmap.height);
      const scale = 1 + (base / minSide - 1) * zoom.valueAsNumber / 100;
      const size = base / scale;
      return {size, scale, base, travelX:bitmap.width - size, travelY:bitmap.height - size};
    }

    function draw(canvas, {size, travelX, travelY}) {
      const context = canvas.getContext('2d');
      if (!context) throw new Error('Fotoğraf önizlemesi hazırlanamadı.');
      const x = travelX * horizontal.valueAsNumber / 100;
      const y = travelY * vertical.valueAsNumber / 100;
      context.clearRect(0, 0, canvas.width, canvas.height);
      context.imageSmoothingQuality = 'high';
      context.drawImage(bitmap, x, y, size, size, 0, 0, canvas.width, canvas.height);
    }

    function drawPreview() {
      const area = crop();
      draw(preview, area);
      zoom.disabled = area.base <= minSide;
      zoom.setAttribute('aria-valuetext', '%' + Math.round(area.scale * 100));
      horizontal.disabled = area.travelX < 0.01;
      vertical.disabled = area.travelY < 0.01;
    }

    async function prepareFile() {
      resetFile();
      el('save').disabled = true;
      const selected = file.files[0];
      if (!selected) return;
      const revision = fileRevision;
      const isCurrent = () => revision === fileRevision && editor.open;
      el('file-status').textContent = 'Fotoğraf hazırlanıyor…';
      try {
        if (selected.size > 3 * mib) throw new Error('3 MB veya daha küçük bir dosya seçin.');
        const header = await globalThis.halletReadImageHeader(selected);
        if (!isCurrent()) return;
        if (beyondImageLimit(header)) throw new Error('Her kenarı en fazla 4096 piksel, toplamı en fazla 12 megapiksel olan bir fotoğraf seçin.');
        if (Math.min(header.width, header.height) < minSide) throw new Error('Fotoğraf en az 256 × 256 piksel olmalı.');
        const decoded = await createImageBitmap(selected);
        if (!isCurrent()) { decoded.close(); return; }
        bitmap = decoded;
        const same = bitmap.width === header.width && bitmap.height === header.height;
        const rotated = bitmap.width === header.height && bitmap.height === header.width;
        if (!same && !rotated) throw new Error('Fotoğraf boyutları doğrulanamadı.');
        zoom.value = '0';
        horizontal.value = vertical.value = '50';
        drawPreview();
        el('crop').hidden = false;
        el('save').disabled = false;
        el('file-status').textContent = 'Kırpma önizlemesi hazır.';
      } catch (error) {
        if (!isCurrent()) return;
        resetFile();
        file.setAttribute('aria-invalid', 'true');
        el('file-error').textContent = error instanceof Error && !(error instanceof TypeError) && !(error instanceof DOMException)
          ? error.message : 'Fotoğraf açılamadı. Geçerli bir PNG, JPEG veya WebP dosyası seçin.';
      }
    }

    function outputImage() {
      const canvas = node('canvas');
      canvas.width = canvas.height = outputSide;
      draw(canvas, crop());
      const url = canvas.toDataURL('image/png');
      canvas.width = canvas.height = 0;
      const prefix = 'data:image/png;base64,';
      if (!url.startsWith(prefix) || url.length - prefix.length > 4 * Math.ceil(2 * mib / 3)) {
        throw new Error('Kırpılan fotoğraf kayda hazırlanamadı. Başka bir fotoğraf seçin.');
      }
      return url;
    }

    function openEditor(photo = null) {
      if (!active || !ready || !categories.size || !canWrite() || editor.open) return;
      el('edit-form').reset();
      resetFile();
      editPhoto = photo;
      createRequestId = null;
      editName.setCustomValidity('');
      editName.value = photo?.name || '';
      fillCategories(editCategory, categories, 'Kategori seçin', photo?.category);
      el('upload').hidden = Boolean(photo);
      el('editor-title').textContent = photo ? 'Fotoğrafı düzenle' : 'Fotoğraf ekle';
      el('edit-error').textContent = '';
      categoryRefresh.hidden = true;
      el('save').textContent = photo ? 'Değişiklikleri kaydet' : 'Kırpmayı onayla ve kaydet';
      el('save').disabled = !photo;
      editor.showModal();
      editName.focus();
    }

    function openPublication(photo) {
      if (!active || !ready || !canWrite() || publication.open) return;
      publicationPhoto = photo;
      const action = photo.published ? 'Yayından kaldır' : 'Yayına al';
      el('publication-title').textContent = action;
      el('publication-note').textContent = photo.published
        ? '“' + photo.name + '” işletmelerin galeriden yeni seçimlerine kapanır. İşletmelerin daha önce eklediği kopyalar korunur.'
        : '“' + photo.name + '” işletmelerin galerisinde seçilebilir olacak.';
      el('publication-error').textContent = '';
      el('publication-save').textContent = action;
      publication.showModal();
    }

    function setBusy(busy) {
      el('edit-fields').disabled = busy;
      el('edit-cancel').disabled = busy;
      categoryRefresh.disabled = busy;
      el('save').disabled = busy || (!editPhoto && !bitmap);
      el('publication-cancel').disabled = busy;
      el('publication-save').disabled = busy;
      categoryName.disabled = busy || categoryAction?.operation === 'remove';
      categoryCancel.disabled = busy;
      categorySave.disabled = busy;
      categoryForm.setAttribute('aria-busy', String(busy));
      el('edit-form').setAttribute('aria-busy', String(busy));
      el('publication-form').setAttribute('aria-busy', String(busy));
    }

    function adjustPhotoCount(categoryId, delta) {
      const category = categories.get(categoryId);
      if (category) category.photoCount += delta;
    }

    async function refreshEditorCategories() {
      const refreshed = await load({background:true});
      if (editor.open) categoryRefresh.hidden = refreshed;
    }

    async function save({photo, data, dialog, errorNode, feedback, focus}) {
      if (!canWrite() || mutationRequest) return;
      const controller = new AbortController();
      mutationRequest = controller;
      errorNode.textContent = '';
      el('feedback').textContent = '';
      setBusy(true);
      let focusCategory = false;
      try {
        const {photo: saved} = await request(endpoint + (photo ? '/' + encodeURIComponent(photo.id) : ''), {
          method:photo ? 'PATCH' : 'POST', body:data, signal:controller.signal
        });
        if (controller.signal.aborted) return;
        const previous = photos.find(item => item.id === saved.id);
        photos = previous ? photos.map(item => item.id === saved.id ? saved : item) : [saved, ...photos];
        if (previous?.category !== saved.category) {
          adjustPhotoCount(previous?.category, -1);
          adjustPhotoCount(saved.category, 1);
          renderCategories();
        }
        dialog.close();
        render();
        el('feedback').textContent = feedback;
        const controls = cards.get(saved.id);
        (controls?.[focus] || (photo ? title : add)).focus();
      } catch (error) {
        if (controller.signal.aborted || onExpired(error)) return;
        if (error.status === 409 && error.code === 'GALLERY_CATEGORY_UNAVAILABLE' && dialog === editor) {
          editCategory.selectedOptions[0]?.remove();
          editCategory.value = '';
          createRequestId = null;
          await refreshEditorCategories();
          if (controller.signal.aborted) return;
          errorNode.textContent = error.publicMessage || 'Bu fotoğraf kategorisi artık kullanılamıyor. Başka bir kategori seçin.';
          focusCategory = true;
        } else if (error.status === 409 && photo) {
          dialog.close();
          title.focus();
          el('feedback').textContent = 'Fotoğrafı başka bir yönetici değiştirdi. Güncel bilgileri kontrol edip işlemi yeniden deneyin.';
          void load();
        } else {
          errorNode.textContent = error.publicMessage || 'Fotoğraf kaydedilemedi. Tekrar deneyin.';
        }
      } finally {
        if (mutationRequest === controller) {
          mutationRequest = null;
          setBusy(false);
          if (focusCategory && editor.open) editCategory.focus();
        }
      }
    }

    function openCategory(operation, category) {
      if (!active || !ready || !canWrite() || mutationRequest || categoryDialog.open) return;
      const removing = operation === 'remove';
      if (removing && category.photoCount > 0) return;
      categoryAction = {operation, category};
      categoryName.value = category?.label || '';
      categoryName.setCustomValidity('');
      categoryName.disabled = removing;
      el('category-name-label').hidden = removing;
      el('category-title').textContent = removing ? 'Kategoriyi kaldır' : category ? 'Kategoriyi yeniden adlandır' : 'Kategori ekle';
      const note = el('category-note');
      note.textContent = removing ? '“' + category.label + '” kategorisi galeriden kaldırılacak.' : '';
      note.hidden = !removing;
      el('category-error').textContent = '';
      categorySave.textContent = removing ? 'Kaldır' : 'Kaydet';
      categoryDialog.showModal();
      (removing ? categoryCancel : categoryName).focus();
    }

    async function saveCategory(label) {
      const {operation, category} = categoryAction;
      const removing = operation === 'remove';
      const controller = mutationRequest = new AbortController();
      const errorNode = el('category-error');
      const feedback = el('feedback');
      const data = removing ? {} : {label};
      if (category) data.revision = category.revision;
      errorNode.textContent = '';
      feedback.textContent = '';
      setBusy(true);
      try {
        const result = await request(categoryEndpoint + (category ? '/' + encodeURIComponent(category.id) : ''), {
          method:removing ? 'DELETE' : category ? 'PATCH' : 'POST', body:data, signal:controller.signal
        });
        if (controller.signal.aborted) return;
        if (removing) categories.delete(result.id);
        else categories.set(result.category.id, result.category);
        setCategories([...categories.values()]);
        categoryDialog.close();
        renderCategories();
        render();
        feedback.textContent = removing ? 'Kategori kaldırıldı.' : category ? 'Kategori adı güncellendi.' : 'Kategori eklendi.';
        (categoryRename.get(result.category?.id) || categoryAdd).focus();
      } catch (error) {
        if (controller.signal.aborted || onExpired(error)) return;
        if (category && (error.status === 404 || (error.status === 409 && error.code !== 'GALLERY_CATEGORY_EXISTS'))) {
          categoryDialog.close();
          title.focus();
          feedback.textContent = error.publicMessage || 'Kategori değişti. Güncel bilgileri kontrol edip yeniden deneyin.';
          void load().then(() => {
            if (ready && document.activeElement === title) categorySummary.focus();
          });
        } else {
          errorNode.textContent = error.publicMessage || 'Kategori işlemi tamamlanamadı. Tekrar deneyin.';
        }
      } finally {
        if (mutationRequest === controller) {
          mutationRequest = null;
          setBusy(false);
          if (categoryDialog.open) (removing ? categorySave : categoryName).focus();
        }
      }
    }

    categoryForm.addEventListener('submit', event => {
      event.preventDefault();
      if (!categoryAction || mutationRequest || !canWrite()) return;
      const label = categoryName.value.trim().normalize('NFC');
      if (categoryAction.operation !== 'remove' && (!label || [...label].length > 80 || /[\x00-\x1f\x7f\p{Cs}]/u.test(label))) {
        categoryName.setCustomValidity('Kategori adı 1–80 karakter olmalı.');
        categoryName.reportValidity();
        return;
      }
      void saveCategory(label);
    });
    categoryName.addEventListener('input', () => categoryName.setCustomValidity(''));
    categoryAdd.addEventListener('click', () => openCategory('add'));
    categoryCancel.addEventListener('click', () => categoryDialog.close());
    categoryRefresh.addEventListener('click', async () => {
      if (!editor.open || mutationRequest || !canWrite()) return;
      const controller = mutationRequest = new AbortController();
      setBusy(true);
      try {
        await refreshEditorCategories();
      } finally {
        if (mutationRequest === controller) {
          mutationRequest = null;
          setBusy(false);
          (categoryRefresh.hidden ? editCategory : categoryRefresh).focus();
        }
      }
    });

    el('edit-form').addEventListener('submit', event => {
      event.preventDefault();
      if (mutationRequest || !canWrite() || (!editPhoto && !bitmap)) return;
      const name = editName.value.trim();
      if (!name || [...name].length > 100 || /[\x00-\x1f\x7f\p{Cs}]/u.test(name)) {
        editName.setCustomValidity('Fotoğraf adı 1–100 karakter olmalı.');
        editName.reportValidity();
        return;
      }
      const data = {name, category:editCategory.value, published:editPhoto ? editPhoto.published : el('published').checked};
      if (editPhoto) {
        data.revision = editPhoto.revision;
      } else {
        try {
          data.image = outputImage();
          data.requestId = createRequestId ??= crypto.randomUUID();
        } catch (error) {
          el('edit-error').textContent = error.message;
          return;
        }
      }
      void save({photo:editPhoto, data, dialog:editor, errorNode:el('edit-error'),
        feedback:editPhoto ? 'Fotoğraf güncellendi.' : 'Fotoğraf galeriye eklendi.', focus:editPhoto ? 'edit' : 'heading'});
    });

    el('publication-form').addEventListener('submit', event => {
      event.preventDefault();
      if (!publicationPhoto) return;
      const {name, category, published, revision} = publicationPhoto;
      void save({photo:publicationPhoto, data:{name, category, published:!published, revision},
        dialog:publication, errorNode:el('publication-error'), focus:'publication',
        feedback:published ? 'Fotoğraf yayından kaldırıldı.' : 'Fotoğraf yayına alındı.'});
    });

    editName.addEventListener('input', () => editName.setCustomValidity(''));
    el('edit-form').addEventListener('input', () => { createRequestId = null; });
    file.addEventListener('change', () => {
      createRequestId = null;
      void prepareFile();
    });
    for (const slider of [zoom, horizontal, vertical]) {
      slider.addEventListener('input', () => { if (bitmap) drawPreview(); });
      slider.addEventListener('keydown', event => { if (event.key === 'Enter') event.preventDefault(); });
    }
    for (const dialog of [editor, publication, categoryDialog]) {
      dialog.addEventListener('cancel', event => { if (mutationRequest) event.preventDefault(); });
    }
    editor.addEventListener('close', () => {
      if (!editor.open) {
        resetFile();
        file.value = '';
      }
    });
    el('edit-cancel').addEventListener('click', () => editor.close());
    el('publication-cancel').addEventListener('click', () => publication.close());
    add.addEventListener('click', () => openEditor());
    categoryFilter.addEventListener('change', render);
    statusFilter.addEventListener('change', render);
    el('reset').addEventListener('click', () => {
      categoryFilter.value = statusFilter.value = '';
      categoryFilter.focus();
      render();
    });
    el('retry').addEventListener('click', () => {
      title.focus();
      void load();
    });

    return {
      open() {
        if (active) return;
        active = true;
        void load();
      },
      clear() {
        active = ready = false;
        listRequest?.abort();
        mutationRequest?.abort();
        listRequest = mutationRequest = null;
        editor.close();
        publication.close();
        categoryDialog.close();
        categoryPanel.open = false;
        categoryAction = null;
        editPhoto = publicationPhoto = null;
        setBusy(false);
        resetFile();
        photos = [];
        categoryFilter.value = statusFilter.value = '';
        setCategories([]);
        el('feedback').textContent = '';
        el('loading').hidden = el('error').hidden = true;
        list.removeAttribute('aria-busy');
        renderCategories();
        render();
      }
    };
  }

  globalThis.halletPlatformServiceGallery = {create};
})();
