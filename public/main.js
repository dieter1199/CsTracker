
const STORAGE_KEY = 'cs_tracker_items_v7';
const currencyMap = { '1': 'USD', '2': 'GBP', '3': 'EUR', '5': 'RUB' };
const META_TTL_MS = 3 * 24 * 60 * 60 * 1000;

let items = [];
let EXPANDED_GROUP = null;
const lookupPending = new Set();

function loadItems() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      items = JSON.parse(raw);
    } else {
      const old = localStorage.getItem('cs_tracker_items_v6') || localStorage.getItem('cs_tracker_items_v5') || localStorage.getItem('cs_tracker_items_v4') || localStorage.getItem('cs_tracker_items_v3') || localStorage.getItem('cs_tracker_items_v2') || localStorage.getItem('cs_tracker_items_v1');
      items = old ? JSON.parse(old) : [];
      items = items.map(x => ({
        id: x.id || Math.random().toString(36).slice(2),
        name: x.name || '',
        date: x.date || '',
        qty: Number.isFinite(x.qty) ? x.qty : parseInt(x.qty, 10) || 0,
        unitPaid: Number.isFinite(x.unitPaid) ? x.unitPaid : parseFloat(String(x.unitPaid).replace(',', '.')) || 0,
        appid: x.appid || 730,
        currency: x.currency || '3',
        currentPrice: typeof x.currentPrice === 'number' ? x.currentPrice : null,
        lastUpdated: x.lastUpdated || null,
        image: x.image || null,
        rarity: x.rarity || null,
        is_container: !!x.is_container,
        category: x.category || null,
        metaAt: x.metaAt || 0
      }));
      saveItems();
    }
  } catch { items = []; }
}
function saveItems(){ localStorage.setItem(STORAGE_KEY, JSON.stringify(items)); }
function fmtCurrency(num, currency = 'EUR'){ try { return new Intl.NumberFormat('de-DE', { style:'currency', currency }).format(num || 0);} catch { return `€${(num||0).toFixed(2)}`; } }

function normalizeRarity(r) {
  if (!r) return null;
  const s = String(r).toLowerCase();
  if (s.includes('consumer')) return 'consumer';
  if (s.includes('industrial')) return 'industrial';
  if (s.includes('mil-spec')) return 'mil-spec';
  if (s.includes('restricted')) return 'restricted';
  if (s.includes('classified')) return 'classified';
  if (s.includes('covert')) return 'covert';
  if (s.includes('extraordinary')) return 'extraordinary';
  if (s.includes('contraband')) return 'contraband';
  return null;
}
function isLikelyContainerName(name=''){ const s = String(name).toLowerCase(); return /case|capsule|container|package/.test(s); }
function gradientFor(it) {
  const gray = 'linear-gradient(135deg,#4b5563 0%,#9ca3af 70%)';
  // Use category if set
  if (it.category === 'container' || it.is_container || isLikelyContainerName(it.name)) return 'linear-gradient(135deg,#0f5a2e 0%,#22c55e 70%)';
  const r = normalizeRarity(it.rarity);
  switch (r) {
    case 'consumer':      return 'linear-gradient(135deg,#93a5b1 0%,#bac8d9 70%)';
    case 'industrial':    return 'linear-gradient(135deg,#3e7bb0 0%,#5798d1 70%)';
    case 'mil-spec':      return 'linear-gradient(135deg,#2d48b6 0%,#4262e4 70%)';
    case 'restricted':    return 'linear-gradient(135deg,#5d2db5 0%,#723bdb 70%)';
    case 'classified':    return 'linear-gradient(135deg,#a61bb5 0%,#cd29da 70%)';
    case 'covert':        return 'linear-gradient(135deg,#b33232 0%,#dc4444 70%)';
    case 'extraordinary': return 'linear-gradient(135deg,#b58900 0%,#eab308 70%)';
    case 'contraband':    return 'linear-gradient(135deg,#d97706 0%,#f97316 70%)';
    default:              return gray;
  }
}

async function fetchPrice(appid, name, currencyCode) {
  const params = new URLSearchParams({ appid: String(appid||'730'), currency: String(currencyCode||'3'), name });
  const res = await fetch(`/api/price?${params.toString()}`);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data = await res.json();
  if (!data.ok || !data.steam_raw?.success) throw new Error(data.error || 'Keine Preisdaten');
  return data.median_price_num ?? data.lowest_price_num ?? null;
}
async function fetchMeta(appid, name, currencyCode) {
  const params = new URLSearchParams({ appid: String(appid||'730'), name, currency: String(currencyCode||'3') });
  const res = await fetch(`/api/itemmeta?${params.toString()}`);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data = await res.json();
  return { image: data.image || null, rarity: data.rarity || null, is_container: !!data.is_container, category: data.category || null };
}
async function searchCatalog({ q='', category='', weapon='', exterior='', limit=20 }) {
  const params = new URLSearchParams({ q, category, weapon, exterior, limit });
  const res = await fetch(`/api/catalog/search?${params.toString()}`);
  if (!res.ok) throw new Error('Catalog search failed');
  return res.json();
}
async function fetchCatalogExact(name){
  const res = await fetch('/api/catalog/find?name=' + encodeURIComponent(name));
  if (!res.ok) return null;
  const data = await res.json();
  if (!data?.ok || !data.found) return null;
  return data.item;
}

async function catalogStats(){
  const res = await fetch('/api/catalog/stats');
  if (!res.ok) return { ok:false };
  return res.json();
}

async function loadStarter(){
  const res = await fetch('/api/catalog/load_starter', { method:'POST' });
  if (!res.ok) throw new Error('Starter load failed');
  return res.json();
}


async function deepPrepare(maxPages){ 
  const res = await fetch('/api/catalog/deep_prepare', { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ maxPages }) });
  if (!res.ok) throw new Error('deep_prepare failed');
  return res.json();
}
async function deepRun(steps){
  const res = await fetch('/api/catalog/deep_run', { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ steps }) });
  if (!res.ok) throw new Error('deep_run failed');
  return res.json();
}
async function deepStatus(){
  const res = await fetch('/api/catalog/deep_status');
  if (!res.ok) throw new Error('deep_status failed');
  return res.json();
}
function setDeepStatus(msg){ const el = document.getElementById('deepStatus'); if (el) el.textContent = msg; }

async function refreshCatalog(){
  const res = await fetch('/api/catalog/refresh', { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({}) });
  if (!res.ok) throw new Error('Catalog refresh failed');
  return res.json();
}

