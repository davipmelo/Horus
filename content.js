// O Instagram cobre as imagens com camadas transparentes, então o clique
// direito nunca cai direto no <img>. Aqui achamos a imagem sob o cursor e
// mostramos um menu próprio, com as opções direto no primeiro nível.
// Shift + clique direito abre o menu normal do Chrome.

function bestSrc(img) {
  // Pega a maior resolução disponível no srcset, se houver.
  const srcset = img.getAttribute("srcset");
  if (srcset) {
    let best = null;
    let bestW = -1;
    for (const part of srcset.split(",")) {
      const [url, size] = part.trim().split(/\s+/);
      const w = size ? parseFloat(size) : 0;
      if (url && w > bestW) {
        bestW = w;
        best = url;
      }
    }
    if (best) return new URL(best, location.href).href;
  }
  return img.currentSrc || img.src || null;
}

function findTargetAt(x, y) {
  const stack = document.elementsFromPoint(x, y);
  // Vídeo tem prioridade: a capa do vídeo às vezes é um <img> por cima dele.
  const video = stack.find((el) => el.tagName === "VIDEO");
  if (video) return { video };
  const img = stack.find((el) => el.tagName === "IMG" && (el.currentSrc || el.src));
  if (img) return { url: bestSrc(img) };
  return null;
}

// ---------- Vídeos ----------
// O <video> do Instagram usa um endereço "blob:" (streaming), que não dá para
// baixar. Então descobrimos de qual post é o vídeo e pedimos à API do próprio
// Instagram o endereço do arquivo .mp4 completo (com áudio).

const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

function shortcodeToId(code) {
  let id = 0n;
  for (const ch of code.slice(0, 11)) id = id * 64n + BigInt(B64.indexOf(ch));
  return id.toString();
}

// Código de post tem 11+ caracteres; isso evita confundir com "/reels/audio/...".
const POST_RE = /\/(?:p|reels?|tv)\/([A-Za-z0-9_-]{10,})/;
const STORY_RE = /\/stories\/([^/]+)\/(\d+)/;

function findMedia(video) {
  // Stories: o id da mídia está na própria URL (destaques usam o id do destaque, não serve).
  const story = location.pathname.match(STORY_RE);
  if (story && story[1] !== "highlights") return { id: story[2], code: story[2], link: location.href };

  const make = (code) => ({ id: shortcodeToId(code), code, link: `https://www.instagram.com/p/${code}/` });
  const fromLinks = (root) => {
    for (const a of root.querySelectorAll("a[href]")) {
      const m = a.getAttribute("href").match(POST_RE);
      if (m) return make(m[1]);
    }
    return null;
  };

  // Feed: cada post é um <article> com o link dele.
  const article = video.closest("article");
  if (article) {
    const found = fromLinks(article);
    if (found) return found;
  }

  // Página do post, post aberto em janela, ou reel.
  const m = location.pathname.match(POST_RE);
  if (m) return make(m[1]);

  // Último recurso: o link de post mais próximo do vídeo.
  for (let el = video.parentElement; el && el !== document.body; el = el.parentElement) {
    const found = fromLinks(el);
    if (found) return found;
  }
  return null;
}

function carouselIndex(video) {
  // Em carrosséis, cada slide é um <li> deslocado com translateX(N * largura).
  const li = video.closest("li");
  if (!li) return -1;
  const tx = parseFloat((li.style.transform.match(/translateX\((-?[\d.]+)px\)/) || [])[1]);
  const w = li.getBoundingClientRect().width || parseFloat(li.style.width);
  return Number.isFinite(tx) && w ? Math.round(tx / w) : -1;
}

// ---------- Cache de mídias ----------
// page.js repassa tudo que o Instagram já carregou; também lemos o JSON
// embutido no HTML. Assim, se a API falhar, ainda temos o endereço do vídeo.

const byPk = new Map();
const byCode = new Map();
const CDN_RE = /^https:\/\/[^/]+\.(cdninstagram\.com|fbcdn\.net)\//;

function remember(items) {
  for (const r of items) {
    const ok = (u) => typeof u === "string" && CDN_RE.test(u);
    const rec = {
      video: ok(r.video) ? r.video : null,
      carousel: Array.isArray(r.carousel) ? r.carousel.map((u) => (ok(u) ? u : null)) : null,
    };
    if (!rec.video && !(rec.carousel && rec.carousel.some(Boolean))) continue;
    if (r.pk) byPk.set(String(r.pk), rec);
    if (r.code) byCode.set(String(r.code), rec);
  }
}

