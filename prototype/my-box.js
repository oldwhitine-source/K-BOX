'use strict';

const el = id => document.getElementById(id);
const dialog = el('editor');
const deleteDialog = el('delete-dialog');
const form = el('card-form');
const fields = ['question', 'answer', 'note', 'category'];
const maxPhotoBytes = 15 * 1024 * 1024;
let db;
let cards = [];
let editing = null;
let importDraft = null;
let photo = null;
let photoURL = null;
let gridURLs = [];
let deleted = [];
let deleteTargets = [];
let compact = false;
let managing = false;
let visibleCards = [];
const selected = new Set();
let busy = false;
let lookupRequest = null;
let cloud = false;
let pendingLink = '';
let refreshNumber = 0;
let foregroundAt = 0;
const cloudRoute = '/api/personal-box';

async function cloudRequest(path = '', body, password) {
  const headers = {};
  if (body) headers['Content-Type'] = 'application/json';
  if (password) headers.Authorization = 'Bearer ' + password;
  const result = await fetch(cloudRoute+path,{method:body?'POST':'GET',headers,
    body:body?JSON.stringify(body):undefined});
  const response = await result.json().catch(()=>null);
  if (!result.ok) {
    const error = new Error(response?.error || '个人云端盒暂不可用');
    error.status = result.status;
    throw error;
  }
  return response;
}

function setCloud(value) {
  refreshNumber++;
  cloud = value;
  deleted = [];
  selected.clear();
  el('undo-row').hidden = true;
  el('cloud-summary').textContent = value ? '云端盒已连接' : '打开我的云端盒';
  el('cloud-login').hidden = value;
  el('cloud-actions').hidden = !value;
  const drawLink = document.querySelector('header .back');
  drawLink.href = value ? '/?deck=mine' : '/';
  drawLink.querySelector('span').textContent = value ? '抽我的卡' : '去抽卡';
  el('storage-mode').textContent = value
    ? '云端卡片已加入你的「随便看看」，点「抽我的卡」只抽自己的卡。'
    : '当前显示本机卡片。登录后点「同步本机卡片」，就能在首页抽到它们。';
}

async function jpegBlob(image) {
  const scale = Math.min(1, 1440 / Math.max(image.naturalWidth, image.naturalHeight));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
  canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
  const context = canvas.getContext('2d', {alpha:false});
  for (const quality of [.84,.7,.55,.4,.3]) {
    context.fillStyle = '#fff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    const reduced = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', quality));
    if (reduced && reduced.size <= 250000) return reduced;
  }
  canvas.width = Math.max(1,Math.round(canvas.width*.5));
  canvas.height = Math.max(1,Math.round(canvas.height*.5));
  context.drawImage(image,0,0,canvas.width,canvas.height);
  const reduced = await new Promise(resolve=>canvas.toBlob(resolve,'image/jpeg',.55));
  if (!reduced || reduced.size>250000) throw new Error('照片压缩失败，请选一张较小的照片。');
  return reduced;
}

async function cloudPhoto(blob) {
  if (blob == null) return blob;
  if (blob.size > 250000) {
    const url = URL.createObjectURL(blob);
    try {
      const image = new Image();
      image.src = url;
      await image.decode();
      blob = await jpegBlob(image);
    } finally { URL.revokeObjectURL(url); }
  }
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = '';
  for (let i=0;i<bytes.length;i+=8192) binary += String.fromCharCode(...bytes.subarray(i,i+8192));
  return btoa(binary);
}

async function writeCloud(card,action) {
  const {id,revision} = card;
  const details = ['create','update'].includes(action)
    ? {...Object.fromEntries(fields.map(key=>[key,card[key]])),photo:await cloudPhoto(card.photo)}
    : {};
  return cloudRequest('',{id,revision,action,...details});
}

function openDatabase() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('jianshi-personal-box', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('cards', {keyPath:'id'});
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error('请关闭其他正在使用我的盒的标签页'));
  });
}

