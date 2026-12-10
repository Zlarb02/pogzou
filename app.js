// Soundbot — appli web (vanilla JS, aucune dépendance)
const API = (window.POGZOU_API || '').replace(/\/$/, '');
const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const icon = (n, cls = 'i') => `<svg class="${cls}"><use href="#i-${n}"/></svg>`;
const store = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch {} },
};
const PALETTE = ['#5865f2', '#23a55a', '#f0b232', '#eb459e', '#ed4245', '#00a8fc', '#9b84ee', '#3ba55c'];
const catColor = (c) => { let h = 0; for (const ch of String(c)) h = (h * 31 + ch.charCodeAt(0)) >>> 0; return PALETTE[h % PALETTE.length]; };
const secs = (t) => `${(Math.round(t * 10) / 10).toLocaleString('fr-FR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} s`;
const clock = (t) => { const m = Math.floor(t / 60); const s = t - m * 60; return `${m}:${s.toFixed(1).padStart(4, '0')}`; };
const EMOJIS = ['😂', '💀', '🔥', '👏', '😱', '🤡', '🐐', '📢', '🚨', '🎺', '🥁', '💩', '🍆', '😈', '🫡', '🤌'];
const isTouch = matchMedia('(hover: none)').matches;

const S = {
  token: store.get('pz_token'), guildId: store.get('pz_guild'),
  guilds: [], guild: null, user: null, state: null, sounds: [], favorites: [], limits: {},
  cat: store.get('pz_cat') || '★', q: '', ws: null, wsTry: 0, playing: new Map(), visible: [],
};

// ───────── Lien magique /appli et retour OAuth ─────────
{
  const h = new URLSearchParams(location.hash.slice(1));
  if (h.get('t')) { S.token = h.get('t'); store.set('pz_token', S.token); }
  if (h.get('g')) { S.guildId = h.get('g'); store.set('pz_guild', S.guildId); }
  if (h.get('err')) setTimeout(() => toast('Connexion ratée, réessaie.', 'err'), 300);
  if (location.hash) history.replaceState(null, '', location.pathname + location.search);
}

