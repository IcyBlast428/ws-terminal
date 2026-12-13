import type { RenderTask } from 'pdfjs-dist';
import { button, status } from './preview-ui.js';
import { errorText } from './workbench-model.js';
import type { PreviewOptions } from './previews.js';

export async function render(container: HTMLElement, options: PreviewOptions) {
  if (!options.data || options.mime !== 'application/pdf') throw new Error('该文件不是 PDF');
  // The module and worker are shipped as local, version-matched PDF.js assets.
  const modulePath = '/assets/pdf/pdf.mjs';
  const pdf: typeof import('pdfjs-dist') = await import(modulePath).catch((cause) => {
    throw new Error('PDF 组件加载失败，请重新打开预览。若仍失败，请保留未保存内容后刷新页面。', { cause });
  });
  options.signal.throwIfAborted();
  pdf.GlobalWorkerOptions.workerSrc = '/assets/pdf/pdf.worker.mjs';
  const parameters = {
    data: options.data,
    isEvalSupported: false,
    enableXfa: false,
    cMapUrl: '/assets/pdf/cmaps/',
    cMapPacked: true,
    standardFontDataUrl: '/assets/pdf/standard_fonts/',
    wasmUrl: '/assets/pdf/wasm/',
    iccUrl: '/assets/pdf/iccs/',
    useSystemFonts: true
  };
  const task = pdf.getDocument(parameters);
  let renderTask: RenderTask | undefined;
  let disposed = false;
  options.cleanup(() => {
    disposed = true;
    renderTask?.cancel();
    task.destroy().catch(() => {});
  });
  const documentProxy = await task.promise;
  options.signal.throwIfAborted();
  const controls = document.createElement('div');
  controls.className = 'preview-controls';
  const pageInput = document.createElement('input');
  pageInput.type = 'number';
  pageInput.min = '1';
  pageInput.max = String(documentProxy.numPages);
  pageInput.value = '1';
  pageInput.setAttribute('aria-label', 'PDF 页码');
  const count = document.createElement('span');
  count.textContent = `/ ${documentProxy.numPages}`;
  const scroller = document.createElement('div');
  scroller.className = 'pdf-preview';
  const canvas = document.createElement('canvas');
  canvas.setAttribute('aria-label', 'PDF 页面');
  scroller.append(canvas);
  let current = 1;
  let scale = 1.25;
  let epoch = 0;
  const previous = button('left', 'PDF 上一页', () => show(current - 1));
  const next = button('right', 'PDF 下一页', () => show(current + 1));
  controls.append(
    previous,
    pageInput,
    count,
    next,
    button('zoom-out', '缩小 PDF', () => {
      scale = Math.max(0.4, scale - 0.25);
      show(current);
    }),
    button('zoom-in', '放大 PDF', () => {
      scale = Math.min(3, scale + 0.25);
      show(current);
    })
  );
  container.append(controls, scroller);
  pageInput.addEventListener('change', () => show(Number(pageInput.value)));
  container.addEventListener(
    'wheel',
    (event) => {
      if (!event.ctrlKey) return;
      event.preventDefault();
      scale = Math.max(0.4, Math.min(3, scale + (event.deltaY < 0 ? 0.25 : -0.25)));
      show(current);
    },
    { passive: false, signal: options.signal }
  );
  async function show(value: number) {
    current = Math.max(1, Math.min(documentProxy.numPages, Math.round(value) || 1));
    pageInput.value = String(current);
    previous.disabled = current === 1;
    next.disabled = current === documentProxy.numPages;
    const generation = ++epoch;
    const pending = renderTask;
    pending?.cancel();
    if (pending) await pending.promise.catch(() => {});
    if (disposed || generation !== epoch) return;
    try {
      if (!canvas.isConnected) scroller.replaceChildren(canvas);
      const page = await documentProxy.getPage(current);
      if (disposed || generation !== epoch) return;
      const raw = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({ scale: Math.min(scale, 4096 / raw.width, 8192 / raw.height) });
      const ratio = Math.min(
        devicePixelRatio || 1,
        2,
        Math.sqrt(16000000 / (viewport.width * viewport.height))
      );
      canvas.width = Math.ceil(viewport.width * ratio);
      canvas.height = Math.ceil(viewport.height * ratio);
      canvas.style.width = `${viewport.width}px`;
      canvas.style.height = `${viewport.height}px`;
      renderTask = page.render({
        canvas,
        viewport,
        transform: ratio === 1 ? undefined : [ratio, 0, 0, ratio, 0, 0]
      });
      await renderTask.promise;
    } catch (error) {
      if (!disposed && !(error instanceof Error && error.name === 'RenderingCancelledException')) {
        scroller.replaceChildren(status(`PDF 预览失败：${errorText(error)}`, 'error'));
      }
    }
  }
  await show(1);
}