function access(mode, operation) {
  return new Promise((resolve, reject) => {
    const transaction = db.transaction('cards', mode);
    const request = operation(transaction.objectStore('cards'));
    transaction.oncomplete = () => resolve(request.result);
    transaction.onabort = () => reject(request.error || transaction.error || new Error('保存失败'));
  });
}

const importLimits = {question:120, answer:220, note:800, category:24};
const maxImportLength = 14000;

function parseImport(raw) {
  const text = raw.trim();
  if (!text || text.length > maxImportLength) throw new Error('请粘贴一张卡片的完整链接或 JSON。');
  let json = text;
  if (text.startsWith('#')) {
    json = new URLSearchParams(text.slice(1)).get('card');
  } else if (!text.startsWith('{')) {
    const url = new URL(text, location.origin);
    if (['chatgpt.com','chat.openai.com'].includes(url.hostname)) {
      throw new Error('请让 GPT 生成见识盒导入链接。ChatGPT 的分享链接无法在这里直接读取。');
    }
    if (url.origin !== location.origin || url.pathname !== '/my-box' || url.username || url.password) {
      throw new Error('请使用当前见识盒的卡片导入链接。');
    }
    json = new URLSearchParams(url.hash.slice(1)).get('card');
  }
  if (!json) throw new Error('链接里没有找到卡片内容。');
  let value;
  try { value = JSON.parse(json); } catch { throw new Error('卡片格式有误，请让 GPT 重新生成完整链接。'); }
  if (!value || Array.isArray(value) || typeof value !== 'object' || value.v !== 1) {
    throw new Error('只支持见识盒 v1 单张卡片。');
  }
  const card = {};
  for (const [key,max] of Object.entries(importLimits)) {
    const field = value[key] ?? '';
    if (typeof field !== 'string' || field.trim().length > max) throw new Error('有字段太长或格式不正确，请让 GPT 精简后重试。');
    card[key] = field.trim();
  }
  if (!card.question || !card.answer) throw new Error('导入卡片至少需要问题和一句话答案。');
  return card;
}

function showPendingImport(message) {
  el('pending-import').hidden = false;
  el('pending-import-message').textContent = message;
  el('continue-import').textContent = cloud ? '继续导入' : '先存本机';
}

async function receiveCard(text, fromLink = false, saveLocal = false) {
  if (busy || dialog.open || deleteDialog.open) return;
  busy = true;
  el('import-card').disabled = true;
  try {
    const card = parseImport(text);
    if (fromLink) {
      pendingLink = text;
      if (!cloud && !saveLocal) {
        el('cloud-panel').open = true;
        showPendingImport('登录后可预览、附图并保存到云端，也可以先存本机。');
        return;
      }
      showPendingImport('有一张卡片等待导入。');
    }
    const fingerprint = await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(card)));
    const id = 'link-' + Array.from(new Uint8Array(fingerprint), b => b.toString(16).padStart(2,'0')).join('');
    const existing = cards.find(item => item.id === id);
    openEditor(existing, {id, card, text, fromLink});
    el('import-status').textContent = '';
  } catch (error) {
    el('import-status').textContent = error.message || '导入失败，请重试。';
    if (fromLink) {
      pendingLink = '';
      el('pending-import').hidden = false;
      el('pending-import-message').textContent = el('import-status').textContent;
    }
  } finally {
    busy = false;
    el('import-card').disabled = false;
    el('continue-import').hidden = !pendingLink;
  }
}

el('copy-import-template').onclick = async () => {
  const instructions = `把你刚刚的回答整理成一张可存进见识盒的中文知识卡。只留最值得记住的一个重点，问题具体，答案自然、简短；必要时补一个例子或适用条件。不要猜来源，不要添写个人信息。生成 JSON：{"v":1,"question":"问题","answer":"一句话答案","note":"我的理解或例子","category":"分类"}。question 最多 120 字、answer 220 字、note 800 字、category 24 字。用代码对完整 JSON 作 URL 编码（encodeURIComponent），拼到 ${location.origin}/my-box#card= 后面，返回一个可点的链接。如果你不能可靠地编码，请直接输出完整 JSON，我可整段粘贴到见识盒。`;
  try {
    await navigator.clipboard.writeText(instructions);
    el('import-status').textContent = '已复制。把指令发到有答案的 GPT 对话里。';
  } catch {
    el('import-text').value = instructions;
    el('import-text').select();
    el('import-status').textContent = '请复制选中的指令。';
  }
};
el('import-card').onclick = () => receiveCard(el('import-text').value);
el('continue-import').onclick = () => {
  if (pendingLink && !busy) void receiveCard(pendingLink,true,true);
};
window.addEventListener('hashchange', () => {
  if (db && location.hash.startsWith('#card=')) void receiveCard(location.hash, true);
});