// Spinner SVG
function spinner(){ return `<svg class="animate-spin" viewBox="0 0 24 24" width="20" height="20"><circle cx="12" cy="12" r="10" stroke="white" stroke-opacity="0.25" stroke-width="4" fill="none"/><path d="M22 12a10 10 0 0 1-10 10" stroke="white" stroke-width="4" stroke-linecap="round" fill="none"/></svg>`; }


async function ensureVisualsFromCatalog(it){
  if (!it) return;
  if (it.rarity && (it.category || it.is_container)) return;
  const key = it.id || it.name;
  if (lookupPending.has(key)) return;
  lookupPending.add(key);
  try {
    const found = await fetchCatalogExact(it.name);
    if (found) {
      it.image = normalizeImageUrl(found.image);
      it.rarity = it.rarity || found.rarity || null;
      it.category = it.category || found.category || null;
      if (it.category === 'container') it.is_container = true;
      it.metaAt = Date.now();
      saveItems();
      render();
    }
  } catch (e) {
    // ignore
  } finally {
    lookupPending.delete(key);
  }
}

// ===== Grouping (safe, syntax-solid) =====
function mkGroupKey(it){
  const app = String(it.appid || '730');
  const nm  = String((it.name || '')).toLowerCase();
  const cur = String(it.currency || '3');
  return app + '::' + cur + '::' + nm;
}

function groupItemsForRender(list){
  const map = new Map();
  for (const it of list){
    const key = mkGroupKey(it);
    let g = map.get(key);
    if (!g){
      g = { key, name: it.name, appid: it.appid||730, currency: it.currency||'3',
            image: it.image||null, rarity: it.rarity||null, is_container: !!it.is_container,
            category: it.category||null, purchases: [], metaAt: it.metaAt||0, lastUpdated: it.lastUpdated||0 };
      map.set(key, g);
    }
    g.purchases.push(it);
    if ((it.metaAt||0) > (g.metaAt||0)) {
      g.image = it.image || g.image;
      g.rarity = it.rarity || g.rarity;
      g.category = it.category || g.category;
      g.is_container = (typeof it.is_container==='boolean') ? it.is_container : g.is_container;
      g.metaAt = it.metaAt||0;
    }
    if ((it.lastUpdated||0) > (g.lastUpdated||0)) g.lastUpdated = it.lastUpdated||0;
  }
  const groups = [];
  for (const g of map.values()){
    let totalQty = 0, sumPaid = 0;
    let curPrice = null;
    for (const p of g.purchases){
      totalQty += (p.qty||0);
      sumPaid += (p.qty||0) * (p.unitPaid||0);
      if (typeof p.currentPrice === 'number') curPrice = p.currentPrice;
    }
    g.totalQty = totalQty;
    g.totalPaid = sumPaid;
    g.avgUnitPaid = totalQty > 0 ? (sumPaid / totalQty) : 0;
    g.currentPrice = curPrice;
    g.currentValue = (typeof curPrice === 'number') ? (curPrice * totalQty) : null;
    g.pl = (g.currentValue !== null) ? (g.currentValue - sumPaid) : null;
    groups.push(g);
  }
  return groups;
}

function subPurchaseHtml(p, g, cur){
  var pv = (p.qty||0) * (p.unitPaid||0);
  var cv = (typeof p.currentPrice === 'number') ? (p.qty||0) * p.currentPrice : null;
  var ppl = (cv !== null) ? (cv - pv) : null;
  var cvText = (cv !== null) ? fmtCurrency(cv, cur) : '—';
  var pplText = (ppl !== null ? (ppl >= 0 ? '+' : '−') + ' ' + fmtCurrency(Math.abs(ppl), cur) : '—');
  var pplClass = (ppl !== null ? (ppl >= 0 ? 'text-emerald-400' : 'text-rose-300') : '');
  return ''
    + '<div class=\"rounded-2xl border border-white/20 bg-slate-900/20 p-4\">'
    +   '<div class=\"flex items-start justify-between\">'
    +     '<div><div class=\"font-semibold\">' + (g.name||'') + '</div>'
    +     '<div class=\"text-xs text-white/80\">Bought on: ' + (p.date||'—') + '</div></div>'
    +     '<div class=\"text-right\"><div class=\"text-xl font-bold\">' + (p.qty||0) + '</div>'
    +     '<div class=\"text-xs text-white/80\">Amount</div></div>'
    +   '</div>'
    +   '<div class=\"grid grid-cols-1 sm:grid-cols-2 gap-3 mt-3\">'
    +     '<div class=\"panel rounded-2xl px-4 py-3\"><div class=\"text-xs text-white/80\">purchase price each:</div>'
    +       '<div class=\"text-xl font-semibold\">' + fmtCurrency(p.unitPaid||0, cur) + '</div></div>'
    +     '<div class=\"panel rounded-2xl px-4 py-3\"><div class=\"text-xs text-white/80\">Total Purchase Value:</div>'
    +       '<div class=\"text-xl font-semibold\">' + fmtCurrency(pv, cur) + '</div></div>'
    +     '<div class=\"col-span-1 sm:col-span-2 h-px bg-white/30\"></div>'
    +     '<div class=\"panel rounded-2xl px-4 py-3\"><div class=\"text-xs text-white/80\">Current Price:</div>'
    +       '<div class=\"text-xl font-semibold\">' + (typeof p.currentPrice === 'number' ? fmtCurrency(p.currentPrice, cur) : '—') + '</div></div>'
    +     '<div class=\"panel rounded-2xl px-4 py-3\"><div class=\"text-xs text-white/80\">Total Current Value:</div>'
    +       '<div class=\"text-xl font-semibold\">' + cvText + '</div></div>'
    +   '</div>'
    +   '<div class=\"rounded-2xl px-4 py-3 mt-3 bg-slate-900/30 backdrop-blur-sm border border-white/20 shadow-inner\">'
    +     '<div class=\"text-xs text-white/90 mb-1\">Profit / Loss:</div>'
    +     '<div class=\"text-xl font-bold ' + pplClass + '\">' + pplText + '</div>'
    +   '</div>'
    +   '<div class=\"mt-3 flex items-center gap-3 text-white/90\">'
    +     '<button class=\"hover:text-white\" title=\"Refresh\" data-action=\"refresh\" data-id=\"' + (p.id||'') + '\">⟳</button>'
    +     '<button class=\"hover:text-white\" title=\"Edit\" data-action=\"edit\" data-id=\"' + (p.id||'') + '\">✎</button>'
    +     '<button class=\"hover:text-rose-200 text-rose-100\" title=\"Löschen\" data-action=\"delete\" data-id=\"' + (p.id||'') + '\">🗑</button>'
    +   '</div>'
    + '</div>';
}

