const DB_NAME = "esto-chomal-local-profile";
const STORE_NAME = "avatars";
const DB_VERSION = 1;
function openAvatarDB() {
  return new Promise((resolve, reject) => {
    if (!("indexedDB" in globalThis)) return reject(new Error("IndexedDB is unavailable in this browser."));
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(STORE_NAME)) request.result.createObjectStore(STORE_NAME);
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error("Could not open local avatar storage."));
  });
}
export async function saveLocalAvatar(userId, blob) {
  const db = await openAvatarDB();
  try { await new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, "readwrite");
    tx.objectStore(STORE_NAME).put(blob, String(userId));
    tx.oncomplete = resolve;
    tx.onerror = () => reject(tx.error || new Error("Could not save avatar."));
    tx.onabort = () => reject(tx.error || new Error("Avatar save was cancelled."));
  }); } finally { db.close(); }
}
export async function getLocalAvatar(userId) {
  const db = await openAvatarDB();
  try { return await new Promise((resolve, reject) => {
    const request = db.transaction(STORE_NAME, "readonly").objectStore(STORE_NAME).get(String(userId));
    request.onsuccess = () => resolve(request.result || null);
    request.onerror = () => reject(request.error || new Error("Could not read local avatar."));
  }); } finally { db.close(); }
}
export async function deleteLocalAvatar(userId) {
  const db = await openAvatarDB();
  try { await new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, "readwrite");
    tx.objectStore(STORE_NAME).delete(String(userId));
    tx.oncomplete = resolve;
    tx.onerror = () => reject(tx.error || new Error("Could not delete local avatar."));
  }); } finally { db.close(); }
}
