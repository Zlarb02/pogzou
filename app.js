// Pogzou — appli web (vanilla JS, aucune dépendance)
const API = (window.POGZOU_API || '').replace(/\/$/, '');
const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const icon = (n, cls = 'i') => `<svg class="${cls}"><use href="#i-${n}"/></svg>`;
const store = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch {} },
};
const fmt = (s) => {
  if (s == null || !isFinite(s)) return 'live';
  s = Math.max(0, Math.floor(s));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = s % 60;
  return (h ? h + ':' + String(m).padStart(2, '0') : m) + ':' + String(x).padStart(2, '0');
};
const PALETTE = ['#5865f2', '#23a55a', '#f0b232', '#eb459e', '#ed4245', '#00a8fc', '#9b84ee', '#3ba55c'];
const catColor = (c) => { let h = 0; for (const ch of String(c)) h = (h * 31 + ch.charCodeAt(0)) >>> 0; return PALETTE[h % PALETTE.length]; };

const S = {
  token: store.get('pz_token'), guildId: store.get('pz_guild'),
  me: null, guilds: [], guild: null, user: null, state: null, sounds: [], favorites: [], limits: {},
  cat: store.get('pz_cat') || '★', q: '', tab: store.get('pz_tab') || 'sons', ws: null, wsTry: 0, seeking: false, playing: new Map(),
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
  .then((r) => { if (r.state) setState(r.state); }).catch((e) => toast(e.message, 'err'));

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
    if (S.token) $('#app').innerHTML = `<div class="login"><div class="card"><div class="logo">pog<b>zou</b></div><p>${esc(e.message)}</p><button class="btn full" onclick="location.reload()">Réessayer</button></div></div>`;
  }
}

function renderLogin() {
  $('#app').innerHTML = `<div class="login"><div class="card">
    <div class="logo">pog<b>zou</b></div>
    <p>La soundboard sans limite. La musique sans filtre.</p>
    <a class="btn full" href="${esc(API)}/auth/login">${icon('discord')} Se connecter avec Discord</a>
    <div class="hint">Ou tape <code>/appli</code> sur le serveur.</div></div></div>`;
}

