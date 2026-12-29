// Управление камерой: getUserMedia с понятными ошибками, переключение фронтальной/задней камеры, полная остановка треков.
export class CameraError extends Error {
  /** retryMs — причина может пройти сама (мост или камера ещё запускаются): через сколько попробовать снова. 0 — повторять бесполезно. */
  constructor(code, message, { retryMs = 0 } = {}) { super(message); this.code = code; this.retryMs = retryMs; this.name = 'CameraError'; }
}
const BRIDGE_RETRY_MS = 3000; // моста ещё нет: такая попытка не трогает камеры
const CAMERA_RETRY_MS = 5000; // мост есть, камера молчит
/** Ответы моста, которые сами не исправятся. Пароль повторами не проверяем: камера могла бы заблокировать вход. */
const BRIDGE_REASONS = [
  [/user\/pass|\b401\b|unauthori/i, 'Камера не приняла пароль. Закройте окно моста, выполните start-cameras.cmd -Forget и введите пароль заново.'],
  [/codecs? not match/i, 'Браузер не поддерживает формат видео этой камеры. Выберите в её настройках кодек H.264.'],
];

/** Приводит ошибки getUserMedia к понятным пользователю сообщениям. */
export function explainCameraError(e, secure = true) {
  const name = e?.name || '';
  if (!secure) return new CameraError('insecure', 'Камера доступна только по HTTPS или на localhost. Откройте сайт по защищённому адресу.');
  if (name === 'NotAllowedError' || name === 'SecurityError') return new CameraError('denied', 'Доступ к камере запрещён. Разрешите камеру для этого сайта в настройках браузера (значок замка в адресной строке) и повторите.');
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError') return new CameraError('not-found', 'Камера не найдена. Подключите камеру или откройте страницу на телефоне.');
  if (name === 'OverconstrainedError') return new CameraError('constraints', 'Камера не поддерживает нужные параметры. Попробуйте другую камеру.');
  if (name === 'NotReadableError' || name === 'AbortError') return new CameraError('busy', 'Камера занята другим приложением. Закройте его (видеозвонок, другая вкладка) и повторите.');
  return new CameraError('unknown', `Не удалось включить камеру${e?.message ? `: ${e.message}` : ''}`);
}

// IP-камеры идут через мост go2rtc на этом же компьютере: он переводит RTSP/ONVIF в WebRTC.
// Адрес фиксирован и совпадает с разрешённым в Content-Security-Policy.
export const IP_BRIDGE = 'http://127.0.0.1:1984';
export const IP_PREFIX = 'ip:';
export const isIpSource = id => typeof id === 'string' && id.startsWith(IP_PREFIX);
export const isStreamName = name => /^[\w-]{1,64}$/.test(name);

