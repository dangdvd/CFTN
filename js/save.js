// Lưu file xuất (ảnh/PDF) chạy được cả trên iPhone/iPad.
// Máy tính: tải bằng blob URL. Điện thoại: mở bảng Chia sẻ của hệ điều hành (Lưu ảnh / Lưu vào Tệp);
// nếu trình duyệt không cho mở ngay (đã quá lâu sau lần bấm), hiện nút để người dùng bấm lại.
const isTouch = () => matchMedia("(pointer: coarse)").matches || /iPhone|iPad|iPod|Android/i.test(navigator.userAgent);
const mimeOf = (name) => (/\.pdf$/i.test(name) ? "application/pdf" : /\.jpe?g$/i.test(name) ? "image/jpeg" : "image/png");

function download(blob, name) {
  const url = URL.createObjectURL(blob), a = document.createElement("a");
  a.href = url; a.download = name; a.rel = "noopener"; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}
async function prompt(blob, name, file) {
  document.getElementById("saveSheet")?.remove();
  const url = URL.createObjectURL(blob), d = document.createElement("div");
  // ảnh xem trước dùng data URL: nhấn giữ trên iPhone có mục "Lưu vào Ảnh"
  const isImg = /^image\//.test(blob.type);
  const dataUrl = isImg ? await new Promise((r) => { const fr = new FileReader(); fr.onload = () => r(fr.result); fr.readAsDataURL(blob); }) : "";
  d.id = "saveSheet"; d.className = "savesheet";
  const img = isImg ? `<img src="${dataUrl}" alt="">` : "";
  d.innerHTML = `<div class="savebox"><b>File đã sẵn sàng</b><div class="small">${name}</div>${img}
    <div class="savebtns">${file ? `<button class="primary" id="saveShare">${isImg ? "Lưu vào Ảnh / Chia sẻ" : "Lưu / Chia sẻ"}</button>` : ""}
    <a class="btn" id="saveOpen" href="${url}" download="${name}" target="_blank" rel="noopener">Lưu vào Tệp</a>
    <button id="saveClose">Đóng</button></div>
    ${isImg ? `<div class="small muted">Bấm <b>Lưu vào Ảnh / Chia sẻ</b> rồi chọn <b>Lưu hình ảnh</b>, hoặc nhấn giữ vào ảnh trên rồi chọn <b>Lưu vào Ảnh</b>.</div>` : ""}</div>`;
  document.body.appendChild(d);
  const close = () => { d.remove(); setTimeout(() => URL.revokeObjectURL(url), 60000); };
  d.querySelector("#saveClose").onclick = close;
  d.onclick = (e) => { if (e.target === d) close(); };
  const sb = d.querySelector("#saveShare");
  if (sb) sb.onclick = async () => { try { await navigator.share({ files: [file] }); close(); } catch (e) { if (e.name !== "AbortError") download(blob, name); } };
}
export async function saveBlob(blob, name) {
  if (!isTouch()) { download(blob, name); return; }
  const file = new File([blob], name, { type: blob.type || mimeOf(name) });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try { await navigator.share({ files: [file] }); return; }
    catch (e) { if (e.name === "AbortError") return; } // NotAllowedError: hết hiệu lực lần bấm → hiện nút
    await prompt(blob, name, file); return;
  }
  await prompt(blob, name, null);
}
export function saveCanvas(cv, name, type = "image/png", q = 0.92) {
  return new Promise((ok, bad) => cv.toBlob((b) => (b ? saveBlob(b, name).then(ok, bad) : bad(new Error("Ảnh quá lớn, trình duyệt không tạo được"))), type, q));
}
export function savePdf(doc, name) { return saveBlob(doc.output("blob"), name); }
