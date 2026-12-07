const byId = id => document.getElementById(id);
const libraryPanel = byId('library');
const reader = byId('reader');
const page = byId('page');
const settings = byId('settings');
const dialog = byId('import-dialog');
const form = byId('import-form');
const themes = ['paper', 'sepia', 'night'];
const palettes = [['#443064','#9c6eab','✦'],['#294a41','#63896b','❧'],['#7c3c35','#c97852','☀'],['#293e63','#5a84af','✧']];
const samples = [
  {id:'alice', title:'Alice’s Adventures in Wonderland', author:'Lewis Carroll', text:[
    'Alice was beginning to get very tired of sitting by her sister on the bank, and of having nothing to do: once or twice she had peeped into the book her sister was reading, but it had no pictures or conversations in it, “and what is the use of a book,” thought Alice “without pictures or conversations?”',
    'So she was considering in her own mind (as well as she could, for the hot day made her feel very sleepy and stupid), whether the pleasure of making a daisy-chain would be worth the trouble of getting up and picking the daisies, when suddenly a White Rabbit with pink eyes ran close by her.',
    'There was nothing so very remarkable in that; nor did Alice think it so very much out of the way to hear the Rabbit say to itself, “Oh dear! Oh dear! I shall be late!”',
    'But when the Rabbit actually took a watch out of its waistcoat-pocket, and looked at it, and then hurried on, Alice started to her feet, for it flashed across her mind that she had never before seen a rabbit with either a waistcoat-pocket, or a watch to take out of it.'
  ]},
  {id:'garden', title:'The Secret Garden', author:'Frances Hodgson Burnett', text:[
    'When Mary Lennox was sent to Misselthwaite Manor to live with her uncle everybody said she was the most disagreeable-looking child ever seen. It was true, too. She had a little thin face and a little thin body, thin light hair and a sour expression.',
    'Her hair was yellow, and her face was yellow because she had been born in India and had always been ill in one way or another. Her father had held a position under the English Government and had always been busy and ill himself.'
  ]},
  {id:'pride', title:'Pride and Prejudice', author:'Jane Austen', text:[
    'It is a truth universally acknowledged, that a single man in possession of a good fortune, must be in want of a wife.',
    'However little known the feelings or views of such a man may be on his first entering a neighbourhood, this truth is so well fixed in the minds of the surrounding families, that he is considered as the rightful property of some one or other of their daughters.',
    '“My dear Mr. Bennet,” said his lady to him one day, “have you heard that Netherfield Park is let at last?”'
  ]}
].map((book, color) => ({...book,color,kind:'sample'}));

const saved = JSON.parse(localStorage.getItem('folio-state') || '{}');
const state = {progress:{}, bookmarks:{}, lastBookmark:{}, recent:null, theme:'paper', size:24, ...saved};
const database = new Promise((resolve, reject) => {
  const request = indexedDB.open('folio-library', 1);
  request.onupgradeneeded = () => request.result.createObjectStore('books', {keyPath:'id'});
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
});
function persist() {
  try { localStorage.setItem('folio-state', JSON.stringify(state)); }
  catch { notify('Reading settings could not be saved on this device.'); }
}
async function accessBooks(mode, operation) {
  const connection = await database;
  return new Promise((resolve, reject) => {
    const transaction = connection.transaction('books', mode);
    const request = operation(transaction.objectStore('books'));
    transaction.oncomplete = () => resolve(request.result);
    transaction.onabort = () => reject(transaction.error || request.error);
  });
}
let books = [...samples];
let tab = 'all';
let current = null;
let pdf = null;
let pdfTask = null;
let pdfLibrary;
let renderVersion = 0;
let activeRender;
let mode = 'file';
let chosenFile;
let toastTimer;

