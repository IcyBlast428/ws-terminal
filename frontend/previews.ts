export type PreviewKind = 'markdown' | 'json' | 'csv' | 'image' | 'pdf';

export interface PreviewAsset {
  data: Uint8Array<ArrayBuffer>;
  mime: string;
}

export interface PreviewOptions extends Partial<PreviewAsset> {
  kind: PreviewKind;
  text: string;
  path: string;
  theme: 'light' | 'dark';
  signal: AbortSignal;
  fontSize: number;
  cleanup(callback: () => void): void;
  loadAsset(path: string): Promise<PreviewAsset>;
}

type Renderer = (container: HTMLElement, options: PreviewOptions) => void | Promise<void>;

const renderers = {
  markdown: () => import('./preview-markdown.js'),
  json: () => import('./preview-json.js'),
  csv: () => import('./preview-csv.js'),
  image: () => import('./preview-image.js'),
  pdf: () => import('./preview-pdf.js')
} satisfies Record<PreviewKind, () => Promise<{ render: Renderer }>>;

export const WorkbenchPreview = {
  kind(path: string): 'text' | 'image' | 'pdf' {
    return /\.pdf$/i.test(path) ? 'pdf' : /\.(png|jpe?g|gif|webp|bmp|ico)$/i.test(path) ? 'image' : 'text';
  },
  async render(container: HTMLElement, options: PreviewOptions) {
    options.signal.throwIfAborted();
    const load = renderers[options.kind];
    if (!load) throw new Error('不支持的打开方式');
    container.textContent = '正在载入预览';
    const { render } = await load().catch((cause) => {
      throw new Error('预览组件加载失败，请重新打开预览。若仍失败，请保留未保存内容后刷新页面。', { cause });
    });
    options.signal.throwIfAborted();
    container.replaceChildren();
    container.className = `preview-renderer kind-${options.kind}`;
    await render(container, options);
  }
};
