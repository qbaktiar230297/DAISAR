// Отрисовка AI-скелета поверх видео. Координаты модели (немиррорные) переводятся в пиксели холста с учётом object-fit
// видео, зеркала фронтальной камеры и devicePixelRatio. Само видео зеркалится CSS, а скелет — здесь, поэтому они всегда совпадают.
import { CONNECTIONS, DRAW_POINTS, LM } from './pose.js';

/** Область, которую занимает картинка видео внутри элемента (box) при object-fit: cover | contain. */
export function videoRect(vw, vh, bw, bh, fit = 'cover') {
  if (!(vw > 0 && vh > 0 && bw > 0 && bh > 0)) return { x: 0, y: 0, w: bw || 0, h: bh || 0 };
  const s = fit === 'contain' ? Math.min(bw / vw, bh / vh) : Math.max(bw / vw, bh / vh);
  const w = vw * s, h = vh * s;
  return { x: (bw - w) / 2, y: (bh - h) / 2, w, h };
}

/** Нормализованная точка модели → пиксели холста. */
export function project(p, rect, mirrored) {
  const nx = mirrored ? 1 - p.x : p.x;
  return { x: rect.x + nx * rect.w, y: rect.y + p.y * rect.h };
}

/** Пиксели в отображаемой области видео → нормализованная точка. Поля вокруг кадра не входят в видео. */
export function unproject(x, y, rect, mirrored = false) {
  if (!Number.isFinite(x) || !Number.isFinite(y) || !(rect.w > 0 && rect.h > 0)
    || x < rect.x || y < rect.y || x > rect.x + rect.w || y > rect.y + rect.h) return null;
  const nx = (x - rect.x) / rect.w;
  return { x: mirrored ? 1 - nx : nx, y: (y - rect.y) / rect.h };
}

export const COLORS = { ok: '#35d39a', warn: '#f6c765', bad: '#ff5d5d', lost: '#ff5d5d', idle: '#7fb4ff', gray: 'rgba(170,180,200,.55)' };

const ANGLE_LABELS = {
  pushups: { key: 'elbow', ids: [LM.L_ELBOW, LM.R_ELBOW] }, dips: { key: 'elbow', ids: [LM.L_ELBOW, LM.R_ELBOW] }, pullups: { key: 'elbow', ids: [LM.L_ELBOW, LM.R_ELBOW] },
  squats: { key: 'knee', ids: [LM.L_KNEE, LM.R_KNEE] }, plank: { key: 'bodyAngle', ids: [LM.L_HIP, LM.R_HIP] }, abs: { key: 'hipFlex', ids: [LM.L_HIP, LM.R_HIP] },
};

export class SkeletonRenderer {
  constructor(canvas) { this.canvas = canvas; this.ctx = canvas.getContext('2d'); this.w = 0; this.h = 0; this.dpr = 1; }

  /** Подгоняет размер холста под элемент (вызывать при ресайзе/повороте). */
  resize(cssW, cssH, dpr = globalThis.devicePixelRatio || 1) {
    cssW = Math.max(1, Math.round(cssW)); cssH = Math.max(1, Math.round(cssH));
    if (cssW === this.w && cssH === this.h && dpr === this.dpr) return;
    this.w = cssW; this.h = cssH; this.dpr = dpr;
    this.canvas.width = Math.round(cssW * dpr); this.canvas.height = Math.round(cssH * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  clear() { this.ctx.clearRect(0, 0, this.w, this.h); }

  render({ frame, result, mirrored, fit = 'cover', videoW, videoH, showSkeleton = true, showAngles = true, minVis = 0.5 }) {
    const { ctx } = this;
    this.clear();
    if (!showSkeleton || !frame?.lm) return;
    const rect = videoRect(videoW, videoH, this.w, this.h, fit);
    const level = result?.quality || 'idle';
    const color = COLORS[level] || COLORS.idle;
    const hi = new Set(result?.highlight || []);
    const pts = frame.lm.map(p => (p && Number.isFinite(p.x) && Number.isFinite(p.y) ? { ...project(p, rect, mirrored), v: p.v ?? 0 } : null));
    const size = Math.min(this.w, this.h * 16 / 9); // на широкой панораме человек мелкий: толщина линий идёт от высоты
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    // кости
    ctx.lineWidth = Math.max(3, size / 180);
    for (const [a, b] of CONNECTIONS) {
      const pa = pts[a], pb = pts[b]; if (!pa || !pb) continue;
      const sure = pa.v >= minVis && pb.v >= minVis;
      ctx.strokeStyle = sure ? color : COLORS.gray; ctx.globalAlpha = sure ? 0.9 : 0.5;
      ctx.beginPath(); ctx.moveTo(pa.x, pa.y); ctx.lineTo(pb.x, pb.y); ctx.stroke();
    }
    ctx.globalAlpha = 1;
    // суставы
    const r0 = Math.max(4, size / 150);
    for (const i of DRAW_POINTS) {
      const p = pts[i]; if (!p) continue;
      const sure = p.v >= minVis; const on = hi.has(i) && sure;
      ctx.fillStyle = sure ? (on ? '#fff' : color) : COLORS.gray;
      ctx.beginPath(); ctx.arc(p.x, p.y, on ? r0 * 1.5 : r0, 0, Math.PI * 2); ctx.fill();
      if (on) { ctx.strokeStyle = color; ctx.lineWidth = 3; ctx.stroke(); }
    }
    // угол анализируемого сустава
    const lab = ANGLE_LABELS[result?.exercise];
    const val = lab && result?.metrics?.[lab.key];
    if (showAngles && lab && Number.isFinite(val)) {
      const cand = lab.ids.map(i => pts[i]).filter(p => p && p.v >= minVis);
      const p = cand[0];
      if (p) {
        const text = `${Math.round(val)}°`;
        ctx.font = `700 ${Math.max(14, size / 40)}px Inter, system-ui, sans-serif`;
        const tw = ctx.measureText(text).width + 14, th = Math.max(22, size / 32);
        const x = Math.min(Math.max(p.x + 12, 4), this.w - tw - 4), y = Math.min(Math.max(p.y - th - 6, 4), this.h - th - 4);
        ctx.fillStyle = 'rgba(5,12,26,.78)'; ctx.beginPath(); ctx.roundRect?.(x, y, tw, th, 8); if (!ctx.roundRect) ctx.rect(x, y, tw, th); ctx.fill();
        ctx.fillStyle = color; ctx.textBaseline = 'middle'; ctx.fillText(text, x + 7, y + th / 2);
      }
    }
  }
}
