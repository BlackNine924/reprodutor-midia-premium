// db.js - Gerenciador do Banco de Dados IndexedDB (100% Local e Offline)

const DB_NAME = 'ReprodutorPremiumDB';
const DB_VERSION = 1;

/**
 * Abre a conexão com o banco de dados IndexedDB
 */
export function abrirBanco() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);

    request.onerror = (event) => {
      console.error('Erro ao abrir o banco de dados:', event.target.error);
      reject(event.target.error);
    };

    request.onsuccess = (event) => {
      resolve(event.target.result);
    };

    request.onupgradeneeded = (event) => {
      const db = event.target.result;

      // ObjectStore para Mídias (Músicas e Vídeos)
      if (!db.objectStoreNames.contains('tracks')) {
        const trackStore = db.createObjectStore('tracks', { keyPath: 'id' });
        trackStore.createIndex('addedAt', 'addedAt', { unique: false });
        trackStore.createIndex('type', 'type', { unique: false });
      }

      // ObjectStore para Playlists
      if (!db.objectStoreNames.contains('playlists')) {
        db.createObjectStore('playlists', { keyPath: 'id' });
      }
    };
  });
}

/**
 * Salva ou atualiza uma música/vídeo no banco de dados
 */
export async function salvarMidia(midia) {
  const db = await abrirBanco();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(['tracks'], 'readwrite');
    const store = transaction.objectStore('tracks');
    
    // Assegura que temos a data de adição
    if (!midia.addedAt) {
      midia.addedAt = Date.now();
    }

    const request = store.put(midia);

    request.onsuccess = () => resolve(true);
    request.onerror = (e) => reject(e.target.error);
  });
}

/**
 * Obtém uma mídia pelo seu ID
 */
export async function obterMidia(id) {
  const db = await abrirBanco();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(['tracks'], 'readonly');
    const store = transaction.objectStore('tracks');
    const request = store.get(id);

    request.onsuccess = () => resolve(request.result);
    request.onerror = (e) => reject(e.target.error);
  });
}

/**
 * Obtém todas as mídias da biblioteca
 */
export async function obterTodasMidias() {
  const db = await abrirBanco();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(['tracks'], 'readonly');
    const store = transaction.objectStore('tracks');
    const index = store.index('addedAt');
    const request = index.getAll(); // Retorna ordenado pela data de adição

    request.onsuccess = () => resolve(request.result || []);
    request.onerror = (e) => reject(e.target.error);
  });
}

/**
 * Remove uma mídia pelo ID
 */
export async function excluirMidia(id) {
  const db = await abrirBanco();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(['tracks'], 'readwrite');
    const store = transaction.objectStore('tracks');
    const request = store.delete(id);

    request.onsuccess = () => resolve(true);
    request.onerror = (e) => reject(e.target.error);
  });
}

/**
 * Salva ou atualiza uma Playlist
 */
export async function salvarPlaylist(playlist) {
  const db = await abrirBanco();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(['playlists'], 'readwrite');
    const store = transaction.objectStore('playlists');
    const request = store.put(playlist);

    request.onsuccess = () => resolve(true);
    request.onerror = (e) => reject(e.target.error);
  });
}

/**
 * Obtém todas as playlists
 */
export async function obterPlaylists() {
  const db = await abrirBanco();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(['playlists'], 'readonly');
    const store = transaction.objectStore('playlists');
    const request = store.getAll();

    request.onsuccess = () => resolve(request.result || []);
    request.onerror = (e) => reject(e.target.error);
  });
}

/**
 * Remove uma playlist
 */
export async function excluirPlaylist(id) {
  const db = await abrirBanco();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(['playlists'], 'readwrite');
    const store = transaction.objectStore('playlists');
    const request = store.delete(id);

    request.onsuccess = () => resolve(true);
    request.onerror = (e) => reject(e.target.error);
  });
}