function renderNoGuild() {
  $('#app').innerHTML = `<div class="login"><div class="card"><div class="logo">pog<b>zou</b></div>
    <p>Pogzou n’est sur aucun de tes serveurs. Triste.</p>
    <a class="btn full" href="${esc(S.invite)}" target="_blank" rel="noopener">Ajouter Pogzou à un serveur</a>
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
  const url = `${API.replace(/^http/, 'ws')}/ws?t=${encodeURIComponent(S.token)}&g=${S.guild.id}`;
  const ws = new WebSocket(url);
  S.ws = ws;
  ws.onopen = () => { S.wsTry = 0; };
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    if (m.type === 'state') setState(m.state);
    else if (m.type === 'sounds') { S.sounds = m.sounds; renderBoard(); }
    else if (m.type === 'sound') {
      const s = S.sounds.find((x) => x.id === m.id);
      flashPad(m.id, s?.duration);
      if (m.user && m.user !== S.meG?.name) toast(`<b>${esc(m.user)}</b> a balancé <b>${esc(m.name)}</b>`, '', 1800);
    } else if (m.type === 'event') toast(m.user ? `<b>${esc(m.user)}</b> ${esc(m.text)}` : esc(m.text), m.user ? 'ok' : '', 3500);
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

function setState(st) { S.state = st; renderTop(); renderPlayer(); }

// ───────── Coque ─────────
function renderShell() {
  $('#app').innerHTML = `<div class="shell">
    <header class="top">
      <div class="logo">pog<b>zou</b></div>
      <button class="gsel" id="gsel" title="Changer de serveur"></button>
      <div class="vc" id="vc"></div>
      <button class="me" id="me" title="Compte"></button>
    </header>
    <main class="main" data-tab="${S.tab}" id="main">
      <section class="pane board" id="board"></section>
      <aside class="pane side" id="side"></aside>
    </main>
    <div class="mini" id="mini" hidden></div>
    <nav class="tabs" id="tabs">
      <button data-t="sons">${icon('grid')}Sons</button>
      <button data-t="lecteur">${icon('music')}Lecteur</button>
    </nav>
  </div>`;
  $('#gsel').onclick = pickGuild;
  $('#me').onclick = accountMenu;
  $('#tabs').onclick = (e) => { const b = e.target.closest('button'); if (b) setTab(b.dataset.t); };
  $('#mini').onclick = (e) => { if (e.target.closest('[data-a]')) return; setTab('lecteur'); };
  renderTop(); renderBoard(); renderPlayer(); setTab(S.tab);
}

function setTab(t) {
  S.tab = t; store.set('pz_tab', t);
  $('#main').dataset.tab = t;
  for (const b of $('#tabs').children) b.classList.toggle('on', b.dataset.t === t);
  renderMini();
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
  if (q) list = list.filter((s) => s.name.toLowerCase().includes(q) || s.category.toLowerCase().includes(q));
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
      <label class="search">${icon('search')}<input id="q" type="search" placeholder="Chercher parmi ${S.sounds.length} sons" value="${esc(S.q)}" autocomplete="off"></label>
      <button class="btn" id="addSound">${icon('plus')}<span>Son</span></button>
    </div>
    <div class="chips" id="chips">
      <button class="chip ${S.cat === '★' ? 'on' : ''}" data-c="★">Tous <small>${S.sounds.length}</small></button>
      <button class="chip ${S.cat === '♥' ? 'on' : ''}" data-c="♥">${icon('star', 'i" style="width:14px;height:14px')}Favoris</button>
      ${cats.map((c) => `<button class="chip ${S.cat === c ? 'on' : ''}" data-c="${esc(c)}"><i style="background:${catColor(c)}"></i>${esc(c)}</button>`).join('')}
    </div>
    <div class="pads" id="pads">${padsHtml()}</div>
    <button class="btn red stopsb" id="stopSounds" ${S.state?.soundsPlaying?.length ? '' : 'hidden'}>${icon('stop')}Ta gueule</button>`;
  const q = $('#q');
  q.oninput = () => { S.q = q.value; $('#pads').innerHTML = padsHtml(); };
  if (hadFocus) { q.focus(); q.setSelectionRange(q.value.length, q.value.length); }
  $('#addSound').onclick = () => addSoundSheet();
  $('#chips').onclick = (e) => { const b = e.target.closest('.chip'); if (!b) return; S.cat = b.dataset.c; S.q = ''; store.set('pz_cat', S.cat); renderBoard(); };
  $('#stopSounds').onclick = () => control('stopSounds');
  bindPads();
}