function groupCardHtml(g){
  var cur = currencyMap[g.currency] || 'EUR';
  var totalPaid = g.totalPaid;
  var currentVal = (typeof g.currentValue === 'number') ? g.currentValue : null;
  var pl = (currentVal !== null) ? (currentVal - totalPaid) : null;
  var plText = (pl !== null ? (pl >= 0 ? '+' : '−') + ' ' + fmtCurrency(Math.abs(pl), cur) : '—');
  var plClass = (pl !== null ? (pl >= 0 ? 'text-emerald-400' : 'text-rose-300') : '');
  var priceLabel = (g.purchases.length > 1 ? 'Average purchase price each' : 'purchase price each');
  var totalPaidLabel = (g.purchases.length > 1 ? 'Average Total Purchase Value' : 'Total Purchase Value');

  var topLine = '';
  if (g.purchases.length > 1){
    topLine = '<div class=\"text-sm text-white/80\">'
            + '<span class=\"text-rose-100\">' + g.purchases.length + ' Different Purchases</span>'
            + '<button class=\"ml-2 underline decoration-dotted hover:text-white\" data-action=\"toggleGroup\" data-key=\"' + g.key + '\">View</button>'
            + '</div>';
  } else {
    var only = g.purchases[0];
    topLine = '<div class=\"text-sm text-white/80\">Bought on: ' + (only.date||'—') + '</div>';
  }

  var subHtml = '';
  if (EXPANDED_GROUP === g.key && g.purchases.length > 1){
    for (var i=0;i<g.purchases.length;i++){
      subHtml += subPurchaseHtml(g.purchases[i], g, cur);
    }
  }

  return ''
    + '<div class=\"flex\">'
    +   '<div class=\"w-40 sm:w-48 p-4 flex flex-col\">'
    +     '<div class=\"relative flex-1 rounded-2xl bg-white/10 border border-white/20 overflow-hidden\">'
    +       (g.image ? ('<img src=\"' + g.image + '\" class=\"w-full h-full object-contain\" />') : '<div class=\"img-fallback hidden text-xs text-white/70\">Kein Bild</div>')
    +     '</div>'
    +     '<div class=\"mt-3 flex items-center gap-3 text-white/90\">'
    +       '<button class=\"hover:text-white\" title=\"Refresh\" data-action=\"refresh-group\" data-key=\"' + g.key + '\">⟳</button>'
    +       (g.purchases.length===1 ? ('<button class=\"hover:text-white\" title=\"Edit\" data-action=\"edit\" data-id=\"' + (g.purchases[0].id||'') + '\">✎</button>') : '')
    +       (g.purchases.length===1 ? ('<button class=\"hover:text-rose-200 text-rose-100\" title=\"Löschen\" data-action=\"delete\" data-id=\"' + (g.purchases[0].id||'') + '\">🗑</button>') : '')
    +     '</div>'
    +   '</div>'

    +   '<div class=\"flex-1 p-4 sm:p-6\">'
    +     '<div class=\"flex items-start justify-between gap-3\">'
    +       '<div>'
    +         '<div class=\"text-xl sm:text-2xl font-semibold\">' + (g.name||'') + '</div>'
    +         topLine
    +       '</div>'
    +       '<div class=\"text-right\"><div class=\"text-2xl font-bold\">' + (g.totalQty||0) + '</div><div class=\"text-xs text-white/80\">Amount</div></div>'
    +     '</div>'

    +     '<div class=\"grid grid-cols-1 sm:grid-cols-2 gap-3 mt-6\">'
    +       '<div class=\"panel rounded-2xl px-4 py-3\"><div class=\"text-xs text-white/80\">' + priceLabel + ':</div>'
    +         '<div class=\"text-xl font-semibold\">' + fmtCurrency((g.purchases.length>1?g.avgUnitPaid:(g.purchases[0].unitPaid||0)), cur) + '</div></div>'
    +       '<div class=\"panel rounded-2xl px-4 py-3\"><div class=\"text-xs text-white/80\">' + totalPaidLabel + ':</div>'
    +         '<div class=\"text-xl font-semibold\">' + fmtCurrency(totalPaid, cur) + '</div></div>'
    +       '<div class=\"col-span-1 sm:col-span-2 h-px bg-white/30\"></div>'
    +       '<div class=\"panel rounded-2xl px-4 py-3\"><div class=\"text-xs text-white/80\">Current Price:</div>'
    +         '<div class=\"text-xl font-semibold\">' + (typeof g.currentPrice === 'number' ? fmtCurrency(g.currentPrice, cur) : '—') + '</div></div>'
    +       '<div class=\"panel rounded-2xl px-4 py-3\"><div class=\"text-xs text-white/80\">Total Current Value:</div>'
    +         '<div class=\"text-xl font-semibold\">' + (currentVal!==null ? fmtCurrency(currentVal, cur) : '—') + '</div></div>'
    +     '</div>'

    +     '<div class=\"rounded-2xl px-4 py-4 mt-3 bg-slate-900/30 backdrop-blur-sm border border-white/20 shadow-inner\">'
    +       '<div class=\"text-xs text-white/90 mb-1\">Profit / Loss:</div>'
    +       '<div class=\"text-2xl font-bold ' + plClass + '\">' + plText + '</div>'
    +     '</div>'

    +     '<div class=\"text-xs text-white/70 mt-3\">last refreshed: ' + (g.lastUpdated ? new Date(g.lastUpdated).toLocaleString() : '—') + '</div>'

    +     (subHtml ? ('<div class=\"mt-6 space-y-4\">' + subHtml + '</div>') : '')
    +   '</div>'
    + '</div>';
}

