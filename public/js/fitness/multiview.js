// Окна остальных IP-камер под основным кадром. Когда видео пошло, окно отдаётся распознаванию (onOpen):
// счёт у всех камер общий. Нажатие на окно делает эту камеру основной. Пропавшая камера переподключается сама.
import { openBridgeStream, IP_PREFIX } from './camera.js';

const RETRY_MS = [5000, 10000, 20000, 30000];

export function createMultiView({ container, onSelect, onOpen = () => {}, onClose = () => {}, open = openBridgeStream, retryMs = RETRY_MS, doc = globalThis.document }) {
  const tiles = new Map(); // deviceId → окно

  function close(id, tile) {
    tile.closed = true;
    clearTimeout(tile.retry);
    onClose(id);
    tile.abort.abort();
    tile.peer?.close();
    for (const track of tile.stream?.getTracks() || []) track.stop();
    tile.video.srcObject = null;
    tile.el.remove();
  }

  function retryLater(id, tile) {
    clearTimeout(tile.retry);
    tile.retry = setTimeout(() => { tile.tries++; reconnect(id, tile); }, retryMs[Math.min(tile.tries, retryMs.length - 1)]);
  }
  function reconnect(id, tile) {
    if (tile.closed || tile.busy) return;
    clearTimeout(tile.retry);
    tile.peer?.close(); tile.peer = null;
    connect(id, tile);
  }

  async function connect(id, tile) {
    tile.note.textContent = 'Подключение…';
    tile.busy = true;
    const lost = () => { if (!tile.closed) { tile.failed = true; tile.note.textContent = 'Связь потеряна. Переподключаю…'; setStatus(tile); onClose(id); retryLater(id, tile); } };
    try {
      const { stream, peer } = await open(id.slice(IP_PREFIX.length), { signal: tile.abort.signal, onLost: lost });
      if (tile.closed) { peer.close(); for (const track of stream.getTracks()) track.stop(); return; }
      tile.stream = stream; tile.peer = peer; tile.failed = false; tile.tries = 0;
      tile.video.srcObject = stream;
      tile.note.textContent = '';
      await tile.video.play?.();
      if (!tile.closed && !tile.failed) onOpen(id, { video: tile.video, canvas: tile.canvas });
    } catch (error) {
      if (!tile.closed) { tile.failed = true; tile.note.textContent = `${error.message} Нажмите, чтобы повторить сейчас.`; retryLater(id, tile); }
    } finally { tile.busy = false; }
  }

  function add(id, name) {
    const el = doc.createElement('button');
    el.type = 'button'; el.className = 'fit-multi-tile';
    const video = doc.createElement('video');
    video.muted = true; video.autoplay = true; video.playsInline = true;
    const label = doc.createElement('span'); label.className = 'fit-multi-name'; label.textContent = name;
    const note = doc.createElement('span'); note.className = 'fit-multi-note';
    const canvas = doc.createElement('canvas'); canvas.className = 'fit-multi-canvas';
    const status = doc.createElement('span'); status.className = 'fit-multi-status'; status.hidden = true;
    el.append(video, label, note, canvas, status);
    const tile = { el, video, label, note, canvas, status, abort: new AbortController(), peer: null, stream: null, closed: false, failed: false, busy: false, tries: 0, retry: null };
    el.addEventListener('click', () => {
      if (!tile.failed) return onSelect(id);
      reconnect(id, tile);
    });
    tiles.set(id, tile);
    container.append(el);
    connect(id, tile);
  }

  function setStatus(tile, { text = '', kind = 'idle' } = {}) {
    if (tile.status.textContent !== text) tile.status.textContent = text;
    if (tile.kind !== kind) { tile.kind = kind; tile.el.className = `fit-multi-tile ${kind}`; }
    tile.status.hidden = !text;
  }
  /** Что видит распознавание в каждом окне: [{ id, text, kind }]. */
  function showStatus(list) {
    for (const item of list) { const tile = tiles.get(item.id); if (tile && !tile.failed) setStatus(tile, item); }
  }

  /** cameras: [{ deviceId, name }] — какие окна должны быть открыты. Вызывать можно часто. */
  function sync(cameras) {
    const wanted = new Map(cameras.map(item => [item.deviceId, item.name]));
    for (const [id, tile] of tiles) if (!wanted.has(id)) { tiles.delete(id); close(id, tile); }
    for (const [id, name] of wanted) {
      const tile = tiles.get(id);
      if (!tile) add(id, name);
      else if (tile.label.textContent !== name) tile.label.textContent = name;
    }
    container.hidden = tiles.size === 0;
  }

  return { sync, showStatus, stop: () => sync([]) };
}
