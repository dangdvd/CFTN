// Lớp truy cập Firebase (Auth + Firestore). Giao diện không gọi Firebase trực tiếp.
import { firebaseConfig, FIREBASE_SDK } from "./config.js";

const { initializeApp } = await import(`${FIREBASE_SDK}/firebase-app.js`);
const A = await import(`${FIREBASE_SDK}/firebase-auth.js`);
const F = await import(`${FIREBASE_SDK}/firebase-firestore.js`);

const app = initializeApp(firebaseConfig);
const auth = A.getAuth(app);
auth.languageCode = "vi";
const db = F.getFirestore(app);

export function onUser(cb) {
  return A.onAuthStateChanged(auth, cb);
}

export async function signIn() {
  const provider = new A.GoogleAuthProvider();
  provider.setCustomParameters({ prompt: "select_account" });
  try {
    await A.signInWithPopup(auth, provider);
  } catch (e) {
    // Một số trình duyệt điện thoại chặn popup → chuyển sang redirect
    if (e && (e.code === "auth/popup-blocked" || e.code === "auth/operation-not-supported-in-this-environment")) {
      await A.signInWithRedirect(auth, provider);
    } else {
      throw e;
    }
  }
}

// ---------- Email + mật khẩu ----------
const actionSettings = () => ({ url: location.origin + location.pathname });

export function signInEmail(email, password) {
  return A.signInWithEmailAndPassword(auth, email, password);
}

export async function signUpEmail(email, password) {
  const cred = await A.createUserWithEmailAndPassword(auth, email, password);
  await A.sendEmailVerification(cred.user, actionSettings());
  return cred.user;
}

export function resendVerification() {
  return A.sendEmailVerification(auth.currentUser, actionSettings());
}

// Tải lại trạng thái user (sau khi bấm link xác nhận) và làm mới token
export async function reloadUser() {
  await A.reload(auth.currentUser);
  await auth.currentUser.getIdToken(true);
  return auth.currentUser;
}

export function resetPassword(email) {
  return A.sendPasswordResetEmail(auth, email, actionSettings());
}

export function signOut() {
  return A.signOut(auth);
}

// ---------- Vai trò ----------
export async function getRole(email) {
  const s = await F.getDoc(F.doc(db, "roles", email.toLowerCase()));
  return s.exists() ? s.data() : null;
}

export function watchRoles(cb, err) {
  return F.onSnapshot(F.collection(db, "roles"),
    (snap) => cb(snap.docs.map((d) => ({ email: d.id, ...d.data() }))), err);
}

export function setRole(email, data) {
  return F.setDoc(F.doc(db, "roles", email.toLowerCase()), data);
}

export function deleteRole(email) {
  return F.deleteDoc(F.doc(db, "roles", email.toLowerCase()));
}

// ---------- Dữ liệu móng ----------
export function watchMong(projectId, cb, err) {
  return F.onSnapshot(F.collection(db, "projects", projectId, "mong"), (snap) => {
    const out = {};
    snap.docs.forEach((d) => { out[d.id.replace(/^m/, "")] = d.data(); });
    cb(out, snap.metadata.fromCache);
  }, err);
}

export async function getMongAll(projectId) {
  const snap = await F.getDocs(F.collection(db, "projects", projectId, "mong"));
  const out = {};
  snap.docs.forEach((d) => { out[d.id.replace(/^m/, "")] = d.data(); });
  return out;
}

export function saveMong(projectId, n, data) {
  return F.setDoc(F.doc(db, "projects", projectId, "mong", "m" + n), data);
}

// ---------- Kế hoạch & báo cáo tuần ----------
// projects/{id}/weeks/w{yyyy-mm-dd ngày đầu tuần} và projects/{id}/weeks/_cfg (khối lượng tổng theo công tác)
export function watchWeek(projectId, wid, cb, err) {
  return F.onSnapshot(F.doc(db, "projects", projectId, "weeks", wid),
    (s) => cb(s.exists() ? s.data() : null, s.metadata), err);
}

export async function getWeek(projectId, wid) {
  const s = await F.getDoc(F.doc(db, "projects", projectId, "weeks", wid));
  return s.exists() ? s.data() : null;
}

export function saveWeek(projectId, wid, data) {
  return F.setDoc(F.doc(db, "projects", projectId, "weeks", wid), data);
}

// Ghi nhiều móng một lần (tối đa 400 thao tác / batch)
export async function saveMongMany(projectId, entries) {
  for (let i = 0; i < entries.length; i += 400) {
    const b = F.writeBatch(db);
    entries.slice(i, i + 400).forEach(([n, data]) =>
      b.set(F.doc(db, "projects", projectId, "mong", "m" + n), data));
    await b.commit();
  }
}