function button(label, action) {
  const control = document.createElement('button');
  control.type = 'button';
  control.className = 'glass small';
  control.textContent = label;
  control.onclick = action;
  return control;
}

function paragraph(text, type) {
  const p = document.createElement('p');
  p.textContent = text;
  if(type) p.className = type;
  return p;
}

function updateSelection() {
  for (const row of el('cards').children) {
    const checked = selected.has(row.dataset.cardId);
    row.dataset.selected = checked;
    const input = row.querySelector('.card-selection');
    if (input) input.checked = checked;
  }
  const allVisible = visibleCards.length > 0 && visibleCards.every(card => selected.has(card.id));
  el('selection-bar').hidden = !managing;
  el('select-visible').disabled = busy || !visibleCards.length;
  el('select-visible').textContent = allVisible ? '取消选择当前结果' : '选择当前结果';
  el('selection-count').textContent = '已选 ' + selected.size + ' 张';
  el('delete-selected').disabled = busy || !selected.size;
}

function render() {
  gridURLs.forEach(url => URL.revokeObjectURL(url));
  gridURLs = [];
  const filter = el('category-filter');
  const previous = filter.value;
  const categories = [...new Set(cards.map(c => c.category).filter(Boolean))].sort();
  filter.replaceChildren(new Option('全部分类', ''), ...categories.map(name => new Option(name, name)));
  if (categories.includes(previous)) filter.value = previous;
  el('category-options').replaceChildren(...categories.map(name => new Option(name, name)));
  const term = el('search').value.trim().toLowerCase();
  visibleCards = cards.filter(c => (!filter.value || c.category === filter.value) &&
    fields.some(key => c[key].toLowerCase().includes(term)));
  el('empty').hidden = visibleCards.length > 0;
  el('empty').textContent = cards.length ? '没有找到匹配的卡片。' : '还没有卡片，点击「随手记」保存你的第一个发现。';
  const grid = el('cards');
  el('toggle-layout').setAttribute('aria-pressed', compact);
  el('toggle-manage').setAttribute('aria-pressed', managing);
  el('toggle-manage').textContent = managing ? '完成管理' : '管理卡片';
  grid.classList.toggle('card-list', compact);
  grid.replaceChildren();
  for (const card of visibleCards) {
    const article = document.createElement('article');
    article.className = 'glass personal-card';
    article.dataset.cardId = card.id;
    if (managing) {
      const input = document.createElement('input');
      input.type = 'checkbox';
      input.className = 'card-selection';
      input.setAttribute('aria-label', '选择「' + card.question + '」');
      input.onchange = () => {
        if (input.checked) selected.add(card.id);
        else selected.delete(card.id);
        updateSelection();
      };
      article.append(input);
    }
    const summary = document.createElement('div');
    summary.className = 'card-summary';
    const title = document.createElement('h2');
    title.textContent = card.question;
    summary.append(paragraph(card.category || '未分类', 'meta'), title);
    if (!compact && (card.photo || card.photoUrl)) {
      const image = document.createElement('img');
      image.alt = '卡片附图';
      image.loading = 'lazy';
      image.src = card.photoUrl || URL.createObjectURL(card.photo);
      if (card.photo) gridURLs.push(image.src);
      summary.append(image);
    }
    summary.append(paragraph(card.answer || '待补答案'));
    if (!compact && card.note) summary.append(paragraph(card.note, 'note'));
    article.append(summary);
    const actions = document.createElement('footer');
    actions.append(button(compact ? '查看' : '查看／编辑', () => openEditor(card)));
    if (!compact && !managing) actions.append(button('删除', () => confirmDelete([card])));
    article.append(actions);
    grid.append(article);
  }
  updateSelection();
}

