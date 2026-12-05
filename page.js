// Roda no mundo da própria página. Observa as respostas que o Instagram já
// baixa (fetch e XHR) e repassa ao content script os vídeos encontrados, para
// que a gente tenha o endereço do .mp4 mesmo quando a API falhar.

(() => {
  const send = (items) => {
    if (items.length) window.postMessage({ __horus: "media", items }, location.origin);
  };
  const handle = (text) => {
    try {
      send(HorusCollect.fromText(text));
    } catch (_) {}
  };

  const origFetch = window.fetch;
  window.fetch = function (...args) {
    const p = origFetch.apply(this, args);
    p.then((res) => {
      const type = res.headers.get("content-type") || "";
      if (/json|javascript|text/.test(type)) res.clone().text().then(handle, () => {});
    }, () => {});
    return p;
  };

  const origSend = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.send = function (...args) {
    this.addEventListener("load", () => {
      if (this.responseType === "" || this.responseType === "text") handle(this.responseText);
    });
    return origSend.apply(this, args);
  };
})();
