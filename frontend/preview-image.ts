import { button } from './preview-ui.js';
import type { PreviewOptions } from './previews.js';

export async function render(container: HTMLElement, options: PreviewOptions) {
  if (!options.data || !options.mime?.startsWith('image/')) throw new Error('该文件不是支持的图片');
  const url = URL.createObjectURL(new Blob([options.data], { type: options.mime }));
  options.cleanup(() => URL.revokeObjectURL(url));
  const controls = document.createElement('div');
  controls.className = 'preview-controls';
  const info = document.createElement('span');
  const stage = document.createElement('div');
  stage.className = 'image-preview';
  const surface = document.createElement('div');
  surface.className = 'image-surface';
  const image = document.createElement('img');
  image.alt = options.path.split('/').at(-1) || options.path;
  image.src = url;
  surface.append(image);
  stage.append(surface);
  let zoom = 1;
  let rotate = 0;
  let fit = true;
  const update = () => {
    if (!image.naturalWidth) return;
    const turned = rotate % 180 !== 0;
    const width = turned ? image.naturalHeight : image.naturalWidth;
    const height = turned ? image.naturalWidth : image.naturalHeight;
    const scale = fit
      ? Math.min(1, Math.max(1, stage.clientWidth - 32) / width, Math.max(1, stage.clientHeight - 32) / height)
      : zoom;
    stage.classList.toggle('fit', fit);
    image.style.transform = `translate(-50%, -50%) rotate(${rotate}deg)`;
    image.style.width = `${image.naturalWidth * scale}px`;
    image.style.height = `${image.naturalHeight * scale}px`;
    surface.style.width = `${width * scale}px`;
    surface.style.height = `${height * scale}px`;
    info.textContent = `${image.naturalWidth} × ${image.naturalHeight} · ${fit ? '适应窗口' : Math.round(zoom * 100) + '%'}`;
  };
  controls.append(
    button('zoom-out', '缩小图片', () => {
      fit = false;
      zoom = Math.max(0.1, zoom - 0.25);
      update();
    }),
    button('zoom-in', '放大图片', () => {
      fit = false;
      zoom = Math.min(4, zoom + 0.25);
      update();
    }),
    button('maximize', '图片适应窗口', () => {
      fit = true;
      update();
    }),
    button('rotate', '旋转图片', () => {
      rotate = (rotate + 90) % 360;
      update();
    }),
    info
  );
  container.append(controls, stage);
  container.addEventListener(
    'wheel',
    (event) => {
      if (!event.ctrlKey) return;
      event.preventDefault();
      fit = false;
      zoom = Math.max(0.1, Math.min(4, zoom + (event.deltaY < 0 ? 0.25 : -0.25)));
      update();
    },
    { passive: false, signal: options.signal }
  );
  await image.decode();
  options.signal.throwIfAborted();
  if (image.naturalWidth * image.naturalHeight > 50000000) {
    image.remove();
    throw new Error('图片像素超过预览上限，请下载查看');
  }
  const observer = new ResizeObserver(update);
  observer.observe(stage);
  options.cleanup(() => observer.disconnect());
  update();
}