function renderGrouped(){
  const grid = document.getElementById('cardsGrid');
  grid.innerHTML = '';
  const groups = groupItemsForRender(items);
  for (let i=0;i<groups.length;i++){
    const g = groups[i];
    const card = document.createElement('div');
    card.className = 'rounded-[28px] shadow overflow-hidden text-white relative';
    card.style.background = gradientFor(g);
    if (EXPANDED_GROUP === g.key) card.classList.add('sm:col-span-2');
    card.innerHTML = groupCardHtml(g);
    // mark expanded state on card + toggle button label
    if (EXPANDED_GROUP === g.key && g.purchases.length > 1) {
      try {
        card.setAttribute('data-expanded','1');
        const tbtn = card.querySelector('[data-action="toggleGroup"]');
        if (tbtn) tbtn.textContent = 'Hide';
      } catch(e){}
    } else {
      card.removeAttribute('data-expanded');
    }
    grid.appendChild(card);
    if (!g.rarity && !g.is_container && !g.category){
      const first = g.purchases[0];
      if (first) ensureVisualsFromCatalog(first);
    }
    if (EXPANDED_GROUP === g.key){
      try { setTimeout(() => card.scrollIntoView({behavior:'smooth', block:'center'}), 60); } catch(e){}
    }
  }
  renderTotals();
}

function __renderOriginal(){
  const grid = document.getElementById('cardsGrid');
  grid.innerHTML = '';

  for (const it of items) {
    const cur = currencyMap[it.currency] || 'EUR';
    const totalPaid = it.qty * it.unitPaid;
    const currentVal = (typeof it.currentPrice === 'number') ? it.qty * it.currentPrice : null;
    const pl = currentVal !== null ? (currentVal - totalPaid) : null;

    const card = document.createElement('div');
    card.className = "rounded-[28px] shadow overflow-hidden text-white relative";
    card.style.background = gradientFor(it);

    card.innerHTML = `
      <div class="flex">
        <div class="w-40 sm:w-48 p-4 flex flex-col">
          <div class="relative flex-1 rounded-xl bg-white/10 border border-white/20 overflow-hidden flex items-center justify-center">
            <div class="absolute inset-0 flex items-center justify-center ${it.image ? 'hidden' : ''}">${spinner()}</div>
            ${it.image
              ? `<img loading="lazy" src="${normalizeImageUrl(it.image)}" alt="${it.name}" style="opacity:0;transition:opacity .3s;" onload="this.style.opacity=1;this.previousElementSibling?.remove();" onerror="this.style.display='none'; this.previousElementSibling?.remove(); this.parentElement.querySelector('.img-fallback')?.classList.remove('hidden');" class="w-full h-full object-contain"><div class='img-fallback hidden text-xs text-white/70'>Kein Bild</div>`
              : `<div class="w-full h-full animate-pulse bg-white/10"></div>`}
          </div>
          <div class="mt-3 flex items-center gap-3 text-white/90">
            <button class="hover:text-white" title="Refresh" data-action="refresh" data-id="${it.id}">${spinner().replace('animate-spin','')}</button>
            <button class="hover:text-white" title="Edit" data-action="edit" data-id="${it.id}">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none"><path d="M12 20h9" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><path d="M16.5 3.5a2.121 2.121 0 1 1 3 3L7 19l-4 1 1-4 12.5-12.5z" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/></svg>
            </button>
            <button class="hover:text-rose-200 text-rose-100" title="Löschen" data-action="delete" data-id="${it.id}">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none"><path d="M3 6h18" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><path d="M8 6V4h8v2" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" stroke="currentColor" stroke-width="2"/></svg>
            </button>
          </div>
        </div>

        <div class="w-px bg-white/30 my-4"></div>

        <div class="flex-1 p-4 sm:p-6">
          <div class="flex items-start justify-between gap-3">
            <div>
              <div class="text-xl sm:text-2xl font-semibold">${it.name}</div>
              <div class="text-[12px] sm:text-sm text-white/80">Bought on: ${it.date || '—'}</div>
            </div>
            <div class="text-right">
              <div class="text-2xl font-bold">${it.qty}</div>
              <div class="text-xs text-white/80">Amount</div>
            </div>
          </div>

          <div class="my-3 h-px bg-white/30"></div>

          <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div class="panel rounded-2xl px-4 py-3">
              <div class="text-xs text-white/80">purchase price each:</div>
              <div class="text-xl font-semibold">${fmtCurrency(it.unitPaid, cur)}</div>
            </div>
            <div class="panel rounded-2xl px-4 py-3">
              <div class="text-xs text-white/80">Total Purchase Value:</div>
              <div class="text-xl font-semibold">${fmtCurrency(totalPaid, cur)}</div>
            </div>

            <div class="col-span-1 sm:col-span-2 h-px bg-white/30"></div>

            <div class="panel rounded-2xl px-4 py-3">
              <div class="text-xs text-white/80">Current Price:</div>
              <div class="text-xl font-semibold">${typeof it.currentPrice === 'number' ? fmtCurrency(it.currentPrice, cur) : '—'}</div>
            </div>
            <div class="panel rounded-2xl px-4 py-3">
              <div class="text-xs text-white/80">Total Current Value:</div>
              <div class="text-xl font-semibold">${currentVal !== null ? fmtCurrency(currentVal, cur) : '—'}</div>
            </div>
          </div>

          <div class="rounded-2xl px-4 py-4 mt-3 bg-slate-900/30 backdrop-blur-sm border border-white/20 shadow-inner">
            <div class="text-xs text-white/90 mb-1">Profit / Loss:</div>
            <div class="text-2xl font-bold ${pl !== null ? (pl >= 0 ? 'text-emerald-300' : 'text-rose-200') : 'text-white'}">
              ${pl !== null ? (pl >= 0 ? '+ ' : '− ') + fmtCurrency(Math.abs(pl), cur) : '—'}
            </div>
          </div>

          <div class="mt-2 text-[11px] text-white/70 text-right sm:text-left">
            last refreshed: ${it.lastUpdated ? new Date(it.lastUpdated).toLocaleString() : '—'}
          </div>
        </div>
      </div>
    `;
    grid.appendChild(card);
    if (!it.rarity && !it.is_container && !it.category) ensureVisualsFromCatalog(it);
  }

  // Totals
  let paid = 0, value = 0;
  for (const it of items) {
    paid += it.qty * it.unitPaid;
    if (typeof it.currentPrice === 'number') value += it.qty * it.currentPrice;
  }
  document.getElementById('sumPaid').textContent = fmtCurrency(paid);
  document.getElementById('sumValue').textContent = fmtCurrency(value);
}

