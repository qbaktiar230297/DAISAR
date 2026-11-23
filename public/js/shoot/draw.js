// Рисование колец мишени и отметок пробоин поверх фото. Координаты данных — в долях ширины снимка.
export function drawTarget(ctx, w, h, { center, radius, shots = [] }, { rings = true } = {}) {
  if (!center) return;
  const cx = center.x * w, cy = center.y * w, R = (radius || 0) * w;
  ctx.save(); ctx.lineCap = 'round';
  // центр
  ctx.strokeStyle = '#4cb8ff'; ctx.lineWidth = Math.max(2, w / 300);
  ctx.beginPath(); ctx.moveTo(cx - 12, cy); ctx.lineTo(cx + 12, cy); ctx.moveTo(cx, cy - 12); ctx.lineTo(cx, cy + 12); ctx.stroke();
  if (R > 0 && rings) {
    for (let k = 1; k <= 10; k++) {
      ctx.beginPath(); ctx.arc(cx, cy, R * k / 10, 0, Math.PI * 2);
      ctx.strokeStyle = k === 10 ? 'rgba(76,184,255,.95)' : 'rgba(76,184,255,.5)'; ctx.lineWidth = k === 10 ? Math.max(2, w / 260) : Math.max(1, w / 520); ctx.stroke();
    }
    ctx.fillStyle = 'rgba(76,184,255,.95)'; ctx.font = `700 ${Math.max(10, w / 55)}px Inter, sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'bottom';
    for (let k = 2; k <= 10; k++) ctx.fillText(String(11 - k), cx + R * (k - 0.5) / 10, cy - 2); // номера колец 9…1 вправо от центра
  }
  shots.forEach((s, i) => {
    const x = s.x * w, y = s.y * w, r = Math.max(7, w / 70);
    ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fillStyle = 'rgba(255,93,93,.35)'; ctx.fill(); ctx.strokeStyle = '#ff5d5d'; ctx.lineWidth = Math.max(2, w / 300); ctx.stroke();
    ctx.fillStyle = '#fff'; ctx.font = `800 ${Math.max(12, w / 45)}px Inter, sans-serif`; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
    const label = s.score != null ? `${i + 1}: ${s.score}` : String(i + 1);
    const tw = ctx.measureText(label).width + 10; const lx = Math.min(x + r + 4, w - tw - 2), ly = Math.max(y - r - 10, 12);
    ctx.fillStyle = 'rgba(5,12,26,.8)'; ctx.fillRect(lx, ly - 11, tw, 22); ctx.fillStyle = '#fff'; ctx.fillText(label, lx + 5, ly);
  });
  ctx.restore();
}
