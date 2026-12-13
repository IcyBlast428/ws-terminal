import { WorkbenchIcons } from './icons.js';

export function button(icon: string, label: string, action: () => void) {
  const node = document.createElement('button');
  node.type = 'button';
  node.className = 'icon-button';
  node.title = label;
  node.setAttribute('aria-label', label);
  node.append(WorkbenchIcons(icon));
  node.addEventListener('click', action);
  return node;
}

export function status(text: string, className = '') {
  const node = document.createElement('p');
  node.className = 'preview-status ' + className;
  node.textContent = text;
  return node;
}