// ===== Suggestions UI =====
function showSuggest(el, items, onPick) {
  const box = el.nextElementSibling;
  if (!box) return;
  box.innerHTML = '';
  if (!items || !items.length) { box.classList.add('hidden'); return; }
  for (const it of items) {
    const row = document.createElement('div');
    row.className = 'suggest-item flex items-center gap-2';
    row.innerHTML = `${it.image ? `<img src="${it.image}" class="w-6 h-6 object-contain">` : ''}<span>${it.name}</span>`;
    row.addEventListener('click', () => { onPick(it); box.classList.add('hidden'); });
    box.appendChild(row);
  }
  box.classList.remove('hidden');
}
function hideSuggest(el){ const box = el.nextElementSibling; if (box) box.classList.add('hidden'); }

let weaponBases = new Set();
async function bootstrapCatalogInfo() {
  try {
    const stats = await catalogStats();
    const el = document.getElementById('catalogInfo');
    if (stats?.ok) {
      el.textContent = `Catalog: ${stats.count} Items · Aktualisiert: ${stats.updatedAt ? new Date(stats.updatedAt).toLocaleDateString() : '—'}`;
    } else if (el) el.textContent = 'Catalog: —';
    // get weapon bases
    const resp = await searchCatalog({ category:'weapon', q:'', limit:50 });
    const arr = resp.items || [];
    weaponBases = new Set(arr.map(i => i.weapon_base).filter(Boolean));
  } catch {}
}



const el_deepCatalog=document.getElementById('deepCatalog'); if(el_deepCatalog) el_deepCatalog.addEventListener('click', async () => {
  const btn = document.getElementById('deepCatalog');
  const pages = parseInt(document.getElementById('deepPages').value || '12', 10);
  const steps = parseInt((document.getElementById('deepSteps')?document.getElementById('deepSteps').value:'') || '50', 10);
  btn.disabled = true; const prev = btn.textContent; btn.textContent = 'Crawle...';
  try {
    await deepPrepare(pages);
    let total = 0;
    for (let i=0;i<5;i++){ // 5 batches per click (steps each)
      const out = await deepRun(steps);
      total += out.added;
      setDeepStatus(`Deep: +${out.added} | total ${out.totalItems} | seed ${out.seedIndex+1} ${out.seedProgress ? '('+out.seedProgress.q+' '+out.seedProgress.page+'/'+out.seedProgress.pages+')' : ''}`);
      if (out.finished) break;
    }
    await bootstrapCatalogInfo();
    alert('Deep Catalog abgeschlossen oder Zwischenstand aktualisiert. Öffne Konsole für Details.');
  } catch (e) {
    alert('Deep Catalog Fehler: ' + e.message);
  } finally {
    btn.disabled = false; btn.textContent = prev;
  }
});


const el_loadStarter=document.getElementById('loadStarter'); if(el_loadStarter) el_loadStarter.addEventListener('click', async () => {
  const btn = document.getElementById('loadStarter');
  btn.disabled = true; const prev = btn.textContent; btn.textContent = 'Lade...';
  try {
    const out = await loadStarter();
    await bootstrapCatalogInfo();
    alert(`Starter geladen (${out.count} Einträge im Catalog).`);
  } catch (e) {
    alert('Starter laden fehlgeschlagen.');
  } finally {
    btn.disabled = false; btn.textContent = prev;
  }
});


const el_pullCatalog=document.getElementById('pullCatalog'); if(el_pullCatalog) el_pullCatalog.addEventListener('click', async () => {
  const btn = document.getElementById('pullCatalog');
  btn.disabled = true; const prev = btn.textContent; btn.textContent = 'Aktualisiere...';
  try {
    const out = await refreshCatalog();
    await bootstrapCatalogInfo();
    if (out.notes && out.notes.length) console.log('Catalog notes:', out.notes);
    alert(`Catalog aktualisiert (${out.count} Einträge).${'\nHinweise: '}\${(out.notes||[]).slice(0,3).join(' | ')}`);
  } catch (e) {
    alert('Aktualisierung fehlgeschlagen.');
  } finally {
    btn.disabled = false; btn.textContent = prev;
  }
});

const categoryEl = document.getElementById('category');
const weaponWrap = document.getElementById('weaponWrap');
const exteriorWrap = document.getElementById('exteriorWrap');
const weaponBaseEl = document.getElementById('weaponBase');
const weaponSuggest = document.getElementById('weaponSuggest');
const skinInput = document.getElementById('skinInput');
const skinSuggest = document.getElementById('skinSuggest');
const nameEl = document.getElementById('name');

categoryEl.addEventListener('change', () => {
  const v = categoryEl.value;
  if (v === 'weapon') { weaponWrap.classList.remove('hidden'); exteriorWrap.classList.remove('hidden'); }
  else { weaponWrap.classList.add('hidden'); exteriorWrap.classList.add('hidden'); }
});

weaponBaseEl.addEventListener('input', async () => {
  const q = weaponBaseEl.value.trim();
  const list = Array.from(weaponBases).filter(w => !q || w.toLowerCase().includes(q.toLowerCase())).slice(0, 20).map(w => ({ name: w }));
  showSuggest(weaponBaseEl, list, (it) => { weaponBaseEl.value = it.name; hideSuggest(weaponBaseEl); });
});

weaponBaseEl.addEventListener('focus', async () => {
  try {
    if (!weaponBases || weaponBases.size === 0) {
      const resp = await searchCatalog({ category: 'weapon', q: '', limit: 50 });
      const arr = resp.items || [];
      weaponBases = new Set(arr.map(i => i.weapon_base).filter(Boolean));
    }
    const list = Array.from(weaponBases).slice(0, 20).map(w => ({ name: w }));
    showSuggest(weaponBaseEl, list, (it) => { weaponBaseEl.value = it.name; hideSuggest(weaponBaseEl); });
  } catch {}
});

weaponBaseEl.addEventListener('blur', () => setTimeout(() => hideSuggest(weaponBaseEl), 150));

skinInput.addEventListener('input', async () => {
  const q = skinInput.value.trim();
  const category = categoryEl.value;
  const weapon = weaponBaseEl.value.trim();
  const exterior = document.getElementById('exterior').value;
  try {
    const resp = await searchCatalog({ q, category: category || '', weapon: (category==='weapon' && weapon) ? weapon : '', exterior: (category==='weapon' && exterior) ? exterior : '', limit: 25 });
    const items = (resp.items || []).map(x => ({ name: x.name, image: x.image, category: x.category, rarity: x.rarity }));
    showSuggest(skinInput, items, (it) => { nameEl.value = it.name; skinInput.value = it.name; setPicked(it); hideSuggest(skinInput); });
  } catch {}
});
skinInput.addEventListener('blur', () => setTimeout(() => hideSuggest(skinInput), 150));

