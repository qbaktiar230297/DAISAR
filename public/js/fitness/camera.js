// Управление камерой: getUserMedia с понятными ошибками, переключение фронтальной/задней камеры, полная остановка треков.
export class CameraError extends Error {
  constructor(code, message) { super(message); this.code = code; this.name = 'CameraError'; }
}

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

export class CameraManager {
  /** deps: { mediaDevices, isSecureContext } — внедряются для тестов. */
  constructor({ mediaDevices = globalThis.navigator?.mediaDevices, isSecureContext = globalThis.isSecureContext ?? true } = {}) {
    this.md = mediaDevices; this.secure = isSecureContext; this.stream = null; this.facing = 'user'; this.deviceId = null; this.video = null; this.starting = null; this.generation = 0;
  }
  get active() { return !!this.stream && this.stream.getTracks().some(t => t.readyState !== 'ended'); }
  get supported() { return !!this.md?.getUserMedia; }

  async devices() {
    if (!this.md?.enumerateDevices) return [];
    return (await this.md.enumerateDevices()).filter(device => device.kind === 'videoinput');
  }

  async start(video, { facing = this.facing, deviceId = this.deviceId, width = 1280, height = 720 } = {}) {
    if (!this.supported) throw explainCameraError(this.secure ? { name: 'NotFoundError' } : {}, this.secure);
    if (!this.secure) throw explainCameraError({}, false);
    if (this.starting) return this.starting;
    this.stop();
    const generation = this.generation;
    const cancelled = () => new CameraError('cancelled', 'Запуск камеры отменён.');
    this.facing = facing;
    this.deviceId = deviceId;
    const starting = (async () => {
      let stream;
      try {
        stream = await this.md.getUserMedia({ audio: false, video: { ...(deviceId ? { deviceId: { exact: deviceId } } : { facingMode: { ideal: facing } }), width: { ideal: width }, height: { ideal: height }, frameRate: { ideal: 30, max: 60 } } });
      } catch (e) {
        throw generation === this.generation ? explainCameraError(e, this.secure) : cancelled();
      }
      if (generation !== this.generation) {
        for (const track of stream.getTracks()) track.stop();
        throw cancelled();
      }
      this.stream = stream; this.video = video;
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
  get mirrored() { return this.facing === 'user'; }

  stop() {
    this.generation++;
    this.starting = null;
    if (this.stream) { for (const t of this.stream.getTracks()) { try { t.stop(); } catch { /* */ } } }
    if (this.video) { try { this.video.pause?.(); } catch { /* */ } this.video.srcObject = null; }
    this.stream = null;
  }
}