// ---------- Nghiệm thu ----------
// projects/{id}/nt/{rid}: biên bản nghiệm thu {s, items[], date, no, ins, note, photos:[{id,t}], by, byName, at}
// projects/{id}/ntimg/{iid}: ảnh đầy đủ {d: dataURL JPEG, by, at} (lưu thẳng trong Firestore, không cần Storage)
const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
export function watchNT(projectId, cb, err) {
  return F.onSnapshot(F.collection(db, "projects", projectId, "nt"), (snap) => {
    cb(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
  }, err);
}
export async function getNTAll(projectId) {
  const snap = await F.getDocs(F.collection(db, "projects", projectId, "nt"));
  return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
}
export async function addNT(projectId, data) {
  const id = newId(); await F.setDoc(F.doc(db, "projects", projectId, "nt", id), data); return id;
}
export function setNT(projectId, id, data) { return F.setDoc(F.doc(db, "projects", projectId, "nt", id), data); }
export function delNT(projectId, id) { return F.deleteDoc(F.doc(db, "projects", projectId, "nt", id)); }
export async function addNTImg(projectId, data) {
  const id = newId(); await F.setDoc(F.doc(db, "projects", projectId, "ntimg", id), data); return id;
}
export async function getNTImg(projectId, id) {
  const s = await F.getDoc(F.doc(db, "projects", projectId, "ntimg", id));
  return s.exists() ? s.data() : null;
}
export function delNTImg(projectId, id) { return F.deleteDoc(F.doc(db, "projects", projectId, "ntimg", id)); }

// ---------- Mô hình 3D (IFC đã chuyển sang dạng hình khối gọn, nén gzip) ----------
// projects/{nhà}-3d/models/{mid}: {name, file, size, n (số phần), at, by, byName, count, storeys, types, grids, lk: {guid: ["pid|n", …]}}
// projects/{nhà}-3d/models/{mid}/c/{i}: {b: Bytes} – mỗi phần ≤ 900 KB (giới hạn 1 MB/tài liệu Firestore)
const M3 = (house) => `${house}-3d`;
const CHUNK = 900000;
export async function listModels(house) {
  const snap = await F.getDocs(F.collection(db, "projects", M3(house), "models"));
  return snap.docs.map((d) => ({ id: d.id, ...d.data() })).filter((m) => m.ready);
}
export async function addModel(house, meta, gz, onProgress) {
  const id = newId(), n = Math.ceil(gz.length / CHUNK);
  for (let i = 0; i < n; i++) {
    onProgress && onProgress(i, n);
    await F.setDoc(F.doc(db, "projects", M3(house), "models", id, "c", String(i)), { b: F.Bytes.fromUint8Array(gz.subarray(i * CHUNK, (i + 1) * CHUNK)) });
  }
  await F.setDoc(F.doc(db, "projects", M3(house), "models", id), { ...meta, n, ready: true });
  return id;
}
export async function getModelGz(house, m) {
  const parts = await Promise.all(Array.from({ length: m.n }, async (_, i) => {
    const s = await F.getDoc(F.doc(db, "projects", M3(house), "models", m.id, "c", String(i)));
    if (!s.exists()) throw new Error("Thiếu phần " + (i + 1) + " của mô hình");
    return s.data().b.toUint8Array();
  }));
  const out = new Uint8Array(parts.reduce((a, p) => a + p.length, 0)); let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}
export function updateModel(house, mid, data) {
  return F.updateDoc(F.doc(db, "projects", M3(house), "models", mid), data);
}
export function saveModelLinks(house, mid, lk, by) {
  return F.updateDoc(F.doc(db, "projects", M3(house), "models", mid), { lk, lkBy: by, lkAt: new Date().toISOString() });
}
export async function delModel(house, m) {
  await F.deleteDoc(F.doc(db, "projects", M3(house), "models", m.id));
  for (let i = 0; i < (m.n || 0); i++) { try { await F.deleteDoc(F.doc(db, "projects", M3(house), "models", m.id, "c", String(i))); } catch (e) { /* bỏ qua */ } }
}

// Bản nhẹ toàn công trình (dùng cho điện thoại): projects/site-3d/models/lite
export async function getLiteMeta() {
  const s = await F.getDoc(F.doc(db, "projects", "site-3d", "models", "lite"));
  return s.exists() ? s.data() : null;
}
export async function saveLite(meta, gz) {
  const n = Math.ceil(gz.length / CHUNK);
  for (let i = 0; i < n; i++) await F.setDoc(F.doc(db, "projects", "site-3d", "models", "lite", "c", String(i)), { b: F.Bytes.fromUint8Array(gz.subarray(i * CHUNK, (i + 1) * CHUNK)) });
  await F.setDoc(F.doc(db, "projects", "site-3d", "models", "lite"), { ...meta, n, ready: true });
}
