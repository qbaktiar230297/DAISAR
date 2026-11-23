const modules = {
  people: () => import('./rfdetr.js'),
  text: () => import('../docscan/paddle.js'),
  pose: () => import('./rtmw.js'),
};

let queue = Promise.resolve();
self.onmessage = ({ data: { id, task, image, options } }) => {
  queue = queue.then(async () => {
    try {
      const engine = await modules[task]();
      const result = await engine.analyze(image, options);
      self.postMessage({ id, result });
    } catch (error) {
      self.postMessage({ id, error: error.message || 'Распознавание не удалось.' });
    } finally {
      image.close();
    }
  });
};
