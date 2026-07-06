/* ============================================================
   Раздумье — a notebook app that IS its markdown file.
   Vanilla JS, no build step. Data model <-> markdown is lossless
   for anything created inside the app.
   ============================================================ */

const STORAGE_KEY = 'marginalia.notebooks.v1';
const MONTHS = ['January','February','March','April','May','June','July','August','September','October','November','December'];

/* ---------------- state ---------------- */
let state = {
  notebooks: [],           // [{id,title,chapters:[{id,title,entries:[{id,title,date,body}]}], updatedAt}]
  view: 'home',            // home | notebook | chapter | entry
  currentNotebookId: null,
  currentChapterId: null,
  currentEntryId: null,     // null while creating a new entry
  chaptersEditMode: false,
  pendingDelete: null,      // {type,label,onConfirm}
};

let saveTimer = null;
let deferredInstallPrompt = null;
let installDismissed = localStorage.getItem('marginalia.installDismissed') === 'true';

function isStandalone() {
  return window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;
}
function isIOS() {
  return /iphone|ipad|ipod/i.test(navigator.userAgent) && !window.MSStream;
}

window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  deferredInstallPrompt = e;
  if (state.view === 'home') render();
});
window.addEventListener('appinstalled', () => {
  deferredInstallPrompt = null;
  installDismissed = true;
  localStorage.setItem('marginalia.installDismissed', 'true');
  if (state.view === 'home') render();
});

/* ---------------- persistence ---------------- */
function loadNotebooks() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch (e) {
    console.warn('Could not read localStorage', e);
    return [];
  }
}

function persist() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state.notebooks));
    flashSaved();
  } catch (e) {
    console.warn('Could not write localStorage', e);
  }
}

function scheduleSave() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(persist, 300);
}

function flashSaved() {
  const pill = document.querySelector('.saved-pill');
  if (!pill) return;
  pill.classList.add('saved');
  clearTimeout(pill._t);
  pill._t = setTimeout(() => pill.classList.remove('saved'), 900);
}

/* ---------------- helpers ---------------- */
function uid() {
  return Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
}

function todayISO() {
  const d = new Date();
  return d.toISOString().slice(0, 10);
}

function formatDateDisplay(iso) {
  if (!iso) return '';
  const [y, m, d] = iso.split('-').map(Number);
  if (!y || !m || !d) return iso;
  return `${MONTHS[m - 1]} ${String(d).padStart(2, '0')}, ${y}`;
}

function parseDisplayDateToISO(str) {
  if (!str) return todayISO();
  const m = str.trim().match(/^([A-Za-z]+)\s+(\d{1,2}),\s*(\d{4})$/);
  if (m) {
    const mi = MONTHS.findIndex(mo => mo.toLowerCase() === m[1].toLowerCase());
    if (mi >= 0) {
      return `${m[3]}-${String(mi + 1).padStart(2, '0')}-${String(+m[2]).padStart(2, '0')}`;
    }
  }
  const t = Date.parse(str);
  if (!isNaN(t)) return new Date(t).toISOString().slice(0, 10);
  return todayISO();
}

