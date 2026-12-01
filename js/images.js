// Shrink camera photos so each card is roughly 300 KB but still easy to read.

const MAX_EDGE = 1800;
const TARGET_BYTES = 350 * 1024;

function loadImage(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Could not read that photo.')); };
    img.src = url;
  });
}

export async function compressImage(file) {
  const img = await loadImage(file);
  const scale = Math.min(1, MAX_EDGE / Math.max(img.naturalWidth, img.naturalHeight));
  const w = Math.round(img.naturalWidth * scale);
  const h = Math.round(img.naturalHeight * scale);
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  canvas.getContext('2d').drawImage(img, 0, 0, w, h);
  let q = 0.8;
  let data = canvas.toDataURL('image/jpeg', q);
  while (data.length * 0.75 > TARGET_BYTES && q > 0.45) {
    q -= 0.08;
    data = canvas.toDataURL('image/jpeg', q);
  }
  return data;
}