window.addEventListener("message", (e) => {
  if (e.source === window && e.data && e.data.__horus === "media" && Array.isArray(e.data.items)) {
    remember(e.data.items);
  }
});

let scannedScripts = new WeakSet();
function scanInlineJson() {
  for (const s of document.querySelectorAll('script[type="application/json"]')) {
    if (scannedScripts.has(s)) continue;
    scannedScripts.add(s);
    try {
      remember(HorusCollect.fromText(s.textContent));
    } catch (_) {}
  }
}

function fromCache(media, video) {
  const rec = byCode.get(media.code) || byPk.get(media.id);
  if (!rec) return null;
  let url = rec.video;
  let suffix = "";
  if (rec.carousel && rec.carousel.some(Boolean)) {
    const idx = carouselIndex(video);
    let i = rec.carousel[idx] ? idx : rec.carousel.findIndex(Boolean);
    url = rec.carousel[i];
    suffix = `_${i + 1}`;
  }
  return url ? { url, name: `${media.code}${suffix}.mp4` } : null;
}

// ---------- API ----------

function cookie(name) {
  const m = document.cookie.match(new RegExp(`(?:^|; )${name}=([^;]*)`));
  return m ? decodeURIComponent(m[1]) : "";
}

async function fromApi(media) {
  const headers = { "x-ig-app-id": "936619743392459", "x-requested-with": "XMLHttpRequest" };
  const csrf = cookie("csrftoken");
  if (csrf) headers["x-csrftoken"] = csrf;
  try {
    const claim = sessionStorage.getItem("www-claim-v2");
    if (claim) headers["x-ig-www-claim"] = claim;
  } catch (_) {}

  const res = await fetch(`https://www.instagram.com/api/v1/media/${media.id}/info/`, {
    credentials: "include",
    headers,
  });
  if (!res.ok) throw new Error(`API ${res.status}`);
  remember(HorusCollect.collect(await res.json()));
}

async function resolveVideo(video) {
  const direct = video.currentSrc || video.src;
  const media = findMedia(video);
  if (direct && direct.startsWith("http")) {
    return { url: direct, name: media ? `${media.code}.mp4` : "video.mp4", link: media && media.link };
  }
  if (!media) throw new Error("post não encontrado na página");

  const withLink = (r) => r && Object.assign(r, { link: media.link });

  let hit = fromCache(media, video);
  if (hit) return withLink(hit);

  let apiError = null;
  try {
    await fromApi(media);
  } catch (err) {
    apiError = err;
  }
  hit = fromCache(media, video);
  if (hit) return withLink(hit);

  scanInlineJson();
  hit = fromCache(media, video);
  if (hit) return withLink(hit);

  throw apiError || new Error("sem vídeo nessa mídia");
}

function toast(text) {
  const el = document.createElement("div");
  el.textContent = text;
  Object.assign(el.style, {
    position: "fixed",
    bottom: "24px",
    left: "50%",
    transform: "translateX(-50%)",
    background: "rgba(0,0,0,0.85)",
    color: "#fff",
    padding: "10px 16px",
    borderRadius: "8px",
    font: "14px system-ui, sans-serif",
    zIndex: 2147483647,
    pointerEvents: "none",
  });
  document.documentElement.appendChild(el);
  setTimeout(() => el.remove(), 1800);
}

async function pngBlob(url) {
  const res = await chrome.runtime.sendMessage({ type: "png", url });
  if (!res || !res.dataUrl) throw new Error(res && res.error);
  return (await fetch(res.dataUrl)).blob();
}

function copyImage(url) {
  // ClipboardItem recebe a Promise já no clique, para manter a permissão do gesto.
  navigator.clipboard
    .write([new ClipboardItem({ "image/png": pngBlob(url) })])
    .then(() => toast("Imagem copiada"))
    .catch(() => toast("Não foi possível copiar a imagem"));
}

function copyImageUrl(url) {
  navigator.clipboard
    .writeText(url)
    .then(() => toast("URL da imagem copiada"))
    .catch(() => toast("Não foi possível copiar a URL"));
}

// ---------- Menu ----------

let host = null;

function closeMenu() {
  if (host) {
    host.remove();
    host = null;
  }
}

const STYLE = `
  .backdrop { position: fixed; inset: 0; }
  .menu {
    position: fixed;
    min-width: 240px;
    padding: 6px 0;
    background: #292a2d;
    color: #e8eaed;
    border-radius: 8px;
    box-shadow: 0 4px 16px rgba(0,0,0,.45);
    font: 13px "Segoe UI", system-ui, sans-serif;
    user-select: none;
  }
  .item {
    padding: 7px 20px;
    cursor: default;
    white-space: nowrap;
  }
  .item:hover { background: #3c3d41; }
  .hint {
    padding: 6px 20px 2px;
    margin-top: 4px;
    border-top: 1px solid #3c3d41;
    color: #9aa0a6;
    font-size: 11px;
  }
`;

