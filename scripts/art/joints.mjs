export default [{ size: [900, 700], route: '#/', wait: 1500, out: 'joints', code: async () => {
  const m = await import('/vendor/mediapipe/vision_bundle.mjs'), fs = await m.FilesetResolver.forVisionTasks('/vendor/mediapipe/wasm');
  const L = await m.PoseLandmarker.createFromOptions(fs, { baseOptions: { modelAssetPath: '/vendor/mediapipe/models/pose_landmarker_heavy.task', delegate: 'CPU' }, runningMode: 'IMAGE', numPoses: 2, minPoseDetectionConfidence: .25 }); const out = {};
  for (const n of ['pushup', 'plank', 'pullup', 'squat', 'lunge', 'dips', 'abs', 'rope', 'balance', 'strength']) { const i = new Image(); i.src = `/img/photo/${n}.webp`; await i.decode(); const r = L.detect(i); out[n] = r.landmarks.map(p => p.map(q => [Math.round(q.x * 1000), Math.round(q.y * 562.5), Math.round(q.visibility * 100)])); }
  return out; } }];