nameEl.addEventListener('input', async () => {
  const q = nameEl.value.trim();
  try {
    const resp = await searchCatalog({ q, category: categoryEl.value || '', limit: 20 });
    const items = (resp.items || []).map(x => ({ name: x.name, image: x.image, category: x.category, rarity: x.rarity }));
    showSuggest(nameEl, items, (it) => { nameEl.value = it.name; setPicked(it); hideSuggest(nameEl); });
  } catch {}
});
nameEl.addEventListener('blur', () => setTimeout(() => hideSuggest(nameEl), 150));

// ===== Existing app (cards etc.) =====
function spinner(){ return `<svg class="animate-spin" viewBox="0 0 24 24" width="20" height="20"><circle cx="12" cy="12" r="10" stroke="white" stroke-opacity="0.25" stroke-width="4" fill="none"/><path d="M22 12a10 10 0 0 1-10 10" stroke="white" stroke-width="4" stroke-linecap="round" fill="none"/></svg>`; }

function parseFloatSafe(v){ return parseFloat(String(v).replace(',', '.')); }

function renderTotals() {
  let paid = 0, value = 0;
  for (const it of items) {
    paid += it.qty * it.unitPaid;
    if (typeof it.currentPrice === 'number') value += it.qty * it.currentPrice;
  }
  document.getElementById('sumPaid').textContent = fmtCurrency(paid);
  document.getElementById('sumValue').textContent = fmtCurrency(value);
}

async function fetchPrice(appid, name, currencyCode) {
  const params = new URLSearchParams({ appid: String(appid||'730'), currency: String(currencyCode||'3'), name });
  const res = await fetch(`/api/price?${params.toString()}`);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data = await res.json();
  if (!data.ok || !data.steam_raw?.success) throw new Error(data.error || 'Keine Preisdaten');
  return data.median_price_num ?? data.lowest_price_num ?? null;
}

async function fetchMeta(appid, name, currencyCode) {
  const params = new URLSearchParams({ appid: String(appid||'730'), name, currency: String(currencyCode||'3') });
  const res = await fetch(`/api/itemmeta?${params.toString()}`);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data = await res.json();
  return { image: data.image || null, rarity: data.rarity || null, is_container: !!data.is_container, category: data.category || null };
}


async function ensureVisualsFromCatalog(it){
  if (!it) return;
  if (it.rarity && (it.category || it.is_container)) return;
  const key = it.id || it.name;
  if (lookupPending.has(key)) return;
  lookupPending.add(key);
  try {
    const found = await fetchCatalogExact(it.name);
    if (found) {
      it.image = normalizeImageUrl(found.image);
      it.rarity = it.rarity || found.rarity || null;
      it.category = it.category || found.category || null;
      if (it.category === 'container') it.is_container = true;
      it.metaAt = Date.now();
      saveItems();
      render();
    }
  } catch (e) {
    // ignore
  } finally {
    lookupPending.delete(key);
  }
}

function render() {
  const grid = document.getElementById('cardsGrid');
  grid.innerHTML = '';

  for (const it of items) {
    const cur = currencyMap[it.currency] || 'EUR';
    const totalPaid = it.qty * it.unitPaid;
    const currentVal = (typeof it.currentPrice === 'number') ? it.qty * it.currentPrice : null;
    const pl = currentVal !== null ? (currentVal - totalPaid) : null;

    const card = document.createElement('div');
    card.className = "rounded-[28px] shadow overflow-hidden text-white relative";
    card.style.background = gradientFor(it);

    card.innerHTML = `
      <div class="flex">
        <div class="w-40 sm:w-48 p-4 flex flex-col">
          <div class="relative flex-1 rounded-xl bg-white/10 border border-white/20 overflow-hidden flex items-center justify-center">
            <div class="absolute inset-0 flex items-center justify-center ${it.image ? 'hidden' : ''}">${spinner()}</div>
            ${it.image
              ? `<img loading="lazy" src="${normalizeImageUrl(it.image)}" alt="${it.name}" style="opacity:0;transition:opacity .3s;" onload="this.style.opacity=1;this.previousElementSibling?.remove();" onerror="this.style.display='none'; this.previousElementSibling?.remove(); this.parentElement.querySelector('.img-fallback')?.classList.remove('hidden');" class="w-full h-full object-contain"><div class='img-fallback hidden text-xs text-white/70'>Kein Bild</div>`
              : `<div class="w-full h-full animate-pulse bg-white/10"></div>`}
          </div>
          <div class="mt-3 flex items-center gap-3 text-white/90">
            <button class="hover:text-white" title="Refresh" data-action="refresh" data-id="${it.id}">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none"><path d="M20 12a8 8 0 1 1-2.343-5.657" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/><path d="M20 4v6h-6" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>
            </button>
            <button class="hover:text-white" title="Edit" data-action="edit" data-id="${it.id}">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none"><path d="M12 20h9" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><path d="M16.5 3.5a2.121 2.121 0 1 1 3 3L7 19l-4 1 1-4 12.5-12.5z" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/></svg>
            </button>
            <button class="hover:text-rose-200 text-rose-100" title="Löschen" data-action="delete" data-id="${it.id}">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none"><path d="M3 6h18" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><path d="M8 6V4h8v2" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" stroke="currentColor" stroke-width="2"/></svg>
            </button>
          </div>
        </div>

        <div class="w-px bg-white/30 my-4"></div>

        <div class="flex-1 p-4 sm:p-6">
          <div class="flex items-start justify-between gap-3">
            <div>
              <div class="text-xl sm:text-2xl font-semibold">${it.name}</div>
              <div class="text-[12px] sm:text-sm text-white/80">Bought on: ${it.date || '—'}</div>
            </div>
            <div class="text-right">
              <div class="text-2xl font-bold">${it.qty}</div>
              <div class="text-xs text-white/80">Amount</div>
            </div>
          </div>

          <div class="my-3 h-px bg-white/30"></div>

          <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div class="panel rounded-2xl px-4 py-3">
              <div class="text-xs text-white/80">purchase price each:</div>
              <div class="text-xl font-semibold">${fmtCurrency(it.unitPaid, cur)}</div>
            </div>
            <div class="panel rounded-2xl px-4 py-3">
              <div class="text-xs text-white/80">Total Purchase Value:</div>
              <div class="text-xl font-semibold">${fmtCurrency(totalPaid, cur)}</div>
            </div>

            <div class="col-span-1 sm:col-span-2 h-px bg-white/30"></div>

            <div class="panel rounded-2xl px-4 py-3">
              <div class="text-xs text-white/80">Current Price:</div>
              <div class="text-xl font-semibold">${typeof it.currentPrice === 'number' ? fmtCurrency(it.currentPrice, cur) : '—'}</div>
            </div>
            <div class="panel rounded-2xl px-4 py-3">
              <div class="text-xs text-white/80">Total Current Value:</div>
              <div class="text-xl font-semibold">${currentVal !== null ? fmtCurrency(currentVal, cur) : '—'}</div>
            </div>
          </div>

          <div class="rounded-2xl px-4 py-4 mt-3 bg-slate-900/30 backdrop-blur-sm border border-white/20 shadow-inner">
            <div class="text-xs text-white/90 mb-1">Profit / Loss:</div>
            <div class="text-2xl font-bold ${pl !== null ? (pl >= 0 ? 'text-emerald-300' : 'text-rose-200') : 'text-white'}">
              ${pl !== null ? (pl >= 0 ? '+ ' : '− ') + fmtCurrency(Math.abs(pl), cur) : '—'}
            </div>
          </div>

          <div class="mt-2 text-[11px] text-white/70 text-right sm:text-left">
            last refreshed: ${it.lastUpdated ? new Date(it.lastUpdated).toLocaleString() : '—'}
          </div>
        </div>
      </div>
    `;
    grid.appendChild(card);
    if (!it.rarity && !it.is_container && !it.category) ensureVisualsFromCatalog(it);
  }

  renderTotals();
}

