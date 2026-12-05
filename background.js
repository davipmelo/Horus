function fileNameFrom(url) {
  try {
    const name = new URL(url).pathname.split("/").pop() || "imagem";
    return /\.(jpe?g|png|webp|gif|heic)$/i.test(name) ? name : `${name}.jpg`;
  } catch (_) {
    return "imagem.jpg";
  }
}

async function toPngDataUrl(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const bitmap = await createImageBitmap(await res.blob());
  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
  canvas.getContext("2d").drawImage(bitmap, 0, 0);
  const png = await canvas.convertToBlob({ type: "image/png" });
  const bytes = new Uint8Array(await png.arrayBuffer());
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  }
  return `data:image/png;base64,${btoa(bin)}`;
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.type === "save") {
    chrome.downloads.download({ url: msg.url, filename: msg.name || fileNameFrom(msg.url), saveAs: true });
  } else if (msg.type === "open") {
    chrome.tabs.create({ url: msg.url, index: sender.tab.index + 1, openerTabId: sender.tab.id });
  } else if (msg.type === "png") {
    // Busca a imagem aqui (sem bloqueio de CORS) e devolve em PNG para a página copiar.
    toPngDataUrl(msg.url)
      .then((dataUrl) => sendResponse({ dataUrl }))
      .catch((err) => sendResponse({ error: String(err) }));
    return true;
  }
});