function padsHtml() {
  const list = visibleSounds();
  if (!S.sounds.length) return `<div class="empty" style="grid-column:1/-1"><b>C’est vide ici.</b>Ajoute le premier son, un fichier ou un bout de vidéo.</div><button class="pad add" data-add>${icon('plus')} Ajouter un son</button>`;
  if (!list.length) return `<div class="empty" style="grid-column:1/-1"><b>${S.cat === '♥' ? 'Pas encore de favoris' : 'Rien trouvé'}</b>${S.cat === '♥' ? 'Ouvre le menu ⋯ d’un son pour l’ajouter.' : 'Essaie un autre mot.'}</div>`;
  return list.map((s) => `<div class="pad ${S.playing.has(s.id) ? 'live' : ''}" role="button" tabindex="0" data-id="${esc(s.id)}" title="${esc(s.name)}">
      ${S.favorites.includes(s.id) ? `<svg class="fav"><use href="#i-star"/></svg>` : ''}
      <span class="n">${esc(s.name)}</span>
      <span class="m"><i style="background:${catColor(s.category)}"></i>${esc(s.category)} · ${s.duration}s</span>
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
  pads.ontouchmove = cancel; pads.ontouchend = () => { if (press && !press.long) { clearTimeout(press.t); press = null; } };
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
  const b = $('#stopSounds'); if (b) b.hidden = false;
}
function unflash(id) {
  S.playing.delete(id);
  document.querySelector(`.pad[data-id="${CSS.escape(id)}"]`)?.classList.remove('live');
  if (!S.playing.size) { const b = $('#stopSounds'); if (b) b.hidden = true; }
}

// ───────── Menus & feuilles ─────────
function sheet(html, onMount) {
  const el = $('#sheet');
  el.innerHTML = `<div class="box" role="dialog" aria-modal="true">${html}</div>`;
  el.hidden = false;
  const close = () => { el.hidden = true; el.innerHTML = ''; document.removeEventListener('keydown', onKey); };
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  document.addEventListener('keydown', onKey);
  el.onclick = (e) => { if (e.target === el || e.target.closest('[data-close]')) close(); };
  onMount?.(el.firstChild, close);
  return close;
}

let preview = null;
function soundMenu(id) {
  const s = S.sounds.find((x) => x.id === id); if (!s) return;
  const mine = s.createdBy?.id === S.user.id || S.meG.admin;
  const fav = S.favorites.includes(id);
  sheet(`<h3>${esc(s.name)}</h3><p class="lead">${esc(s.category)} · ${s.duration}s · joué ${s.plays} fois · par ${esc(s.createdBy?.name || '?')}</p>
    <div class="menu">
      <button data-a="play">${icon('vol')}Balancer dans le vocal</button>
      <button data-a="preview">${icon('play')}Écouter juste pour moi</button>
      <button data-a="fav">${icon('star')}${fav ? 'Retirer des favoris' : 'Ajouter aux favoris'}</button>
      ${mine ? `<button data-a="edit">${icon('dots')}Modifier</button><button data-a="del" class="danger">${icon('x')}Supprimer</button>` : ''}
    </div>`, (box, close) => {
    box.onclick = async (e) => {
      const a = e.target.closest('[data-a]')?.dataset.a; if (!a) return;
      if (a === 'play') { close(); playSound(id); }
      if (a === 'preview') { preview?.pause(); preview = new Audio(s.url); preview.volume = Math.min(1, s.volume * 0.8); preview.play().catch(() => toast('Lecture bloquée par le navigateur.', 'err')); }
      if (a === 'fav') {
        close();
        try { const r = await api(`/api/g/${S.guild.id}/sounds/${id}/fav`, { method: 'POST' }); S.favorites = r.favorites; renderBoard(); toast(r.favorite ? 'Ajouté aux favoris.' : 'Retiré des favoris.'); } catch (err) { toast(esc(err.message), 'err'); }
      }
      if (a === 'edit') { close(); editSoundSheet(s); }
      if (a === 'del') {
        if (e.target.closest('[data-a]').dataset.sure !== '1') { const b = e.target.closest('[data-a]'); b.dataset.sure = '1'; b.lastChild.textContent = 'Sûr ? Touche encore pour supprimer'; return; }
        close();
        try { await api(`/api/g/${S.guild.id}/sounds/${id}`, { method: 'DELETE' }); toast(`<b>${esc(s.name)}</b> supprimé.`); } catch (err) { toast(esc(err.message), 'err'); }
      }
    };
  });
}

const catOptions = () => [...new Set(S.sounds.map((s) => s.category))].map((c) => `<option value="${esc(c)}">`).join('');

function editSoundSheet(s) {
  sheet(`<h3>Modifier</h3><p class="lead">${esc(s.name)}</p>
    <form class="f" id="ef">
      <label>Nom<input type="text" name="name" maxlength="40" required value="${esc(s.name)}"></label>
      <label>Catégorie<input type="text" name="category" maxlength="24" list="cats" value="${esc(s.category)}"><datalist id="cats">${catOptions()}</datalist></label>
      <label>Volume <span id="vv">${Math.round(s.volume * 100)} %</span><input type="range" name="volume" min="5" max="200" value="${Math.round(s.volume * 100)}"></label>
      <div class="actions"><button type="button" class="btn ghost" data-close>Annuler</button><button class="btn">Enregistrer</button></div>
    </form>`, (box, close) => {
    const f = $('#ef', box);
    const r = f.volume; const upd = () => { $('#vv', box).textContent = `${r.value} %`; r.style.setProperty('--p', `${(r.value - 5) / 1.95}%`); }; r.oninput = upd; upd();
    f.onsubmit = async (e) => {
      e.preventDefault();
      try { await api(`/api/g/${S.guild.id}/sounds/${s.id}`, { method: 'PATCH', body: { name: f.name.value, category: f.category.value, volume: r.value / 100 } }); close(); toast('Enregistré.', 'ok'); } catch (err) { toast(esc(err.message), 'err'); }
    };
  });
}

function addSoundSheet() {
  let mode = 'file'; let file = null;
  sheet(`<h3>Nouveau son</h3><p class="lead">Fichier audio ou vidéo, ou un bout de YouTube, TikTok… ${S.limits.maxSeconds || 30} s max, volume égalisé tout seul.</p>
    <form class="f" id="af">
      <div class="seg"><button type="button" class="on" data-m="file">Fichier</button><button type="button" data-m="url">Lien</button></div>
      <label class="drop" id="drop"><input type="file" name="file" accept="audio/*,video/*,.mp3,.wav,.ogg,.m4a,.opus,.webm,.mp4"><b>Choisir un fichier</b><span>ou le glisser ici</span></label>
      <label hidden id="urlRow">Lien<input type="url" name="url" placeholder="https://youtube.com/watch?v=…" inputmode="url"></label>
      <label>Nom<input type="text" name="name" maxlength="40" placeholder="Ex. Bruh" required></label>
      <label>Catégorie<input type="text" name="category" maxlength="24" list="cats" placeholder="Mèmes" value="${esc(S.cat !== '★' && S.cat !== '♥' ? S.cat : '')}"><datalist id="cats">${catOptions()}</datalist></label>
      <div class="row"><label>Début<input type="text" name="start" placeholder="0:00" inputmode="numeric"></label><label>Fin<input type="text" name="end" placeholder="0:05" inputmode="numeric"></label></div>
      <div class="actions"><button type="button" class="btn ghost" data-close>Annuler</button><button class="btn" id="go">Ajouter</button></div>
    </form>`, (box, close) => {
    const f = $('#af', box); const drop = $('#drop', box);
    $('.seg', box).onclick = (e) => {
      const b = e.target.closest('[data-m]'); if (!b) return;
      mode = b.dataset.m;
      for (const x of $('.seg', box).children) x.classList.toggle('on', x === b);
      drop.hidden = mode !== 'file'; $('#urlRow', box).hidden = mode !== 'url';
    };
    const setFile = (fl) => {
      file = fl; if (!fl) return;
      drop.classList.add('has'); drop.querySelector('b').textContent = fl.name; drop.querySelector('span').textContent = `${(fl.size / 1048576).toFixed(1)} Mo`;
      if (!f.name.value) f.name.value = fl.name.replace(/\.[^.]+$/, '').slice(0, 40);
    };
    f.file.onchange = () => setFile(f.file.files[0]);
    drop.ondragover = (e) => { e.preventDefault(); };
    drop.ondrop = (e) => { e.preventDefault(); setFile(e.dataTransfer.files[0]); };
    f.onsubmit = async (e) => {
      e.preventDefault();
      const fd = new FormData();
      if (mode === 'file') { if (!file) return toast('Choisis un fichier.', 'err'); fd.append('file', file); } else {
        if (!/^https?:\/\//.test(f.url.value)) return toast('Colle un lien valide.', 'err'); fd.append('url', f.url.value);
      }
      for (const k of ['name', 'category', 'start', 'end']) fd.append(k, f[k].value.trim());
      const go = $('#go', box); go.disabled = true; go.innerHTML = '<span class="spin"></span>Ça mouline…';
      try { const s = await api(`/api/g/${S.guild.id}/sounds`, { method: 'POST', form: fd }); close(); toast(`<b>${esc(s.name)}</b> ajouté. Fais péter.`, 'ok'); } catch (err) { toast(esc(err.message), 'err', 5000); go.disabled = false; go.textContent = 'Ajouter'; }
    };
  });
}

function pickGuild() {
  if (S.guilds.length < 2) return toast(`Pogzou n’est que sur <b>${esc(S.guild.name)}</b>.`);
  sheet(`<h3>Serveur</h3><div class="glist">${S.guilds.map((g) => `<button data-g="${esc(g.id)}">${g.icon ? `<img src="${esc(g.icon)}" alt="">` : `<span class="gi">${esc(g.name[0])}</span>`}${esc(g.name)}</button>`).join('')}</div>`, (box, close) => {
    box.onclick = (e) => { const b = e.target.closest('[data-g]'); if (b) { close(); openGuild(b.dataset.g).catch((err) => toast(esc(err.message), 'err')); } };
  });
}

function accountMenu() {
  sheet(`<h3>${esc(S.user.name)}</h3><p class="lead">${S.meG.admin ? 'Admin du serveur' : 'Membre'}</p><div class="menu">
    ${S.state.connected ? `<button data-a="leave">${icon('x')}Faire partir Pogzou du vocal</button>` : `<button data-a="join">${icon('vol')}Faire venir Pogzou</button>`}
    <a class="btn ghost full" href="${esc(S.invite)}" target="_blank" rel="noopener" style="margin:6px 0">Ajouter Pogzou à un autre serveur</a>
    <button data-a="out" class="danger">Se déconnecter</button></div>`, (box, close) => {
    box.onclick = (e) => {
      const a = e.target.closest('[data-a]')?.dataset.a; if (!a) return; close();
      if (a === 'out') logout(); else control(a);
    };
  });
}

// ───────── Lecteur ─────────
function renderPlayer() {
  const el = $('#side'); if (!el) return;
  const st = S.state; const c = st.current;
  if (!el.dataset.ready) {
    el.dataset.ready = '1';
    el.innerHTML = `<div class="np" id="np"></div>
      <form class="addq" id="addq"><label class="search">${icon('search')}<input id="qq" type="search" placeholder="Lien ou recherche (tout passe)" autocomplete="off" enterkeyhint="go"></label><button class="btn" id="qgo" aria-label="Ajouter">${icon('plus')}</button></form>
      <div class="qh"><span id="qcount"></span><span><button id="shuf">Mélanger</button> · <button id="clr">Vider</button></span></div>
      <ul class="q" id="q"></ul>`;
    $('#addq').onsubmit = async (e) => {
      e.preventDefault();
      const v = $('#qq').value.trim(); if (!v) return;
      const b = $('#qgo'); b.disabled = true; b.innerHTML = '<span class="spin"></span>';
      const t = toast(`<span class="spin"></span>Je cherche « ${esc(v.slice(0, 60))} »…`, '', 30000);
      try { await api(`/api/g/${S.guild.id}/play`, { method: 'POST', body: { query: v } }); $('#qq').value = ''; } catch (err) { toast(esc(err.message), 'err', 5000); }
      t.remove(); b.disabled = false; b.innerHTML = icon('plus');
    };
    $('#shuf').onclick = () => control('shuffle');
    $('#clr').onclick = () => control('clear');
    $('#q').onclick = (e) => {
      const b = e.target.closest('[data-a]'); if (!b) return;
      control(b.dataset.a, b.closest('li').dataset.id);
    };
  }
  $('#np').innerHTML = `
    <div class="art ${c?.thumbnail ? '' : 'none'}" ${c?.thumbnail ? `style="background-image:url('${esc(c.thumbnail)}')"` : ''}>${c?.thumbnail ? '' : icon('music')}</div>
    <h2>${c ? `<a href="${esc(c.url)}" target="_blank" rel="noopener">${esc(c.title)}</a>` : 'Rien ne joue'}</h2>
    <div class="sub">${c ? `${st.loading ? 'Chargement… · ' : ''}${esc(c.uploader || c.source || '')}${c.uploader || c.source ? ' · ' : ''}par ${esc(c.requester?.name)}` : 'Colle un lien en dessous. Podcast, vidéo de 3 h, live : tout passe.'}</div>
    <div class="seek"><input type="range" id="seek" min="0" max="1000" value="0" ${!c || c.live ? 'disabled' : ''} aria-label="Position"><div class="times"><span id="tpos">0:00</span><span>${c ? fmt(c.duration) : '0:00'}</span></div></div>
    <div class="ctl">
      <button class="ib ${st.loop !== 'off' ? 'on' : ''}" id="loop" title="Boucle : ${{ off: 'non', queue: 'file', track: 'morceau' }[st.loop]}">${icon('loop')}${st.loop === 'track' ? '<small>1</small>' : ''}</button>
      <button class="ib" id="prev" ${!c && !st.hasHistory ? 'disabled' : ''} title="Précédent">${icon('prev')}</button>
      <button class="ib big" id="pp" ${!c ? 'disabled' : ''} title="${st.paused ? 'Lecture' : 'Pause'}">${icon(st.paused || !c ? 'play' : 'pause')}</button>
      <button class="ib" id="next" ${!c ? 'disabled' : ''} title="Suivant">${icon('next')}</button>
      <button class="ib" id="stop" ${!c && !st.queueLength ? 'disabled' : ''} title="Tout arrêter">${icon('stop')}</button>
    </div>
    <div class="volrow">${icon('vol')}<input type="range" id="vol" min="0" max="150" value="${Math.round(st.volume * 100)}" aria-label="Volume"><span id="vval">${Math.round(st.volume * 100)}%</span></div>`;
  $('#loop').onclick = () => control('loop');
  $('#prev').onclick = () => control('prev');
  $('#pp').onclick = () => control('pause');
  $('#next').onclick = () => control('skip');
  $('#stop').onclick = () => control('stop');
  const vol = $('#vol');
  const vp = () => { vol.style.setProperty('--p', `${vol.value / 1.5}%`); $('#vval').textContent = `${vol.value}%`; };
  vp();
  let vt; vol.oninput = () => { vp(); clearTimeout(vt); vt = setTimeout(() => control('volume', vol.value / 100), 150); };
  const seek = $('#seek');
  seek.oninput = () => { S.seeking = true; const d = c?.duration || 0; $('#tpos').textContent = fmt((seek.value / 1000) * d); seek.style.setProperty('--p', `${seek.value / 10}%`); };
  seek.onchange = () => { S.seeking = false; control('seek', (seek.value / 1000) * (c?.duration || 0)); };
  tick();

  $('#qcount').textContent = st.queueLength ? `À suivre · ${st.queueLength} · ${fmt(st.queueDuration)}` : 'À suivre';
  $('#shuf').parentElement.hidden = st.queueLength < 1;
  $('#q').innerHTML = st.queue.length ? st.queue.map((t, i) => `<li data-id="${esc(t.id)}">
      <span class="k">${i + 1}</span><span class="th" ${t.thumbnail ? `style="background-image:url('${esc(t.thumbnail)}')"` : ''}></span>
      <span><div class="t">${esc(t.title)}</div><div class="s">${fmt(t.duration)} · ${esc(t.requester?.name)}</div></span>
      <span class="a"><button data-a="jump" title="Jouer maintenant">${icon('play')}</button><button data-a="remove" title="Retirer">${icon('x')}</button></span>
    </li>`).join('') + (st.queueLength > st.queue.length ? `<li><span></span><span></span><span class="s">… et ${st.queueLength - st.queue.length} autres</span></li>` : '')
    : '<div class="qempty">File vide. Comme ta vie sociale.</div>';
  renderMini();
  const b = $('#stopSounds'); if (b && !st.soundsPlaying?.length && !S.playing.size) b.hidden = true;
}

function position() {
  const st = S.state; if (!st?.current) return 0;
  const p = st.position + (st.paused || st.loading ? 0 : (Date.now() - st.at) / 1000);
  return st.current.duration ? Math.min(p, st.current.duration) : p;
}

function tick() {
  const st = S.state; const c = st?.current;
  const p = position();
  if (!S.seeking && $('#seek') && c) {
    const v = c.duration ? (p / c.duration) * 1000 : 0;
    $('#seek').value = v; $('#seek').style.setProperty('--p', `${v / 10}%`);
    $('#tpos').textContent = fmt(p);
  }
  const pb = $('#mini .pb i'); if (pb && c?.duration) pb.style.width = `${(p / c.duration) * 100}%`;
}
setInterval(tick, 500);

function renderMini() {
  const m = $('#mini'); if (!m) return;
  const c = S.state?.current;
  m.hidden = !c || S.tab === 'lecteur';
  if (!c) return;
  m.innerHTML = `<span class="th" ${c.thumbnail ? `style="background-image:url('${esc(c.thumbnail)}')"` : ''}></span>
    <div class="t"><b>${esc(c.title)}</b><span>${S.state.paused ? 'En pause' : fmt(c.duration)}</span></div>
    <button class="ib" data-a="pp">${icon(S.state.paused ? 'play' : 'pause')}</button><button class="ib" data-a="next">${icon('next')}</button>`;
  m.querySelector('[data-a=pp]').onclick = () => control('pause');
  m.querySelector('[data-a=next]').onclick = () => control('skip');
}

boot();