function element(tag, className, value) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (value !== undefined) node.textContent = value;
  return node;
}
function button(className, label, action) {
  const node = element('button', className, label);
  node.type = 'button';
  node.addEventListener('click', action);
  return node;
}
function notify(message) {
  clearTimeout(toastTimer);
  byId('toast').textContent = message;
  toastTimer = setTimeout(() => { byId('toast').textContent = ''; }, 3200);
}
function cover(book) {
  const [color,glow,ornament] = palettes[book.color % palettes.length];
  const node = element('div', 'cover');
  node.setAttribute('aria-hidden', 'true');
  node.style.setProperty('--cover', color);
  node.style.setProperty('--glow', glow);
  node.append(element('span','ornament',ornament),element('span','cover-title',book.title),element('span','cover-author',book.author || (book.kind === 'pdf' ? 'PDF edition' : 'Web edition')));
  return node;
}
function meta(book) {
  return book.kind === 'sample' ? book.author + ' · Sample' : book.kind === 'pdf' ? 'PDF' : 'Web book';
}
function dashboard() {
  const hero = byId('hero');
  const featured = books.find(book => book.id === state.recent) || books[0];
  const started = Boolean(state.progress[featured.id]);
  const content = element('div','hero-content');
  content.append(element('span','eyebrow',started ? 'CONTINUE READING' : 'START READING'),element('h2','',featured.title),element('p','',meta(featured)),button('hero-button',started ? 'Continue reading' : 'Open book',() => openBook(featured)));
  if (started) {
    const data = state.progress[featured.id];
    const resumePage = resumeAt(featured);
    const progress = element('div','progress');
    const meter = element('progress');
    meter.max = data.total;
    meter.value = resumePage;
    meter.setAttribute('aria-label','Reading progress');
    progress.append(meter,element('span','', 'Page ' + resumePage + ' of ' + data.total));
    content.append(progress);
  }
  const art = element('div','hero-art');
  art.append(cover(featured));
  hero.replaceChildren(content, art);
  hero.hidden = tab !== 'all';
  byId('shelf-title').textContent = tab === 'all' ? 'On your shelf' : 'Saved pages';
  const query = byId('search').value.trim().toLowerCase();
  const filtered = books.filter(book => (book.title + ' ' + (book.author || '')).toLowerCase().includes(query));
  const shelf = byId('books');
  shelf.replaceChildren();
  const total = tab === 'all' ? filtered.length : filtered.reduce((count, book) => count + (state.bookmarks[book.id]?.length || 0), 0);
  byId('book-count').textContent = total + (tab === 'all' ? (total === 1 ? ' book' : ' books') : (total === 1 ? ' bookmark' : ' bookmarks'));
  if (tab === 'marks') {
    for (const book of filtered) {
      for (const number of state.bookmarks[book.id] || []) {
        shelf.append(button('mark-row',book.title + ' · Page ' + number, () => openBook(book, number)));
      }
    }
    if (!total) shelf.append(element('p','empty',query ? 'No matching bookmarks.' : 'Bookmark a page while reading to find it here.'));
    return;
  }
  for (const book of filtered) {
    const tile = button('book','',() => openBook(book));
    tile.append(cover(book),element('strong','',book.title),element('small','',meta(book)));
    shelf.append(tile);
  }
  if (!total && query) shelf.append(element('p','empty','No matching books.'));
  if (!query) {
    const tile = button('tile-add','',showImport);
    const plus = element('span','','＋');
    plus.setAttribute('aria-hidden','true');
    tile.append(plus,document.createTextNode('Add a book'));
    shelf.append(tile);
  }
}