function escapeHtml(s) {
  return (s || '').replace(/[&<>"']/g, c => ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' }[c]));
}

function getNotebook(id) { return state.notebooks.find(n => n.id === id); }
function getChapter(nb, id) { return nb.chapters.find(c => c.id === id); }
function getEntry(ch, id) { return ch.entries.find(e => e.id === id); }

function touch(nb) { nb.updatedAt = Date.now(); }

/* ---------------- markdown: parse ---------------- */
function parseMarkdown(text) {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  let title = 'Untitled Notebook';
  const chapters = [];
  let curChapter = null;
  let i = 0;

  // find the notebook H1 (first "# " line that isn't "## ")
  while (i < lines.length) {
    if (/^#\s+\S/.test(lines[i])) {
      title = lines[i].replace(/^#\s+/, '').trim();
      i++;
      break;
    }
    i++;
  }

  for (; i < lines.length; i++) {
    const line = lines[i];

    if (/^##\s+\S/.test(line) && !/^###/.test(line)) {
      curChapter = { id: uid(), title: line.replace(/^##\s+/, '').trim(), entries: [] };
      chapters.push(curChapter);
      continue;
    }

    if (/^###\s+\S/.test(line) && !/^####/.test(line)) {
      const entryTitle = line.replace(/^###\s+/, '').trim();
      let j = i + 1;
      let dateISO = todayISO();

      // date line: ###### ***MMMM DD, YYYY***
      if (j < lines.length) {
        const dm = lines[j].trim().match(/^######\s+\*\*\*(.+?)\*\*\*/);
        if (dm) { dateISO = parseDisplayDateToISO(dm[1]); j++; }
      }
      // skip forward to the opening ##### marker
      while (j < lines.length && lines[j].trim() !== '#####') j++;
      j++; // move past it
      const bodyLines = [];
      while (j < lines.length && lines[j].trim() !== '#####') {
        bodyLines.push(lines[j]);
        j++;
      }
      const body = bodyLines.join('\n').replace(/^\n+|\n+$/g, '');

      if (!curChapter) {
        curChapter = { id: uid(), title: 'Untitled Chapter', entries: [] };
        chapters.push(curChapter);
      }
      curChapter.entries.push({ id: uid(), title: entryTitle, date: dateISO, body });
      i = j; // for-loop will i++ next iteration, landing just past closing marker
      continue;
    }
  }

  return { id: uid(), title, chapters, updatedAt: Date.now() };
}

/* ---------------- markdown: serialize ---------------- */
function serializeMarkdown(nb) {
  let out = `# ${nb.title}\n\n<br>\n\n`;
  nb.chapters.forEach((ch, ci) => {
    out += `## ${ch.title}\n\n`;
    ch.entries.forEach(e => {
      out += `### ${e.title}\n`;
      out += `###### ***${formatDateDisplay(e.date)}***\n`;
      out += `##### \n`;
      out += `${e.body}\n`;
      out += `##### \n\n`;
    });
    if (ci < nb.chapters.length - 1) out += `<br>\n\n`;
  });
  return out.trim() + '\n';
}

function downloadText(filename, text) {
  const blob = new Blob([text], { type: 'text/markdown;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename;
  document.body.appendChild(a); a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 500);
}

function slugFilename(title) {
  return (title || 'notebook').trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'notebook';
}

/* ---------------- generic drag-reorder (pointer-based: mouse + touch) ---------------- */
function wireDragReorder(container, onReorder) {
  const rows = () => Array.from(container.querySelectorAll('[data-drag-row]'));

  rows().forEach(row => {
    const handle = row.querySelector('.handle');
    if (!handle) return;

    // a plain tap on the handle shouldn't bubble up and trigger the row's
    // own click-to-open handler
    handle.addEventListener('click', e => e.stopPropagation());

    handle.addEventListener('pointerdown', e => {
      e.preventDefault();
      e.stopPropagation();
      const list = rows();
      const startIndex = list.indexOf(row);
      let targetIndex = startIndex;

      try { handle.setPointerCapture(e.pointerId); } catch (err) {}
      row.classList.add('dragging');

      const onMove = (ev) => {
        const y = ev.clientY;
        let target = null;
        for (const r of list) {
          if (r === row) continue;
          const rect = r.getBoundingClientRect();
          if (y >= rect.top && y <= rect.bottom) { target = r; break; }
        }
        list.forEach(r => r.classList.remove('drag-over'));
        if (target) {
          target.classList.add('drag-over');
          targetIndex = list.indexOf(target);
        } else {
          targetIndex = startIndex;
        }
      };

      const onUp = (ev) => {
        try { handle.releasePointerCapture(ev.pointerId); } catch (err) {}
        document.removeEventListener('pointermove', onMove);
        document.removeEventListener('pointerup', onUp);
        document.removeEventListener('pointercancel', onUp);
        row.classList.remove('dragging');
        list.forEach(r => r.classList.remove('drag-over'));
        if (targetIndex !== startIndex) onReorder(startIndex, targetIndex);
      };

      document.addEventListener('pointermove', onMove);
      document.addEventListener('pointerup', onUp);
      document.addEventListener('pointercancel', onUp);
    });
  });
}

/* ---------------- rendering ---------------- */
const app = document.getElementById('app');

function render() {
  if (state.view === 'home') return renderHome();
  if (state.view === 'notebook') return renderNotebookView();
  if (state.view === 'chapter') return renderChapterView();
  if (state.view === 'entry') return renderEntryEditor();
}

function renderModalIfAny() {
  if (!state.pendingDelete) return '';
  return `
    <div class="modal-backdrop" id="modalBackdrop">
      <div class="modal">
        <p>${escapeHtml(state.pendingDelete.label)}</p>
        <div class="modal-actions">
          <button class="btn" id="modalCancel">Cancel</button>
          <button class="btn btn-danger" id="modalConfirm">Delete</button>
        </div>
      </div>
    </div>`;
}

function wireModal() {
  const backdrop = document.getElementById('modalBackdrop');
  if (!backdrop) return;
  document.getElementById('modalCancel').onclick = () => { state.pendingDelete = null; render(); };
  document.getElementById('modalConfirm').onclick = () => {
    const fn = state.pendingDelete.onConfirm;
    state.pendingDelete = null;
    fn();
  };
  backdrop.addEventListener('click', e => { if (e.target === backdrop) { state.pendingDelete = null; render(); } });
}

/* ----- install banner ----- */
function renderInstallBannerHtml() {
  if (installDismissed || isStandalone()) return '';
  if (deferredInstallPrompt) {
    return `
      <div class="install-banner" id="installBanner">
        <p>Add Раздумье to your home screen for quick, offline access.</p>
        <div class="install-actions">
          <button class="btn btn-primary btn-sm" id="installBtn">Install app</button>
          <button class="btn-ghost btn-sm" id="dismissInstall">Not now</button>
        </div>
      </div>`;
  }
  if (isIOS()) {
    return `
      <div class="install-banner" id="installBanner">
        <p>Install Раздумье: tap <strong>Share</strong> ⬆, then <strong>Add to Home Screen</strong>.</p>
        <div class="install-actions">
          <button class="btn-ghost btn-sm" id="dismissInstall">Got it</button>
        </div>
      </div>`;
  }
  return '';
}

function wireInstallBanner() {
  const banner = document.getElementById('installBanner');
  if (!banner) return;
  const installBtn = document.getElementById('installBtn');
  if (installBtn) installBtn.onclick = async () => {
    if (!deferredInstallPrompt) return;
    deferredInstallPrompt.prompt();
    await deferredInstallPrompt.userChoice;
    deferredInstallPrompt = null;
    installDismissed = true;
    localStorage.setItem('marginalia.installDismissed', 'true');
    render();
  };
  const dismissBtn = document.getElementById('dismissInstall');
  if (dismissBtn) dismissBtn.onclick = () => {
    installDismissed = true;
    localStorage.setItem('marginalia.installDismissed', 'true');
    render();
  };
}

/* ----- HOME ----- */
function renderHome() {
  const notebooks = [...state.notebooks].sort((a, b) => (b.updatedAt||0) - (a.updatedAt||0));
  app.innerHTML = `
    ${renderInstallBannerHtml()}
    <div class="hero">
      <p class="mark">Раздумье</p>
      <h1>Your notebooks</h1>
      <p>Every notebook here lives as one plain markdown file. Write, import, export — the file is always the source of truth.</p>
    </div>
    <div class="home-actions">
      <button class="btn btn-primary" id="newNotebookBtn">+ New notebook</button>
      <button class="btn" id="importBtn">Import .md</button>
      <input type="file" id="importInput" accept=".md,text/markdown,text/plain">
    </div>
    ${notebooks.length ? `
      <p class="shelf-label">On the shelf</p>
      <div class="notebook-grid">
        ${notebooks.map(nb => {
          const entryCount = nb.chapters.reduce((s,c)=>s+c.entries.length,0);
          const wordCount = nb.chapters.reduce((sum, ch) => {
            return sum + ch.entries.reduce((es, e) => es + (e.body.trim().match(/\S+/g) || []).length, 0);
          }, 0);
          return `
          <div class="notebook-card" data-open="${nb.id}">
            <div class="card-actions">
              <button class="btn-ghost btn-sm" data-export="${nb.id}" title="Export markdown">⇩</button>
              <button class="btn-ghost btn-sm" data-delete-notebook="${nb.id}" title="Delete">✕</button>
            </div>
            <h3>${escapeHtml(nb.title)}</h3>
            <p class="meta">
              ${nb.chapters.length} chapter${nb.chapters.length===1?'':'s'} · ${entryCount} entr${entryCount===1?'y':'ies'}<br>
              ${wordCount.toLocaleString()} word${wordCount===1?'':'s'}
            </p>
          </div>`;
        }).join('')}
      </div>
    ` : `<div class="empty-state">Nothing here yet. Start a new notebook, or import an existing markdown file.</div>`}
    ${renderModalIfAny()}
  `;

  document.getElementById('newNotebookBtn').onclick = () => {
    const nb = { id: uid(), title: 'New Notebook', chapters: [], updatedAt: Date.now() };
    state.notebooks.push(nb);
    state.currentNotebookId = nb.id;
    state.view = 'notebook';
    scheduleSave();
    render();
  };

  const importInput = document.getElementById('importInput');
  document.getElementById('importBtn').onclick = () => importInput.click();
  importInput.onchange = () => {
    const file = importInput.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const nb = parseMarkdown(reader.result);
      state.notebooks.push(nb);
      scheduleSave();
      render();
    };
    reader.readAsText(file);
  };

  app.querySelectorAll('[data-open]').forEach(el => {
    el.addEventListener('click', e => {
      if (e.target.closest('[data-export]') || e.target.closest('[data-delete-notebook]')) return;
      state.currentNotebookId = el.dataset.open;
      state.view = 'notebook';
      state.chaptersEditMode = false;
      render();
    });
  });
  app.querySelectorAll('[data-export]').forEach(el => {
    el.addEventListener('click', e => {
      e.stopPropagation();
      const nb = getNotebook(el.dataset.export);
      downloadText(`${slugFilename(nb.title)}.md`, serializeMarkdown(nb));
    });
  });
  app.querySelectorAll('[data-delete-notebook]').forEach(el => {
    el.addEventListener('click', e => {
      e.stopPropagation();
      const nb = getNotebook(el.dataset.deleteNotebook);
      state.pendingDelete = {
        label: `Delete "${nb.title}" for good? This can't be undone — export it first if you want a copy.`,
        onConfirm: () => {
          state.notebooks = state.notebooks.filter(n => n.id !== nb.id);
          scheduleSave();
          render();
        }
      };
      render();
      wireModal();
    });
  });
  wireModal();
  wireInstallBanner();
}

/* ----- NOTEBOOK (chapters list) ----- */
function renderNotebookView() {
  const nb = getNotebook(state.currentNotebookId);
  if (!nb) { state.view = 'home'; return render(); }

  app.innerHTML = `
    <div class="topbar">
      <button class="back" id="backHome">← Shelf</button>
      <h1 contenteditable="true" id="nbTitle" spellcheck="false">${escapeHtml(nb.title)}</h1>
      <div class="topbar-actions">
        <button class="btn" id="exportBtn">Export .md</button>
        <button class="btn ${state.chaptersEditMode ? 'btn-primary' : ''}" id="toggleEdit">${state.chaptersEditMode ? 'Done' : 'Edit chapters'}</button>
      </div>
    </div>
    ${nb.chapters.length ? `<div class="chapter-list" id="chapterList">
      ${nb.chapters.map((ch, idx) => `
        <div class="chapter-row" data-drag-row data-chapter="${ch.id}">
          ${state.chaptersEditMode ? '<span class="handle">⠿</span>' : `<span class="chnum">${String(idx+1).padStart(2,'0')}</span>`}
          <div class="chinfo">
            ${state.chaptersEditMode
              ? `<input type="text" value="${escapeHtml(ch.title)}" data-rename="${ch.id}">`
              : `<h3>${escapeHtml(ch.title)}</h3>`}
            <div class="chmeta">${ch.entries.length} entr${ch.entries.length===1?'y':'ies'}</div>
          </div>
          ${state.chaptersEditMode
            ? `<button class="btn-ghost btn-sm" data-delete-chapter="${ch.id}" title="Delete chapter">✕</button>`
            : `<span class="arrow">→</span>`}
        </div>
      `).join('')}
    </div>` : `<div class="empty-state">No chapters yet. Add one below to start writing.</div>`}
    ${state.chaptersEditMode ? `
      <div class="add-chapter-row">
        <input type="text" id="newChapterInput" placeholder="New chapter title…">
        <button class="btn btn-primary" id="addChapterBtn">Add</button>
      </div>
    ` : ''}
    ${renderMarkdownDrawer(nb)}
    ${renderModalIfAny()}
  `;

  document.getElementById('backHome').onclick = () => { state.view = 'home'; render(); };
  document.getElementById('exportBtn').onclick = () => downloadText(`${slugFilename(nb.title)}.md`, serializeMarkdown(nb));
  document.getElementById('toggleEdit').onclick = () => { state.chaptersEditMode = !state.chaptersEditMode; render(); };

  const titleEl = document.getElementById('nbTitle');
  titleEl.addEventListener('input', () => { nb.title = titleEl.textContent.trim() || 'Untitled Notebook'; touch(nb); scheduleSave(); });
  titleEl.addEventListener('blur', () => render());

  if (state.chaptersEditMode) {
    app.querySelectorAll('[data-rename]').forEach(inp => {
      inp.addEventListener('input', () => {
        const ch = getChapter(nb, inp.dataset.rename);
        ch.title = inp.value; touch(nb); scheduleSave();
      });
      inp.addEventListener('click', e => e.stopPropagation());
    });
    app.querySelectorAll('[data-delete-chapter]').forEach(btn => {
      btn.addEventListener('click', e => {
        e.stopPropagation();
        const ch = getChapter(nb, btn.dataset.deleteChapter);
        state.pendingDelete = {
          label: `Delete chapter "${ch.title}" and all ${ch.entries.length} of its entries?`,
          onConfirm: () => { nb.chapters = nb.chapters.filter(c => c.id !== ch.id); touch(nb); scheduleSave(); render(); }
        };
        render(); wireModal();
      });
    });
    const addBtn = document.getElementById('addChapterBtn');
    const addInput = document.getElementById('newChapterInput');
    const addChapter = () => {
      const title = addInput.value.trim();
      if (!title) return;
      nb.chapters.push({ id: uid(), title, entries: [] });
      touch(nb); scheduleSave(); render();
    };
    addBtn.onclick = addChapter;
    addInput.addEventListener('keydown', e => { if (e.key === 'Enter') addChapter(); });

    const list = document.getElementById('chapterList');
    if (list) wireDragReorder(list, (from, to) => {
      const [moved] = nb.chapters.splice(from, 1);
      nb.chapters.splice(to, 0, moved);
      touch(nb); scheduleSave(); render();
    });
  } else {
    app.querySelectorAll('.chapter-row').forEach(row => {
      row.addEventListener('click', () => {
        state.currentChapterId = row.dataset.chapter;
        state.view = 'chapter';
        render();
      });
    });
  }
  wireModal();
}

/* ----- CHAPTER (entries list) ----- */
function renderChapterView() {
  const nb = getNotebook(state.currentNotebookId);
  if (!nb) { state.view = 'home'; return render(); }
  const ch = getChapter(nb, state.currentChapterId);
  if (!ch) { state.view = 'notebook'; return render(); }

  app.innerHTML = `
    <div class="topbar">
      <button class="back" id="backNotebook">← ${escapeHtml(nb.title)}</button>
    </div>
    <h1 style="font-family:var(--font-display);font-weight:600;font-size:26px;margin:0 0 18px;">${escapeHtml(ch.title)}</h1>
    ${ch.entries.length ? `<div class="entry-list" id="entryList">
      ${ch.entries.map(e => `
        <div class="entry-row" data-drag-row data-entry="${e.id}">
          <span class="handle">⠿</span>
          <div class="entryinfo">
            <h4>${escapeHtml(e.title || 'Untitled entry')}</h4>
            <div class="date">${formatDateDisplay(e.date)}</div>
            <div class="snippet">${escapeHtml((e.body||'').slice(0,90).replace(/\n/g,' '))}</div>
          </div>
          <button class="btn-ghost btn-sm" data-delete-entry="${e.id}" title="Delete entry">✕</button>
        </div>
      `).join('')}
    </div>` : `<div class="empty-state">No entries yet. Write your first one below.</div>`}
    <div style="margin-top:16px;">
      <button class="btn btn-primary" id="newEntryBtn">+ New entry</button>
    </div>
    ${renderModalIfAny()}
  `;

  document.getElementById('backNotebook').onclick = () => { state.view = 'notebook'; render(); };
  document.getElementById('newEntryBtn').onclick = () => {
    state.currentEntryId = null; // signals "creating new"
    state.view = 'entry';
    render();
  };

  app.querySelectorAll('.entry-row').forEach(row => {
    row.addEventListener('click', e => {
      if (e.target.closest('[data-delete-entry]')) return;
      state.currentEntryId = row.dataset.entry;
      state.view = 'entry';
      render();
    });
  });
  app.querySelectorAll('[data-delete-entry]').forEach(btn => {
    btn.addEventListener('click', e => {
      e.stopPropagation();
      const en = getEntry(ch, btn.dataset.deleteEntry);
      state.pendingDelete = {
        label: `Delete entry "${en.title || 'Untitled entry'}"? This can't be undone.`,
        onConfirm: () => { ch.entries = ch.entries.filter(x => x.id !== en.id); touch(nb); scheduleSave(); render(); }
      };
      render(); wireModal();
    });
  });

  const list = document.getElementById('entryList');
  if (list) wireDragReorder(list, (from, to) => {
    const [moved] = ch.entries.splice(from, 1);
    ch.entries.splice(to, 0, moved);
    touch(nb); scheduleSave(); render();
  });
  wireModal();
}

/* ----- ENTRY EDITOR ----- */
function renderEntryEditor() {
  const nb = getNotebook(state.currentNotebookId);
  const ch = getChapter(nb, state.currentChapterId);
  let entry = state.currentEntryId ? getEntry(ch, state.currentEntryId) : null;
  let isNew = false;
  if (!entry) {
    isNew = true;
    entry = { id: uid(), title: '', date: todayISO(), body: '' };
  }

  app.innerHTML = `
    <div class="topbar">
      <button class="back" id="backChapter">← ${escapeHtml(ch.title)}</button>
      <div class="topbar-actions">
        ${!isNew ? '<button class="btn btn-danger" id="deleteEntryBtn">Delete</button>' : ''}
      </div>
    </div>
    <div class="editor-card">
      <div class="editor-head">
        <input class="title" id="entryTitle" type="text" placeholder="Entry title…" value="${escapeHtml(entry.title)}">
      </div>
      <div class="editor-datebar">
        <label>Date</label>
        <input type="date" id="entryDate" value="${entry.date}">
      </div>
      <div class="editor-body-wrap" style="min-height: 340px;">
        <div id="entryBody"></div>
      </div>
    </div>
    <div class="editor-footer">
      <span class="wordcount" id="wordCount">0 words</span>
      <span class="saved-pill"><span class="dot"></span> autosaved</span>
    </div>
    <details class="md-drawer">
      <summary>View markdown source</summary>
      <pre id="mdPreview"></pre>
    </details>
    ${renderModalIfAny()}
  `;

  const titleEl = document.getElementById('entryTitle');
  const dateEl = document.getElementById('entryDate');
  const wcEl = document.getElementById('wordCount');
  const mdEl = document.getElementById('mdPreview');

  let vditor; // Declare the Vditor instance variable

  function commit() {
    entry.title = titleEl.value;
    entry.date = dateEl.value || todayISO();
    
    // Only grab value from Vditor if it is completely initialized
    if (vditor && vditorReady) entry.body = vditor.getValue(); 
    
    if (isNew) {
      ch.entries.push(entry);
      isNew = false;
      state.currentEntryId = entry.id;
    }
    touch(nb);
    scheduleSave();
    updateWordCount();
    updateMdPreview();
  }

  function updateWordCount() {
    // Check Vditor text if fully ready, otherwise safely read straight from state
    const text = (vditor && vditorReady) ? vditor.getValue() : entry.body;
    const words = (text.trim().match(/\S+/g) || []).length;
    wcEl.textContent = `${words.toLocaleString()} word${words===1?'':'s'}`;
  }

  titleEl.addEventListener('input', commit);
  dateEl.addEventListener('input', commit);

  // Define a readiness tracker flag
  let vditorReady = false;

  // Initialize Vditor in Instant Rendering mode
  vditor = new Vditor('entryBody', {
    mode: 'ir',             
    theme: 'dark',          
    value: entry.body,      
    placeholder: 'Start writing...',
    cache: { enable: false }, 
    toolbar: [],            
    outline: { enable: false },
    input: commit,           
    after: () => {
      vditorReady = true; 
    }
  });

  updateWordCount();
  updateMdPreview();

  function updateMdPreview() {
    mdEl.textContent = serializeMarkdown(nb);
  }

  titleEl.addEventListener('input', commit);
  dateEl.addEventListener('input', commit);
  updateWordCount();
  updateMdPreview();

  document.getElementById('backChapter').onclick = () => {
    // drop empty unsaved new entries silently
    state.view = 'chapter';
    render();
  };

  const delBtn = document.getElementById('deleteEntryBtn');
  if (delBtn) delBtn.onclick = () => {
    state.pendingDelete = {
      label: `Delete entry "${entry.title || 'Untitled entry'}"? This can't be undone.`,
      onConfirm: () => {
        ch.entries = ch.entries.filter(x => x.id !== entry.id);
        touch(nb); scheduleSave();
        state.view = 'chapter';
        render();
      }
    };
    render(); wireModal();
  };
  wireModal();
}

function renderMarkdownDrawer(nb) {
  return `
    <details class="md-drawer">
      <summary>View markdown source</summary>
      <pre>${escapeHtml(serializeMarkdown(nb))}</pre>
    </details>`;
}

/* ---------------- boot ---------------- */
state.notebooks = loadNotebooks();
render();

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/assets/sw.js').catch(() => {/* fine if this fails, e.g. file:// */});
  });
}
