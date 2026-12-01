import { download, imageModel, onLeave, prepareVideo, surface } from './media.js';

const LIMIT = 60;
const choices = ['video/webm;codecs=vp8', 'video/webm', 'video/mp4'];
const box = (points, w, h) => {
  const xs = points.map(p => p.x), ys = points.map(p => p.y);
  const l = Math.min(...xs), r = Math.max(...xs), t = Math.min(...ys), b = Math.max(...ys);
  const left = Math.max(0, Math.floor((l - (r-l)*.24) * w)), right = Math.min(w, Math.ceil((r + (r-l)*.24) * w));
  const top = Math.max(0, Math.floor((t - (b-t)*.4) * h)), bottom = Math.min(h, Math.ceil((b + (b-t)*.25) * h));
  return [left, top, right-left, bottom-top];
};

function mosaic(g, tiny, [x,y,w,h], source) {
  if (w < 2 || h < 2) return;
  const sample = tiny.getContext('2d');
  sample.clearRect(0, 0, tiny.width, tiny.height);
  sample.drawImage(source, x, y, w, h, 0, 0, tiny.width, tiny.height);
  g.imageSmoothingEnabled = false;
  g.drawImage(tiny, 0, 0, tiny.width, tiny.height, x, y, w, h);
  g.imageSmoothingEnabled = true;
}