function showImport() {
  form.reset();
  chosenFile = null;
  byId('filename').textContent = 'Choose or drop a PDF';
  byId('import-error').textContent = '';
  switchImport('file');
  dialog.showModal();
}
function switchImport(value) {
  mode = value;
  byId('drop').hidden = mode !== 'file';
  byId('url-fields').hidden = mode !== 'url';
  byId('url').disabled = mode !== 'url';
  document.querySelectorAll('[data-mode]').forEach(node => node.setAttribute('aria-pressed',String(node.dataset.mode === mode)));
  byId('import-error').textContent = '';
}
function chooseFile(file) {
  chosenFile = file;
  byId('filename').textContent = file?.name || 'Choose or drop a PDF';
  byId('import-error').textContent = '';
}
function paginate(paragraphs) {
  const chunks = [];
  let wordsOnPage = 0;
  for (const paragraph of paragraphs) {
    const words = paragraph.trim().split(/\s+/);
    for (let offset = 0; offset < words.length;) {
      if (wordsOnPage === 0) chunks.push([]);
      const end = Math.min(offset + 230 - wordsOnPage, words.length);
      chunks.at(-1).push(words.slice(offset,end).join(' '));
      wordsOnPage = (wordsOnPage + end - offset) % 230;
      offset = end;
    }
  }
  return chunks;
}
async function pdfEngine() {
  if (!pdfLibrary) {
    pdfLibrary = import('./vendor/pdf.mjs').then(module => {
      module.GlobalWorkerOptions.workerSrc = new URL('./vendor/pdf.worker.mjs', import.meta.url).href;
      return module;
    }).catch(error => {
      pdfLibrary = null;
      throw error;
    });
  }
  return pdfLibrary;
}
async function loadPdf(blob) {
  const engine = await pdfEngine();
  const asset = name => new URL('./vendor/' + name + '/', import.meta.url).href;
  return engine.getDocument({
    data: await blob.arrayBuffer(),
    cMapUrl: asset('cmaps'),
    cMapPacked: true,
    iccUrl: asset('iccs'),
    standardFontDataUrl: asset('standard_fonts'),
    wasmUrl: asset('wasm'),
    isEvalSupported: false
  });
}
async function readWebBook(value) {
  const url = new URL(value);
  if (!['https:','http:'].includes(url.protocol) || url.username || url.password) throw Error('Enter a public HTTP or HTTPS book link.');
  let response;
  try { response = await fetch(url, {signal:AbortSignal.timeout(45000),credentials:'omit'}); }
  catch { throw Error('This site could not be accessed from your browser. For a PDF, download it first and use Upload PDF.'); }
  if (!response.ok) throw Error('The book link returned HTTP ' + response.status + '.');
  const blob = await response.blob();
  const title = decodeURIComponent(url.pathname.split('/').filter(Boolean).at(-1) || url.hostname);
  if (blob.type.includes('pdf') || (await blob.slice(0,5).text()) === '%PDF-') {
    return {title:title.replace(/\.pdf$/i,''),kind:'pdf',blob};
  }
  let paragraphs;
  let heading = '';
  if (blob.type.includes('text/plain')) {
    paragraphs = (await blob.text()).split(/\n\s*\n/).map(p => p.trim()).filter(Boolean);
  } else if (blob.type.includes('html')) {
    const documentTree = new DOMParser().parseFromString(await blob.text(),'text/html');
    documentTree.querySelectorAll('script,style,nav,footer,aside,form,noscript,[hidden]').forEach(node => node.remove());
    const article = documentTree.querySelector('article,main,[role=main]') || documentTree.body;
    heading = article.querySelector('h1')?.textContent.trim() || documentTree.title.trim();
    paragraphs = [...article.querySelectorAll('h1,h2,h3,p,pre,blockquote')]
      .filter(node => !node.querySelector('p,pre'))
      .map(node => node.textContent.trim()).filter(Boolean);
    if (!paragraphs.length && article.textContent.trim()) paragraphs = [article.textContent.trim()];
  } else {
    throw Error('Use a direct link to a PDF, HTML, or plain-text book.');
  }
  if (!paragraphs.length || paragraphs.join(' ').length < 80) throw Error('No readable book text was found at this link.');
  return {title:heading || title,kind:'web',pages:paginate(paragraphs)};
}
async function importBook(event) {
  event.preventDefault();
  const submit = byId('import-submit');
  submit.disabled = true;
  const fields = [...form.querySelectorAll('input,[data-mode],#cancel')].filter(node => !node.disabled);
  fields.forEach(node => { node.disabled = true; });
  submit.textContent = 'Importing…';
  byId('import-error').textContent = '';
  try {
    let data;
    if (mode === 'file') {
      if (!chosenFile) throw Error('Choose a PDF to import.');
      if ((await chosenFile.slice(0,1024).text()).indexOf('%PDF-') === -1) throw Error('This file does not appear to be a PDF.');
      data = {title:chosenFile.name.replace(/\.pdf$/i,''),kind:'pdf',blob:chosenFile};
    } else {
      if (!byId('url').value.trim()) throw Error('Paste a book link to import.');
      data = await readWebBook(byId('url').value.trim());
    }
    if (data.kind === 'pdf') {
      try {
        const task = await loadPdf(data.blob);
        try {
          data.total = (await task.promise).numPages;
        } finally {
          await task.destroy();
        }
      } catch (error) {
        if (error.name === 'PasswordException') throw Error('This PDF requires a password. Import an unlocked copy.');
        throw Error('This PDF could not be opened. Check that the file is complete and try again.');
      }
    }
    const book = {...data, id:crypto.randomUUID(), title:byId('book-title').value.trim() || data.title, color:books.length % palettes.length, addedAt:Date.now()};
    await accessBooks('readwrite',store => store.put(book));
    books.push(book);
    tab = 'all';
    updateNav();
    byId('search').value = '';
    dashboard();
    dialog.close();
    notify('Added to your library');
  } catch (error) {
    byId('import-error').textContent = error.name === 'QuotaExceededError' ? 'There is not enough device storage for this book.' : error.message;
  } finally {
    fields.forEach(node => { node.disabled = false; });
    submit.disabled = false;
    submit.textContent = 'Add to library';
  }
}

