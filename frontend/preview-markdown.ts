import { marked } from 'marked';
import DOMPurify from 'dompurify';
import { errorText } from './workbench-model.js';
import type { PreviewOptions } from './previews.js';

export async function render(container: HTMLElement, options: PreviewOptions) {
  const fragment = DOMPurify.sanitize(marked.parse(options.text, { async: false, gfm: true }), {
    RETURN_DOM_FRAGMENT: true,
    USE_PROFILES: { html: true },
    FORBID_TAGS: [
      'style',
      'form',
      'input',
      'button',
      'iframe',
      'object',
      'embed',
      'video',
      'audio',
      'source',
      'link',
      'meta'
    ],
    FORBID_ATTR: ['style', 'srcset']
  });
  for (const link of fragment.querySelectorAll('a'))
    if (!link.getAttribute('href')?.startsWith('#')) {
      link.title = link.getAttribute('href') || '';
      link.removeAttribute('href');
    }
  let images = 0;
  let imageBytes = 0;
  for (const image of fragment.querySelectorAll('img')) {
    const raw = image.getAttribute('src') || '';
    image.removeAttribute('src');
    try {
      if (++images > 8) throw new Error('图片数量达到预览上限');
      if (/^data:image\/(png|jpeg|gif|webp);base64,/i.test(raw) && raw.length < 262144) {
        image.src = raw;
        continue;
      }
      if (/^[a-z][a-z0-9+.-]*:/i.test(raw) || raw.startsWith('//')) throw new Error('不加载外部图片');
      const base = options.path.slice(0, options.path.lastIndexOf('/') + 1);
      const target = decodeURIComponent(new URL(raw, `https://preview.invalid${base}`).pathname);
      const asset = await options.loadAsset(target);
      options.signal.throwIfAborted();
      if (!asset.mime.startsWith('image/') || (imageBytes += asset.data.byteLength) > 20971520)
        throw new Error('图片预览超过大小限制');
      // An opaque sandbox cannot read its parent's partitioned blob URLs.
      image.src = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => {
          if (typeof reader.result === 'string') resolve(reader.result);
          else reject(new Error('图片读取失败'));
        };
        reader.onerror = () => reject(reader.error);
        reader.onabort = () => reject(new DOMException('Aborted', 'AbortError'));
        options.cleanup(() => {
          if (reader.readyState === FileReader.LOADING) reader.abort();
        });
        reader.readAsDataURL(new Blob([asset.data], { type: asset.mime }));
      });
    } catch (error) {
      if (options.signal.aborted) throw error;
      image.alt = image.alt || '图片不可用';
      image.title = errorText(error);
    }
  }
  options.signal.throwIfAborted();
  const content = document.createElement('div');
  const styled = document.createElement('div');
  styled.style.fontSize = `${options.fontSize || 14}px`;
  styled.append(fragment);
  const headingSizes: Record<string, string> = { H1: '1.9em', H2: '1.5em', H3: '1.25em' };
  for (const heading of styled.querySelectorAll<HTMLHeadingElement>('h1, h2, h3')) {
    heading.style.fontSize = headingSizes[heading.tagName];
  }
  content.append(styled);
  const frame = document.createElement('iframe');
  frame.className = 'markdown-preview';
  frame.title = 'Markdown 预览';
  frame.setAttribute('sandbox', '');
  frame.referrerPolicy = 'no-referrer';
  const light = options.theme === 'light';
  frame.srcdoc = `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data: blob:; base-uri 'none'; form-action 'none'"><style>:root{color-scheme:${light ? 'light' : 'dark'}}body{margin:0;padding:24px;font:14px/1.7 system-ui,sans-serif;color:${light ? '#242a2e' : '#dce4ec'};background:${light ? '#fff' : '#111418'};overflow-wrap:anywhere}h1,h2,h3{line-height:1.3}h1{font-size:26px}h2{font-size:21px}h3{font-size:17px}pre{overflow:auto;padding:12px;background:${light ? '#f1f4f5' : '#20262c'};border-radius:4px}code{font-family:ui-monospace,Consolas,monospace}img{max-width:100%;height:auto}table{border-collapse:collapse;max-width:100%;display:block;overflow:auto}th,td{padding:6px 10px;border:1px solid ${light ? '#cdd4d7' : '#414951'}}blockquote{margin-left:0;padding-left:16px;border-left:3px solid #719c89}a{color:${light ? '#236351' : '#8bd6b2'}}</style></head><body>${content.innerHTML}</body></html>`;
  container.append(frame);
}