// ───────── API ─────────
async function api(path, { method = 'GET', body, form } = {}) {
  const res = await fetch(API + path, {
    method,
    headers: { Authorization: `Bearer ${S.token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: form || (body ? JSON.stringify(body) : undefined),
  }).catch(() => { throw new Error('Serveur injoignable. Le bot dort ?'); });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401) { logout(); throw new Error('Session expirée, reconnecte-toi.'); }
  if (!res.ok) throw new Error(data.error || `Erreur ${res.status}`);
  return data;
}
const control = (action, value) => api(`/api/g/${S.guild.id}/control`, { method: 'POST', body: { action, value } })
  .then((r) => { if (r.state) setState(r.state); }).catch((e) => toast(esc(e.message), 'err'));

function toast(html, kind = '', ms = 3000) {
  const el = document.createElement('div');
  el.className = `toast ${kind}`;
  el.innerHTML = html;
  $('#toasts').append(el);
  while ($('#toasts').children.length > 3) $('#toasts').firstChild.remove();
  setTimeout(() => el.remove(), ms);
  return el;
}

function logout() {
  store.set('pz_token', null);
  S.token = null; S.ws?.close(); S.ws = null;
  renderLogin();
}

const LOGO = 'sound<b>bot</b>';

// ───────── Démarrage ─────────
async function boot() {
  if (!API) { $('#app').innerHTML = '<div class="boot"><p>config.js : POGZOU_API manquant.</p></div>'; return; }
  if (!S.token) return renderLogin();
  try {
    const me = await api('/api/me');
    S.user = me.user; S.guilds = me.guilds; S.invite = me.invite;
    if (!S.guilds.length) return renderNoGuild();
    if (!S.guilds.find((g) => g.id === S.guildId)) S.guildId = (S.guilds.find((g) => g.voice) || S.guilds[0]).id;
    await openGuild(S.guildId);
  } catch (e) {
    if (S.token) $('#app').innerHTML = `<div class="login"><div class="card"><div class="logo">${LOGO}</div><p>${esc(e.message)}</p><button class="btn full" onclick="location.reload()">Réessayer</button></div></div>`;
  }
}

function renderLogin() {
  $('#app').innerHTML = `<div class="login"><div class="card">
    <div class="logo">${LOGO}</div>
    <p>La soundboard sans limite de ton serveur Discord.</p>
    <a class="btn full" href="${esc(API)}/auth/login">${icon('discord')} Se connecter avec Discord</a>
    <div class="hint">Ou tape <code>/appli</code> sur le serveur.</div></div></div>`;
}

function renderNoGuild() {
  $('#app').innerHTML = `<div class="login"><div class="card"><div class="logo">${LOGO}</div>
    <p>Soundbot n’est sur aucun de tes serveurs. Triste.</p>
    <a class="btn full" href="${esc(S.invite)}" target="_blank" rel="noopener">Ajouter Soundbot à un serveur</a>
    <button class="btn ghost full" style="margin-top:10px" id="lo">Se déconnecter</button></div></div>`;
  $('#lo').onclick = logout;
}

async function openGuild(id) {
  const d = await api(`/api/g/${id}`);
  S.guildId = id; store.set('pz_guild', id);
  S.guild = d.guild; S.meG = d.me; S.state = d.state; S.sounds = d.sounds; S.favorites = d.favorites; S.limits = d.limits;
  renderShell();
  connectWs();
}

// ───────── Temps réel ─────────
function connectWs() {
  S.ws?.close();
  const ws = new WebSocket(`${API.replace(/^http/, 'ws')}/ws?t=${encodeURIComponent(S.token)}&g=${S.guild.id}`);
  S.ws = ws;
  ws.onopen = () => { S.wsTry = 0; };
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    if (m.type === 'state') setState(m.state);
    else if (m.type === 'sounds') { S.sounds = m.sounds; renderBoard(); }
    else if (m.type === 'sound') {
      const s = S.sounds.find((x) => x.id === m.id);
      flashPad(m.id, s?.duration);
      if (m.user && m.user !== S.meG?.name) toast(`<b>${esc(m.user)}</b> a balancé ${m.emoji ? esc(m.emoji) + ' ' : ''}<b>${esc(m.name)}</b>`, '', 1800);
    }
  };
  ws.onclose = (ev) => {
    if (S.ws !== ws) return;
    if (ev.code === 4001) return logout();
    const delay = Math.min(15000, 500 * 2 ** S.wsTry++);
    setTimeout(() => { if (S.ws === ws && S.token) connectWs(); }, delay);
  };
}
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && S.guild && (!S.ws || S.ws.readyState > 1)) { S.wsTry = 0; connectWs(); }
});

function setState(st) { S.state = st; renderTop(); renderVolume(); syncStop(); }

// ───────── Coque ─────────
function renderShell() {
  $('#app').innerHTML = `<div class="shell">
    <header class="top">
      <div class="logo">${LOGO}</div>
      <button class="gsel" id="gsel" title="Changer de serveur"></button>
      <label class="zoom" title="Taille des sons (double-clic : normal)">${icon('grid', 'i sm')}<input type="range" id="zoom" min="50" max="150" step="5" aria-label="Taille des sons"></label>
      <div class="vc" id="vc"></div>
      <button class="me" id="me" title="Compte"></button>
    </header>
    <main class="board" id="board"></main>
    <button class="btn red stopsb" id="stopSounds" hidden>${icon('stop')}Ta gueule <kbd>Échap</kbd></button>
  </div>`;
  $('#gsel').onclick = pickGuild;
  $('#me').onclick = accountMenu;
  $('#stopSounds').onclick = () => control('stopSounds');
  setupZoom();
  renderTop(); renderBoard();
}

// Échelle de la grille : 50 % (beaucoup de sons à l'écran) → 150 % (gros boutons), mémorisée sur l'appareil
function setupZoom() {
  const r = $('#zoom');
  const apply = (v) => {
    v = Math.min(150, Math.max(50, Math.round(v / 5) * 5));
    r.value = v;
    r.style.setProperty('--p', `${v - 50}%`);
    document.documentElement.style.setProperty('--z', v / 100);
    document.body.classList.toggle('dense', v < 80);
    store.set('pz_zoom', v === 100 ? null : String(v));
  };
  apply(Number(store.get('pz_zoom')) || 100);
  r.oninput = () => apply(Number(r.value));
  r.ondblclick = () => apply(100);
  $('#board').addEventListener('wheel', (e) => {
    if (!e.ctrlKey) return;
    e.preventDefault();
    apply(Number(r.value) - Math.sign(e.deltaY) * 5);
  }, { passive: false });
}

function renderTop() {
  if (!$('#gsel')) return;
  const g = S.guild;
  $('#gsel').innerHTML = `${g.icon ? `<img src="${esc(g.icon)}" alt="">` : `<span class="gi">${esc(g.name[0])}</span>`}<span>${esc(g.name)}</span>`;
  const st = S.state;
  $('#vc').className = `vc ${st.connected ? 'on' : ''}`;
  $('#vc').innerHTML = st.connected
    ? `<span class="dot"></span><span class="lbl">Dans</span><b>${esc(st.channel?.name || 'vocal')}</b>`
    : `<span class="dot"></span><span class="lbl">Pas en vocal</span><button class="btn sm" id="join">Viens</button>`;
  const j = $('#join'); if (j) j.onclick = () => control('join');
  $('#me').innerHTML = S.user.avatar ? `<img src="${esc(S.user.avatar)}" alt="">` : esc(S.user.name[0]);
}

// ───────── Soundboard ─────────
function visibleSounds() {
  const q = S.q.trim().toLowerCase();
  let list = S.sounds;
  if (q) list = list.filter((s) => s.name.toLowerCase().includes(q) || s.category.toLowerCase().includes(q) || s.emoji === q);
  else if (S.cat === '♥') list = list.filter((s) => S.favorites.includes(s.id));
  else if (S.cat !== '★') list = list.filter((s) => s.category === S.cat);
  return [...list].sort(S.cat === '★' && !q ? (a, b) => b.plays - a.plays || a.name.localeCompare(b.name) : (a, b) => a.name.localeCompare(b.name, 'fr'));
}

function renderBoard() {
  const el = $('#board'); if (!el) return;
  const cats = [...new Set(S.sounds.map((s) => s.category))].sort((a, b) => a.localeCompare(b, 'fr'));
  if (S.cat !== '★' && S.cat !== '♥' && !cats.includes(S.cat)) S.cat = '★';
  const hadFocus = document.activeElement?.id === 'q';
  el.innerHTML = `
    <div class="bar">
      <label class="search">${icon('search')}<input id="q" type="search" placeholder="Chercher parmi ${S.sounds.length} sons" value="${esc(S.q)}" autocomplete="off" enterkeyhint="go">${isTouch ? '' : '<kbd>/</kbd>'}</label>
      <div class="vol" id="vol"></div>
      <button class="btn" id="addSound">${icon('plus')}<span>Son</span></button>
    </div>
    <div class="chips" id="chips">
      <button class="chip ${S.cat === '★' ? 'on' : ''}" data-c="★">Tous <small>${S.sounds.length}</small></button>
      <button class="chip ${S.cat === '♥' ? 'on' : ''}" data-c="♥">${icon('star', 'i sm')}Favoris</button>
      ${cats.map((c) => `<button class="chip ${S.cat === c ? 'on' : ''}" data-c="${esc(c)}"><i style="background:${catColor(c)}"></i>${esc(c)}</button>`).join('')}
    </div>
    <div class="pads" id="pads"></div>`;
  const q = $('#q');
  q.oninput = () => { S.q = q.value; renderPads(); };
  q.onkeydown = (e) => {
    if (e.key === 'Enter') { e.preventDefault(); if (S.visible[0]) playSound(S.visible[0].id); }
    if (e.key === 'Escape') { S.q = ''; q.value = ''; renderPads(); q.blur(); }
  };
  if (hadFocus) { q.focus(); q.setSelectionRange(q.value.length, q.value.length); }
  $('#addSound').onclick = () => addSoundSheet();
  $('#chips').onclick = (e) => { const b = e.target.closest('.chip'); if (!b) return; S.cat = b.dataset.c; S.q = ''; store.set('pz_cat', S.cat); renderBoard(); };
  renderVolume();
  renderPads();
  bindPads();
}

function renderVolume() {
  const el = $('#vol'); if (!el || !S.state) return;
  const v = Math.round((S.state.volume ?? 1) * 100);
  if (el.contains(document.activeElement)) return; // ne pas casser un glissement en cours
  el.innerHTML = `${icon('vol')}<input type="range" min="0" max="150" value="${v}" aria-label="Volume des sons"><span>${v}%</span>`;
  const r = $('input', el);
  const paint = () => { r.style.setProperty('--p', `${r.value / 1.5}%`); $('span', el).textContent = `${r.value}%`; };
  paint();
  let t; r.oninput = () => { paint(); clearTimeout(t); t = setTimeout(() => control('volume', r.value / 100), 120); };
  r.onchange = () => r.blur();
}

function renderPads() {
  const el = $('#pads'); if (!el) return;
  const list = S.visible = visibleSounds();
  if (!S.sounds.length) {
    el.innerHTML = `<div class="empty"><b>C’est vide ici.</b>Glisse des fichiers audio ou vidéo n’importe où sur la page, ou enregistre-toi au micro.</div><button class="pad add" data-add>${icon('plus')} Ajouter un son</button>`;
    return;
  }
  if (!list.length) {
    el.innerHTML = `<div class="empty"><b>${S.cat === '♥' ? 'Pas encore de favoris' : 'Rien trouvé'}</b>${S.cat === '♥' ? 'Ouvre le menu ⋯ d’un son pour l’ajouter.' : 'Essaie un autre mot.'}</div>`;
    return;
  }
  el.innerHTML = list.map((s, i) => `<div class="pad ${S.playing.has(s.id) ? 'live' : ''}" role="button" tabindex="0" data-id="${esc(s.id)}" title="${esc(s.name)}" style="--c:${catColor(s.category)}">
      ${!isTouch && i < 9 ? `<kbd class="key">${i + 1}</kbd>` : ''}
      ${S.favorites.includes(s.id) ? `<svg class="fav"><use href="#i-star"/></svg>` : ''}
      ${s.emoji ? `<span class="e">${esc(s.emoji)}</span>` : ''}
      <span class="n">${esc(s.name)}</span>
      <span class="m">${esc(s.category)} · ${secs(s.duration)}</span>
      <button class="more" data-more aria-label="Options">${icon('dots')}</button>
    </div>`).join('');
}

function bindPads() {
  const pads = $('#pads');
  let press = null;
  pads.onclick = (e) => {
    if (e.target.closest('[data-add]')) return addSoundSheet();
    const pad = e.target.closest('.pad[data-id]'); if (!pad) return;
    if (e.target.closest('[data-more]')) return soundMenu(pad.dataset.id);
    if (press?.long) { press = null; return; }
    playSound(pad.dataset.id);
  };
  pads.onkeydown = (e) => { const pad = e.target.closest('.pad[data-id]'); if (pad && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); playSound(pad.dataset.id); } };
  pads.oncontextmenu = (e) => { const pad = e.target.closest('.pad[data-id]'); if (pad) { e.preventDefault(); soundMenu(pad.dataset.id); } };
  // appui long sur mobile = menu
  pads.ontouchstart = (e) => {
    const pad = e.target.closest('.pad[data-id]'); if (!pad || e.target.closest('[data-more]')) return;
    press = { long: false, t: setTimeout(() => { press.long = true; navigator.vibrate?.(15); soundMenu(pad.dataset.id); }, 500) };
  };
  const cancel = () => { if (press && !press.long) { clearTimeout(press.t); press = null; } };
  pads.ontouchmove = cancel; pads.ontouchend = cancel;
}

async function playSound(id) {
  if (!S.state.connected && !S.meG.inVoice) toast('Rejoins un salon vocal d’abord.', 'err');
  flashPad(id, S.sounds.find((s) => s.id === id)?.duration);
  try { await api(`/api/g/${S.guild.id}/sounds/${id}/play`, { method: 'POST' }); } catch (e) { toast(esc(e.message), 'err'); unflash(id); }
}

function flashPad(id, dur = 1) {
  clearTimeout(S.playing.get(id));
  S.playing.set(id, setTimeout(() => unflash(id), dur * 1000 + 200));
  const el = document.querySelector(`.pad[data-id="${CSS.escape(id)}"]`);
  if (el) { el.classList.remove('live'); void el.offsetWidth; el.style.setProperty('--d', `${dur}s`); el.classList.add('live'); }
  syncStop();
}
function unflash(id) {
  S.playing.delete(id);
  document.querySelector(`.pad[data-id="${CSS.escape(id)}"]`)?.classList.remove('live');
  syncStop();
}
function syncStop() {
  const b = $('#stopSounds'); if (b) b.hidden = !S.playing.size && !S.state?.soundsPlaying?.length;
}

// ───────── Raccourcis clavier (PC) ─────────
document.addEventListener('keydown', (e) => {
  if (!S.guild || !$('#sheet').hidden || e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.target.closest?.('input, textarea, select')) return;
  if (e.key === '/') { e.preventDefault(); $('#q')?.focus(); return; }
  if (e.key === 'Escape') { control('stopSounds'); return; }
  if (/^[1-9]$/.test(e.key)) { const s = S.visible[Number(e.key) - 1]; if (s) { e.preventDefault(); playSound(s.id); } }
});

// Glisser des fichiers n'importe où sur la page = ajout direct
let dragDepth = 0;
document.addEventListener('dragenter', (e) => { if (!S.guild || !e.dataTransfer?.types.includes('Files')) return; dragDepth++; document.body.classList.add('dragging'); });
document.addEventListener('dragleave', () => { if (--dragDepth <= 0) { dragDepth = 0; document.body.classList.remove('dragging'); } });
document.addEventListener('dragover', (e) => { if (e.dataTransfer?.types.includes('Files')) e.preventDefault(); });
document.addEventListener('drop', (e) => {
  dragDepth = 0; document.body.classList.remove('dragging');
  if (!e.dataTransfer?.files.length) return;
  e.preventDefault();
  if (!S.guild || !$('#sheet').hidden) return;
  addSoundSheet([...e.dataTransfer.files]);
});

// ───────── Menus & feuilles ─────────
let closeSheet = null;
function sheet(html, onMount, { wide = false } = {}) {
  closeSheet?.();
  const el = $('#sheet');
  el.innerHTML = `<div class="box ${wide ? 'wide' : ''}" role="dialog" aria-modal="true">${html}</div>`;
  el.hidden = false;
  const cleanups = [];
  const close = () => {
    if (closeSheet !== close) return;
    closeSheet = null;
    cleanups.forEach((f) => f());
    el.hidden = true; el.innerHTML = '';
    document.removeEventListener('keydown', onKey);
  };
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  document.addEventListener('keydown', onKey);
  el.onmousedown = (e) => { el.downOnBg = e.target === el; };
  el.onclick = (e) => { if ((e.target === el && el.downOnBg) || e.target.closest('[data-close]')) close(); };
  closeSheet = close;
  onMount?.(el.firstChild, close, (f) => cleanups.push(f));
  return close;
}

let preview = null;
function soundMenu(id) {
  const s = S.sounds.find((x) => x.id === id); if (!s) return;
  const mine = s.createdBy?.id === S.user.id || S.meG.admin;
  const fav = S.favorites.includes(id);
  sheet(`<h3>${s.emoji ? esc(s.emoji) + ' ' : ''}${esc(s.name)}</h3><p class="lead">${esc(s.category)} · ${secs(s.duration)} · joué ${s.plays} fois · par ${esc(s.createdBy?.name || '?')}</p>
    <div class="menu">
      <button data-a="play">${icon('vol')}Balancer dans le vocal</button>
      <button data-a="preview">${icon('play')}Écouter juste pour moi</button>
      <button data-a="fav">${icon('star')}${fav ? 'Retirer des favoris' : 'Ajouter aux favoris'}</button>
      <a class="mi" href="${esc(s.url)}" download="${esc(s.name)}.mp3">${icon('down')}Télécharger</a>
      <button data-a="edit">${icon('dots')}${mine ? 'Modifier, recadrer, volume' : 'Recadrer, volume'}</button>
      ${mine ? `<button data-a="del" class="danger">${icon('x')}Supprimer</button>` : ''}
    </div>`, (box, close, onClose) => {
    onClose(() => preview?.pause());
    box.onclick = async (e) => {
      const a = e.target.closest('[data-a]')?.dataset.a; if (!a) return;
      if (a === 'play') { close(); playSound(id); }
      if (a === 'preview') { preview?.pause(); preview = new Audio(s.url); preview.volume = Math.min(1, s.volume * 0.8); preview.play().catch(() => toast('Lecture bloquée par le navigateur.', 'err')); }
      if (a === 'fav') {
        close();
        try { const r = await api(`/api/g/${S.guild.id}/sounds/${id}/fav`, { method: 'POST' }); S.favorites = r.favorites; renderPads(); toast(r.favorite ? 'Ajouté aux favoris.' : 'Retiré des favoris.'); } catch (err) { toast(esc(err.message), 'err'); }
      }
      if (a === 'edit') { close(); editSoundSheet(s); }
      if (a === 'del') {
        const b = e.target.closest('[data-a]');
        if (b.dataset.sure !== '1') { b.dataset.sure = '1'; b.lastChild.textContent = 'Sûr ? Touche encore pour supprimer'; return; }
        close();
        try { await api(`/api/g/${S.guild.id}/sounds/${id}`, { method: 'DELETE' }); toast(`<b>${esc(s.name)}</b> supprimé.`); } catch (err) { toast(esc(err.message), 'err'); }
      }
    };
  });
}

const catOptions = () => [...new Set(S.sounds.map((s) => s.category))].map((c) => `<option value="${esc(c)}">`).join('');
const defaultCat = () => (S.cat !== '★' && S.cat !== '♥' ? S.cat : '');
const emojiField = (value = '') => `<label>Emoji<div class="emo"><input type="text" name="emoji" maxlength="16" value="${esc(value)}" placeholder="🙂" autocomplete="off"><div class="picks">${EMOJIS.map((e) => `<button type="button" data-e="${e}">${e}</button>`).join('')}</div></div></label>`;
const bindEmoji = (box, f) => { $('.picks', box).onclick = (e) => { const b = e.target.closest('[data-e]'); if (b) f.emoji.value = f.emoji.value === b.dataset.e ? '' : b.dataset.e; }; };

function editSoundSheet(s) {
  const canMeta = s.createdBy?.id === S.user.id || S.meG.admin;
  const max = S.limits.maxSeconds || 30;
  sheet(`<h3>${s.emoji ? esc(s.emoji) + ' ' : ''}${esc(s.name)}</h3><p class="lead">${s.src ? 'Recadre et règle le volume. L’original est gardé : tu peux toujours élargir ou revenir en arrière.' : 'Ancien son sans original : seul le volume est réglable.'}</p>
    <form class="f" id="ef">
      ${s.src ? '<div class="trim" id="trim"><div class="wload"><span class="spin"></span>Chargement de l’original…</div></div>' : ''}
      ${volumeField(s.volume)}
      ${canMeta ? `<label>Nom<input type="text" name="name" maxlength="40" required value="${esc(s.name)}"></label>
      ${emojiField(s.emoji || '')}
      <label>Catégorie<input type="text" name="category" maxlength="24" list="cats" value="${esc(s.category)}"><datalist id="cats">${catOptions()}</datalist></label>` : ''}
      <div class="actions">${s.src ? '<button type="button" class="btn ghost" id="reset" title="Revenir au cadrage enregistré">Annuler les changements</button>' : ''}<span class="sp"></span><button type="button" class="btn ghost" data-close>Fermer</button><button class="btn" id="go">Enregistrer</button></div>
    </form>`, (box, close, onClose) => {
    const f = $('#ef', box);
    if (canMeta) bindEmoji(box, f);
    const vol = bindVolume(box, f);
    let trimmer = null; let pv = null;
    onClose(() => { trimmer?.destroy(); pv?.pause(); });
    if (s.src) {
      loadSource(s.src.url).then((buf) => {
        if (!box.isConnected) return;
        trimmer = makeTrimmer($('#trim', box), buf, max, { start: s.src.start, end: s.src.end, gain: vol });
        $('#reset', box).onclick = () => { trimmer.set(s.src.start, s.src.end); f.volume.value = Math.round(s.volume * 100); f.volume.oninput(); };
      }).catch(() => { if (box.isConnected) $('#trim', box).innerHTML = '<p class="note">Impossible de charger l’original. Le volume reste réglable.</p>'; });
    } else {
      // pas d'original : on écoute le clip actuel au volume choisi
      vol.onPreview = () => { pv?.pause(); pv = new Audio(s.url); pv.volume = Math.min(1, vol() * 0.8); pv.play().catch(() => {}); };
    }
    f.onsubmit = async (e) => {
      e.preventDefault();
      const body = { volume: vol() };
      if (trimmer) { body.start = +trimmer.start.toFixed(2); body.end = +trimmer.end.toFixed(2); }
      if (canMeta) Object.assign(body, { name: f.name.value, emoji: f.emoji.value, category: f.category.value });
      const go = $('#go', box); go.disabled = true; go.innerHTML = '<span class="spin"></span>Enregistrement…';
      try { await api(`/api/g/${S.guild.id}/sounds/${s.id}`, { method: 'PATCH', body }); close(); toast('Enregistré.', 'ok'); } catch (err) { toast(esc(err.message), 'err'); go.disabled = false; go.textContent = 'Enregistrer'; }
    };
  }, { wide: true });
}

/** Curseur de volume du son (5 à 200 %), réutilisé par l'ajout et l'édition. */
const volumeField = (v = 1) => `<label>Volume <span class="vv">${Math.round(v * 100)} %</span><div class="vrow"><input type="range" name="volume" min="5" max="200" value="${Math.round(v * 100)}"><button type="button" class="btn ghost sm" data-vprev>${icon('play')}Tester</button></div></label>`;
function bindVolume(box, f) {
  const r = f.volume;
  const get = () => r.value / 100;
  r.oninput = () => { $('.vv', box).textContent = `${r.value} %`; r.style.setProperty('--p', `${(r.value - 5) / 1.95}%`); get.onChange?.(); };
  r.oninput();
  $('[data-vprev]', box).onclick = () => get.onPreview?.();
  return get;
}
const sourceCache = new Map();
async function loadSource(url) {
  if (!sourceCache.has(url)) sourceCache.set(url, fetch(url).then((r) => { if (!r.ok) throw new Error(r.status); return r.arrayBuffer(); }).then((ab) => audioCtx().decodeAudioData(ab)));
  try { return await sourceCache.get(url); } catch (e) { sourceCache.delete(url); throw e; }
}

// ───────── Ajout de sons ─────────
const ACCEPT = 'audio/*,video/*,.mp3,.wav,.ogg,.m4a,.opus,.webm,.mp4,.flac,.aac,.mov';
const baseName = (n) => n.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim().slice(0, 40);

/** Point d'entrée : choix (fichiers / micro), puis éditeur pour 1 son ou liste pour plusieurs. */
function addSoundSheet(files) {
  if (files?.length === 1) return editorSheet(files[0], baseName(files[0].name));
  if (files?.length > 1) return batchSheet(files);
  sheet(`<h3>Nouveau son</h3><p class="lead">Fichier audio ou vidéo, ou enregistre-toi. ${S.limits.maxSeconds || 30} s max, volume égalisé tout seul.</p>
    <div class="f">
      <label class="drop" id="drop"><input type="file" accept="${ACCEPT}" multiple>${icon('plus')}<b>Choisir des fichiers</b><span>ou les glisser ici · plusieurs d’un coup, ça marche</span></label>
      <button type="button" class="btn ghost full" id="rec">${icon('mic')}Enregistrer au micro</button>
      <div class="actions"><button type="button" class="btn ghost" data-close>Annuler</button></div>
    </div>`, (box) => {
    const inp = $('input[type=file]', box);
    inp.onchange = () => inp.files.length && addSoundSheet([...inp.files]);
    const drop = $('#drop', box);
    drop.ondragover = (e) => { e.preventDefault(); drop.classList.add('has'); };
    drop.ondragleave = () => drop.classList.remove('has');
    drop.ondrop = (e) => { e.preventDefault(); e.stopPropagation(); if (e.dataTransfer.files.length) addSoundSheet([...e.dataTransfer.files]); };
    $('#rec', box).onclick = recordSheet;
  });
}

function recordSheet() {
  const max = S.limits.maxSeconds || 30;
  sheet(`<h3>Enregistrer</h3><p class="lead">${max} s max. Tu pourras couper le début et la fin juste après.</p>
    <div class="rec"><button class="recbtn" id="rb" aria-label="Enregistrer"><i></i></button><div class="rt" id="rt">Touche pour commencer</div></div>
    <div class="actions"><button type="button" class="btn ghost" data-close>Annuler</button></div>`, (box, close, onClose) => {
    let rec = null; let stream = null; let t0 = 0; let timer = null; let chunks = [];
    const stopAll = () => { clearInterval(timer); stream?.getTracks().forEach((t) => t.stop()); };
    onClose(() => { if (rec?.state === 'recording') { rec.onstop = null; rec.stop(); } stopAll(); });
    $('#rb', box).onclick = async () => {
      if (rec?.state === 'recording') { rec.stop(); return; }
      try { stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } }); } catch { toast('Micro refusé ou introuvable.', 'err'); return; }
      chunks = [];
      rec = new MediaRecorder(stream);
      rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
      rec.onstop = () => {
        stopAll();
        const type = rec.mimeType || 'audio/webm';
        const ext = type.includes('mp4') ? 'm4a' : type.includes('ogg') ? 'ogg' : 'webm';
        const file = new File(chunks, `enregistrement.${ext}`, { type });
        editorSheet(file, '');
      };
      rec.start(250);
      t0 = Date.now();
      $('#rb', box).classList.add('on');
      timer = setInterval(() => {
        const el = (Date.now() - t0) / 1000;
        $('#rt', box).textContent = `${secs(el)} · touche pour arrêter`;
        if (el >= max + 2) rec.stop();
      }, 100);
    };
  });
}

/** Un seul son : forme d'onde, poignées début/fin, volume, écoute, nom, emoji, catégorie. */
function editorSheet(file, name) {
  const max = S.limits.maxSeconds || 30;
  sheet(`<h3>Nouveau son</h3><p class="lead" id="fi">${esc(file.name)} · ${(file.size / 1048576).toFixed(1)} Mo · l’original est gardé, tu pourras recadrer plus tard</p>
    <form class="f" id="af">
      <div class="trim" id="trim"><div class="wload"><span class="spin"></span>Lecture du fichier…</div></div>
      ${volumeField(1)}
      <label>Nom<input type="text" name="name" maxlength="40" placeholder="Ex. Bruh" required value="${esc(name)}"></label>
      ${emojiField()}
      <label>Catégorie<input type="text" name="category" maxlength="24" list="cats" placeholder="Mèmes" value="${esc(defaultCat())}"><datalist id="cats">${catOptions()}</datalist></label>
      <div class="actions"><button type="button" class="btn ghost" data-close>Annuler</button><button class="btn" id="go">Ajouter</button></div>
    </form>`, (box, close, onClose) => {
    const f = $('#af', box);
    bindEmoji(box, f);
    const vol = bindVolume(box, f);
    let trimmer = null; let manual = null;
    onClose(() => trimmer?.destroy());
    if (!name) setTimeout(() => f.name.focus(), 50);
    decodeFile(file).then((buf) => {
      if (!box.isConnected) return;
      trimmer = makeTrimmer($('#trim', box), buf, max, { gain: vol });
    }).catch(() => {
      // Format que le navigateur ne sait pas lire : le serveur, lui, saura. On passe en saisie manuelle.
      if (!box.isConnected) return;
      $('#trim', box).innerHTML = `<p class="note">Aperçu impossible pour ce format, mais le serveur saura le lire. Indique le passage à garder (sinon les ${max} premières secondes). Tu pourras recadrer ensuite.</p>
        <div class="row"><label>Début<input type="text" name="start" placeholder="0:00" inputmode="decimal"></label><label>Fin<input type="text" name="end" placeholder="0:05" inputmode="decimal"></label></div>`;
      manual = true;
    });
    f.onsubmit = async (e) => {
      e.preventDefault();
      const fd = new FormData();
      fd.append('file', file);
      for (const k of ['name', 'category', 'emoji']) fd.append(k, f[k].value.trim());
      fd.append('volume', vol());
      if (trimmer) { fd.append('start', trimmer.start.toFixed(2)); fd.append('end', trimmer.end.toFixed(2)); } else if (manual) { fd.append('start', f.start.value.trim()); fd.append('end', f.end.value.trim()); }
      const go = $('#go', box); go.disabled = true; go.innerHTML = '<span class="spin"></span>Envoi…';
      try { const s = await api(`/api/g/${S.guild.id}/sounds`, { method: 'POST', form: fd }); close(); toast(`${s.emoji ? esc(s.emoji) + ' ' : ''}<b>${esc(s.name)}</b> ajouté. Fais péter.`, 'ok'); } catch (err) { toast(esc(err.message), 'err', 5000); go.disabled = false; go.textContent = 'Ajouter'; }
    };
  }, { wide: true });
}

/** Plusieurs fichiers d'un coup : un nom chacun, une catégorie commune, envoi un par un. */
function batchSheet(files) {
  const max = S.limits.maxSeconds || 30;
  files = files.slice(0, 50);
  sheet(`<h3>${files.length} sons</h3><p class="lead">Chacun garde ses ${max} premières secondes. Pour couper plus finement, ajoute-les un par un.</p>
    <form class="f" id="bf">
      <label>Catégorie (pour tous)<input type="text" name="category" maxlength="24" list="cats" placeholder="Mèmes" value="${esc(defaultCat())}"><datalist id="cats">${catOptions()}</datalist></label>
      <ul class="batch">${files.map((fl, i) => `<li data-i="${i}"><input type="text" maxlength="40" value="${esc(baseName(fl.name))}" aria-label="Nom"><span class="st">${(fl.size / 1048576).toFixed(1)} Mo</span></li>`).join('')}</ul>
      <div class="actions"><button type="button" class="btn ghost" data-close>Annuler</button><button class="btn" id="go">Tout ajouter</button></div>
    </form>`, (box, close) => {
    const f = $('#bf', box);
    f.onsubmit = async (e) => {
      e.preventDefault();
      const go = $('#go', box); go.disabled = true;
      let ok = 0;
      for (const [i, fl] of files.entries()) {
        const li = $(`li[data-i="${i}"]`, box); if (li.dataset.done) continue;
        const st = $('.st', li);
        st.innerHTML = '<span class="spin"></span>';
        go.innerHTML = `<span class="spin"></span>${i + 1} / ${files.length}`;
        const fd = new FormData();
        fd.append('file', fl); fd.append('name', $('input', li).value.trim() || baseName(fl.name)); fd.append('category', f.category.value.trim());
        try { await api(`/api/g/${S.guild.id}/sounds`, { method: 'POST', form: fd }); li.dataset.done = '1'; li.classList.add('ok'); st.textContent = 'OK'; ok++; } catch (err) { li.classList.add('ko'); st.textContent = err.message.slice(0, 40); st.title = err.message; }
      }
      const failed = files.length - box.querySelectorAll('li.ok').length;
      if (!failed) { close(); toast(`${ok} sons ajoutés. Fais péter.`, 'ok'); return; }
      toast(`${failed} fichier${failed > 1 ? 's' : ''} refusé${failed > 1 ? 's' : ''}.`, 'err', 4000);
      go.disabled = false; go.textContent = 'Réessayer les ratés';
    };
  }, { wide: true });
}

let actx = null;
const audioCtx = () => (actx ??= new (window.AudioContext || window.webkitAudioContext)());
async function decodeFile(file) {
  if (file.size > 120 * 1048576) throw new Error('trop gros pour l’aperçu');
  const ab = await file.arrayBuffer();
  return await audioCtx().decodeAudioData(ab);
}

/**
 * Éditeur de découpe : forme d'onde, sélection glissable, zoom, réglage fin, écoute au volume final.
 * opts.start/end : sélection initiale · opts.gain() : volume choisi (1 = normal)
 */
function makeTrimmer(root, buf, max, opts = {}) {
  const dur = buf.duration;
  let start = 0; let end = Math.min(dur, max);
  if (opts.start != null) { start = opts.start; end = opts.end ?? start + max; }
  let v0 = 0; let v1 = dur; // fenêtre visible (zoom)
  root.innerHTML = `<div class="wave" tabindex="0" aria-label="Forme d'onde : glisse pour choisir le passage"><canvas></canvas><div class="sel"><i class="h a"></i><i class="h b"></i></div><div class="ph" hidden></div></div>
    <div class="wscale"><span data-v0></span><button type="button" class="zoom" data-zoom></button><span data-v1></span></div>
    <div class="tbar"><button type="button" class="ib big" data-play aria-label="Écouter la sélection (Espace)">${icon('play')}</button>
    <div class="tt"><b data-len></b><span data-range></span></div>
    <div class="nudge"><span>début</span><button type="button" data-n="a-1">«</button><button type="button" data-n="a-">‹</button><button type="button" data-n="a+">›</button><button type="button" data-n="a+1">»</button>
    <span>fin</span><button type="button" data-n="b-1">«</button><button type="button" data-n="b-">‹</button><button type="button" data-n="b+">›</button><button type="button" data-n="b+1">»</button></div></div>
    <p class="note" data-note></p>`;
  const wave = $('.wave', root); const cv = $('canvas', root); const sel = $('.sel', root); const ph = $('.ph', root);
  const W = () => wave.clientWidth;
  const chans = Array.from({ length: Math.min(2, buf.numberOfChannels) }, (_, c) => buf.getChannelData(c));
  const rate = buf.sampleRate;

  // pics normalisés sur tout le fichier (même échelle quel que soit le zoom)
  let top = 0;
  { const d = chans[0]; const inc = Math.max(1, Math.floor(d.length / 200000)); for (const c of chans) for (let i = 0; i < c.length; i += inc) { const v = Math.abs(c[i]); if (v > top) top = v; } }
  top ||= 1;
  const peakAt = (t0, t1) => {
    const a = Math.max(0, Math.floor(t0 * rate)); const b = Math.min(chans[0].length, Math.ceil(t1 * rate));
    const inc = Math.max(1, Math.floor((b - a) / 300)); let m = 0;
    for (const c of chans) for (let i = a; i < b; i += inc) { const v = Math.abs(c[i]); if (v > m) m = v; }
    return m / top;
  };
  const x2t = (x) => v0 + (x / W()) * (v1 - v0);
  const t2x = (t) => ((t - v0) / (v1 - v0)) * W();

  const draw = () => {
    const w = W(); const h = wave.clientHeight; const dpr = devicePixelRatio || 1;
    cv.width = w * dpr; cv.height = h * dpr;
    const g = cv.getContext('2d'); g.scale(dpr, dpr);
    const xa = t2x(start); const xb = t2x(end);
    for (let x = 0; x < w; x += 2) {
      const v = Math.max(0.03, peakAt(x2t(x), x2t(x + 2))) * (h * 0.9);
      g.fillStyle = x >= xa && x <= xb ? '#c9cdfb' : '#4e5058';
      g.fillRect(x, (h - v) / 2, 1.5, v);
    }
    sel.style.left = `${xa}px`; sel.style.width = `${Math.max(2, xb - xa)}px`;
    $('[data-len]', root).textContent = secs(end - start);
    $('[data-range]', root).textContent = `${clock(start)} → ${clock(end)}`;
    $('[data-v0]', root).textContent = clock(v0); $('[data-v1]', root).textContent = clock(v1);
    const zoomed = v1 - v0 < dur - 0.01;
    $('[data-zoom]', root).textContent = zoomed ? 'Voir tout' : 'Zoomer sur la sélection';
    $('[data-zoom]', root).hidden = dur < 4;
    $('[data-note]', root).textContent = dur > max && !zoomed ? `L’original fait ${secs(dur)} : glisse la zone sur le passage à garder (${max} s max).` : '';
  };
  const clampSel = (which) => {
    start = Math.max(0, Math.min(start, dur - 0.1)); end = Math.max(0.1, Math.min(end, dur));
    if (end - start < 0.1) { if (which === 'a') start = end - 0.1; else end = start + 0.1; }
    if (end - start > max) { if (which === 'a') end = start + max; else start = end - max; }
  };
  const zoomToSel = () => {
    const pad = Math.max(0.5, (end - start) * 0.6);
    v0 = Math.max(0, start - pad); v1 = Math.min(dur, end + pad);
  };
  // gros original avec petite sélection : on zoome d'office
  if (dur > 20 && end - start < dur / 3) zoomToSel();
  $('[data-zoom]', root).onclick = () => { if (v1 - v0 < dur - 0.01) { v0 = 0; v1 = dur; } else zoomToSel(); draw(); };

  // glisser : poignée début, poignée fin, ou toute la zone
  let drag = null;
  const tAt = (clientX) => x2t(clientX - wave.getBoundingClientRect().left);
  wave.onpointerdown = (e) => {
    e.preventDefault(); wave.focus();
    const t = tAt(e.clientX);
    const da = Math.abs(t2x(t) - t2x(start)); const db = Math.abs(t2x(t) - t2x(end));
    if (Math.min(da, db) < 16) drag = { k: da <= db ? 'a' : 'b' };
    else if (t > start && t < end) drag = { k: 'move', off: t - start, len: end - start };
    else { drag = { k: t < start ? 'a' : 'b' }; if (drag.k === 'a') start = t; else end = t; clampSel(drag.k); draw(); }
    wave.setPointerCapture(e.pointerId);
    stopPreview();
  };
  wave.onpointermove = (e) => {
    if (!drag) return;
    const t = Math.max(0, Math.min(dur, tAt(e.clientX)));
    if (drag.k === 'a') start = t; else if (drag.k === 'b') end = t;
    else { start = Math.max(0, Math.min(dur - drag.len, t - drag.off)); end = start + drag.len; }
    clampSel(drag.k === 'move' ? 'a' : drag.k); draw();
  };
  wave.onpointerup = wave.onpointercancel = () => { if (drag) { drag = null; playPreview(); } };
  // molette (PC) : zoom autour du curseur
  wave.onwheel = (e) => {
    if (dur < 4) return;
    e.preventDefault();
    const t = tAt(e.clientX); const k = e.deltaY > 0 ? 1.25 : 0.8;
    const span = Math.min(dur, Math.max(1, (v1 - v0) * k));
    v0 = Math.max(0, Math.min(dur - span, t - (t - v0) * (span / (v1 - v0)))); v1 = v0 + span;
    draw();
  };
  $('.nudge', root).onclick = (e) => {
    const n = e.target.closest('[data-n]')?.dataset.n; if (!n) return;
    const d = { '-1': -1, '-': -0.05, '+': 0.05, '+1': 1 }[n.slice(1)];
    if (n[0] === 'a') start += d; else end += d;
    clampSel(n[0]); draw(); playPreview(n[0]);
  };

  // écoute : au volume final approximatif (égalisation faite côté serveur + volume choisi)
  let src = null; let raf = 0; let gainNode = null;
  const playBtn = $('[data-play]', root);
  const levelGain = () => {
    const a = Math.floor(start * rate); const b = Math.floor(end * rate); const inc = Math.max(1, Math.floor((b - a) / 50000));
    let sum = 0; let n = 0; let pk = 0;
    for (const c of chans) for (let i = a; i < b; i += inc) { const v = c[i]; sum += v * v; n++; if (Math.abs(v) > pk) pk = Math.abs(v); }
    const rms = Math.sqrt(sum / (n || 1)) || 1e-4;
    return Math.min(0.12 / rms, 0.85 / (pk || 1), 8);
  };
  const outGain = () => levelGain() * (opts.gain ? opts.gain() : 1) * 0.8;
  if (opts.gain) { opts.gain.onChange = () => { if (gainNode) gainNode.gain.value = outGain(); }; opts.gain.onPreview = () => playPreview(); }
  function stopPreview() {
    if (src) { src.onended = null; try { src.stop(); } catch {} src = null; }
    cancelAnimationFrame(raf); ph.hidden = true; playBtn.innerHTML = icon('play');
  }
  function playPreview(which) {
    stopPreview();
    const ctx = audioCtx(); ctx.resume();
    src = ctx.createBufferSource(); src.buffer = buf;
    gainNode = ctx.createGain(); gainNode.gain.value = outGain();
    src.connect(gainNode).connect(ctx.destination);
    // après un réglage de la fin, on n'écoute que les 1,5 dernières secondes
    const a = which === 'b' ? Math.max(start, end - 1.5) : start; const len = end - a;
    const t0 = ctx.currentTime;
    src.start(0, a, len);
    src.onended = stopPreview;
    playBtn.innerHTML = icon('stop'); ph.hidden = false;
    const step = () => { const p = Math.min(len, ctx.currentTime - t0); ph.style.left = `${t2x(a + p)}px`; if (src) raf = requestAnimationFrame(step); };
    step();
  }
  playBtn.onclick = () => (src ? stopPreview() : playPreview());
  const onKey = (e) => {
    if (e.code !== 'Space' || e.target.closest?.('input[type=text], textarea, button, a')) return;
    e.preventDefault(); src ? stopPreview() : playPreview();
  };
  document.addEventListener('keydown', onKey);

  const ro = new ResizeObserver(draw); ro.observe(wave);
  draw();
  return {
    get start() { return start; }, get end() { return end; },
    set(a, b) { start = a; end = b; clampSel('b'); zoomToSel(); if (dur <= 20) { v0 = 0; v1 = dur; } draw(); },
    destroy() { stopPreview(); ro.disconnect(); document.removeEventListener('keydown', onKey); },
  };
}

function pickGuild() {
  if (S.guilds.length < 2) return toast(`Soundbot n’est que sur <b>${esc(S.guild.name)}</b>.`);
  sheet(`<h3>Serveur</h3><div class="glist">${S.guilds.map((g) => `<button data-g="${esc(g.id)}">${g.icon ? `<img src="${esc(g.icon)}" alt="">` : `<span class="gi">${esc(g.name[0])}</span>`}${esc(g.name)}</button>`).join('')}</div>`, (box, close) => {
    box.onclick = (e) => { const b = e.target.closest('[data-g]'); if (b) { close(); openGuild(b.dataset.g).catch((err) => toast(esc(err.message), 'err')); } };
  });
}

function accountMenu() {
  sheet(`<h3>${esc(S.user.name)}</h3><p class="lead">${S.meG.admin ? 'Admin du serveur' : 'Membre'}</p><div class="menu">
    ${S.state.connected ? `<button data-a="leave">${icon('x')}Faire partir Soundbot du vocal</button>` : `<button data-a="join">${icon('vol')}Faire venir Soundbot</button>`}
    ${isTouch ? '' : `<div class="keys"><b>Raccourcis</b><span><kbd>1</kbd>…<kbd>9</kbd> jouer les 9 premiers</span><span><kbd>/</kbd> chercher, <kbd>Entrée</kbd> joue le 1er résultat</span><span><kbd>Échap</kbd> couper les sons</span><span>Glisser des fichiers sur la page pour les ajouter</span></div>`}
    <a class="btn ghost full" href="${esc(S.invite)}" target="_blank" rel="noopener" style="margin:6px 0">Ajouter Soundbot à un autre serveur</a>
    <button data-a="out" class="danger">Se déconnecter</button></div>`, (box, close) => {
    box.onclick = (e) => {
      const a = e.target.closest('[data-a]')?.dataset.a; if (!a) return; close();
      if (a === 'out') logout(); else control(a);
    };
  });
}

boot();
