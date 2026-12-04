// ===================== Tab Mô hình 3D =====================
// Xem mô hình IFC của từng nhà (đã chuyển sang dạng hình khối gọn, lưu trong Firestore), tô màu cấu kiện
// theo tiến độ của cấu kiện tương ứng trên các mặt bằng. Cấu kiện 3D được gán với cấu kiện mặt bằng
// tự động theo lưới trục (tên trục trong file IFC trùng tên trục trên mặt bằng) và sửa tay được.
const V = "20261204j";
const NO_LINK = "#b9c0c9", NOT_STARTED = "#ffffff", SEL = "#00b7ff";
const TYPE_KIND = {
  IFCFOOTING: "mong", IFCPILE: "mong",
  IFCCOLUMN: "cot", IFCMEMBER: "cot",
  IFCBEAM: "dam",
  IFCWALL: "vach", IFCWALLSTANDARDCASE: "vach",
  IFCSLAB: "san",
};
// Vai trò của mặt bằng theo phần đuôi id: nsp-mong → móng, nsp-cocot → cổ cột, nsp → dầm sàn tầng 1…
function planRole(pid) {
  const s = pid.split("-").slice(1).join("-");
  if (/^mong/.test(s)) return "mong";
  if (s === "cocot") return "cocot";
  if (s === "cot1") return "cot1";
  if (s === "vach1") return "vach1";
  if (s === "" || s === "dakieng") return "dam";
  return null;
}

