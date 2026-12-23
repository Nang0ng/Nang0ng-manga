// 南宫漫画 / 图片还原：禁漫天堂(JM) 的图片按横条顺序打乱，阅读/下载前需要重组

/** 计算 JM 图片分片布局（参照 jmcomic decode_image：从底部往上切，第一片带余数） */
export function jmSegments(height, num) {
  const out = [];
  const n = Math.floor(Number(num) || 0);
  if (!height || n < 2) return out;
  const move0 = Math.floor(height / n);
  const over = height % n;
  for (let i = 0; i < n; i++) {
    let move = move0;
    const ySrc = height - move * (i + 1) - over;
    let yDst = move * i;
    if (i === 0) move += over;
    else yDst += over;
    out.push({ ySrc, yDst, h: move });
  }
  return out;
}

async function loadImageSource(blob) {
  if (typeof createImageBitmap === 'function') {
    try { return { img: await createImageBitmap(blob), url: '' }; } catch (e) { /* fallthrough */ }
  }
  return await new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => resolve({ img, url });
    img.onerror = () => {
      try { URL.revokeObjectURL(url); } catch (e) { /* ignore */ }
      reject(new Error('图片解码失败'));
    };
    img.src = url;
  });
}

function canvasToBlob(canvas, mime, quality) {
  return new Promise((resolve, reject) => {
    if (typeof canvas.toBlob === 'function') {
      canvas.toBlob((b) => { if (b) resolve(b); else reject(new Error('图片还原失败')); }, mime, quality);
      return;
    }
    try {
      const data = canvas.toDataURL(mime, quality);
      const bin = atob(data.split(',')[1] || '');
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      resolve(new Blob([bytes], { type: mime }));
    } catch (e) {
      reject(new Error('图片还原失败'));
    }
  });
}

/** 把 JM 乱序图片 Blob 还原成正常顺序，返回新的 Blob（JPEG） */
export async function decodeJmBlob(blob, num) {
  const n = Math.floor(Number(num) || 0);
  if (n < 2) return blob;
  const src = await loadImageSource(blob);
  const img = src.img;
  const w = img.width || img.naturalWidth;
  const h = img.height || img.naturalHeight;
  if (!w || !h) throw new Error('图片尺寸无效');
  const segs = jmSegments(h, n);
  if (!segs.length) return blob;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const g = canvas.getContext('2d');
  if (!g) throw new Error('浏览器不支持 Canvas 还原');
  segs.forEach((s) => { g.drawImage(img, 0, s.ySrc, w, s.h, 0, s.yDst, w, s.h); });
  if (typeof img.close === 'function') { try { img.close(); } catch (e) { /* ignore */ } }
  if (src.url) { try { URL.revokeObjectURL(src.url); } catch (e) { /* ignore */ } }
  return await canvasToBlob(canvas, 'image/jpeg', 0.92);
}