function uid(){ return Math.random().toString(36).slice(2); }

async function refreshOne(id) {
  const it = items.find(x => x.id === id);
  if (!it) return;
  try {
    const [price, meta] = await Promise.allSettled([
      fetchPrice(it.appid, it.name, it.currency),
      fetchMeta(it.appid, it.name, it.currency)
    ]);
    if (price.status === 'fulfilled') it.currentPrice = price.value;
    if (meta.status === 'fulfilled' && meta.value) {
      if (meta.value.image) it.image = meta.value.image;
      if (meta.value.rarity) it.rarity = meta.value.rarity;
      if (typeof meta.value.is_container === 'boolean') it.is_container = meta.value.is_container;
      if (meta.value.category) it.category = meta.value.category;
      it.metaAt = Date.now();
    }
    it.lastUpdated = Date.now();
    saveItems();
    render();
    for (const it of items) { if (!it.rarity && !it.category && !it.is_container) ensureVisualsFromCatalog(it); }
  } catch (err) {
    console.warn('Refresh error', err);
  }
}

async function refreshAll() {
  for (const it of items) {
    try {
      const [p, m] = await Promise.allSettled([
        fetchPrice(it.appid, it.name, it.currency),
        fetchMeta(it.appid, it.name, it.currency)
      ]);
      if (p.status === 'fulfilled') it.currentPrice = p.value;
      if (m.status === 'fulfilled' && m.value) {
        if (m.value.image) it.image = m.value.image;
        if (m.value.rarity) it.rarity = m.value.rarity;
        if (typeof m.value.is_container === 'boolean') it.is_container = m.value.is_container;
        if (m.value.category) it.category = m.value.category;
        it.metaAt = Date.now();
      }
      it.lastUpdated = Date.now();
    } catch {}
  }
  saveItems();
  render();
  if (!it.rarity && !it.category && !it.is_container) ensureVisualsFromCatalog(it);
}

// Form submit & controls
document.getElementById('itemForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const category = document.getElementById('category').value || null;
  const name = document.getElementById('name').value.trim();
  const date = document.getElementById('date').value;
  const qty = parseInt(document.getElementById('qty').value, 10) || 0;
  const unitPaid = parseFloat(String(document.getElementById('unitPaid').value).replace(',', '.'));
  const appid = parseInt(document.getElementById('appid').value, 10) || 730;
  const currency = document.getElementById('currency').value || '3';

  if (!name || !date || qty <= 0 || !(unitPaid > 0)) {
    alert('Bitte alle Felder korrekt ausfüllen.');
    return;
  }

  const it = { id: uid(), name, date, qty, unitPaid, appid, currency, currentPrice: null, lastUpdated: null, image: PICKED.image || null, rarity: PICKED.rarity || null, is_container: category === 'container' || isLikelyContainerName(name), category: PICKED.category || category || null, metaAt: 0 };
  items.push(it);
  saveItems();
  render();
  if (!it.rarity && !it.category && !it.is_container) ensureVisualsFromCatalog(it);

  try {
    const [price, meta] = await Promise.allSettled([
      fetchPrice(appid, name, currency),
      fetchMeta(appid, name, currency)
    ]);
    if (price.status === 'fulfilled') it.currentPrice = price.value;
    if (meta.status === 'fulfilled' && meta.value) {
      if (meta.value.image) it.image = meta.value.image;
      if (meta.value.rarity) it.rarity = meta.value.rarity;
      if (typeof meta.value.is_container === 'boolean') it.is_container = meta.value.is_container;
      if (meta.value.category) it.category = meta.value.category;
      it.metaAt = Date.now();
    }
    it.lastUpdated = Date.now();
    saveItems();
    render();
    for (const it of items) { if (!it.rarity && !it.category && !it.is_container) ensureVisualsFromCatalog(it); }
  } catch {}
  e.target.reset(); PICKED = { image:null, rarity:null, category:null };
  document.getElementById('qty').value = '1';
  document.getElementById('weaponWrap').classList.add('hidden');
  document.getElementById('exteriorWrap').classList.add('hidden');
});

