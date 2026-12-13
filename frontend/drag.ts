import { activateTab, collapseEmptyGroup, createGroup, moveTabToGroup } from './layout.js';
import { desktop, groups, tabs } from './state.js';
import { groupTabs, insertionIndex } from './tabs.js';
import { scheduleFitAllVisibleTerminals } from './terminal-display.js';
import { type Group, type Tab } from './types.js';
import { restoreFocus, scheduleWorkspaceSave } from './workspace.js';

function clearTabDragPreview() {
  for (const group of groups.values()) {
    for (const marker of group.tabsElement.querySelectorAll('[data-insert]'))
      marker.removeAttribute('data-insert');
    group.dropLayer.hidden = true;
    group.dropLayer.classList.remove('visible', 'tabs-target');
    delete group.dropPreview.dataset.side;
  }
}

function dropSideForPoint(group: Group, clientX: number, clientY: number) {
  const rect = group.content.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) {
    return null;
  }
  const distances: [string, number][] = [
    ['left', Math.max(0, clientX - rect.left) / rect.width],
    ['right', Math.max(0, rect.right - clientX) / rect.width],
    ['top', Math.max(0, clientY - rect.top) / rect.height],
    ['bottom', Math.max(0, rect.bottom - clientY) / rect.height]
  ];
  distances.sort((a, b) => a[1] - b[1]);
  return distances[0][1] > 0.26 ? 'center' : distances[0][0];
}

function updateTabDrag(event: PointerEvent) {
  if (!desktop.tabDrag || event.pointerId !== desktop.tabDrag.pointerId) {
    return;
  }
  if (
    !desktop.tabDrag.active &&
    Math.hypot(event.clientX - desktop.tabDrag.startX, event.clientY - desktop.tabDrag.startY) < 6
  ) {
    return;
  }
  if (!desktop.tabDrag.active) {
    if (desktop.focusMode) restoreFocus();
    desktop.tabDrag.active = true;
    desktop.tabDrag.item.classList.add('dragging');
    document.body.classList.add('tab-dragging');
  }
  event.preventDefault();
  clearTabDragPreview();
  desktop.tabDrag.targetGroup = null;
  desktop.tabDrag.side = null;
  desktop.tabDrag.moveOnly = false;
  desktop.tabDrag.insertAt = undefined;
  const hit = document.elementFromPoint(event.clientX, event.clientY);
  const groupElement = hit?.closest<HTMLElement>('.split-group');
  const group = groupElement?.dataset.groupId ? groups.get(groupElement.dataset.groupId) : null;
  if (!group) {
    return;
  }
  const tab = tabs.get(desktop.tabDrag.tabId);
  if (!tab || !hit) return;
  const source = groups.get(tab.groupId);
  if (hit.closest('.tab-strip')) {
    desktop.tabDrag.targetGroup = group;
    desktop.tabDrag.moveOnly = true;
    const list = group.tabsElement;
    const rect = list.getBoundingClientRect();
    if (event.clientX < rect.left + 18) list.scrollLeft -= 14;
    else if (event.clientX > rect.right - 18) list.scrollLeft += 14;
    const members = groupTabs(group).filter((other) => other !== tab);
    const index = members.findIndex((other) => {
      const box = other.tabEl.getBoundingClientRect();
      return event.clientX < box.x + box.width / 2;
    });
    const at = insertionIndex(members, tab, index < 0 ? members.length : index);
    desktop.tabDrag.insertAt = at;
    const adjacent = members[at] ?? members.at(-1);
    if (adjacent) adjacent.tabEl.dataset.insert = at < members.length ? 'before' : 'after';
    else if (source !== group) {
      group.dropLayer.hidden = false;
      group.dropLayer.classList.add('visible', 'tabs-target');
    }
    return;
  }
  if (source === group && groupTabs(group).length < 2) {
    return;
  }
  desktop.tabDrag.targetGroup = group;
  desktop.tabDrag.side = dropSideForPoint(group, event.clientX, event.clientY);
  if (desktop.tabDrag.side === 'center') {
    if (source === group) {
      desktop.tabDrag.side = null;
      return;
    }
    desktop.tabDrag.moveOnly = true;
    group.dropLayer.hidden = false;
    group.dropLayer.classList.add('visible', 'tabs-target');
    return;
  }
  if (!desktop.tabDrag.side) {
    return;
  }
  group.dropPreview.dataset.side = desktop.tabDrag.side;
  group.dropLayer.hidden = false;
  group.dropLayer.classList.add('visible');
}

function finishTabDrag(event: PointerEvent) {
  if (!desktop.tabDrag || event.pointerId !== desktop.tabDrag.pointerId) {
    return;
  }
  const completedDrag = desktop.tabDrag;
  desktop.tabDrag = null;
  window.removeEventListener('pointermove', updateTabDrag);
  window.removeEventListener('pointerup', finishTabDrag);
  window.removeEventListener('pointercancel', cancelTabDrag);
  completedDrag.item.classList.remove('dragging');
  document.body.classList.remove('tab-dragging');
  clearTabDragPreview();
  if (!completedDrag.active || !completedDrag.targetGroup) {
    return;
  }
  if (completedDrag.moveOnly) {
    moveTabToGroup(completedDrag.tabId, completedDrag.targetGroup, true, completedDrag.insertAt);
  } else if (completedDrag.side) {
    splitGroup(completedDrag.targetGroup, completedDrag.side, completedDrag.tabId);
  }
}