export function initModel3D(ctx) {
  const { $, esc, fmt, todayStr, STEPS, BASE_NAMES, levelIn, stepsFor, dateOf } = ctx;
  const M = {
    on: false, house: null, models: [], cur: null, geom: null, viewer: null, lib: null,
    maps: {}, plans: {}, links: [], sel: new Set(), multi: false, box: false,
    mode: "orig", view: "3d", storey: -1, type: "", cut: "", cutPos: 0.5, edges: false,
    all: false, lite: matchMedia("(pointer: coarse)").matches || innerWidth < 820, parts: [], skipped: [], date: todayStr(), playing: 0, busy: "", report: null, loadTok: 0,
  };

  // ---------- thư viện (tải khi mở tab lần đầu) ----------
  async function lib() {
    if (!M.lib) M.lib = await import(`./bim/viewer.js?v=${V}`);
    return M.lib;
  }
  const isAdm = () => (M.all ? ctx.houses().every((h) => ctx.houseRole(h) === "admin") : ctx.houseRole(M.house) === "admin");
  const say = (t, ok) => { M.busy = t || ""; const e = $("m3msg"); if (e) { e.textContent = M.busy; e.className = "msg" + (ok ? " ok" : ""); } };

  // Bỏ mô hình đang xem trước khi tải mô hình khác (điện thoại ít RAM)
  function freeGeom() {
    aux = null; M.geom = null; M.links = [];
    if (M.viewer) { M.viewer.dispose(); M.viewer = null; const v = $("m3view"); if (v) v.innerHTML = ""; }
  }
  // ---------- mở / đóng tab ----------
  async function setActive(on) {
    if (on === M.on) return;
    M.on = on;
    $("app").classList.toggle("m3d", on);
    if (!on) { stopPlay(); return; }
    M.mode = "orig"; // mỗi lần mở tab: hiện màu gốc mô hình
    const h = ctx.house();
    if (M.all) { paint(); render(); if (M.viewer) M.viewer.fit(); }
    else if (h !== M.house) await openHouse(h); else { paint(); render(); if (M.viewer) M.viewer.fit(); }
  }
  async function onHouse() { if (M.on && !M.all && ctx.house() !== M.house) await openHouse(ctx.house()); }

  async function openHouse(h) {
    M.all = false; M.parts = []; M.storey = -1;
    freeGeom();
    M.house = h; M.models = []; M.cur = null; M.geom = null; M.links = []; M.sel.clear(); M.report = null; M.maps = {}; M.plans = {};
    if (M.viewer) { M.viewer.dispose(); M.viewer = null; }
    render(); say("Đang tải danh sách mô hình…");
    try {
      M.models = (await ctx.be.listModels(h)).sort((a, b) => (b.at || "").localeCompare(a.at || ""));
      say("");
    } catch (e) { say("Không tải được danh sách mô hình: " + (e.code === "permission-denied" ? "chưa có quyền (cần publish Firestore Rules mới)" : e.message)); }
    render();
    if (M.models.length) await openModel(M.models[0].id);
  }

  // ---------- tải mô hình ----------
  async function cachedGz(m, house = M.house) {
    const key = `https://cftn.local/m3d/${house}/${m.id}/${m.at || ""}`;
    let cache = null;
    try { cache = await caches.open("cftn-3d"); const r = await cache.match(key); if (r) return new Uint8Array(await r.arrayBuffer()); } catch (e) { cache = null; }
    const gz = await ctx.be.getModelGz(house, m);
    try { if (cache) await cache.put(key, new Response(gz)); } catch (e) { /* bộ nhớ đầy: bỏ qua */ }
    return gz;
  }
  async function openModel(id) {
    const m = M.models.find((x) => x.id === id); if (!m) return;
    const tok = ++M.loadTok;
    freeGeom();
    M.cur = m; M.sel.clear(); M.report = null; render();
    say(`Đang tải mô hình (${(m.size / 1048576 || 0).toFixed(1)} MB)…`);
    try {
      const L = await lib();
      const gz = await cachedGz(m);
      if (tok !== M.loadTok) return;
      say("Đang dựng hình…");
      let g = L.decodeGeom((await L.gunzip(gz)).buffer);
      if (M.lite && g.elements.length) { // bản nhẹ cho điện thoại
        say("Đang dựng bản nhẹ…"); await new Promise((r) => setTimeout(r, 0));
        const pc = liteOf(g, [0, 0, 0], 0, m.name, true), st = g.storeys; g = null;
        g = joinPieces([pc]); g.storeys = st;
      }
      M.geom = g;
      buildLinks();
      await loadPlans();
      if (tok !== M.loadTok) return;
      ensureViewer();
      M.viewer.load(M.geom);
      M.viewer.setEdges(M.edges);
      applyView(); applyVisible(); paint();
      say("");
      render();
    } catch (e) { console.error(e); say("Không mở được mô hình: " + (e.message || e)); }
  }
  // ---------- Toàn công trình: ghép mô hình của mọi nhà theo vị trí gốc trong file IFC ----------
  function mergeGeoms(list) {
    let nv = 0, ni = 0, ne = 0;
    for (const x of list) { nv += x.g.pos.length / 3; ni += x.g.idx.length; ne += x.g.elements.length; }
    const pos = new Float32Array(nv * 3), nrm = new Int8Array(nv * 3), vcol = new Uint8Array(nv * 4), idx = new Uint32Array(ni);
    const ranges = new Uint32Array(ne * 4), colors = new Uint8Array(ne * 4), elements = [], storeys = [];
    const bb = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
    let v0 = 0, i0 = 0, e0 = 0;
    list.forEach((x, k) => {
      const g = x.g, n = g.pos.length / 3, [dx, dy, dz] = x.d;
      for (let v = 0; v < n; v++) {
        const X = g.pos[v * 3] + dx, Y = g.pos[v * 3 + 1] + dy, Z = g.pos[v * 3 + 2] + dz;
        pos[(v0 + v) * 3] = X; pos[(v0 + v) * 3 + 1] = Y; pos[(v0 + v) * 3 + 2] = Z;
      }
      for (let a = 0; a < 3; a++) { bb[a] = Math.min(bb[a], g.bbox[a] + x.d[a]); bb[a + 3] = Math.max(bb[a + 3], g.bbox[a + 3] + x.d[a]); }
      nrm.set(g.nrm.subarray(0, n * 3), v0 * 3); vcol.set(g.vcol.subarray(0, n * 4), v0 * 4);
      for (let t = 0; t < g.idx.length; t++) idx[i0 + t] = g.idx[t] + v0;
      for (let e = 0; e < g.elements.length; e++) {
        ranges[(e0 + e) * 4] = g.ranges[e * 4] + v0; ranges[(e0 + e) * 4 + 1] = g.ranges[e * 4 + 1];
        ranges[(e0 + e) * 4 + 2] = g.ranges[e * 4 + 2] + i0; ranges[(e0 + e) * 4 + 3] = g.ranges[e * 4 + 3];
        const el = g.elements[e]; elements.push({ ...el, storey: k, lvl: g.storeys[el.storey] ? g.storeys[el.storey].name : "" });
      }
      colors.set(g.colors, e0 * 4);
      storeys.push({ name: x.label, elev: 0 });
      v0 += n; i0 += g.idx.length; e0 += g.elements.length;
    });
    return { elements, storeys, bbox: bb, pos, ranges, idx, nrm, colors, vcol };
  }
  // Bản nhẹ của một mô hình: bỏ đồ đạc/thiết bị/lan can và chi tiết nhỏ hơn 0,3 m; cấu kiện nhiều hơn 1500 tam giác
  // (mái tôn gấp, cửa chi tiết…) thay bằng khối hộp bao theo hướng của cấu kiện.
  const LITE_DROP = /^IFC(FURNITURE|FURNISHINGELEMENT|FLOWTERMINAL|SANITARYTERMINAL|LIGHTFIXTURE|FLOWSEGMENT|FLOWFITTING|FLOWCONTROLLER|FLOWMOVINGDEVICE|DISTRIBUTION\w*|ELECTRIC\w*|RAILING|SPACE|OPENINGELEMENT|ANNOTATION|VIRTUALELEMENT|DISCRETEACCESSORY|FASTENER|MECHANICALFASTENER|REINFORCING\w*)$/;
  function liteOf(g, d, k, label, keepStorey) {
    // lượt 1: chọn cấu kiện giữ lại, tính khung hướng; lượt 2: chép vào mảng có kích thước đúng (tiết kiệm RAM)
    const keep = [];
    let NV = 0, NI = 0;
    for (let i = 0; i < g.elements.length; i++) {
      const e = g.elements[i]; if (LITE_DROP.test(e.type)) continue;
      const v0 = g.ranges[i * 4], vn = g.ranges[i * 4 + 1], ni = g.ranges[i * 4 + 3];
      if (!vn || !ni) continue;
      let cx = 0, cz = 0, y0 = Infinity, y1 = -Infinity;
      for (let v = v0; v < v0 + vn; v++) { cx += g.pos[v * 3]; cz += g.pos[v * 3 + 2]; const y = g.pos[v * 3 + 1]; if (y < y0) y0 = y; if (y > y1) y1 = y; }
      cx /= vn; cz /= vn;
      let xx = 0, xz = 0, zz = 0;
      for (let v = v0; v < v0 + vn; v++) { const a = g.pos[v * 3] - cx, b = g.pos[v * 3 + 2] - cz; xx += a * a; xz += a * b; zz += b * b; }
      const th = 0.5 * Math.atan2(2 * xz, xx - zz), ux = Math.cos(th), uz = Math.sin(th);
      let lo = Infinity, hi = -Infinity, wl = Infinity, wh = -Infinity;
      for (let v = v0; v < v0 + vn; v++) { const a = g.pos[v * 3] - cx, b = g.pos[v * 3 + 2] - cz, t = a * ux + b * uz, w = -a * uz + b * ux; if (t < lo) lo = t; if (t > hi) hi = t; if (w < wl) wl = w; if (w > wh) wh = w; }
      if (Math.max(hi - lo, wh - wl, y1 - y0) < 0.3) continue;
      const box = ni / 3 > 1500;
      keep.push({ i, box, cx, cz, ux, uz, lo, hi, wl, wh, y0, y1 });
      NV += box ? 24 : vn; NI += box ? 72 : ni;
    }
    const pos = new Float32Array(NV * 3), nrm = new Int8Array(NV * 3), vcol = new Uint8Array(NV * 4), idx = new Uint32Array(NI), els = [];
    const bb = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
    let nv = 0, ni2 = 0;
    const put = (x, y, z, n0, n1, n2, c0, c1, c2, c3) => {
      pos[nv * 3] = x; pos[nv * 3 + 1] = y; pos[nv * 3 + 2] = z; nrm[nv * 3] = n0; nrm[nv * 3 + 1] = n1; nrm[nv * 3 + 2] = n2;
      vcol[nv * 4] = c0; vcol[nv * 4 + 1] = c1; vcol[nv * 4 + 2] = c2; vcol[nv * 4 + 3] = c3;
      if (x < bb[0]) bb[0] = x; if (y < bb[1]) bb[1] = y; if (z < bb[2]) bb[2] = z; if (x > bb[3]) bb[3] = x; if (y > bb[4]) bb[4] = y; if (z > bb[5]) bb[5] = z;
      nv++;
    };
    for (const q of keep) {
      const i = q.i, e = g.elements[i], v0 = g.ranges[i * 4], vn = g.ranges[i * 4 + 1], i0 = g.ranges[i * 4 + 2], ni = g.ranges[i * 4 + 3];
      const vs = nv, is = ni2;
      if (q.box) {
        const { cx, cz, ux, uz, lo, hi, wl, wh, y0, y1 } = q, fc = faceColors(g, i, ux, uz);
        const P = (t, w, y) => [cx + ux * t - uz * w + d[0], y + d[1], cz + uz * t + ux * w + d[2]];
        const r = (x) => Math.round(x * 127);
        const Q = [
          [[P(lo, wl, y1), P(hi, wl, y1), P(hi, wh, y1), P(lo, wh, y1)], [0, 127, 0]],
          [[P(lo, wh, y0), P(hi, wh, y0), P(hi, wl, y0), P(lo, wl, y0)], [0, -127, 0]],
          [[P(lo, wl, y0), P(hi, wl, y0), P(hi, wl, y1), P(lo, wl, y1)], [r(uz), 0, r(-ux)]],
          [[P(hi, wh, y0), P(lo, wh, y0), P(lo, wh, y1), P(hi, wh, y1)], [r(-uz), 0, r(ux)]],
          [[P(lo, wh, y0), P(lo, wl, y0), P(lo, wl, y1), P(lo, wh, y1)], [r(-ux), 0, r(-uz)]],
          [[P(hi, wl, y0), P(hi, wh, y0), P(hi, wh, y1), P(hi, wl, y1)], [r(ux), 0, r(uz)]],
        ];
        for (let f = 0; f < 6; f++) {
          const [fq, n] = Q[f], c = fc[f], b = nv;
          for (const p of fq) put(p[0], p[1], p[2], n[0], n[1], n[2], c[0], c[1], c[2], c[3]);
          for (const t of [0, 1, 2, 0, 2, 3, 0, 2, 1, 0, 3, 2]) idx[ni2++] = b + t; // hai mặt
        }
      } else {
        for (let v = v0; v < v0 + vn; v++) put(g.pos[v * 3] + d[0], g.pos[v * 3 + 1] + d[1], g.pos[v * 3 + 2] + d[2], g.nrm[v * 3], g.nrm[v * 3 + 1], g.nrm[v * 3 + 2], g.vcol[v * 4], g.vcol[v * 4 + 1], g.vcol[v * 4 + 2], g.vcol[v * 4 + 3]);
        for (let t = i0; t < i0 + ni; t++) idx[ni2++] = g.idx[t] - v0 + vs;
      }
      els.push({ el: { ...e, storey: keepStorey ? e.storey : k, lvl: g.storeys[e.storey] ? g.storeys[e.storey].name : "" }, v: [vs, nv - vs, is, ni2 - is], c: Array.from(g.colors.subarray(i * 4, i * 4 + 4)) });
    }
    return { pos, nrm, vcol, idx, els, bb, label };
  }
  // Màu từng mặt của khối hộp = màu chiếm diện tích lớn nhất trong các tam giác quay về hướng đó
  // (mái pin mặt trời nhìn từ trên vẫn tối màu, mặt tiền vẫn giữ màu ốp, kính vẫn trong suốt).
  function faceColors(g, i, ux, uz) {
    const i0 = g.ranges[i * 4 + 2], ni = g.ranges[i * 4 + 3], P = g.pos, C = g.vcol;
    const acc = [new Map(), new Map(), new Map(), new Map(), new Map(), new Map(), new Map()]; // +y, -y, -w, +w, -u, +u, tất cả
    for (let t = i0; t < i0 + ni; t += 3) {
      const a = g.idx[t], b = g.idx[t + 1], c = g.idx[t + 2];
      const e1x = P[b * 3] - P[a * 3], e1y = P[b * 3 + 1] - P[a * 3 + 1], e1z = P[b * 3 + 2] - P[a * 3 + 2];
      const e2x = P[c * 3] - P[a * 3], e2y = P[c * 3 + 1] - P[a * 3 + 1], e2z = P[c * 3 + 2] - P[a * 3 + 2];
      const nx = e1y * e2z - e1z * e2y, ny = e1z * e2x - e1x * e2z, nz = e1x * e2y - e1y * e2x, ar = Math.hypot(nx, ny, nz);
      if (!ar) continue;
      const nu = (nx * ux + nz * uz) / ar, nw = (-nx * uz + nz * ux) / ar, nyy = ny / ar;
      const m = Math.max(Math.abs(nu), Math.abs(nw), Math.abs(nyy));
      const f = m === Math.abs(nyy) ? (nyy > 0 ? 0 : 1) : m === Math.abs(nw) ? (nw > 0 ? 3 : 2) : nu > 0 ? 5 : 4;
      const k = (C[a * 4] << 24) + (C[a * 4 + 1] << 16) + (C[a * 4 + 2] << 8) + C[a * 4 + 3];
      acc[f].set(k, (acc[f].get(k) || 0) + ar); acc[6].set(k, (acc[6].get(k) || 0) + ar);
    }
    const top = (m) => { let bk = null, bv = -1; for (const [k, v] of m) if (v > bv) { bv = v; bk = k; } return bk; };
    const all = top(acc[6]);
    return acc.slice(0, 6).map((m) => { const k = m.size ? top(m) : all; if (k === null) { const c = g.colors; return [c[i * 4], c[i * 4 + 1], c[i * 4 + 2], c[i * 4 + 3] || 255]; } return [(k >>> 24) & 255, (k >>> 16) & 255, (k >>> 8) & 255, k & 255]; });
  }
  function joinPieces(pcs) {
    let nv = 0, ni = 0, ne = 0;
    for (const p of pcs) { nv += p.pos.length / 3; ni += p.idx.length; ne += p.els.length; }
    const pos = new Float32Array(nv * 3), nrm = new Int8Array(nv * 3), vcol = new Uint8Array(nv * 4), idx = new Uint32Array(ni), ranges = new Uint32Array(ne * 4), colors = new Uint8Array(ne * 4);
    const elements = [], storeys = [], bb = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
    let v0 = 0, i0 = 0, e0 = 0;
    for (const p of pcs) {
      pos.set(p.pos, v0 * 3); nrm.set(p.nrm, v0 * 3); vcol.set(p.vcol, v0 * 4);
      for (let t = 0; t < p.idx.length; t++) idx[i0 + t] = p.idx[t] + v0;
      p.els.forEach((x, e) => { ranges.set([x.v[0] + v0, x.v[1], x.v[2] + i0, x.v[3]], (e0 + e) * 4); colors.set(x.c, (e0 + e) * 4); elements.push(x.el); });
      for (let a = 0; a < 3; a++) { bb[a] = Math.min(bb[a], p.bb[a]); bb[a + 3] = Math.max(bb[a + 3], p.bb[a + 3]); }
      storeys.push({ name: p.label, elev: 0 });
      v0 += p.pos.length / 3; i0 += p.idx.length; e0 += p.els.length;
    }
    return { elements, storeys, bbox: bb, pos, ranges, idx, nrm, colors, vcol };
  }
  async function openAll() {
    stopPlay();
    const tok = ++M.loadTok;
    freeGeom();
    M.all = true; M.cur = null; M.geom = null; M.sel.clear(); M.report = null; M.storey = -1; M.type = ""; M.maps = {}; M.plans = {};
    render(); say("Đang tải danh sách mô hình của mọi nhà…");
    try {
      const L = await lib(), seen = new Set(), all = [];
      const lists = await Promise.all(ctx.houses().map((h) => ctx.be.listModels(h).catch(() => [])));
      for (const [hi, h] of ctx.houses().entries()) {
        const ms = lists[hi];
        ms.sort((a, b) => (a.at || "").localeCompare(b.at || ""));
        for (const m of ms) { const k = (m.file || m.name).toLowerCase(); if (seen.has(k)) continue; seen.add(k); all.push({ h, m }); }
      }
      if (!all.length) { say("Chưa có mô hình nào."); render(); return; }
      // Các file có thể dùng hệ toạ độ khác nhau (vd kiến trúc theo VN-2000, kết cấu theo toạ độ nội bộ của Revit):
      // chỉ ghép nhóm mô hình đông nhất nằm gần nhau (trong 3 km), mô hình khác hệ toạ độ thì để riêng.
      const withOff = all.filter((x) => Array.isArray(x.m.off));
      const near = (a, b) => Math.hypot(a[0] - b[0], a[2] - b[2]) < 3000;
      let grp = [];
      for (const x of withOff) { const g2 = withOff.filter((y) => near(x.m.off, y.m.off)); if (g2.length > grp.length) grp = g2; }
      const inGrp = new Set(grp);
      const use = all.filter((x) => inGrp.has(x) || (!grp.length && !Array.isArray(x.m.off)));
      M.skipped = all.filter((x) => !use.includes(x));
      // gốc chung: tâm nhóm (giữ số nhỏ để không mất độ chính xác Float32)
      const ref = grp.length ? [0, 1, 2].map((i) => grp.reduce((s, x) => s + x.m.off[i], 0) / grp.length) : [0, 0, 0];
      const label = (h, m) => `${ctx.houseName(h)} · ${m.name.replace(/^TNCOF\.01-24-3D-/, "")}`;
      try { caches.delete("cftn-3d-all"); } catch (e) { /* bỏ bản ghép cũ */ }
      let parts;
      const dOf = (m) => (Array.isArray(m.off) ? [m.off[0] - ref[0], m.off[1] - ref[1], m.off[2] - ref[2]] : [0, 0, 0]);
      const sig = "v2|" + use.map((x) => x.m.id + "@" + (x.m.at || "") + "@" + (x.m.off || []).join(",")).join("|");
      if (M.lite) {
        // ---- Bản nhẹ: bỏ nội thất/chi tiết nhỏ, cấu kiện quá nặng thay bằng khối hộp. Điện thoại dùng bản này.
        parts = use.map(({ h, m }) => ({ h, m, label: label(h, m) }));
        let geom = null;
        try {
          say("Đang tìm bản nhẹ đã lưu…");
          const meta = await ctx.be.getLiteMeta();
          if (meta && meta.sig === sig) {
            say(`Đang tải bản nhẹ (${(meta.size / 1048576).toFixed(1)} MB)…`);
            geom = L.decodeGeom((await L.gunzip(await cachedGz({ id: "lite", n: meta.n, at: meta.at }, "site"))).buffer);
          }
        } catch (e) { geom = null; }
        if (!geom) {
          const pcs = [];
          for (let k = 0; k < use.length; k++) {
            const { h, m } = use[k];
            say(`Đang dựng bản nhẹ ${k + 1}/${use.length}: ${m.name}…`);
            await new Promise((r) => setTimeout(r, 0));
            let g = L.decodeGeom((await L.gunzip(await cachedGz(m, h))).buffer);
            if (tok !== M.loadTok) return;
            pcs.push(liteOf(g, dOf(m), k, label(h, m))); g = null;
          }
          geom = joinPieces(pcs);
          if (isAdm()) (async () => { // lưu để điện thoại / lần sau tải thẳng bản nhẹ
            try { const gz = await L.gzip(L.encodeGeom(geom)); await ctx.be.saveLite({ sig, size: gz.length, at: new Date().toISOString(), count: geom.elements.length }, gz); } catch (e) { console.warn(e); }
          })();
        }
        M.parts = parts; M.geom = geom;
      } else {
        // ---- Đầy đủ: tải song song (4 mô hình một lúc), giải nén lần lượt
        let done = 0; const gzs = new Array(use.length);
        say(`Đang tải mô hình 0/${use.length}…`);
        const q = use.map((x, k) => k);
        await Promise.all([0, 1, 2, 3].map(async () => { while (q.length) { const k = q.shift(); gzs[k] = await cachedGz(use[k].m, use[k].h); say(`Đang tải mô hình ${++done}/${use.length}…`); } }));
        if (tok !== M.loadTok) return;
        parts = [];
        for (let k = 0; k < use.length; k++) {
          const { h, m } = use[k];
          say(`Đang giải nén ${k + 1}/${use.length}: ${m.name}…`);
          await new Promise((r) => setTimeout(r, 0));
          const g = L.decodeGeom((await L.gunzip(gzs[k])).buffer); gzs[k] = null;
          if (tok !== M.loadTok) return;
          parts.push({ h, m, g, d: dOf(m), label: label(h, m) });
        }
        say("Đang ghép mô hình…");
        await new Promise((r) => setTimeout(r, 10));
        M.parts = parts; M.geom = mergeGeoms(parts);
        parts.forEach((p) => (p.g = null));
      }
      buildLinks();
      await loadPlans();
      if (tok !== M.loadTok) return;
      ensureViewer(); M.viewer.load(M.geom); M.viewer.setEdges(M.edges);
      applyView(); applyVisible(); paint();
      const miss = parts.filter((x) => !Array.isArray(x.m.off)).length;
      say(miss ? `${miss}/${parts.length} mô hình chưa có vị trí gốc nên đang nằm ở gốc toạ độ – bấm "📍 Cập nhật vị trí" và chọn lại các file IFC đó.` : "");
      render();
    } catch (e) { console.error(e); say("Không ghép được mô hình: " + (e.message || e)); }
  }
  // Đọc lại vị trí gốc từ file IFC (không tải lại hình): khớp theo tên file
  function ifcOffset(file) {
    return file.arrayBuffer().then((buf) => new Promise((ok, bad) => {
      const w = new Worker(new URL(`./bim/ifc-worker.js?v=${V}`, import.meta.url), { type: "module" });
      w.onmessage = (e) => { if (e.data.type === "off") { w.terminate(); ok(e.data.off); } else if (e.data.type === "error") { w.terminate(); bad(new Error(e.data.msg)); } };
      w.onerror = (e) => { w.terminate(); bad(new Error(e.message || "Lỗi đọc IFC")); };
      w.postMessage({ data: buf, mode: "off", wasm: new URL("../web-ifc/", import.meta.url).href }, [buf]);
    }));
  }
  async function updatePositions(files) {
    const key = (s) => String(s || "").toLowerCase().replace(/(\.ifc)+$/, "");
    const map = new Map(); for (const p of M.parts) { const k = key(p.m.file || p.m.name); if (!map.has(k)) map.set(k, []); map.get(k).push(p); }
    // mô hình trùng file ở nhà khác (vd PARABOL ở 2 nhà) cũng cập nhật
    const extra = [];
    for (const h of ctx.houses()) { try { for (const m of await ctx.be.listModels(h)) extra.push({ h, m }); } catch (e) { /* bỏ qua */ } }
    let ok = 0; const none = [];
    for (let i = 0; i < files.length; i++) {
      const f = files[i], k = key(f.name), targets = extra.filter((x) => key(x.m.file || x.m.name) === k);
      if (!targets.length) { none.push(f.name); continue; }
      say(`Đang đọc vị trí ${i + 1}/${files.length}: ${f.name}…`);
      try {
        const off = (await ifcOffset(f)).map((x) => +x.toFixed(4));
        for (const t of targets) { await ctx.be.updateModel(t.h, t.m.id, { off }); }
        ok++;
      } catch (e) { none.push(f.name + " (" + (e.message || e) + ")"); }
    }
    await openAll();
    say(`Đã cập nhật vị trí ${ok}/${files.length} file.` + (none.length ? ` Không khớp: ${none.join(", ")}` : ""), !none.length);
  }

  function ensureViewer() {
    if (M.viewer) return;
    const host = $("m3view"); host.innerHTML = "";
    M.viewer = new M.lib.BimViewer(host);
    M.viewer.onPick = (i, add) => pick(i, add || M.multi);
    M.viewer.onBox = (ix, rm) => { ix.forEach((i) => (rm ? M.sel.delete(i) : M.sel.add(i))); paint(); render(); };
    M.viewer.boxMode = M.box;
  }
  // Dữ liệu tiến độ của mọi mặt bằng trong nhà
  async function loadPlans() {
    const list = M.all ? ctx.houses().flatMap((h) => ctx.plansOfHouse(h)) : ctx.plansOfHouse(M.house);
    await Promise.all(list.map(async (x) => {
      try {
        const prj = await ctx.loadProject(x.id);
        M.plans[x.id] = prj;
        M.maps[x.id] = ctx.remapData(prj, await ctx.be.getMongAll(x.id));
      } catch (e) { /* mặt bằng không có quyền xem: bỏ qua */ }
    }));
  }
  async function refresh() { say("Đang cập nhật tiến độ…"); await loadPlans(); paint(); render(); say(""); }

  // ---------- gán cấu kiện 3D ↔ mặt bằng ----------
  function buildLinks() {
    if (M.all) { M.links = M.geom.elements.map((e, i) => { const pt = M.parts[e.storey], lk = (pt && pt.m.lk) || {}; return (lk[e.guid] || []).map((s) => { const k = s.indexOf("|"); return { pid: s.slice(0, k), n: s.slice(k + 1) }; }); }); return; }
    const lk = (M.cur && M.cur.lk) || {};
    M.links = M.geom.elements.map((e) => (lk[e.guid] || []).map((s) => { const k = s.indexOf("|"); return { pid: s.slice(0, k), n: s.slice(k + 1) }; }));
  }
  function linksObj() {
    const o = {};
    M.geom.elements.forEach((e, i) => { if (M.links[i].length) o[e.guid] = M.links[i].map((l) => `${l.pid}|${l.n}`); });
    return o;
  }
  async function saveLinks(text) {
    try {
      const lk = linksObj();
      await ctx.be.saveModelLinks(M.house, M.cur.id, lk, ctx.me().name || ctx.me().email || "");
      M.cur.lk = lk; say(text || "Đã lưu.", true);
    } catch (e) { say("Lưu lỗi: " + (e.code === "permission-denied" ? "chỉ quản trị nhà được gán cấu kiện" : e.message)); }
  }

  // Hình học phụ trợ cho từng cấu kiện: tâm, trục chính (mặt bằng x-z), cao độ thấp nhất
  var aux = null;
  function elAux() {
    if (aux && aux.g === M.geom) return aux.a;
    const g = M.geom, n = g.elements.length, a = [];
    for (let i = 0; i < n; i++) {
      const v0 = g.ranges[i * 4], vn = g.ranges[i * 4 + 1];
      let sx = 0, sz = 0, miny = Infinity, maxy = -Infinity;
      for (let v = v0; v < v0 + vn; v++) { sx += g.pos[v * 3]; sz += g.pos[v * 3 + 2]; const y = g.pos[v * 3 + 1]; if (y < miny) miny = y; if (y > maxy) maxy = y; }
      const cx = sx / vn, cz = sz / vn;
      let xx = 0, xz = 0, zz = 0;
      for (let v = v0; v < v0 + vn; v++) { const dx = g.pos[v * 3] - cx, dz = g.pos[v * 3 + 2] - cz; xx += dx * dx; xz += dx * dz; zz += dz * dz; }
      const th = 0.5 * Math.atan2(2 * xz, xx - zz), ux = Math.cos(th), uz = Math.sin(th);
      let lo = Infinity, hi = -Infinity, wl = Infinity, wh = -Infinity;
      for (let v = v0; v < v0 + vn; v++) {
        const dx = g.pos[v * 3] - cx, dz = g.pos[v * 3 + 2] - cz, t = dx * ux + dz * uz, w = -dx * uz + dz * ux;
        if (t < lo) lo = t; if (t > hi) hi = t; if (w < wl) wl = w; if (w > wh) wh = w;
      }
      const mid = (lo + hi) / 2;
      a.push({ cx: cx + ux * mid, cz: cz + uz * mid, ux, uz, half: (hi - lo) / 2, wid: wh - wl, miny, maxy });
    }
    aux = { g: M.geom, a };
    return a;
  }
  // Ma trận afin mặt bằng ← mô hình (x, z) từ các giao điểm trục trùng tên
  const ntag = (t) => String(t).toUpperCase().replace(/\s+/g, "");
  function lineX(a, b) { // giao điểm 2 đường thẳng (x,z)
    const d1x = a.b[0] - a.a[0], d1z = a.b[1] - a.a[1], d2x = b.b[0] - b.a[0], d2z = b.b[1] - b.a[1];
    const den = d1x * d2z - d1z * d2x; if (Math.abs(den) < 1e-9 * Math.hypot(d1x, d1z) * Math.hypot(d2x, d2z)) return null;
    const t = ((b.a[0] - a.a[0]) * d2z - (b.a[1] - a.a[1]) * d2x) / den;
    return [a.a[0] + t * d1x, a.a[1] + t * d1z];
  }
  function solve3(A, y) { // giải hệ 3x3 (khử Gauss)
    const m = A.map((r, i) => [...r, y[i]]);
    for (let c = 0; c < 3; c++) {
      let p = c; for (let r = c + 1; r < 3; r++) if (Math.abs(m[r][c]) > Math.abs(m[p][c])) p = r;
      [m[c], m[p]] = [m[p], m[c]]; if (Math.abs(m[c][c]) < 1e-12) return null;
      for (let r = 0; r < 3; r++) if (r !== c) { const f = m[r][c] / m[c][c]; for (let k = c; k < 4; k++) m[r][k] -= f * m[c][k]; }
    }
    return [m[0][3] / m[0][0], m[1][3] / m[1][1], m[2][3] / m[2][2]];
  }
  function fitAffine(pairs) {
    const AtA = [[0, 0, 0], [0, 0, 0], [0, 0, 0]], bu = [0, 0, 0], bv = [0, 0, 0];
    for (const [x, z, u, v] of pairs) {
      const r = [x, z, 1];
      for (let i = 0; i < 3; i++) { for (let j = 0; j < 3; j++) AtA[i][j] += r[i] * r[j]; bu[i] += r[i] * u; bv[i] += r[i] * v; }
    }
    const a = solve3(AtA, bu), b = solve3(AtA, bv); if (!a || !b) return null;
    const f = (x, z) => [a[0] * x + a[1] * z + a[2], b[0] * x + b[1] * z + b[2]];
    let e = 0; for (const [x, z, u, v] of pairs) { const [p, q] = f(x, z); e += (p - u) ** 2 + (q - v) ** 2; }
    return { f, rms: Math.sqrt(e / pairs.length) };
  }
  function planTransform(prj, grids) {
    if (!prj.axes || !grids || !grids.length) return { why: "không có lưới trục" };
    const variants = [(t) => ntag(t), (t) => ntag(t).replace(/^[^-]*-/, "")];
    let best = null;
    for (const vf of variants) {
      const G = new Map(); grids.forEach((g) => { const k = ntag(g.tag); if (!G.has(k)) G.set(k, g); });
      const xs = prj.axes.x.map(([t, u]) => [G.get(vf(t)), u]).filter((q) => q[0]);
      const ys = prj.axes.y.map(([t, v]) => [G.get(vf(t)), v]).filter((q) => q[0]);
      const pairs = [];
      for (const [gx, u] of xs) for (const [gy, v] of ys) { const p = lineX(gx, gy); if (p) pairs.push([p[0], p[1], u, v]); }
      if (!best || pairs.length > best.pairs.length) best = { pairs, nx: xs.length, ny: ys.length };
    }
    if (best.nx < 2 || best.ny < 2 || best.pairs.length < 3) return { why: `chỉ khớp ${best.nx} trục dọc, ${best.ny} trục ngang` };
    const T = fitAffine(best.pairs); if (!T) return { why: "lưới trục không đủ để định vị" };
    // sai số cho phép: 5% bước trục nhỏ nhất của mặt bằng
    const steps = [...prj.axes.x.map((q) => q[1]), ...prj.axes.y.map((q) => q[1])];
    const span = Math.max(...steps) - Math.min(...steps) || 1;
    if (T.rms > span * 0.02) return { why: `lưới trục lệch (sai số ${T.rms.toFixed(0)})` };
    return { T, nx: best.nx, ny: best.ny };
  }
  function polysOf(prj) {
    if (prj._polys) return prj._polys;
    const out = [];
    for (const g of prj.geo) if (g.p && g.p.length >= 6) out.push({ n: g.n, u: g.u || "", pts: [g.p] });
    for (const c of prj.cells || []) if (c.r) out.push({ n: c.n, cell: true, pts: c.r });
    prj._polys = out; return out;
  }
  function inPoly(p, x, y) {
    let ins = false;
    for (let i = 0, j = p.length - 2; i < p.length; j = i, i += 2) {
      const xi = p[i], yi = p[i + 1], xj = p[j], yj = p[j + 1];
      if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) ins = !ins;
    }
    return ins;
  }
  function distPoly(p, x, y) {
    let d = Infinity;
    for (let i = 0, j = p.length - 2; i < p.length; j = i, i += 2) {
      const ax = p[j], ay = p[j + 1], bx = p[i], by = p[i + 1], dx = bx - ax, dy = by - ay, L = dx * dx + dy * dy || 1;
      const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / L));
      d = Math.min(d, Math.hypot(ax + t * dx - x, ay + t * dy - y));
    }
    return d;
  }
  function findComp(prj, polys, x, y, tol) {
    let best = null, bd = tol;
    for (const q of polys) for (const p of q.pts) {
      if (inPoly(p, x, y)) return q;
      const d = distPoly(p, x, y); if (d < bd) { bd = d; best = q; }
    }
    return best;
  }
  function autoLink() {
    const g = M.geom, A = elAux(), grids = M.cur.grids || [], rep = [];
    const links = g.elements.map(() => []);
    for (const pid of Object.keys(M.plans)) {
      const prj = M.plans[pid], role = planRole(pid); if (!role) continue;
      const tr = planTransform(prj, grids);
      const name = ctx.planName(pid);
      if (!tr.T) { rep.push({ pid, name, ok: false, why: tr.why }); continue; }
      const T = tr.T.f, polys = polysOf(prj), tol = Math.max(prj.width, prj.height) * 0.006;
      const want = role === "mong" ? ["mong"] : role === "dam" ? ["dam", "san"] : role === "vach1" ? ["vach", "cot"] : ["cot"];
      // ứng viên: comp → danh sách cấu kiện 3D
      const cand = new Map();
      const add = (key, i) => { if (!cand.has(key)) cand.set(key, new Set()); cand.get(key).add(i); };
      for (let i = 0; i < g.elements.length; i++) {
        const k = TYPE_KIND[g.elements[i].type]; if (!k || !want.includes(k)) continue;
        const a = A[i];
        if (k === "san") { // ô sàn: điểm giữa của ô nằm trong hình chiếu của sàn
          for (const q of polys) if (q.cell) {
            const c = q.pts[0]; let sx = 0, sy = 0; for (let t = 0; t < c.length; t += 2) { sx += c[t]; sy += c[t + 1]; }
            if (slabCovers(i, invT(tr.T), sx / (c.length / 2), sy / (c.length / 2))) add(q.n, i);
          }
          continue;
        }
        const pts = [];
        if (k === "dam" || k === "vach") { const m = Math.max(1, Math.ceil(a.half * 2)); for (let s = -m; s <= m; s++) { const t = (s / m) * a.half * 0.92; pts.push([a.cx + a.ux * t, a.cz + a.uz * t]); } }
        else pts.push([a.cx, a.cz]);
        for (const [x, z] of pts) {
          const [u, v] = T(x, z), q = findComp(prj, polys, u, v, tol);
          if (!q || q.cell) continue;
          if (role === "vach1" && ((k === "vach") !== /vách/i.test(q.u))) continue;
          add(q.n, i);
        }
      }
      // chọn theo cao độ: phần thấp nhất (móng, dầm sàn tầng 1, sàn tầng 1); cột: cổ cột = cột thấp nhất
      let nComp = 0;
      for (const [n, set] of cand) {
        let ix = [...set].sort((p, q) => A[p].miny - A[q].miny);
        if (role === "cocot") ix = [ix[0]];
        else if (role === "cot1" || (role === "vach1" && ix.length && TYPE_KIND[g.elements[ix[0]].type] === "cot")) ix = [ix.length > 1 ? ix[1] : ix[0]];
        else { const y0 = A[ix[0]].miny; ix = ix.filter((i) => A[i].miny - y0 < 0.6); }
        ix.forEach((i) => links[i].push({ pid, n }));
        nComp++;
      }
      const tot = prj.geo.length + (role === "dam" ? (prj.cells || []).length : 0);
      rep.push({ pid, name, ok: true, nComp, tot, nx: tr.nx, ny: tr.ny });
    }
    return { links, rep };
  }
  function invT(T) { // mặt bằng → mô hình (dùng cho kiểm tra sàn)
    const f = T.f, o = f(0, 0), ex = f(1, 0), ez = f(0, 1);
    const a = ex[0] - o[0], b = ez[0] - o[0], c = ex[1] - o[1], d = ez[1] - o[1], det = a * d - b * c;
    return (u, v) => { const du = u - o[0], dv = v - o[1]; return [(d * du - b * dv) / det, (-c * du + a * dv) / det]; };
  }
  function slabCovers(i, inv, u, v) {
    const g = M.geom, [x, z] = inv(u, v), i0 = g.ranges[i * 4 + 2], k = g.ranges[i * 4 + 3], P = g.pos;
    const a = elAux()[i]; if (Math.abs(x - a.cx) > a.half + a.wid + 1 && Math.abs(z - a.cz) > a.half + a.wid + 1) return false;
    for (let t = i0; t < i0 + k; t += 3) {
      const p = g.idx[t] * 3, q = g.idx[t + 1] * 3, r = g.idx[t + 2] * 3;
      const x1 = P[p], z1 = P[p + 2], x2 = P[q], z2 = P[q + 2], x3 = P[r], z3 = P[r + 2];
      const d = (z2 - z3) * (x1 - x3) + (x3 - x2) * (z1 - z3); if (Math.abs(d) < 1e-12) continue;
      const l1 = ((z2 - z3) * (x - x3) + (x3 - x2) * (z - z3)) / d, l2 = ((z3 - z1) * (x - x3) + (x1 - x3) * (z - z3)) / d;
      if (l1 >= 0 && l2 >= 0 && l1 + l2 <= 1) return true;
    }
    return false;
  }
  async function runAuto() {
    if (!M.geom) return;
    if (!(M.cur.grids || []).length) { say("File IFC không có lưới trục (IfcGrid) – không gán tự động được. Hãy gán tay: chọn cấu kiện 3D rồi bấm Gán."); return; }
    const had = M.links.some((l) => l.length);
    if (had && !confirm("Gán lại toàn bộ theo lưới trục? Các gán tay trước đó sẽ bị thay.")) return;
    say("Đang gán theo lưới trục…");
    await new Promise((r) => setTimeout(r, 20));
    const { links, rep } = autoLink();
    M.links = links; M.report = rep;
    const n = links.filter((l) => l.length).length;
    await saveLinks(`Đã gán ${n}/${links.length} cấu kiện 3D với cấu kiện mặt bằng.`);
    paint(); render();
  }

  // ---------- tô màu ----------
  function nameOf(prj, i) { return (prj && prj.stepNames && prj.stepNames[i]) || BASE_NAMES[i]; }
  function stateOf(i) {
    const L = M.links[i]; if (!L || !L.length) return null;
    let worst = null;
    for (const l of L) {
      const prj = M.plans[l.pid], map = M.maps[l.pid]; if (!prj || !map) continue;
      const st = stepsFor(prj, l.n), lv = levelIn(prj, map, l.n, M.date), k = lv ? st.indexOf(lv - 1) + 1 : 0, fr = st.length ? k / st.length : 0;
      if (!worst || fr < worst.fr) worst = { fr, lv, prj };
    }
    return worst || { fr: 0, lv: 0, prj: null };
  }
  const hex = (h) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
  function paint() {
    if (!M.viewer || !M.geom) return;
    const n = M.geom.elements.length, rgb = new Uint8Array(n * 3), orig = new Uint8Array(n);
    const leg = new Map(); let nNo = 0, nNone = 0;
    for (let i = 0; i < n; i++) {
      let c;
      if (M.sel.has(i)) c = SEL;
      if (M.mode === "orig") { if (!c) orig[i] = 1; else rgb.set(hex(c), i * 3); continue; }
      const s = stateOf(i);
      if (!s) { nNo++; c = c || NO_LINK; }
      else if (!s.lv) { nNone++; c = c || NOT_STARTED; }
      else {
        const col = STEPS[s.lv - 1].color, key = col + "|" + nameOf(s.prj, s.lv - 1);
        leg.set(key, (leg.get(key) || 0) + 1); c = c || col;
      }
      rgb.set(hex(c), i * 3);
    }
    M.viewer.setColors(rgb, orig);
    M.legend = { leg, nNo, nNone };
    renderLegend();
  }
  function renderLegend() {
    const el = $("m3legend"); if (!el) return;
    if (!M.geom) { el.innerHTML = ""; return; }
    if (M.mode === "orig") { el.innerHTML = `<span>Màu gốc của mô hình</span>`; return; }
    const { leg, nNo, nNone } = M.legend || { leg: new Map(), nNo: 0, nNone: 0 };
    el.innerHTML = `<span><i style="background:${NOT_STARTED}"></i>Chưa thi công ${nNone}</span>` +
      [...leg].map(([k, v]) => { const [c, t] = k.split("|"); return `<span><i style="background:${c}"></i>${esc(t)} ${v}</span>`; }).join("") +
      `<span><i style="background:${NO_LINK}"></i>Chưa gán mặt bằng ${nNo}</span>`;
  }

  // ---------- lọc / khung nhìn ----------
  function applyVisible() {
    if (!M.viewer || !M.geom) return;
    const els = M.geom.elements, mask = new Uint8Array(els.length);
    for (let i = 0; i < els.length; i++) {
      const okT = !M.type || els[i].type === M.type, okS = M.storey < 0 || els[i].storey === M.storey;
      mask[i] = okT && okS ? 1 : M.type ? 2 : 0;
    }
    M.viewer.setVisible(mask);
  }
  function applyView() {
    if (!M.viewer || !M.geom) return;
    M.viewer.setView(M.view);
    applyCut();
  }
  function applyCut() {
    if (!M.viewer || !M.geom) return;
    const b = M.geom.bbox;
    if (!M.cut) { M.viewer.setCut(null); return; }
    const ax = M.cut === "h" ? 1 : M.cut === "a" ? 2 : 0;
    M.viewer.setCut({ axis: ax, pos: b[ax] + (b[ax + 3] - b[ax]) * M.cutPos, flip: false });
  }

  // ---------- chọn ----------
  function pick(i, add) {
    if (i === null) { if (!add) M.sel.clear(); }
    else if (add) { M.sel.has(i) ? M.sel.delete(i) : M.sel.add(i); }
    else { const only = M.sel.size === 1 && M.sel.has(i); M.sel.clear(); if (!only) M.sel.add(i); }
    paint(); render();
  }

  // ---------- tải mô hình IFC lên ----------
  async function upload(file) {
    if (!file) return;
    if (!/\.ifc$/i.test(file.name)) { say("Chọn file .ifc"); return; }
    const skipRebar = $("m3rebar") ? $("m3rebar").checked : true;
    say("Đang đọc file IFC trên máy (file lớn có thể mất vài phút)…");
    try {
      const buf = await file.arrayBuffer();
      const res = await new Promise((ok, bad) => {
        const w = new Worker(new URL(`./bim/ifc-worker.js?v=${V}`, import.meta.url), { type: "module" });
        w.onmessage = (e) => {
          const m = e.data;
          if (m.type === "progress") say(m.msg + (m.frac ? ` (${Math.round(m.frac * 100)}%)` : ""));
          else if (m.type === "done") { w.terminate(); ok(m); }
          else if (m.type === "error") { w.terminate(); bad(new Error(m.msg)); }
        };
        w.onerror = (e) => { w.terminate(); bad(new Error(e.message || "Lỗi đọc IFC")); };
        w.postMessage({ data: buf, skipRebar, wasm: new URL("../web-ifc/", import.meta.url).href }, [buf]);
      });
      const me = ctx.me();
      const meta = {
        name: file.name.replace(/\.ifc$/i, ""), file: file.name, size: res.gz.length, ifcSize: file.size,
        count: res.elementCount, storeys: res.storeys.map((s) => s.name), types: res.types,
        grids: res.grids.map((g) => ({ tag: g.tag, a: g.a.map((x) => +x.toFixed(4)), b: g.b.map((x) => +x.toFixed(4)) })),
        off: (res.off || [0, 0, 0]).map((x) => +x.toFixed(4)),
        by: me.uid, byName: me.name || me.email || "", at: new Date().toISOString(), lk: {},
      };
      const id = await ctx.be.addModel(M.house, meta, res.gz, (i, n) => say(`Đang lưu mô hình lên máy chủ: phần ${i + 1}/${n}…`));
      M.models.unshift({ id, ...meta, n: Math.ceil(res.gz.length / 900000), ready: true });
      say(`Đã tải lên ${res.elementCount} cấu kiện, ${meta.grids.length} trục.`, true);
      await openModel(id);
      if (meta.grids.length) await runAuto();
    } catch (e) {
      console.error(e);
      say("Tải mô hình lỗi: " + (e.code === "permission-denied" ? "chỉ quản trị nhà được tải mô hình (hoặc chưa publish Firestore Rules mới)" : e.message || e));
    }
  }
  async function removeModel() {
    const m = M.cur; if (!m || !confirm(`Xoá mô hình "${m.name}"? Không khôi phục được.`)) return;
    try {
      await ctx.be.delModel(M.house, m);
      M.models = M.models.filter((x) => x.id !== m.id); M.cur = null; M.geom = null;
      if (M.viewer) { M.viewer.dispose(); M.viewer = null; $("m3view").innerHTML = ""; }
      say("Đã xoá mô hình.", true); render();
      if (M.models.length) openModel(M.models[0].id);
    } catch (e) { say("Xoá lỗi: " + (e.code || e.message)); }
  }

  // ---------- 4D: phát theo ngày ----------
  function dateRange() {
    let lo = null;
    for (const pid in M.maps) for (const n in M.maps[pid]) for (const d of M.maps[pid][n].d || []) if (d && (!lo || d < lo)) lo = d;
    return [lo || todayStr(), todayStr()];
  }
  const dayN = (d) => Math.round(Date.parse(d + "T00:00:00Z") / 864e5);
  const nDay = (n) => new Date(n * 864e5).toISOString().slice(0, 10);
  function stopPlay() { if (M.playing) { clearInterval(M.playing); M.playing = 0; const b = $("m3play"); if (b) b.textContent = "▶"; } }
  function play() {
    if (M.playing) { stopPlay(); return; }
    const [lo, hi] = dateRange(); let d = dayN(M.date) >= dayN(hi) ? dayN(lo) : dayN(M.date);
    $("m3play").textContent = "⏸";
    const step = Math.max(1, Math.round((dayN(hi) - dayN(lo)) / 80));
    M.playing = setInterval(() => {
      d = Math.min(dayN(hi), d + step); M.date = nDay(d); syncDate(); paint();
      if (d >= dayN(hi)) stopPlay();
    }, 120);
  }
  function syncDate() {
    const [lo, hi] = dateRange(), s = $("m3slider"), i = $("m3date");
    if (s) { s.min = dayN(lo); s.max = dayN(hi); s.value = dayN(M.date); }
    if (i) i.value = M.date;
  }

  // ---------- bảng điều khiển ----------
  function compLabel(pid, n) {
    const prj = M.plans[pid]; if (!prj) return n;
    return ctx.itemName(n, prj);
  }
  function linkInfo(l) {
    const prj = M.plans[l.pid], map = M.maps[l.pid] || {};
    if (!prj) return `<div class="m3lk">${esc(l.pid)} · ${esc(l.n)}</div>`;
    const st = stepsFor(prj, l.n), d = (map[l.n] && map[l.n].d) || [];
    const rows = st.map((s) => { const v = dateOf(d, s); return `<span class="${v && v <= M.date ? "dn" : ""}"><i style="background:${STEPS[s].color}"></i>${esc(nameOf(prj, s))}${v ? " " + fmt(v) : ""}</span>`; }).join("");
    return `<div class="m3lk"><div><a href="#" class="m3go" data-pid="${esc(l.pid)}" data-n="${esc(l.n)}" title="Mở trên mặt bằng">${esc(ctx.planName(l.pid))} · <b>${esc(compLabel(l.pid, l.n))}</b></a>
      ${isAdm() ? `<button class="x m3unl" data-pid="${esc(l.pid)}" data-n="${esc(l.n)}" title="Bỏ gán">×</button>` : ""}</div><div class="m3steps">${rows}</div></div>`;
  }
  function render() {
    const s = $("m3sec"); if (!s || !M.on) return;
    const g = M.geom, adm = isAdm();
    let h = `<div class="seg m3seg"><button id="m3one"${M.all ? "" : ' class="on"'}>${esc(ctx.houseName(M.house))}</button><button id="m3all"${M.all ? ' class="on"' : ""} title="Ghép mô hình của mọi nhà theo vị trí trong file IFC">🌐 Toàn công trình</button></div>`;
    if (M.all) {
      h += `<h2>Mô hình 3D – Toàn công trình</h2><div class="small muted">${M.parts.length} mô hình, ${g ? g.elements.length : 0} cấu kiện. Mô hình trùng tên file ở nhiều nhà chỉ hiện một lần.</div>`;
      if ((M.skipped || []).length) h += `<details class="note small"><summary>${M.skipped.length} mô hình khác hệ toạ độ nên không ghép</summary>${M.skipped.map((x) => esc(x.m.name.replace(/^TNCOF\.01-24-3D-/, ""))).join(", ")}<br>Các file này được xuất theo toạ độ nội bộ, cách nhóm mô hình chính hơn 3 km. Xem riêng trong từng nhà, hoặc xuất lại IFC theo toạ độ chung (shared coordinates).</details>`;
      h += `<label class="chk small"><input type="checkbox" id="m3lite"${M.lite ? " checked" : ""}> Bản nhẹ (bỏ nội thất, thiết bị, lan can, chi tiết nhỏ – dùng cho điện thoại)</label>`;
      if (adm) h += `<div class="m3row"><button id="m3pos" title="Chọn các file IFC đã tải lên để đọc lại vị trí gốc (không tải lại hình)">📍 Cập nhật vị trí từ file IFC</button><input type="file" id="m3posfile" accept=".ifc" multiple hidden></div>`;
    } else {
    h += `<h2>Mô hình 3D – ${esc(ctx.houseName(M.house))}</h2>`;
    h += `<label class="ntrow"><span>Mô hình</span><select id="m3model">${M.models.length ? M.models.map((m) => `<option value="${esc(m.id)}"${M.cur && m.id === M.cur.id ? " selected" : ""}>${esc(m.name)} · ${m.count} cấu kiện</option>`).join("") : `<option>— chưa có mô hình —</option>`}</select></label>`;
    if (adm) h += `<div class="m3row"><button id="m3up" class="primary">⬆ Tải mô hình IFC</button>${M.cur ? `<button id="m3del">Xoá mô hình</button>` : ""}
      <label class="chk small"><input type="checkbox" id="m3rebar" checked> Bỏ cốt thép</label><input type="file" id="m3file" accept=".ifc" hidden></div>`;
    else if (!M.models.length) h += `<div class="empty">Nhà này chưa có mô hình 3D. Quản trị nhà tải file IFC lên tại đây.</div>`;
    }
    if (!M.all) h += `<label class="chk small"><input type="checkbox" id="m3lite"${M.lite ? " checked" : ""}> Bản nhẹ (bỏ nội thất, thiết bị, chi tiết nhỏ – cho điện thoại)</label>`;
    h += `<div class="msg" id="m3msg">${esc(M.busy)}</div>`;
    if (g) {
      const types = [...new Set(g.elements.map((e) => e.type))].sort();
      h += `<div class="m3grid">
        <label class="ntrow"><span>${M.all ? "Hạng mục" : "Tầng"}</span><select id="m3storey"><option value="-1">${M.all ? "Tất cả hạng mục" : "Tất cả tầng"}</option>${g.storeys.map((x, i) => `<option value="${i}"${i === M.storey ? " selected" : ""}>${esc(x.name)}</option>`).join("")}</select></label>
        <label class="ntrow"><span>Loại cấu kiện</span><select id="m3type"><option value="">Mọi loại</option>${types.map((t) => `<option value="${t}"${t === M.type ? " selected" : ""}>${esc(M.lib.typeVi(t))}</option>`).join("")}</select></label>
        <label class="ntrow"><span>Khung nhìn</span><select id="m3view2">${[["3d", "Phối cảnh 3D"], ["plan", "Mặt bằng"], ["front", "Mặt đứng trước"], ["back", "Mặt đứng sau"], ["left", "Mặt đứng trái"], ["right", "Mặt đứng phải"]].map(([v, t]) => `<option value="${v}"${v === M.view ? " selected" : ""}>${t}</option>`).join("")}</select></label>
        <label class="ntrow"><span>Mặt cắt</span><select id="m3cut">${[["", "Không cắt"], ["h", "Cắt ngang"], ["a", "Cắt dọc A-A"], ["b", "Cắt dọc B-B"]].map(([v, t]) => `<option value="${v}"${v === M.cut ? " selected" : ""}>${t}</option>`).join("")}</select></label>
      </div>
      ${M.cut ? `<input type="range" id="m3cutpos" min="0" max="1" step="0.005" value="${M.cutPos}" class="m3range">` : ""}
      <div class="m3row"><label class="ntrow" style="flex:1"><span>Màu</span><select id="m3mode"><option value="prog"${M.mode === "prog" ? " selected" : ""}>Theo tiến độ trên mặt bằng</option><option value="orig"${M.mode === "orig" ? " selected" : ""}>Màu gốc mô hình</option></select></label>
        <label class="chk small"><input type="checkbox" id="m3edges"${M.edges ? " checked" : ""}> Nét viền</label></div>
      <div class="m3row"><span class="small">Tiến độ đến ngày</span><input type="date" id="m3date" value="${M.date}"><button id="m3today">Hôm nay</button><button id="m3refresh" title="Tải lại tiến độ mới nhất">↻</button></div>
      <div class="m3row"><button id="m3play" title="Phát tiến độ theo thời gian">▶</button><input type="range" id="m3slider" class="m3range" style="flex:1"></div>`;
      // cấu kiện đang chọn
      const selL = [...M.sel];
      if (selL.length === 1) {
        const i = selL[0], e = g.elements[i];
        h += `<h3 class="nth">${esc(M.lib.typeVi(e.type))} ${esc(e.name || "")}</h3>
          <div class="small muted">${esc(e.type)} · ${esc(g.storeys[e.storey] ? g.storeys[e.storey].name : "")}${e.lvl ? " · " + esc(e.lvl) : ""} · ${esc(e.guid)}</div>
          ${M.links[i].length ? M.links[i].map(linkInfo).join("") : `<div class="note">Chưa gán với cấu kiện mặt bằng nào.</div>`}`;
      } else if (selL.length > 1) {
        const nl = selL.filter((i) => M.links[i].length).length;
        h += `<h3 class="nth">Đang chọn ${selL.length} cấu kiện</h3><div class="small">${nl} cấu kiện đã gán mặt bằng.</div>`;
      } else {
        h += `<div class="empty small">Bấm vào cấu kiện để xem tiến độ. Giữ Ctrl/Shift để chọn thêm; giữ Shift rồi kéo để quét chọn (Alt để bỏ chọn).</div>`;
      }
      if (adm && selL.length && !M.all) {
        const plans = Object.keys(M.plans);
        const pidSel = M.linkPid && M.plans[M.linkPid] ? M.linkPid : plans[0];
        h += `<div class="m3link"><div class="small muted">Gán ${selL.length} cấu kiện 3D đang chọn với cấu kiện mặt bằng:</div>
          <div class="m3row"><select id="m3lpid">${plans.map((p) => `<option value="${esc(p)}"${p === pidSel ? " selected" : ""}>${esc(ctx.planName(p))}</option>`).join("")}</select>
          <input id="m3lcomp" list="m3comps" placeholder="Tên cấu kiện, vd F5 (1-3/1-E)"><datalist id="m3comps">${pidSel ? compOptions(pidSel) : ""}</datalist></div>
          <div class="m3row"><button id="m3ladd" class="primary">Gán</button><button id="m3lclr">Bỏ mọi gán của cấu kiện đang chọn</button></div></div>`;
      }
      if (adm && !M.all) {
        h += `<div class="m3row" style="margin-top:10px"><button id="m3auto" title="Gán cấu kiện 3D với cấu kiện mặt bằng theo lưới trục trùng tên">🔗 Tự động gán theo lưới trục</button></div>
          <div class="small muted">${(M.cur.grids || []).length} trục trong file IFC${(M.cur.grids || []).length ? ": " + esc(M.cur.grids.slice(0, 14).map((x) => x.tag).join(", ")) + (M.cur.grids.length > 14 ? "…" : "") : ""}.</div>`;
        if (M.report) h += `<table class="stats m3rep">${M.report.map((r) => `<tr><td>${esc(r.name)}</td><td>${r.ok ? `${r.nComp}/${r.tot}` : `<span class="muted">${esc(r.why)}</span>`}</td></tr>`).join("")}</table>`;
      }
    }
    s.innerHTML = h;
    bindPanel();
    syncDate();
  }
  function compOptions(pid) {
    const prj = M.plans[pid]; if (!prj) return "";
    return prj.geo.map((x) => `<option value="${esc(ctx.itemName(x.n, prj))}">`).join("") + (prj.cells || []).map((c) => `<option value="${esc(ctx.itemName(c.n, prj))}">`).join("");
  }
  function compByLabel(pid, label) {
    const prj = M.plans[pid]; if (!prj) return null;
    const L = label.trim().toLowerCase(); if (!L) return null;
    for (const x of prj.geo) if (ctx.itemName(x.n, prj).toLowerCase() === L || (x.t || x.n).toLowerCase() === L || x.n === label.trim()) return x.n;
    for (const c of prj.cells || []) if (ctx.itemName(c.n, prj).toLowerCase() === L || c.n.toLowerCase() === L) return c.n;
    return null;
  }
  function bindPanel() {
    const on = (id, ev, f) => { const e = $(id); if (e) e[ev] = f; };
    on("m3model", "onchange", (e) => openModel(e.target.value));
    on("m3all", "onclick", () => { if (!M.all) openAll(); });
    on("m3one", "onclick", () => { if (M.all) openHouse(ctx.house()); });
    on("m3lite", "onchange", (e) => { M.lite = e.target.checked; if (M.all) openAll(); else if (M.cur) openModel(M.cur.id); });
    on("m3pos", "onclick", () => { $("m3posfile").value = ""; $("m3posfile").click(); });
    on("m3posfile", "onchange", (e) => { if (e.target.files.length) updatePositions([...e.target.files]); });
    on("m3up", "onclick", () => { $("m3file").value = ""; $("m3file").click(); });
    on("m3file", "onchange", (e) => upload(e.target.files[0]));
    on("m3del", "onclick", removeModel);
    on("m3storey", "onchange", (e) => { M.storey = +e.target.value; applyVisible(); });
    on("m3type", "onchange", (e) => { M.type = e.target.value; applyVisible(); });
    on("m3view2", "onchange", (e) => { M.view = e.target.value; applyView(); });
    on("m3cut", "onchange", (e) => { M.cut = e.target.value; applyCut(); render(); });
    on("m3cutpos", "oninput", (e) => { M.cutPos = +e.target.value; applyCut(); });
    on("m3mode", "onchange", (e) => { M.mode = e.target.value; paint(); });
    on("m3edges", "onchange", (e) => { M.edges = e.target.checked; M.viewer && M.viewer.setEdges(M.edges); });
    on("m3date", "onchange", (e) => { if (e.target.value) { M.date = e.target.value; stopPlay(); syncDate(); paint(); } });
    on("m3today", "onclick", () => { M.date = todayStr(); stopPlay(); syncDate(); paint(); });
    on("m3refresh", "onclick", refresh);
    on("m3slider", "oninput", (e) => { M.date = nDay(+e.target.value); stopPlay(); syncDate(); paint(); });
    on("m3play", "onclick", play);
    on("m3auto", "onclick", runAuto);
    on("m3lpid", "onchange", (e) => { M.linkPid = e.target.value; $("m3comps").innerHTML = compOptions(M.linkPid); $("m3lcomp").value = ""; });
    on("m3ladd", "onclick", async () => {
      const pid = $("m3lpid").value, n = compByLabel(pid, $("m3lcomp").value);
      if (!n) { say("Không tìm thấy cấu kiện này trên mặt bằng đã chọn."); return; }
      M.linkPid = pid;
      for (const i of M.sel) if (!M.links[i].some((l) => l.pid === pid && l.n === n)) M.links[i].push({ pid, n });
      await saveLinks(`Đã gán ${M.sel.size} cấu kiện 3D với ${compLabel(pid, n)}.`); paint(); render();
    });
    on("m3lclr", "onclick", async () => { for (const i of M.sel) M.links[i] = []; await saveLinks("Đã bỏ gán."); paint(); render(); });
    document.querySelectorAll("#m3sec .m3unl").forEach((b) => (b.onclick = async () => {
      for (const i of M.sel) M.links[i] = M.links[i].filter((l) => !(l.pid === b.dataset.pid && l.n === b.dataset.n));
      await saveLinks("Đã bỏ gán."); paint(); render();
    }));
    document.querySelectorAll("#m3sec .m3go").forEach((a) => (a.onclick = (e) => { e.preventDefault(); ctx.gotoPlan(a.dataset.pid, a.dataset.n); }));
  }
  function bind() {
    $("m3multi").onclick = () => { M.multi = !M.multi; $("m3multi").classList.toggle("on", M.multi); };
    $("m3box").onclick = () => { M.box = !M.box; $("m3box").classList.toggle("on", M.box); if (M.viewer) M.viewer.boxMode = M.box; };
    $("m3fit").onclick = () => { if (M.viewer) M.viewer.fit(M.sel.size ? [...M.sel] : undefined); };
    $("m3clear").onclick = () => { M.sel.clear(); paint(); render(); };
    $("m3png").onclick = () => {
      if (!M.viewer) return;
      const a = document.createElement("a"); a.href = M.viewer.screenshot(); a.download = `3D_${M.all ? "toan-cong-trinh" : M.house}_${M.date}.png`; a.click();
    };
  }
  // Mặt bằng thay đổi tiến độ (đang xem cùng nhà) → cập nhật màu
  function onPlanData(pid, map) { if (M.maps[pid]) { M.maps[pid] = map; if (M.on) paint(); } }
  return { bind, setActive, onHouse, onPlanData, get active() { return M.on; } };
}
