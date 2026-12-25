// Окна остальных IP-камер под основным кадром. Подсчёт идёт только по основной камере;
// нажатие на окно делает эту камеру основной.
import { openBridgeStream, IP_PREFIX } from './camera.js';

export function createMultiView({ container, onSelect, open = openBridgeStream, doc = globalThis.document }) {
  const tiles = new Map(); // deviceId → окно

  function close(tile) {
    tile.closed = true;
    tile.abort.abort();
    tile.peer?.close();
    for (const track of tile.stream?.getTracks() || []) track.stop();
    tile.video.srcObject = null;
    tile.el.remove();
  }

  async function connect(id, tile) {
    tile.note.textContent = 'Подключение…';
    tile.busy = true;
    const lost = () => { if (!tile.closed) { tile.failed = true; tile.note.textContent = 'Связь потеряна. Нажмите, чтобы повторить.'; } };
    try {
      const { stream, peer } = await open(id.slice(IP_PREFIX.length), { signal: tile.abort.signal, onLost: lost });
      if (tile.closed) { peer.close(); for (const track of stream.getTracks()) track.stop(); return; }
      tile.stream = stream; tile.peer = peer; tile.failed = false;
      tile.video.srcObject = stream;
      tile.note.textContent = '';
      await tile.video.play?.();
    } catch (error) {
      if (!tile.closed) { tile.failed = true; tile.note.textContent = `${error.message} Нажмите, чтобы повторить.`; }
    } finally { tile.busy = false; }
  }

  function add(id, name) {
    const el = doc.createElement('button');
    el.type = 'button'; el.className = 'fit-multi-tile';
    const video = doc.createElement('video');
    video.muted = true; video.autoplay = true; video.playsInline = true;
    const label = doc.createElement('span'); label.className = 'fit-multi-name'; label.textContent = name;
    const note = doc.createElement('span'); note.className = 'fit-multi-note';
    el.append(video, label, note);
    const tile = { el, video, label, note, abort: new AbortController(), peer: null, stream: null, closed: false, failed: false, busy: false };
    el.addEventListener('click', () => {
      if (!tile.failed) return onSelect(id);
      if (tile.busy) return;
      tile.peer?.close(); tile.peer = null;
      connect(id, tile);
    });
    tiles.set(id, tile);
    container.append(el);
    connect(id, tile);
  }

  /** cameras: [{ deviceId, name }] — какие окна должны быть открыты. Вызывать можно часто. */
  function sync(cameras) {
    const wanted = new Map(cameras.map(item => [item.deviceId, item.name]));
    for (const [id, tile] of tiles) if (!wanted.has(id)) { close(tile); tiles.delete(id); }
    for (const [id, name] of wanted) {
      const tile = tiles.get(id);
      if (!tile) add(id, name);
      else if (tile.label.textContent !== name) tile.label.textContent = name;
    }
    container.hidden = tiles.size === 0;
  }

  return { sync, stop: () => sync([]) };
}
