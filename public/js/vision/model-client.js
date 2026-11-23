// Каждая длительная операция выполняется вне потока интерфейса.
// Неиспользуемый воркер освобождает загруженные веса автоматически.
export function modelClient(task, idleMs = 60000) {
  let worker, idle, jobId = 0;
  const pending = new Map();

  function close(reason = new Error('Обработка остановлена.')) {
    clearTimeout(idle);
    const current = worker;
    worker = null;
    current?.terminate();
    for (const { reject } of pending.values()) reject(reason);
    pending.clear();
  }

  function start() {
    const current = new Worker(new URL('./model-worker.js', import.meta.url), { type: 'module' });
    current.onmessage = ({ data }) => {
      if (worker !== current) return;
      const job = pending.get(data.id);
      if (!job) return;
      pending.delete(data.id);
      if (data.error) job.reject(new Error(data.error));
      else job.resolve(data.result);
      if (!pending.size) idle = setTimeout(close, idleMs);
    };
    current.onerror = () => { if (worker === current) close(new Error('Модуль распознавания не запустился.')); };
    current.onmessageerror = () => { if (worker === current) close(new Error('Не удалось прочитать результат.')); };
    return current;
  }

  return {
    async run(canvas, options = {}) {
      if (!globalThis.Worker || !globalThis.OffscreenCanvas || !globalThis.createImageBitmap) {
        throw new Error('Браузер не поддерживает этот режим распознавания.');
      }
      clearTimeout(idle);
      worker ??= start();
      const current = worker;
      const image = await createImageBitmap(canvas);
      if (worker !== current) { image.close(); throw new Error('Обработка остановлена.'); }
      const id = ++jobId;
      return new Promise((resolve, reject) => {
        pending.set(id, { resolve, reject });
        try { current.postMessage({ id, task, image, options }, [image]); }
        catch (error) { pending.delete(id); image.close(); close(error); reject(error); }
      });
    },
    close,
  };
}