export function cancelTabDrag(event?: PointerEvent) {
  if (!desktop.tabDrag || (event && event.pointerId !== desktop.tabDrag.pointerId)) {
    return;
  }
  const cancelledDrag = desktop.tabDrag;
  desktop.tabDrag = null;
  window.removeEventListener('pointermove', updateTabDrag);
  window.removeEventListener('pointerup', finishTabDrag);
  window.removeEventListener('pointercancel', cancelTabDrag);
  cancelledDrag.item.classList.remove('dragging');
  document.body.classList.remove('tab-dragging');
  clearTabDragPreview();
}

export function beginTabDrag(event: PointerEvent, tab: Tab, item: HTMLElement) {
  if (event.pointerType === 'touch' || event.button !== 0 || desktop.tabDrag) {
    return;
  }
  activateTab(tab.id);
  desktop.tabDrag = {
    tabId: tab.id,
    item,
    pointerId: event.pointerId,
    startX: event.clientX,
    startY: event.clientY,
    active: false,
    targetGroup: null,
    side: null,
    moveOnly: false
  };
  window.addEventListener('pointermove', updateTabDrag, { passive: false });
  window.addEventListener('pointerup', finishTabDrag);
  window.addEventListener('pointercancel', cancelTabDrag);
}

export function setSplitRatio(split: HTMLElement, ratio: number) {
  const horizontal = split.classList.contains('horizontal');
  const rect = split.getBoundingClientRect();
  const available = Math.max(1, (horizontal ? rect.width : rect.height) - 6);
  const minimumPixels = horizontal ? 265 : 145;
  // A mobile split uses display: contents. Preserve the desktop ratio until it can be measured.
  const minimumRatio = split.getClientRects().length ? Math.min(0.4, minimumPixels / available) : 0.1;
  const nextRatio = Math.max(minimumRatio, Math.min(1 - minimumRatio, ratio));
  split.dataset.ratio = String(nextRatio);
  if (horizontal) {
    split.style.gridTemplateColumns = `${nextRatio}fr 6px ${1 - nextRatio}fr`;
  } else {
    split.style.gridTemplateRows = `${nextRatio}fr 6px ${1 - nextRatio}fr`;
  }
  const divider = split.querySelector(':scope > .split-divider');
  if (divider) {
    divider.setAttribute('aria-valuenow', String(Math.round(nextRatio * 100)));
  }
  scheduleFitAllVisibleTerminals();
  scheduleWorkspaceSave();
}

export function createSplitDivider(split: HTMLElement, horizontal: boolean) {
  const divider = document.createElement('div');
  divider.className = 'split-divider';
  divider.tabIndex = 0;
  divider.setAttribute('role', 'separator');
  divider.setAttribute('aria-orientation', horizontal ? 'vertical' : 'horizontal');
  divider.setAttribute('aria-label', '调整分屏大小');
  divider.setAttribute('aria-valuemin', '10');
  divider.setAttribute('aria-valuemax', '90');
  divider.setAttribute('aria-valuenow', '50');
  let resizing = false;
  const updateFromPointer = (event: PointerEvent) => {
    if (!resizing) {
      return;
    }
    const rect = split.getBoundingClientRect();
    const available = Math.max(1, (horizontal ? rect.width : rect.height) - 6);
    const offset = horizontal ? event.clientX - rect.left : event.clientY - rect.top;
    setSplitRatio(split, (offset - 3) / available);
  };
  divider.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    resizing = true;
    divider.dataset.pointerIdNumber = String(event.pointerId);
    divider.setPointerCapture(event.pointerId);
    divider.classList.add('resizing');
    document.body.classList.add(horizontal ? 'resizing-columns' : 'resizing-rows');
  });
  divider.addEventListener('pointermove', updateFromPointer);
  divider.addEventListener('pointerup', () => {
    resizing = false;
    divider.classList.remove('resizing');
    document.body.classList.remove(horizontal ? 'resizing-columns' : 'resizing-rows');
  });
  divider.addEventListener('pointercancel', () => {
    resizing = false;
    divider.classList.remove('resizing');
    document.body.classList.remove(horizontal ? 'resizing-columns' : 'resizing-rows');
  });
  divider.addEventListener('dblclick', () => setSplitRatio(split, 0.5));
  divider.addEventListener('keydown', (event) => {
    const backwards = horizontal ? event.key === 'ArrowLeft' : event.key === 'ArrowUp';
    const forwards = horizontal ? event.key === 'ArrowRight' : event.key === 'ArrowDown';
    if (!backwards && !forwards) {
      return;
    }
    event.preventDefault();
    const current = Number.parseFloat(split.dataset.ratio || '0.5');
    setSplitRatio(split, current + (backwards ? -0.05 : 0.05));
  });
  return divider;
}

export function splitGroup(target: Group, side: string, tabId: string, ratio = 0.5) {
  const tab = tabs.get(tabId);
  if (!tab || !target || groups.get(target.id) !== target || !target.element.parentElement) {
    return;
  }
  const source = groups.get(tab.groupId);
  const parent = target.element.parentElement;
  const split = document.createElement('div');
  const horizontal = side === 'left' || side === 'right';
  split.className = `split-layout ${horizontal ? 'horizontal' : 'vertical'}`;
  split.dataset.ratio = '0.5';
  const divider = createSplitDivider(split, horizontal);
  const destination = createGroup(false);
  parent.replaceChild(split, target.element);
  if (side === 'left' || side === 'top') {
    split.append(destination.element, divider, target.element);
  } else {
    split.append(target.element, divider, destination.element);
  }
  moveTabToGroup(tab.id, destination, false);
  if (source && source !== target) {
    collapseEmptyGroup(source);
  }
  setSplitRatio(split, ratio);
}