function totalPages(book) {
  return book.kind === 'sample' ? book.text.length : book.kind === 'web' ? book.pages.length : book.total;
}
function resumeAt(book) {
  return state.lastBookmark[book.id] || state.bookmarks[book.id]?.at(-1) || state.progress[book.id]?.page || 1;
}
async function openBook(book, number = resumeAt(book)) {
  const version = ++renderVersion;
  current = {book,number:Math.min(totalPages(book),Math.max(1,number))};
  byId('reader-title').textContent = book.title;
  libraryPanel.hidden = true;
  reader.hidden = false;
  byId('back').focus();
  page.replaceChildren(element('p','','Opening book…'));
  updateAppearance();
  updateControls();
  try {
    if (book.kind === 'pdf') {
      const task = await loadPdf(book.blob);
      if (version !== renderVersion) {
        await task.destroy();
        return;
      }
      pdfTask = task;
      const opened = await task.promise;
      if (version !== renderVersion) return;
      pdf = opened;
    }
    await renderPage();
  } catch {
    if (current?.book === book) page.replaceChildren(element('p','','This book could not be opened.'));
  }
}
function updateControls() {
  const {book,number} = current;
  const total = totalPages(book);
  byId('page-number').textContent = 'Page ' + number + ' of ' + total;
  const input = byId('page-input');
  input.value = number;
  input.max = total;
  byId('page-total').textContent = 'of ' + total;
  for (const control of byId('page-jump').querySelectorAll('input,button')) {
    control.disabled = book.kind === 'pdf' && !pdf;
  }
  byId('previous').disabled = number <= 1 || (book.kind === 'pdf' && !pdf);
  byId('next').disabled = number >= total || (book.kind === 'pdf' && !pdf);
  const marked = state.bookmarks[book.id]?.includes(number) || false;
  byId('mark').setAttribute('aria-pressed',String(marked));
  byId('mark').setAttribute('aria-label',marked ? 'Remove bookmark' : 'Bookmark this page');
  byId('mark').querySelector('span').classList.toggle('filled',marked);
  byId('page-ribbon').hidden = !marked;
}
async function renderPage({resetScroll = true} = {}) {
  if (!current) return;
  const {book,number} = current;
  if (book.kind === 'pdf' && !pdf) return;
  closeDictionary();
  const version = ++renderVersion;
  activeRender?.cancel();
  activeRender = null;
  updateControls();
  const scroll = byId('reading-scroll');
  page.classList.toggle('pdf',book.kind === 'pdf');
  try {
    if (book.kind === 'pdf') {
      const source = await pdf.getPage(number);
      if (version !== renderVersion) return;
      const original = source.getViewport({scale:1});
      const fit = Math.min(850, Math.max(180,scroll.clientWidth - 30)) / original.width;
      const viewport = source.getViewport({scale:fit * state.size / 24});
      const ratio = Math.min(devicePixelRatio || 1, 2, 3500 / Math.max(viewport.width, viewport.height));
      const canvas = element('canvas');
      canvas.setAttribute('aria-label','PDF page ' + number);
      canvas.width = Math.ceil(viewport.width * ratio);
      canvas.height = Math.ceil(viewport.height * ratio);
      canvas.style.width = viewport.width + 'px';
      canvas.style.height = viewport.height + 'px';
      activeRender = source.render({canvas,viewport,transform:[ratio,0,0,ratio,0,0]});
      await activeRender.promise;
      if (version !== renderVersion) return;
      activeRender = null;
      const sheet = element('div','pdf-sheet');
      sheet.style.setProperty('--total-scale-factor',viewport.scale * viewport.userUnit);
      const text = element('div','textLayer');
      sheet.append(canvas,text);
      page.replaceChildren(sheet);
      const {TextLayer} = await pdfEngine();
      if (version !== renderVersion) return;
      const layer = new TextLayer({textContentSource:source.streamTextContent(),container:text,viewport});
      layer.render().catch(() => {});
    } else {
      const paragraphs = book.kind === 'sample' ? [book.text[number - 1]] : book.pages[number - 1];
      page.replaceChildren(...paragraphs.map(value => element('p','',value)));
    }
    if (resetScroll) scroll.scrollTo(0,0);
    state.recent = book.id;
    state.progress[book.id] = {page:number,total:totalPages(book)};
    persist();
  } catch (error) {
    if (version !== renderVersion || error.name === 'RenderingCancelledException') return;
    activeRender = null;
    page.replaceChildren(element('p','','This page could not be displayed. Try turning to another page.'));
  }
}
function turn(direction) {
  if (!current || (current.book.kind === 'pdf' && !pdf)) return;
  const number = current.number + direction;
  if (number < 1 || number > totalPages(current.book)) return;
  current.number = number;
  renderPage();
}
function updateAppearance() {
  reader.dataset.theme = state.theme;
  page.style.setProperty('--text-size',state.size + 'px');
  document.querySelectorAll('[data-theme]').forEach(node => {
    if (node.tagName === 'BUTTON') node.setAttribute('aria-pressed',String(node.dataset.theme === state.theme));
  });
  byId('smaller').disabled = state.size <= 16;
  byId('larger').disabled = state.size >= 42;
}
function resizeText(delta) {
  state.size = Math.min(42,Math.max(16,state.size + delta));
  updateAppearance();
  persist();
  if (pdf) renderPage({resetScroll:false});
}
function toggleSettings(open) {
  settings.hidden = !open;
  byId('appearance').setAttribute('aria-expanded',String(open));
}
function updateNav() {
  document.querySelectorAll('[data-tab]').forEach(node => {
    node.classList.toggle('active', node.dataset.tab === tab);
    if (node.dataset.tab === tab) node.setAttribute('aria-current','page');
    else node.removeAttribute('aria-current');
  });
}
document.querySelector('.add').addEventListener('click',showImport);
byId('cancel').addEventListener('click',() => dialog.close());
dialog.addEventListener('cancel',event => {
  if (byId('import-submit').disabled) event.preventDefault();
});
document.querySelectorAll('[data-mode]').forEach(node => node.addEventListener('click',() => switchImport(node.dataset.mode)));
byId('file').addEventListener('change',event => chooseFile(event.target.files[0]));
byId('drop').addEventListener('dragover',event => {
  event.preventDefault();
  byId('drop').classList.add('drag');
});
byId('drop').addEventListener('dragleave',() => byId('drop').classList.remove('drag'));
byId('drop').addEventListener('drop',event => {
  event.preventDefault();
  byId('drop').classList.remove('drag');
  if (!byId('import-submit').disabled) chooseFile(event.dataTransfer.files[0]);
});
form.addEventListener('submit',importBook);
document.querySelectorAll('[data-tab]').forEach(node => node.addEventListener('click',() => {
  tab = node.dataset.tab;
  byId('search').value = '';
  updateNav();
  dashboard();
}));
byId('search').addEventListener('input',dashboard);
byId('back').addEventListener('click',() => {
  ++renderVersion;
  activeRender?.cancel();
  activeRender = null;
  pdfTask?.destroy().catch(() => {});
  pdfTask = null;
  pdf = null;
  current = null;
  closeDictionary();
  toggleSettings(false);
  reader.hidden = true;
  libraryPanel.hidden = false;
  dashboard();
  document.querySelector('.nav.active').focus();
});
byId('mark').addEventListener('click',() => {
  const {book,number} = current;
  const marks = state.bookmarks[book.id] || [];
  const marked = marks.includes(number);
  const remaining = marked ? marks.filter(value => value !== number) : [...marks,number];
  state.bookmarks[book.id] = remaining;
  if (!marked) state.lastBookmark[book.id] = number;
  if (marked && state.lastBookmark[book.id] === number) delete state.lastBookmark[book.id];
  persist();
  updateControls();
  notify(marked ? 'Bookmark removed' : 'Page bookmarked');
});
byId('appearance').addEventListener('click',() => toggleSettings(settings.hidden));
byId('previous').addEventListener('click',() => turn(-1));
byId('next').addEventListener('click',() => turn(1));
byId('page-jump').addEventListener('submit',event => {
  event.preventDefault();
  if (!current) return;
  const number = byId('page-input').valueAsNumber;
  if (!Number.isInteger(number) || number < 1 || number > totalPages(current.book)) return;
  current.number = number;
  renderPage();
});
byId('smaller').addEventListener('click',() => resizeText(-2));
byId('larger').addEventListener('click',() => resizeText(2));
document.querySelectorAll('button[data-theme]').forEach(node => node.addEventListener('click',() => {
  const theme = node.dataset.theme;
  if (themes.includes(theme)) state.theme = theme;
  updateAppearance();
  persist();
}));
document.addEventListener('keydown',event => {
  if (!current || event.target instanceof HTMLInputElement || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
  if (event.key === 'Escape' && !settings.hidden) {
    toggleSettings(false);
    byId('appearance').focus();
  }
  if (!settings.hidden || (pdf && state.size > 24 && event.target === byId('reading-scroll'))) return;
  if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
    event.preventDefault();
    turn(event.key === 'ArrowRight' ? 1 : -1);
  }
});
let resizeTimer;
window.addEventListener('resize',() => {
  if (!pdf) return;
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => renderPage({resetScroll:false}),100);
});
const dictionary = byId('dictionary');
const definitions = new Map();
let selectedRange;
let lookupTimer;
let lookupRequest;
let displayedWord;