function imageActions(url) {
  return [
    ["Salvar imagem como...", () => chrome.runtime.sendMessage({ type: "save", url })],
    ["Abrir imagem em nova guia", () => chrome.runtime.sendMessage({ type: "open", url })],
    ["Copiar imagem", () => copyImage(url)],
    ["Copiar URL da imagem", () => copyImageUrl(url)],
  ];
}

function copyTextLater(promise, okMsg) {
  // ClipboardItem recebe a Promise já no clique, para não perder a permissão do
  // gesto enquanto buscamos o endereço do vídeo.
  const blob = promise.then((text) => new Blob([text], { type: "text/plain" }));
  navigator.clipboard
    .write([new ClipboardItem({ "text/plain": blob })])
    .then(() => toast(okMsg))
    .catch((err) => {
      console.warn("[Horus]", err);
      toast(`Não foi possível encontrar o vídeo${err && err.message ? ` (${err.message})` : ""}`);
    });
}

function videoActions(video) {
  // Uma busca só por menu aberto, compartilhada entre as opções.
  let pending = null;
  const resolve = () => (pending = pending || resolveVideo(video));

  const withUrl = (type) => async () => {
    toast("Buscando vídeo...");
    try {
      const { url, name } = await resolve();
      chrome.runtime.sendMessage({ type, url, name });
    } catch (err) {
      console.warn("[Horus]", err);
      toast(`Não foi possível encontrar o vídeo${err && err.message ? ` (${err.message})` : ""}`);
    }
  };

  const actions = [
    ["Salvar vídeo como...", withUrl("save")],
    ["Abrir vídeo em nova guia", withUrl("open")],
    ["Copiar URL do vídeo", () => copyTextLater(resolve().then((r) => r.url), "URL do vídeo copiada")],
  ];
  const media = findMedia(video);
  if (media && media.link) {
    actions.push([
      "Copiar link do post",
      () => navigator.clipboard.writeText(media.link).then(
        () => toast("Link do post copiado"),
        () => toast("Não foi possível copiar o link")
      ),
    ]);
  }
  return actions;
}

function openMenu(x, y, actions) {
  closeMenu();
  host = document.createElement("div");
  host.style.cssText = "all:initial;position:fixed;inset:0;z-index:2147483647;";
  const root = host.attachShadow({ mode: "closed" });
  root.innerHTML = `<style>${STYLE}</style><div class="backdrop"></div><div class="menu"></div>`;
  const menu = root.querySelector(".menu");

  for (const [label, run] of actions) {
    const item = document.createElement("div");
    item.className = "item";
    item.textContent = label;
    item.addEventListener("click", (e) => {
      e.stopPropagation();
      closeMenu();
      run();
    });
    menu.appendChild(item);
  }
  const hint = document.createElement("div");
  hint.className = "hint";
  hint.textContent = "Shift + botão direito: menu do Chrome";
  menu.appendChild(hint);

  // Clique fora (no fundo transparente) fecha o menu.
  const backdrop = root.querySelector(".backdrop");
  backdrop.addEventListener("mousedown", (e) => {
    e.preventDefault();
    closeMenu();
  });
  backdrop.addEventListener("contextmenu", (e) => {
    e.preventDefault();
    closeMenu();
  });
  // Impede que o Instagram reaja aos cliques dentro do menu.
  menu.addEventListener("mousedown", (e) => e.stopPropagation());

  document.documentElement.appendChild(host);

  // Mantém o menu dentro da tela.
  const r = menu.getBoundingClientRect();
  menu.style.left = `${Math.min(x, innerWidth - r.width - 4)}px`;
  menu.style.top = `${Math.min(y, innerHeight - r.height - 4)}px`;
}

document.addEventListener(
  "contextmenu",
  (e) => {
    if (e.shiftKey) return;
    const target = findTargetAt(e.clientX, e.clientY);
    if (!target) return;
    e.preventDefault();
    e.stopPropagation();
    const actions = target.video ? videoActions(target.video) : imageActions(target.url);
    openMenu(e.clientX, e.clientY, actions);
  },
  true
);

document.addEventListener("keydown", (e) => { if (e.key === "Escape") closeMenu(); }, true);
window.addEventListener("scroll", closeMenu, true);
window.addEventListener("resize", closeMenu);
window.addEventListener("blur", closeMenu);