async function readCloudCards(request) {
  const result = [];
  let after = '';
  do {
    const page = await cloudRequest('?page=1&after=' + after);
    if (request !== refreshNumber) return [];
    result.push(...page.cards);
    after = page.next || '';
  } while (after);
  return result;
}

async function refresh(message = '') {
  const request = ++refreshNumber;
  const next = cloud ? await readCloudCards(request) : await access('readonly', store => store.getAll());
  if (request !== refreshNumber) return;
  const knownIds = new Set(next.map(card => card.id));
  for (const id of selected) if (!knownIds.has(id)) selected.delete(id);
  cards = next.sort((a,b) => b.updatedAt - a.updatedAt);
  render();
  el('box-status').textContent = [message, `共 ${cards.length} 张卡片`].filter(Boolean).join(' · ');
}

function showPhoto(blob, savedURL = null) {
  if (photoURL) URL.revokeObjectURL(photoURL);
  photo = blob;
  photoURL = blob ? URL.createObjectURL(blob) : null;
  if (photoURL || savedURL) el('editor-photo').src = photoURL || savedURL;
  else el('editor-photo').removeAttribute('src');
  el('photo-preview').hidden = !blob && !savedURL;
}

function openEditor(card, draft = null) {
  editing = card || null;
  importDraft = draft;
  form.reset();
  form.classList.toggle('import-draft', Boolean(draft));
  el('editor-heading').textContent = draft ? '导入卡片' : card ? '编辑卡片' : '随手记';
  el('editor-status').textContent = draft && card ? '这张卡片已在我的盒，可以补图后保存。' : '';
  el('import-photo-hint').hidden = !draft;
  el('answer-results').replaceChildren();
  fields.forEach(key => { el(key).value = (card || draft?.card)?.[key] || ''; });
  showPhoto(card?.photoUrl ? undefined : card?.photo || null,card?.photoUrl);
  dialog.showModal();
  el('question').focus();
}

function editorBusy(value) {
  busy = value;
  form.querySelectorAll('button,input,textarea').forEach(control => { control.disabled = value; });
}

async function attachPhoto(file) {
  if (!file || busy) return;
  editorBusy(true);
  try {
    if (file.size > maxPhotoBytes) throw new Error('图片超过 15 MB，请选一张更小的照片');
    if (!/^image\/(jpeg|png|webp|gif|heic|heif|avif|bmp)$/.test(file.type)) throw new Error('请选择常用格式的照片');
    const sourceURL = URL.createObjectURL(file);
    try {
      const image = new Image();
      image.src = sourceURL;
      await image.decode();
      showPhoto(await jpegBlob(image));
      el('editor-status').textContent = '照片已附上';
    } finally {
      URL.revokeObjectURL(sourceURL);
    }
  } catch (error) {
    el('editor-status').textContent = error.name === 'EncodingError' ? '当前浏览器读不了这张照片，请试试 JPEG 或 PNG' : error.message;
  } finally {
    editorBusy(false);
  }
}

function confirmDelete(targets) {
  if (busy || !targets.length || deleteDialog.open || dialog.open) return;
  deleteTargets = targets;
  deleteDialog.returnValue = 'cancel';
  const label = targets.length === 1 ? '「' + targets[0].question + '」' : targets.length + ' 张卡片';
  el('delete-description').textContent = '删除' + label + '？删除后可在当前页面撤销。';
  deleteDialog.showModal();
}