function closeDictionary() {
  clearTimeout(lookupTimer);
  lookupRequest?.abort();
  lookupRequest = null;
  selectedRange = null;
  displayedWord = null;
  dictionary.hidden = true;
}
function placeDictionary() {
  if (dictionary.hidden || !selectedRange) return;
  const anchor = selectedRange.getBoundingClientRect();
  const frame = byId('reading-scroll').getBoundingClientRect();
  if (!anchor.width || anchor.bottom < frame.top || anchor.top > frame.bottom) {
    closeDictionary();
    return;
  }
  const left = Math.max(10,Math.min(anchor.left,innerWidth - dictionary.offsetWidth - 10));
  const below = anchor.bottom + 10;
  const top = below + dictionary.offsetHeight < innerHeight - 12
    ? below
    : Math.max(10,anchor.top - dictionary.offsetHeight - 10);
  dictionary.style.left = left + 'px';
  dictionary.style.top = top + 'px';
}
function displayDefinitions(entries) {
  const output = byId('dictionary-definition');
  output.replaceChildren();
  if (!entries.length) {
    output.textContent = 'No dictionary entry found.';
  }
  for (const entry of entries) {
    const row = element('span','definition-row');
    row.append(element('em','',entry.part),document.createTextNode(entry.definition));
    output.append(row);
  }
  placeDictionary();
}
async function lookupSelection() {
  if (!current) return;
  const selection = getSelection();
  if (!selection || selection.isCollapsed || !selection.rangeCount) return;
  const range = selection.getRangeAt(0);
  if (!page.contains(range.startContainer) || !page.contains(range.endContainer)) return;
  const match = selection.toString().trim().match(/^[\p{P}]*([\p{L}\p{M}]+(?:[-'’][\p{L}\p{M}]+)*)[\p{P}]*$/u);
  if (!match || match[1].length > 45) {
    closeDictionary();
    return;
  }
  const label = match[1];
  const word = label.toLowerCase().replaceAll('’',"'");
  selectedRange = range.cloneRange();
  if (displayedWord === word && !dictionary.hidden) {
    placeDictionary();
    return;
  }
  displayedWord = word;
  lookupRequest?.abort();
  const request = new AbortController();
  lookupRequest = request;
  byId('dictionary-word').textContent = label;
  byId('dictionary-search').href = 'https://www.google.com/search?q=' + encodeURIComponent('define ' + label);
  byId('dictionary-definition').textContent = 'Looking up definition…';
  dictionary.hidden = false;
  placeDictionary();
  try {
    if (!definitions.has(word)) {
      const result = await fetch('https://api.dictionaryapi.dev/api/v2/entries/en/' + encodeURIComponent(word),{
        signal:AbortSignal.any([request.signal,AbortSignal.timeout(7000)]),
        credentials:'omit',
        referrerPolicy:'no-referrer'
      });
      if (!result.ok && result.status !== 404) throw Error('Dictionary unavailable');
      const entries = result.ok ? await result.json() : [];
      const meanings = entries.flatMap(entry => entry.meanings || []).slice(0,3).flatMap(meaning => {
        const definition = meaning.definitions?.[0]?.definition;
        return definition ? [{part:meaning.partOfSpeech,definition}] : [];
      });
      if (definitions.size >= 100) definitions.delete(definitions.keys().next().value);
      definitions.set(word,meanings);
    }
    if (lookupRequest === request) displayDefinitions(definitions.get(word));
  } catch {
    if (lookupRequest !== request) return;
    byId('dictionary-definition').textContent = 'The dictionary is unavailable. Try the web search below.';
    placeDictionary();
  }
}
document.addEventListener('selectionchange',() => {
  clearTimeout(lookupTimer);
  lookupTimer = setTimeout(lookupSelection,300);
});
document.addEventListener('pointerdown',event => {
  if (!dictionary.contains(event.target)) closeDictionary();
});
byId('dictionary-close').addEventListener('click',closeDictionary);
byId('reading-scroll').addEventListener('scroll',placeDictionary,{passive:true});
window.addEventListener('resize',placeDictionary);
document.addEventListener('keydown',event => {
  if (event.key === 'Escape' && !dictionary.hidden) closeDictionary();
});
updateNav();
dashboard();
try {
  const imported = await accessBooks('readonly',store => store.getAll());
  books.push(...imported.sort((a,b) => a.addedAt-b.addedAt));
  dashboard();
} catch {
  notify('This browser could not open local book storage.');
}





