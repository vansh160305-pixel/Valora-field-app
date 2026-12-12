import Tesseract from 'tesseract.js';

export async function apiFetch(path, options = {}) {
  const res = await fetch(path, {
    credentials: 'include',
    headers: {
      ...(options.body && !(options.body instanceof FormData) ? { 'Content-Type': 'application/json' } : {}),
      ...(options.headers || {}),
    },
    ...options,
  });
  const contentType = res.headers.get('content-type') || '';
  const data = contentType.includes('application/json') ? await res.json() : null;
  if (!res.ok) {
    throw new Error(data?.error || `Request failed (${res.status})`);
  }
  return data;
}

export async function captureSingleLocation() {
  if (!('geolocation' in navigator)) {
    return { lat: null, lng: null, accuracy: null, gpsStatus: 'unavailable' };
  }
  return new Promise((resolve) => {
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        resolve({
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
          accuracy: pos.coords.accuracy,
          gpsStatus: 'captured',
        });
      },
      (err) => {
        resolve({
          lat: null,
          lng: null,
          accuracy: null,
          gpsStatus: err.code === 1 ? 'denied' : 'unavailable',
        });
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 0 }
    );
  });
}

export async function compressImageToDataUrl(file, maxDim = 1280, quality = 0.72) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Failed to read image file'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Invalid image file'));
      img.onload = () => {
        let { width, height } = img;
        if (width > maxDim || height > maxDim) {
          if (width >= height) {
            height = Math.round((height * maxDim) / width);
            width = maxDim;
          } else {
            width = Math.round((width * maxDim) / height);
            height = maxDim;
          }
        }
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, width, height);
        resolve(canvas.toDataURL('image/jpeg', quality));
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}

export async function uploadCompressedImage(file, kind) {
  const dataUrl = await compressImageToDataUrl(file);
  const res = await apiFetch('/api/media', {
    method: 'POST',
    body: JSON.stringify({ kind, dataBase64: dataUrl }),
  });
  return { mediaId: res.id, dataUrl };
}

export function parseBusinessCardText(rawText) {
  const lines = String(rawText || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 1);

  const phoneMatch = rawText.match(/(?:\+?91[\s-]?)?[6-9]\d{4}[\s-]?\d{5}/);
  const mobile = phoneMatch ? phoneMatch[0].replace(/\D/g, '').slice(-10) : '';

  const addressKeywords = /(road|rd|marg|nagar|market|colony|sector|phase|floor|shop|plot|gali|chowk|delhi|noida|gurgaon|gurugram|ghaziabad|faridabad|india|pin|\d{6})/i;
  const businessKeywords = /(electronics|trading|enterprises|appliances|mart|solutions|agencies|electricals|traders|store|pvt|ltd|llp|corp|valora)/i;
  const ignoredContactLine = /(@|www\.|http|\d{5,}|gst|tel|mob|phone|email)/i;

  let business_name = '';
  let contact_person = '';
  const addressLines = [];

  for (const line of lines) {
    if (!business_name && businessKeywords.test(line)) {
      business_name = line;
    } else if (addressKeywords.test(line)) {
      addressLines.push(line);
    } else if (!contact_person && !ignoredContactLine.test(line) && line.split(/\s+/).length <= 4) {
      if (!business_name) {
        business_name = line;
      } else {
        contact_person = line;
      }
    }
  }

  if (!business_name && lines.length > 0) business_name = lines[0];

  const address = addressLines.join(', ');
  let region = '';
  const cityMatch = (address || rawText).match(
    /(East Delhi|West Delhi|North Delhi|South Delhi|New Delhi|Delhi|Noida|Greater Noida|Ghaziabad|Faridabad|Gurugram|Gurgaon|Meerut|Jaipur|Lucknow|Mumbai|Pune|Bengaluru|Hyderabad)/i
  );
  if (cityMatch) region = cityMatch[1];

  return {
    business_name,
    contact_person,
    mobile,
    address,
    region,
    ocr_raw_text: rawText,
  };
}

export async function runBusinessCardOCR(file, onProgress) {
  const result = await Tesseract.recognize(file, 'eng', {
    logger: (m) => {
      if (m.status === 'recognizing text' && onProgress) {
        onProgress(Math.round((m.progress || 0) * 100));
      }
    },
  });
  return parseBusinessCardText(result?.data?.text || '');
}