async function changeDeleted(targets, restore) {
  busy = true;
  refreshNumber++;
  updateSelection();
  el('undo-delete').disabled = true;
  const completed = [];
  const failed = [];
  let firstError = '';
  const verb = restore ? '恢复' : '删除';
  try {
    for (const card of targets) {
      try {
        let updated = card;
        if (cloud) updated = await writeCloud(card, restore ? 'restore' : 'delete');
        else await access('readwrite', store => restore ? store.put(card) : store.delete(card.id));
        completed.push(updated);
      } catch (error) {
        failed.push(card);
        firstError ||= error.message;
      }
    }
    const completedIds = new Set(completed.map(card => card.id));
    if (restore) {
      deleted = failed;
      cards = [...cards.filter(card => !completedIds.has(card.id)), ...completed];
    } else if (completed.length) {
      deleted = completed;
      cards = cards.filter(card => !completedIds.has(card.id));
      for (const id of completedIds) selected.delete(id);
    }
    el('undo-row').hidden = !deleted.length;
    el('undo-delete').textContent = '撤销删除（' + deleted.length + ' 张）';
    const message = '已' + verb + ' ' + completed.length + ' 张' +
      (failed.length ? '，' + failed.length + ' 张未' + verb + '。' + firstError : '');
    render();
    try { await refresh(message); }
    catch { el('box-status').textContent = message + '。暂时无法刷新列表。'; }
  } finally {
    busy = false;
    el('undo-delete').disabled = false;
    updateSelection();
  }
}

el('toggle-layout').onclick = () => { compact = !compact; render(); };
el('toggle-manage').onclick = () => {
  managing = !managing;
  if (managing) compact = true;
  else selected.clear();
  render();
};
el('select-visible').onclick = () => {
  const allVisible = visibleCards.every(card => selected.has(card.id));
  for (const {id} of visibleCards) {
    if (allVisible) selected.delete(id);
    else selected.add(id);
  }
  updateSelection();
};
el('delete-selected').onclick = () => confirmDelete(cards.filter(card => selected.has(card.id)));
deleteDialog.onclose = () => {
  const targets = deleteTargets;
  deleteTargets = [];
  if (!busy && deleteDialog.returnValue === 'delete') void changeDeleted(targets, false);
};

let press;
function cancelPress() {
  clearTimeout(press?.timer);
  press = undefined;
}

el('cards').addEventListener('pointerdown', event => {
  cancelPress();
  if (event.pointerType !== 'touch' || !event.isPrimary || event.target.closest('button,input')) return;
  const row = event.target.closest('article');
  if (!row) return;
  const card = visibleCards.find(item => item.id === row.dataset.cardId);
  press = {
    id: event.pointerId, x: event.clientX, y: event.clientY,
    timer: setTimeout(() => {
      if (row.isConnected && card) confirmDelete([card]);
    }, 550)
  };
});
window.addEventListener('pointermove', event => {
  if (press?.id === event.pointerId && Math.hypot(event.clientX - press.x, event.clientY - press.y) > 10) cancelPress();
}, {passive: true});
window.addEventListener('pointerup', cancelPress);
window.addEventListener('pointercancel', cancelPress);
el('cards').addEventListener('contextmenu', event => {
  if (press && event.target.closest('article')) event.preventDefault();
});

el('new-card').onclick = () => openEditor(null);
el('search').oninput = render;
el('category-filter').onchange = render;
el('close-editor').onclick = () => dialog.close();
dialog.oncancel = event => { if (busy) event.preventDefault(); };
dialog.onclose = () => {
  lookupRequest?.abort();
  lookupRequest = null;
  el('find-answer').disabled = false;
  showPhoto(null);
  importDraft = null;
};
for (const id of ['photo-file', 'photo-camera']) {
  el(id).onchange = event => {
    const file = event.target.files[0];
    event.target.value = '';
    void attachPhoto(file);
  };
}
dialog.addEventListener('paste', event => {
  const image = Array.from(event.clipboardData?.files || []).find(file => file.type.startsWith('image/'));
  if (image) {
    event.preventDefault();
    void attachPhoto(image);
  }
});
el('remove-photo').onclick = () => { showPhoto(null); el('editor-status').textContent = '照片已移除'; };

