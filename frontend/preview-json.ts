import { status } from './preview-ui.js';
import { errorText } from './workbench-model.js';
import type { PreviewOptions } from './previews.js';

export function render(container: HTMLElement, options: PreviewOptions) {
  let value: unknown;
  try {
    value = JSON.parse(options.text.replace(/^\uFEFF/, ''));
  } catch (error) {
    container.append(status(`JSON 格式错误：${errorText(error)}`, 'error'));
    return;
  }
  let nodes = 0;
  const primitive = (value: unknown) => (typeof value === 'string' ? JSON.stringify(value) : String(value));
  const create = (key: string, value: unknown, depth: number): HTMLElement => {
    if (++nodes > 10000) return status('节点数量达到预览上限');
    if (value === null || typeof value !== 'object') {
      const row = document.createElement('div');
      row.className = 'json-value';
      row.textContent = `${key ? key + ': ' : ''}${primitive(value)}`;
      row.dataset.type = value === null ? 'null' : typeof value;
      return row;
    }
    const entries = value as Record<string, unknown>;
    const node = document.createElement('details');
    node.className = 'json-node';
    const summary = document.createElement('summary');
    const keys = Object.keys(value);
    summary.textContent = `${key ? key + ': ' : ''}${Array.isArray(value) ? '[' : '{'} ${keys.length} ${Array.isArray(value) ? '项 ]' : '项 }'}`;
    node.append(summary);
    const children = document.createElement('div');
    children.className = 'json-children';
    let offset = 0;
    let more: HTMLButtonElement | undefined;
    const append = () => {
      more?.remove();
      if (depth >= 40) {
        children.append(status('嵌套层数达到预览上限'));
        return;
      }
      const end = Math.min(keys.length, offset + 200);
      for (; offset < end && nodes < 10000; offset++)
        children.append(create(keys[offset], entries[keys[offset]], depth + 1));
      if (offset < keys.length && nodes < 10000) {
        more = document.createElement('button');
        more.textContent = '加载更多';
        more.addEventListener('click', append);
        children.append(more);
      } else if (nodes >= 10000) children.append(status('节点数量达到预览上限'));
    };
    node.addEventListener('toggle', () => {
      if (node.open && !node.contains(children)) {
        append();
        node.append(children);
      }
    });
    if (depth === 0) node.open = true;
    return node;
  };
  const tree = document.createElement('div');
  tree.className = 'json-preview';
  tree.append(create('', value, 0));
  container.append(tree);
}
