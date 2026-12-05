// Compartilhado entre o mundo da página (page.js) e o content script.
// Percorre qualquer JSON do Instagram e extrai as mídias que têm vídeo.

var HorusCollect = (() => {
  function bestVideoUrl(versions) {
    if (!Array.isArray(versions) || !versions.length) return null;
    return versions.reduce((a, b) => ((b.width || 0) * (b.height || 0) > (a.width || 0) * (a.height || 0) ? b : a)).url || null;
  }

  function mediaId(n) {
    // "pk" pode vir como número grande demais para o JS; o "id" em texto é mais seguro.
    if (typeof n.id === "string" && /^\d+(_\d+)?$/.test(n.id)) return n.id.split("_")[0];
    if (typeof n.pk === "string" && /^\d+$/.test(n.pk)) return n.pk;
    if (typeof n.pk === "number") return String(n.pk);
    return null;
  }

  function record(n) {
    // Formato da API v1 / GraphQL novo.
    if (n.video_versions || n.carousel_media) {
      const carousel = Array.isArray(n.carousel_media)
        ? n.carousel_media.map((m) => bestVideoUrl(m && m.video_versions))
        : null;
      const video = bestVideoUrl(n.video_versions);
      if (!video && !(carousel && carousel.some(Boolean))) return null;
      return { pk: mediaId(n), code: n.code || null, video, carousel };
    }
    // Formato GraphQL antigo.
    if (n.shortcode && (n.video_url || n.edge_sidecar_to_children)) {
      const edges = n.edge_sidecar_to_children && n.edge_sidecar_to_children.edges;
      const carousel = Array.isArray(edges) ? edges.map((e) => (e.node && e.node.video_url) || null) : null;
      if (!n.video_url && !(carousel && carousel.some(Boolean))) return null;
      return { pk: typeof n.id === "string" ? n.id : null, code: n.shortcode, video: n.video_url || null, carousel };
    }
    return null;
  }

  function collect(node, out = [], depth = 0) {
    if (!node || typeof node !== "object" || depth > 60) return out;
    if (Array.isArray(node)) {
      for (const x of node) collect(x, out, depth + 1);
      return out;
    }
    const r = record(node);
    if (r && (r.pk || r.code)) out.push(r);
    for (const k in node) {
      const v = node[k];
      if (v && typeof v === "object") collect(v, out, depth + 1);
    }
    return out;
  }

  // Aceita texto com um JSON ou vários (um por linha, como o GraphQL em streaming).
  function fromText(text) {
    if (!text || (text.indexOf("video_versions") < 0 && text.indexOf("video_url") < 0)) return [];
    const clean = text.replace(/^for \(;;\);/, "");
    try {
      return collect(JSON.parse(clean));
    } catch (_) {
      const out = [];
      for (const line of clean.split("\n")) {
        try {
          collect(JSON.parse(line), out);
        } catch (_) {}
      }
      return out;
    }
  }

  return { bestVideoUrl, collect, fromText };
})();