el('find-answer').onclick = async () => {
  const text = el('question').value.trim().toLowerCase();
  const query = text.replace(/[？?。！!]+$/g,'').replace(/(是什么意思|是什么|怎么理解)$/,'').trim();
  if (!query) {
    el('question').focus();
    return;
  }
  const results = el('answer-results');
  const controller = new AbortController();
  lookupRequest = controller;
  el('find-answer').disabled = true;
  results.replaceChildren(paragraph('正在查找相关卡片…'));
  try {
    const response = await fetch('/api/cards',{signal:controller.signal});
    if (!response.ok) throw new Error('知识库暂时无法访问');
    const library = await response.json();
    const matches = library.map(card => {
      const concept = card.concept?.trim().toLowerCase() || '';
      const title = card.title?.toLowerCase() || '';
      const score = concept === query ? 3 : title.includes(query) || concept.includes(query) ? 2 :
        concept.length >= 2 && query.includes(concept) ? 1 : 0;
      return {card,score};
    }).filter(x => x.score > 0).sort((a,b) => b.score-a.score).slice(0,3);
    if (lookupRequest !== controller) return;
    results.replaceChildren();
    if (!matches.length) results.append(paragraph('没有找到相关卡片。可以换个关键词，或继续保存你的问题。'));
    for (const {card} of matches) {
      const item = document.createElement('div');
      item.className = 'answer-result';
      const heading = document.createElement('strong');
      heading.textContent = card.title;
      item.append(heading, paragraph(card.body), paragraph(card.verification === 'verified'?'见识盒 · 已核验':'见识盒 · 未核验','meta'));
      if (card.body.length <= 760) {
        item.append(button('引用到我的理解', () => {
          const existing = el('note').value.trim();
          const next = [existing, card.body + '\n参考：见识盒「' + card.title + '」'].filter(Boolean).join('\n\n');
          if (next.length > 800) {
            el('editor-status').textContent = '引用会超过 800 字，请先精简你的笔记。';
            return;
          }
          el('note').value = next;
          el('editor-status').textContent = '已引用，可以用自己的话再整理。';
        }));
      }
      results.append(item);
    }
  } catch (error) {
    if (lookupRequest === controller) results.replaceChildren(paragraph('暂时无法查询知识库，仍可保存随手记。'));
  } finally {
    if (lookupRequest === controller) {
      lookupRequest = null;
      el('find-answer').disabled = busy;
    }
  }
};

el('copy-prompt').onclick = async () => {
  const question = el('question').value.trim();
  if (!question) {
    el('question').focus();
    el('editor-status').textContent = '先写一个问题或发现。';
    return;
  }
  const prompt = `请帮我理解这个问题：${question}\n先用一句自然中文直接回答，再用 2–4 句补一个例子或适用条件。一次只讲一个重点。如果我附了照片，请分清图片能看出来的内容和你的推测。把结果分成「一句话答案」和「理解或例子」，不确定的地方请直说。`;
  try {
    await navigator.clipboard.writeText(prompt);
    el('editor-status').textContent = '提问模板已复制，可以到 AI 对话中粘贴。';
  } catch {
    el('editor-status').textContent = '浏览器未允许复制，请手动复制你的问题。';
  }
};

form.onsubmit = async event => {
  event.preventDefault();
  if (busy) return;
  const values = Object.fromEntries(fields.map(key => [key, el(key).value.trim()]));
  if (!values.question) {
    el('editor-status').textContent = '请写下问题或发现。';
    el('question').focus();
    return;
  }
  const draft = importDraft;
  const card = {id:editing?.id || draft?.id || crypto.randomUUID(), revision:editing?.revision, ...values, photo, updatedAt:Date.now()};
  editorBusy(true);
  try {
    let duplicate = false;
    if (cloud) {
      const saved = await writeCloud(card,editing?'update':'create');
      duplicate = saved.state === 'exists';
    } else if (draft && !editing) {
      try { await access('readwrite', store => store.add(card)); }
      catch (error) {
        if (error.name !== 'ConstraintError') throw error;
        duplicate = true;
      }
    } else {
      await access('readwrite', store => store.put(card));
    }
    if (duplicate) {
      await refresh();
      const existing = cards.find(item => item.id === card.id);
      if (!existing) throw new Error('这张卡片已存在或已删除，当前无法重复导入。');
      editing = existing;
      if (!photo) showPhoto(existing.photoUrl ? undefined : existing.photo || null, existing.photoUrl);
      el('editor-status').textContent = '这张卡片刚刚已在另一处保存。确认当前内容后，再点一次保存即可更新。';
      return;
    }
    if (draft?.fromLink && location.hash === draft.text) {
      history.replaceState(null,'',location.pathname + location.search);
      pendingLink = '';
      el('pending-import').hidden = true;
    }
    if (draft && el('import-text').value === draft.text) el('import-text').value = '';
    el('search').value = '';
    el('category-filter').value = '';
    dialog.close();
    const message = cloud ? '已保存到云端' : '已保存到本机';
    try { await refresh(message); }
    catch { el('box-status').textContent = message + '。暂时无法刷新列表。'; }
  } catch (error) {
    el('editor-status').textContent = cloud ? error.message : '保存失败，请检查浏览器存储或试着移除照片。';
  } finally { editorBusy(false); }
};