/** Открывает поток моста как обычный MediaStream. Возвращает { stream, peer }. */
export async function openBridgeStream(name, { PeerConnection = globalThis.RTCPeerConnection, fetcher = (...args) => fetch(...args), signal, timeoutMs = 10000, onLost = () => {} } = {}) {
  const fail = (message, retryMs = 0) => new CameraError('bridge', message, { retryMs });
  if (!PeerConnection) throw fail('Браузер не поддерживает подключение IP-камер.');
  if (!isStreamName(name)) throw fail('Неверное имя потока камеры.');
  const peer = new PeerConnection();
  const request = new AbortController();
  let timer, abortDeadline, abandon;
  const deadline = new Promise((_, reject) => {
    abandon = (message, retryMs) => { request.abort(); reject(fail(message, retryMs)); };
    timer = setTimeout(() => abandon('IP-камера не ответила вовремя. Проверьте камеру и мост.', CAMERA_RETRY_MS), timeoutMs);
    abortDeadline = () => abandon('Подключение камеры отменено.');
    signal?.addEventListener('abort', abortDeadline);
  });
  const connect = async () => {
    const tracks = [];
    let ready;
    const connected = new Promise((resolve, reject) => { ready = { resolve, reject }; });
    connected.catch(() => {});
    peer.ontrack = event => tracks.push(event.track);
    peer.onconnectionstatechange = () => {
      if (peer.connectionState === 'connected') ready.resolve();
      if (peer.connectionState === 'failed') { ready.reject(fail('Нет видеосвязи с мостом камеры.', CAMERA_RETRY_MS)); onLost(); }
    };
    peer.addTransceiver('video', { direction: 'recvonly' });
    await peer.setLocalDescription(await peer.createOffer());
    if (peer.iceGatheringState !== 'complete') {
      await new Promise(resolve => {
        const done = () => { clearTimeout(limit); resolve(); };
        const limit = setTimeout(done, 1500);
        peer.onicegatheringstatechange = () => { if (peer.iceGatheringState === 'complete') done(); };
      });
    }
    let response;
    try {
      response = await fetcher(`${IP_BRIDGE}/api/webrtc?src=${encodeURIComponent(name)}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: request.signal,
        body: JSON.stringify({ type: 'offer', sdp: peer.localDescription.sdp }),
      });
    } catch {
      throw fail('Мост IP-камер не запущен. Откройте файл start-cameras.cmd на этом компьютере. Если он уже открыт, разрешите браузеру доступ к локальной сети.', BRIDGE_RETRY_MS);
    }
    if (response.status === 404) throw fail(`Камеры «${name}» нет в настройках моста.`);
    if (!response.ok) {
      const reason = (await response.text?.().catch(() => '')) ?? '', known = BRIDGE_REASONS.find(([pattern]) => pattern.test(reason));
      throw known ? fail(known[1]) : fail('Камера не отвечает мосту. Проверьте питание и кабель. Если кабель переставляли, откройте start-cameras.cmd ещё раз.', CAMERA_RETRY_MS);
    }
    await peer.setRemoteDescription(await response.json());
    await connected;
    if (!tracks.length) throw fail('Камера не передаёт видео.');
    return { stream: mediaStream(tracks), peer };
  };
  try {
    return await Promise.race([connect(), deadline]);
  } catch (error) {
    peer.close();
    throw error instanceof CameraError ? error : fail('Не удалось подключить IP-камеру.');
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', abortDeadline);
  }
}

/** Проверка камеры моста: отвечает ли, через сколько пришла картинка, её размер и частота кадров. Соединение закрывается сразу после замера. */
export async function probeBridgeStream(name, { open = openBridgeStream, video = globalThis.document?.createElement('video'), timeoutMs = 9000, measureMs = 1500 } = {}) {
  const began = performance.now(); let link;
  try {
    link = await open(name, { timeoutMs }); video.muted = true; video.playsInline = true; video.srcObject = link.stream;
    const frame = () => new Promise(resolve => video.requestVideoFrameCallback((now, info) => resolve(info)));
    const first = await Promise.race([Promise.all([frame(), video.play()]).then(([info]) => info), new Promise((_, reject) => setTimeout(() => reject(new CameraError('bridge', 'Связь с камерой есть, но картинка не пришла. Выберите в настройках камеры кодек H.264.')), timeoutMs))]);
    const ms = performance.now() - began, from = performance.now(), start = first.presentedFrames ?? 0; let last = first, frames = 0;
    while (performance.now() - from < measureMs) { const next = await Promise.race([frame(), new Promise(resolve => setTimeout(resolve, measureMs, null))]); if (!next) break; last = next; frames++; }
    const seconds = (performance.now() - from) / 1000, shown = last.presentedFrames ? last.presentedFrames - start : frames;
    return { ok: true, ms, width: video.videoWidth, height: video.videoHeight, fps: Math.round(shown / seconds) };
  } catch (error) { return { ok: false, message: error instanceof CameraError ? error.message : 'Не удалось проверить камеру.' }; }
  finally { if (video) video.srcObject = null; link?.stream.getTracks().forEach(track => track.stop?.()); link?.peer.close(); }
}

function mediaStream(tracks) {
  if (globalThis.MediaStream) return new MediaStream(tracks);
  return { getTracks: () => tracks, getVideoTracks: () => tracks }; // Node-тесты
}

export class CameraManager {
  /** deps: { mediaDevices, isSecureContext } — внедряются для тестов. */
  constructor({ mediaDevices = globalThis.navigator?.mediaDevices, isSecureContext = globalThis.isSecureContext ?? true, openBridge = openBridgeStream } = {}) {
    this.openBridge = openBridge; this.peer = null; this.pending = null;
    this.md = mediaDevices; this.secure = isSecureContext; this.stream = null; this.facing = 'user'; this.deviceId = null; this.video = null; this.starting = null; this.generation = 0;
  }
  get active() { return !!this.stream && this.stream.getTracks().some(t => t.readyState !== 'ended'); }
  get supported() { return !!this.md?.getUserMedia; }

  async devices() {
    if (!this.md?.enumerateDevices) return [];
    return (await this.md.enumerateDevices()).filter(device => device.kind === 'videoinput');
  }

  async start(video, { facing = this.facing, deviceId = this.deviceId, width = 1280, height = 720 } = {}) {
    const ip = isIpSource(deviceId);
    if (!ip && !this.supported) throw explainCameraError(this.secure ? { name: 'NotFoundError' } : {}, this.secure);
    if (!this.secure) throw explainCameraError({}, false);
    if (this.starting) return this.starting;
    this.stop();
    const generation = this.generation;
    const cancelled = () => new CameraError('cancelled', 'Запуск камеры отменён.');
    this.facing = facing;
    this.deviceId = deviceId;
    const starting = (async () => {
      let stream, peer = null;
      try {
        if (ip) {
          const pending = this.pending = new AbortController();
          ({ stream, peer } = await this.openBridge(deviceId.slice(IP_PREFIX.length), {
            signal: pending.signal,
            onLost: () => { if (this.stream && this.peer && generation === this.generation) this.onEnded?.(); },
          }));
        } else stream = await this.md.getUserMedia({ audio: false, video: { ...(deviceId ? { deviceId: { exact: deviceId } } : { facingMode: { ideal: facing } }), width: { ideal: width }, height: { ideal: height }, frameRate: { ideal: 30, max: 60 } } });
      } catch (e) {
        if (generation !== this.generation) throw cancelled();
        throw e instanceof CameraError ? e : explainCameraError(e, this.secure);
      }
      if (generation !== this.generation) {
        for (const track of stream.getTracks()) track.stop();
        peer?.close();
        throw cancelled();
      }
      this.stream = stream; this.peer = peer; this.video = video;
      for (const track of stream.getTracks()) {
        track.addEventListener?.('ended', () => { if (this.stream === stream) this.onEnded?.(); });
      }
      if (video) {
        video.srcObject = stream; video.muted = true; video.playsInline = true; video.setAttribute?.('playsinline', '');
        try { await video.play(); } catch (e) {
          if (generation !== this.generation) throw cancelled();
          this.stop();
          throw explainCameraError(e, this.secure);
        }
      }
      if (generation !== this.generation) throw cancelled();
      return stream;
    })();
    this.starting = starting;
    try { return await starting; } finally {
      if (this.starting === starting) this.starting = null;
    }
  }

  async switchFacing(video = this.video) { return this.start(video, { facing: this.facing === 'user' ? 'environment' : 'user', deviceId: null }); }

  /** Реальные параметры видео (учитываются ориентацией телефона). */
  settings() { const tr = this.stream?.getVideoTracks?.()[0]; return tr?.getSettings?.() || {}; }
  get mirrored() { return !isIpSource(this.deviceId) && this.facing === 'user'; }

  stop() {
    this.generation++;
    this.starting = null;
    this.pending?.abort(); this.pending = null;
    this.peer?.close(); this.peer = null;
    if (this.stream) { for (const t of this.stream.getTracks()) { try { t.stop(); } catch { /* */ } } }
    if (this.video) { try { this.video.pause?.(); } catch { /* */ } this.video.srcObject = null; }
    this.stream = null;
  }
}
