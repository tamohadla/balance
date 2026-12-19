import { canvasToBlob, imageExportScale } from './image-export.js';
import { createScriptLoader, HTML2CANVAS_INTEGRITY } from './script-loader.js';

const loadScript = createScriptLoader();
const a4 = [595.28, 841.89];

export async function createA4Pdf(title) {
  const [render, { PDFDocument }] = await Promise.all([
    loadScript({
      src: new URL('../../vendor/html2canvas-1.4.1.min.js', import.meta.url).href,
      integrity: HTML2CANVAS_INTEGRITY,
      globalName: 'html2canvas',
      validate: (renderer) => typeof renderer === 'function',
    }),
    loadScript({
      src: new URL('../../vendor/pdf-lib-1.17.1.min.js', import.meta.url).href,
      integrity: 'sha384-weMABwrltA6jWR8DDe9Jp5blk+tZQh7ugpCsF3JwSA53WZM9/14PjS5LAJNHNjAI',
      globalName: 'PDFLib',
      validate: (library) => typeof library?.PDFDocument?.create === 'function',
    }),
  ]);
  const pdf = await PDFDocument.create();
  pdf.setTitle(title);
  return {
    async addPage(page, { fit = false } = {}) {
      const canvas = await render(page, {
        backgroundColor: '#fff',
        useCORS: true,
        logging: false,
        scale: imageExportScale(page.offsetWidth, page.offsetHeight),
        windowWidth: 1200,
        scrollX: 0,
        scrollY: 0,
      });
      try {
        const image = await canvasToBlob(canvas, { type: 'image/jpeg', quality: 0.94 });
        const jpeg = await pdf.embedJpg(await image.arrayBuffer());
        const width = fit ? Math.min(a4[0], (a4[1] * page.offsetWidth) / page.offsetHeight) : a4[0];
        const height = fit ? (width * page.offsetHeight) / page.offsetWidth : a4[1];
        pdf
          .addPage(a4)
          .drawImage(jpeg, { x: (a4[0] - width) / 2, y: a4[1] - height, width, height });
      } finally {
        canvas.width = canvas.height = 0;
      }
    },
    async toBlob() {
      return new Blob([await pdf.save()], { type: 'application/pdf' });
    },
  };
}