el('undo-delete').onclick = () => { if (deleted.length && !busy) void changeDeleted(deleted, true); };

el('cloud-login').onsubmit = async event => {
  event.preventDefault();
  if (busy) return;
  const password = el('cloud-password');
  busy = true;
  try {
    await cloudRequest('/login',{},password.value.trim());
    if (new URLSearchParams(location.search).get('draw') === '1') {
      location.replace('/?deck=mine');
      return;
    }
    setCloud(true);
    await refresh('已打开云端盒');
    el('cloud-status').textContent = '';
  } catch (error) {
    el('cloud-status').textContent = error.message;
    return;
  }
  finally { password.value = ''; busy = false; }
  if (pendingLink) await receiveCard(pendingLink,true);
};

el('cloud-logout').onclick = async () => {
  if (busy) return;
  busy = true;
  try {
    await cloudRequest('/logout',{});
    try { localStorage.setItem('jianshi-box-logout', String(Date.now())); } catch {}
    setCloud(false);
    await refresh('已退出云端盒');
  } catch (error) { el('cloud-status').textContent = error.message; }
  finally { busy = false; }
};

el('cloud-refresh').onclick = async () => {
  if (busy) return;
  try { await refresh('已刷新'); }
  catch (error) { el('cloud-status').textContent = error.message; }
};

async function refreshOnReturn() {
  if (!db || !cloud || busy || dialog.open || deleteDialog.open || document.visibilityState !== 'visible') return;
  if (Date.now() - foregroundAt < 1500) return;
  foregroundAt = Date.now();
  try {
    await refresh();
  } catch (error) {
    el('cloud-status').textContent = error.status === 401
      ? '登录已失效，重新打开页面并输入个人盒口令继续。'
      : '暂时连不上云端，可以稍后刷新。';
    el('cloud-panel').open = true;
  }
}
document.addEventListener('visibilitychange',refreshOnReturn);
window.addEventListener('focus',refreshOnReturn);

el('sync-local').onclick = async () => {
  if (busy || !cloud) return;
  busy = true;
  el('sync-local').disabled = true;
  let copied = 0;
  let skipped = 0;
  try {
    const local = await access('readonly', store => store.getAll());
    for (const card of local) {
      const result = await writeCloud(card,'create');
      if (result.state === 'exists') skipped++;
      else copied++;
    }
    await refresh();
    el('cloud-status').textContent = `已同步 ${copied} 张，跳过已存在的 ${skipped} 张。`;
  } catch(error) {
    el('cloud-status').textContent = `已同步 ${copied} 张。` + error.message + '。可以重试。';
  } finally { busy = false; el('sync-local').disabled = false; }
};

openDatabase().then(async database => {
  db = database;
  try { await cloudRequest('?page=1'); setCloud(true); }
  catch (error) {
    setCloud(false);
    if (![401,404].includes(error.status)) el('cloud-status').textContent = error.message;
  }
  await refresh();
  if (!cloud && new URLSearchParams(location.search).get('draw') === '1') {
    el('cloud-panel').open = true;
    el('cloud-password').focus();
  }
  el('new-card').disabled = false;
  el('import-card').disabled = false;
  if (location.hash.startsWith('#card=')) await receiveCard(location.hash,true);
}).catch(() => { el('box-status').textContent = '无法打开本机卡片库，请检查浏览器是否允许存储。'; });