export function blur(root, { bind, report, alive }) {
  root.innerHTML = `<p class="muted">Выберите видео до 60 секунд. DAISAR закроет обнаруженные лица мозаикой и подготовит копию без звука. Проверьте готовый ролик перед публикацией.</p>
    <label>Видео <input type="file" id="vb-file" accept="video/*"></label>
    <label>Степень маскировки <select id="vb-mode"><option value="faces">Обнаруженные лица</option><option value="full">Весь кадр</option></select></label>
    <div class="vision-actions"><button id="vb-start" class="btn primary">Обработать видео</button><button id="vb-cancel" class="btn" disabled>Отменить</button>
      <button id="vb-download" class="btn hidden">Скачать ролик</button></div>
    <canvas class="vision-canvas hidden" id="vb-canvas" aria-label="Обработка видео"></canvas>
    <video class="vision-video-result hidden" id="vb-result" controls playsinline aria-label="Видео с маскировкой"></video>`;
  const $ = sel => root.querySelector(sel);
  const input = $('#vb-file'), mode = $('#vb-mode'), cancel = $('#vb-cancel'), preview = $('#vb-result'), canvas = $('#vb-canvas');
  const button = $('#vb-download');
  const video = document.createElement('video');
  video.muted = true; video.playsInline = true;
  let source, result, outputUrl, model, requested, generation = 0;
  let finishJob = null;
  function stop() {
    generation++;
    video.pause();
    finishJob?.(false);
    cancel.disabled = true;
  }
  function clearPreview() {
    preview.pause(); preview.removeAttribute('src'); preview.load();
    if (outputUrl) URL.revokeObjectURL(outputUrl);
    outputUrl = null; result = null;
    preview.classList.add('hidden'); button.classList.add('hidden');
  }
  cancel.onclick = () => { stop(); report('Обработка отменена.'); };
  input.onchange = clearPreview;
  const visibility = () => { if (document.hidden && !cancel.disabled) { stop(); report('Обработка остановлена при сворачивании вкладки.'); } };
  document.addEventListener('visibilitychange', visibility);
  onLeave(root, () => {
    stop(); model?.close(); clearPreview(); if (source) URL.revokeObjectURL(source);
    document.removeEventListener('visibilitychange', visibility);
  });

  bind('#vb-start', async () => {
    const file = input.files[0];
    if (!file) throw new Error('Выберите видео.');
    if (!globalThis.MediaRecorder || !canvas.captureStream) throw new Error('Для экспорта видео нужен браузер с поддержкой записи Canvas. Попробуйте Chrome или Edge.');
    const mime = choices.find(value => MediaRecorder.isTypeSupported(value));
    if (!mime) throw new Error('Браузер не поддерживает доступные форматы экспорта.');
    if (file.size > 250 * 1024 * 1024) throw new Error('Выберите файл размером до 250 МБ.');
    clearPreview();
    const marker = ++generation, full = mode.value === 'full';
    const stillActive = () => marker === generation && alive();
    input.disabled = mode.disabled = true;
    cancel.disabled = false;
    report('Подготавливаю обработку…');
    try {
      if (source) URL.revokeObjectURL(source);
      const url = await prepareVideo(video, file);
      if (!stillActive()) { URL.revokeObjectURL(url); return; }
      source = url;
      if (Number.isFinite(video.duration) && video.duration > LIMIT + .1) throw new Error('Сначала обрежьте запись до 60 секунд.');
      if (!full && !model) {
        const loaded = await imageModel('faces');
        if (!stillActive()) { loaded.close(); return; }
        model = loaded;
      }
      const k = Math.min(1, 960 / Math.max(video.videoWidth, video.videoHeight));
      canvas.width = Math.max(2, Math.round(video.videoWidth * k));
      canvas.height = Math.max(2, Math.round(video.videoHeight * k));
      const g = canvas.getContext('2d'), frame = surface(canvas.width, canvas.height);
      const frameCtx = frame.getContext('2d'), patch = surface(7, 7), entire = surface(16, 12);
      canvas.classList.remove('hidden');
      const stream = canvas.captureStream(24);
      let recorder;
      try { recorder = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 2_000_000 }); }
      catch (error) { stream.getTracks().forEach(t => t.stop()); throw error; }
      const chunks = [];
      const output = await new Promise((resolve, reject) => {
        let success = false, settled = false, error, frameId;
        let previous = -1;
        recorder.ondataavailable = e => { if (e.data.size) chunks.push(e.data); };
        const settle = () => {
          if (settled) return;
          settled = true;
          stream.getTracks().forEach(t => t.stop());
          if (error) reject(error);
          else resolve(success && chunks.length ? new Blob(chunks, { type: recorder.mimeType || mime }) : null);
        };
        recorder.onstop = settle;
        const finish = (ok, why) => {
          if (!finishJob) return;
          finishJob = null; success = ok; error = why;
          cancelAnimationFrame(frameId);
          video.onended = null; video.pause();
          if (recorder.state === 'inactive') settle(); else recorder.stop();
        };
        finishJob = finish;
        recorder.onerror = e => finish(false, e.error || new Error('Не удалось записать результат.'));
        video.onended = () => finish(true);
        const tick = () => {
          if (!stillActive()) { finish(false); return; }
          try {
            const t = video.currentTime;
            if (t >= LIMIT && !Number.isFinite(video.duration)) { finish(true); return; }
            if (t !== previous && video.readyState >= 2) {
              previous = t;
              frameCtx.drawImage(video, 0, 0, canvas.width, canvas.height);
              const boxes = full ? [] : model.detect(frame).faceLandmarks.map(points => box(points, canvas.width, canvas.height));
              g.drawImage(frame, 0, 0);
              if (full || boxes.length === 0 || boxes.length >= 8) mosaic(g, entire, [0,0,canvas.width,canvas.height], frame);
              else boxes.forEach(rect => mosaic(g, patch, rect, frame));
              report(`Обработано ${Math.floor(t)} с${Number.isFinite(video.duration) ? ' из ' + Math.ceil(video.duration) : ''}.`);
            }
            frameId = requestAnimationFrame(tick);
          } catch (e) { finish(false, e); }
        };
        try {
          // До первого обработанного кадра в выходном потоке только пустой Canvas.
          recorder.start(500);
          video.play().then(tick, e => finish(false, e));
        } catch (e) { finish(false, e); }
      });
      if (!stillActive() || !output) return;
      result = output;
      outputUrl = URL.createObjectURL(result);
      preview.src = outputUrl;
      preview.classList.remove('hidden'); button.classList.remove('hidden');
      report('Видео готово. Просмотрите его, затем скачайте копию.');
    } finally {
      cancel.disabled = true; input.disabled = mode.disabled = false;
      canvas.classList.add('hidden');
    }
  });
  bind('#vb-download', async () => {
    if (!result) return;
    download(result, result.type.includes('mp4') ? 'daisar-masked.mp4' : 'daisar-masked.webm');
  });
}