document.getElementById('refreshAll').addEventListener('click', refreshAll);
document.getElementById('exportJson').addEventListener('click', () => {
  const blob = new Blob([JSON.stringify(items, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'cs_investments.json';
  a.click();
  URL.revokeObjectURL(url);
});
const el_importJson=document.getElementById('importJson'); if(el_importJson) el_importJson.addEventListener('change', async (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  const text = await file.text();
  try {
    const arr = JSON.parse(text);
    if (!Array.isArray(arr)) throw new Error('Invalid JSON');
    items = arr.map(x => ({
      id: x.id || uid(),
      name: x.name || '',
      date: x.date || '',
      qty: Number.isFinite(x.qty) ? x.qty : parseInt(x.qty, 10) || 0,
      unitPaid: Number.isFinite(x.unitPaid) ? x.unitPaid : parseFloat(String(x.unitPaid).replace(',', '.')) || 0,
      appid: x.appid || 730,
      currency: x.currency || '3',
      currentPrice: (typeof x.currentPrice === 'number') ? x.currentPrice : null,
      lastUpdated: x.lastUpdated || null,
      image: x.image || null,
      rarity: x.rarity || null,
      is_container: !!x.is_container,
      category: x.category || null,
      metaAt: x.metaAt || 0
    }));
    saveItems();
    render();
    for (const it of items) { if (!it.rarity && !it.category && !it.is_container) ensureVisualsFromCatalog(it); }
  } catch (err) {
    alert('Import fehlgeschlagen: ' + err.message);
  } finally {
    e.target.value = '';
  }
});

const el_testPrice=document.getElementById('testPrice'); if(el_testPrice) el_testPrice.addEventListener('click', async () => {
  const name = document.getElementById('name').value.trim();
  const appid = parseInt(document.getElementById('appid').value, 10) || 730;
  const currency = document.getElementById('currency').value || '3';
  if (!name) return alert('Bitte Item-Name eingeben.');
  try {
    const price = await fetchPrice(appid, name, currency);
    alert(`Preis/Stk: ${price != null ? price : '—'} (Median/Lowest)`);
  } catch { alert('Keine Preisdaten gefunden.'); }
});

// Init
loadItems();
render();
bootstrapCatalogInfo();
setTimeout(() => { if (items.length) refreshAll(); }, 200);



function normalizeImageUrl(u){
  if (!u) return null;
  try {
    const s = String(u);
    if (s.includes('/economy/image/')){
      // ensure cloudflare host + 256 size
      const path = s.split('/economy/image/')[1].split('?')[0];
      return `https://community.cloudflare.steamstatic.com/economy/image/${path}/256x256`;
    }
    return s;
  } catch { return u; }
}

function preloadImage(u){
  return new Promise(res => { if (!u) return res(false); const img = new Image(); img.onload = () => res(true); img.onerror = () => res(false); img.src = u; });
}

async function syncByMykel(lang='en'){
  const res = await fetch('/api/catalog/sync_bymykel', { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ lang }) });
  if (!res.ok) throw new Error('sync_bymykel failed');
  return res.json();
}

let PICKED = { image:null, rarity:null, category:null };

function setPicked(meta){ 
  PICKED = { 
    image: normalizeImageUrl(meta?.image || null), 
    rarity: meta?.rarity || null, 
    category: meta?.category || null 
  };
  if (PICKED.image) preloadImage(PICKED.image);
}


document.getElementById('syncByMykel').addEventListener('click', async () => {
  const btn = document.getElementById('syncByMykel');
  btn.disabled = true; const prev = btn.textContent; btn.textContent = 'Sync...';
  try {
    const out = await syncByMykel('en'); // de available too, en is safe for market_hash_name
    await bootstrapCatalogInfo();
    alert(`Externe Metadaten: +${out.added} | total ${out.total}`);
  } catch (e) {
    alert('Externer Sync fehlgeschlagen: ' + e.message);
  } finally {
    btn.disabled = false; btn.textContent = prev;
  }
});


// Global action buttons (refresh/edit/delete)
document.addEventListener('click', (e) => {
  const btn = e.target.closest('button');
  if (!btn) return;
  const action = btn.getAttribute('data-action');
  if (!action) return;

  if (action === 'delete') {
    const id = btn.getAttribute('data-id');
    items = items.filter(x => x.id !== id);
    saveItems();
    render();

  } else if (action === 'toggleGroup') {
    const key = btn.getAttribute('data-key');
    EXPANDED_GROUP = (EXPANDED_GROUP === key ? null : key);
    render();
  } else if (action === 'refresh-group') {
    const key = btn.getAttribute('data-key');
    const groups = groupItemsForRender(items);
    const g = groups.find(x => x.key === key);
    if (g && g.purchases.length){
      let target = g.purchases[0], ts = target.lastUpdated||0;
      for (const p of g.purchases){ if ((p.lastUpdated||0) > ts){ target = p; ts = p.lastUpdated||0; } }
      refreshOne(target.id);
    }
  } else if (action === 'refresh') {
    refreshOne(btn.getAttribute('data-id'));
  } else if (action === 'edit') {
    const it = items.find(x => x.id === btn.getAttribute('data-id'));
    if (!it) return;
    const np = prompt('Neuer Paid/Stk (leer = unverändert)', it.unitPaid);
    if (np !== null && np !== '') {
      const val = parseFloat(String(np).replace(',', '.'));
      if (val > 0) it.unitPaid = val;
    }
    const nq = prompt('Neue Anzahl (leer = unverändert)', it.qty);
    if (nq !== null && nq !== '') {
      const q = parseInt(nq, 10);
      if (q > 0) it.qty = q;
    }
    saveItems();
    render();
  }
});


// ---- P/L summary injection (safe wrapper) ----
(function(){
  if (typeof renderTotals !== 'function') return;
  const __orig = renderTotals;
  renderTotals = function(){
    __orig();
    try{
      let paid = 0, value = 0;
      for (const it of items) {
        paid += it.qty * it.unitPaid;
        if (typeof it.currentPrice === 'number') value += it.qty * it.currentPrice;
      }
      const pl = value - paid;
      const el = document.getElementById('sumPL');
      if (el){
        el.textContent = new Intl.NumberFormat('de-DE', { style:'currency', currency:'EUR' }).format(pl || 0);
        el.classList.remove('text-emerald-600','text-rose-600','text-slate-700');
        if (pl > 0) el.classList.add('text-emerald-600');
        else if (pl < 0) el.classList.add('text-rose-600');
        else el.classList.add('text-slate-700');
      }
    } catch(e){ /*no-op*/ }
  };
})();

// --- Collapsible 'Neues Item' ---
(function(){
  const btn = document.getElementById('newItemToggle');
  const body = document.getElementById('newItemBody');
  const chev = document.getElementById('newItemChevron');
  if (!btn || !body) return;
  body.classList.remove('open'); body.classList.add('closed');
  btn.setAttribute('aria-expanded','false');
  btn.addEventListener('click', () => {
    const isOpen = body.classList.contains('open');
    body.classList.toggle('open', !isOpen);
    body.classList.toggle('closed', isOpen);
    btn.setAttribute('aria-expanded', String(!isOpen));
    try { chev.style.transform = isOpen ? 'rotate(0deg)' : 'rotate(180deg)'; chev.style.transition = 'transform .2s ease'; } catch {}
  });
})();

function render(){ renderGrouped(); }
