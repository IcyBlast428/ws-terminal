import { byId, metaEl, statusDot, utilityActions, utilityBody, utilityDialog } from './dom.js';
import { WorkbenchIcons } from './icons.js';
import { desktop } from './state.js';
import { type Choice } from './types.js';
import { WorkbenchModel } from './workbench-model.js';

export function iconButton(name: string, label: string, action?: (event: MouseEvent) => unknown) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'icon-button';
  button.title = label;
  button.setAttribute('aria-label', label);
  button.append(WorkbenchIcons(name));
  if (action) button.addEventListener('click', action);
  return button;
}

export function notifyError(error: unknown, retry: (() => unknown) | null = null) {
  const region = byId('notifications');
  const item = document.createElement('div');
  item.className = 'notification';
  const text = document.createElement('span');
  text.textContent = WorkbenchModel.errorText(error);
  item.append(text);
  if (retry)
    item.append(
      actionButton('重试', () => {
        item.remove();
        return retry();
      })
    );
  item.append(iconButton('close', '关闭通知', () => item.remove()));
  region.append(item);
  while (region.children.length > 3) region.firstElementChild?.remove();
}

export function setStatus(state: string, text: string) {
  statusDot.classList.remove('ready', 'pending');
  if (state === 'ready') {
    statusDot.classList.add('ready');
  } else if (state === 'pending') {
    statusDot.classList.add('pending');
  }
  metaEl.textContent = text || '';
  metaEl.title = text || '';
}

export async function copyText(text: string) {
  if (!text) {
    return false;
  }
  if (window.isSecureContext && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fall back to the legacy user-gesture copy path.
    }
  }
  const previousFocus = document.activeElement;
  const helper = document.createElement('textarea');
  helper.value = text;
  helper.setAttribute('readonly', '');
  helper.style.position = 'fixed';
  helper.style.opacity = '0';
  helper.style.pointerEvents = 'none';
  document.body.append(helper);
  helper.select();
  let copied = false;
  try {
    copied = document.execCommand('copy');
  } catch {
    copied = false;
  }
  helper.remove();
  if (previousFocus instanceof HTMLElement) previousFocus.focus();
  return copied;
}

export function openUtility(title: string) {
  desktop.utilityCleanup();
  desktop.utilityCleanup = () => {};
  byId('utilityTitle').textContent = title;
  utilityBody.replaceChildren();
  utilityActions.replaceChildren();
  if (!utilityDialog.open) utilityDialog.showModal();
}

export function choose(title: string, message: string, choices: Choice[]) {
  openUtility(title);
  const text = document.createElement('p');
  text.className = 'confirmation-detail';
  text.textContent = message;
  utilityBody.append(text);
  return utilityChoice(choices);
}

export function utilityChoice(choices: Choice[]) {
  return new Promise<Choice['value'] | null>((resolve) => {
    let settled = false;
    const onClose = () => {
      if (!utilityDialog.open) finish(null, false);
    };
    const finish = (value: Choice['value'] | null, close = true) => {
      if (settled) return;
      settled = true;
      utilityDialog.removeEventListener('close', onClose);
      if (close) utilityDialog.close();
      resolve(value);
    };
    utilityActions.append(
      ...choices.map((choice) =>
        actionButton(choice.label, () => finish(choice.value), choice.danger ? 'danger-button' : '')
      )
    );
    utilityDialog.addEventListener('close', onClose);
  });
}

export function actionButton(label: string, action: () => unknown, className = '') {
  const button = document.createElement('button');
  button.type = 'button';
  button.textContent = label;
  button.className = className;
  button.addEventListener('click', () =>
    Promise.resolve()
      .then(action)
      .catch((error) => {
        const message = document.createElement('p');
        message.className = 'dialog-error';
        message.textContent = error.message;
        utilityBody.append(message);
      })
  );
  return button;
}

export function formatBytes(bytes?: number | null) {
  if (bytes == null || !Number.isFinite(bytes)) {
    return '';
  }
  if (bytes < 1024) {
    return `${bytes} B`;
  }
  if (bytes < 1048576) {
    return `${(bytes / 1024).toFixed(1)} KB`;
  }
  return `${(bytes / 1048576).toFixed(1)} MB`;
}

export function inputAction(title: string, label: string, initial: string, action: (value: string) => unknown) {
  openUtility(title);
  const form = document.createElement('form');
  form.className = 'input-action-form';
  const text = document.createElement('label');
  text.textContent = label;
  const input = document.createElement('input');
  input.value = initial;
  input.required = true;
  input.setAttribute('aria-label', label);
  text.append(input);
  const errorEl = document.createElement('p');
  errorEl.className = 'dialog-error';
  errorEl.setAttribute('role', 'alert');
  const submit = document.createElement('button');
  submit.type = 'submit';
  submit.className = 'primary-button';
  submit.textContent = '确认';
  form.append(text, errorEl, submit);
  utilityBody.append(form);
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (submit.disabled) return;
    submit.disabled = true;
    input.disabled = true;
    errorEl.textContent = '';
    try {
      await action(input.value);
      if (form.isConnected) utilityDialog.close();
    } catch (error) {
      errorEl.textContent = WorkbenchModel.errorText(error);
    } finally {
      submit.disabled = false;
      input.disabled = false;
    }
  });
  requestAnimationFrame(() => {
    input.focus();
    input.select();
  });
}
