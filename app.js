const STORAGE_KEY = 'pivot_graph_v1';
const THEME_KEY = 'pivot_theme_v1';
const GRID_SIZE = 24;
const SVG_OFFSET = 6000;
const MAX_HISTORY = 50;

const PALETTE = [
  '#3b82f6', // Bleu
  '#22c55e', // Vert
  '#f59e0b', // Ambre
  '#ec4899', // Rose
  '#8b5cf6', // Violet
  '#14b8a6', // Sarcelle
  '#ef4444', // Rouge
  '#6366f1', // Indigo
  '#06b6d4', // Cyan
  '#64748b', // Ardoise
];

const DEFAULT_STATE = {
  groups: [
    { id: 'famille', name: 'Famille', color: '#3b82f6' },
    { id: 'amis', name: 'Amis', color: '#22c55e' },
    { id: 'travail', name: 'Travail', color: '#f59e0b' },
  ],
  nodes: [
    { id: 'me', name: 'Moi', subtitle: '', x: 0, y: 0, groups: [], notes: 'Centre du graphe', isMe: true },
    { id: 'n1', name: 'Lucas', subtitle: 'Pote du travail', x: 216, y: -96, groups: ['amis', 'travail'], notes: '' },
    { id: 'n2', name: 'Maman', subtitle: 'Mère', x: -216, y: -96, groups: ['famille'], notes: '' },
  ],
  links: [
    { id: 'l1', source: 'me', target: 'n1', label: 'pote du taf', color: '#22c55e' },
    { id: 'l2', source: 'me', target: 'n2', label: '', color: '#3b82f6' },
  ],
  zones: [],
};

const EMPTY_STATE = {
  groups: [
    { id: 'famille', name: 'Famille', color: '#3b82f6' },
    { id: 'amis', name: 'Amis', color: '#22c55e' },
    { id: 'travail', name: 'Travail', color: '#f59e0b' },
  ],
  nodes: [
    { id: 'me', name: 'Moi', subtitle: '', x: 0, y: 0, groups: [], notes: '', isMe: true },
  ],
  links: [],
  zones: [],
};

// App State
let state = loadState();
let history = { past: [], future: [] };
let view = { x: 0, y: 0, scale: 1 };
let selection = null; // { type: 'node' | 'link' | 'zone' | 'groups', id? }
let multiSelection = { nodes: new Set(), zones: new Set() };
let linkMode = false;
let linkSourceId = null;
let linkMouseWorld = null;
let searchQuery = '';
let activeGroupFilter = null;
let snapEnabled = false;
let suppressNextClick = false;
let toastTimer = null;

// DOM Elements
const viewport = document.getElementById('canvas-viewport');
const world = document.getElementById('canvas-world');
const zonesLayer = document.getElementById('zones-layer');
const linksLayer = document.getElementById('links-layer');
const nodesLayer = document.getElementById('nodes-layer');
const groupFiltersEl = document.getElementById('group-filters');
const searchInput = document.getElementById('search-input');
const btnClearSearch = document.getElementById('btn-clear-search');
const zoomLevelEl = document.getElementById('zoom-level');
const modeBanner = document.getElementById('mode-banner');
const selectionBoxEl = document.getElementById('selection-box');
const sidePanel = document.getElementById('side-panel');
const panelTitle = document.getElementById('panel-title');
const panelBody = document.getElementById('panel-body');
const btnUndo = document.getElementById('btn-undo');
const btnRedo = document.getElementById('btn-redo');
const btnSnapGrid = document.getElementById('btn-snap-grid');
const btnDataMenu = document.getElementById('btn-data-menu');
const dataMenu = document.getElementById('data-menu');
const btnTheme = document.getElementById('btn-theme');
const graphStatsEl = document.getElementById('graph-stats');
const helpPopover = document.getElementById('help-popover');
const toastEl = document.getElementById('toast');

// Persistence & History
function loadState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return structuredClone(DEFAULT_STATE);
    const validated = validateGraphData(JSON.parse(raw));
    return validated || structuredClone(DEFAULT_STATE);
  } catch {
    return structuredClone(DEFAULT_STATE);
  }
}

function saveState() {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
}

function snapshot() {
  return JSON.stringify(state);
}

function pushUndo(customSnap) {
  const s = customSnap || snapshot();
  if (history.past[history.past.length - 1] === s) return;
  history.past.push(s);
  if (history.past.length > MAX_HISTORY) history.past.shift();
  history.future = [];
  updateHistoryButtons();
}

function undo() {
  if (!history.past.length) return;
  history.future.push(snapshot());
  state = JSON.parse(history.past.pop());
  saveState();
  syncSelectionAfterMutation();
  updateHistoryButtons();
  renderAll();
  if (selection) renderPanel();
  showToast('Action annulée');
}

function redo() {
  if (!history.future.length) return;
  history.past.push(snapshot());
  state = JSON.parse(history.future.pop());
  saveState();
  syncSelectionAfterMutation();
  updateHistoryButtons();
  renderAll();
  if (selection) renderPanel();
  showToast('Action rétablie');
}

function updateHistoryButtons() {
  btnUndo.disabled = history.past.length === 0;
  btnRedo.disabled = history.future.length === 0;
}

function syncSelectionAfterMutation() {
  if (!selection || selection.type === 'groups') return;
  const exists =
    (selection.type === 'node' && state.nodes.some((n) => n.id === selection.id)) ||
    (selection.type === 'link' && state.links.some((l) => l.id === selection.id)) ||
    (selection.type === 'zone' && state.zones.some((z) => z.id === selection.id));
  if (!exists) {
    selection = null;
    sidePanel.classList.add('hidden');
  }
}

function validateGraphData(data) {
  if (!data || typeof data !== 'object') return null;
  if (!Array.isArray(data.nodes) || !Array.isArray(data.links)) return null;

  const groups = Array.isArray(data.groups)
    ? data.groups
        .filter((g) => g && typeof g.id === 'string' && typeof g.name === 'string')
        .map((g) => ({ id: g.id, name: g.name, color: typeof g.color === 'string' ? g.color : '#64748b' }))
    : [];
  const validGroupIds = new Set(groups.map((g) => g.id));

  const nodes = data.nodes
    .filter((n) => n && typeof n.id === 'string' && typeof n.name === 'string')
    .map((n) => ({
      id: n.id,
      name: n.name,
      subtitle: typeof n.subtitle === 'string' ? n.subtitle : '',
      x: Number.isFinite(Number(n.x)) ? Number(n.x) : 0,
      y: Number.isFinite(Number(n.y)) ? Number(n.y) : 0,
      groups: Array.isArray(n.groups) ? n.groups.filter((gid) => validGroupIds.has(gid)) : [],
      notes: typeof n.notes === 'string' ? n.notes : '',
      isMe: Boolean(n.isMe),
      isJunction: Boolean(n.isJunction),
      color: typeof n.color === 'string' ? n.color : '',
    }));

  if (!nodes.some((n) => n.isMe)) {
    nodes.unshift({ id: 'me', name: 'Moi', subtitle: '', x: 0, y: 0, groups: [], notes: '', isMe: true });
  }
  const validNodeIds = new Set(nodes.map((n) => n.id));

  const seenPairs = new Set();
  const links = data.links
    .filter((l) => l && validNodeIds.has(l.source) && validNodeIds.has(l.target) && l.source !== l.target)
    .filter((l) => {
      const key = [l.source, l.target].sort().join('::');
      if (seenPairs.has(key)) return false;
      seenPairs.add(key);
      return true;
    })
    .map((l) => ({
      id: typeof l.id === 'string' ? l.id : uid('l'),
      source: l.source,
      target: l.target,
      label: typeof l.label === 'string' ? l.label : '',
      color: typeof l.color === 'string' ? l.color : '#94a3b8',
    }));

  const zones = Array.isArray(data.zones)
    ? data.zones
        .filter((z) => z && typeof z.id === 'string')
        .map((z) => ({
          id: z.id,
          name: typeof z.name === 'string' ? z.name : 'Groupe',
          x: Number.isFinite(Number(z.x)) ? Number(z.x) : 0,
          y: Number.isFinite(Number(z.y)) ? Number(z.y) : 0,
          w: Math.max(160, Number.isFinite(Number(z.w)) ? Number(z.w) : 240),
          h: Math.max(110, Number.isFinite(Number(z.h)) ? Number(z.h) : 160),
          color: typeof z.color === 'string' ? z.color : '#3b82f6',
        }))
    : [];

  return { groups, nodes, links, zones };
}

// Theme
function initTheme() {
  const saved = localStorage.getItem(THEME_KEY) || 'light';
  applyTheme(saved);
}

function applyTheme(theme) {
  document.documentElement.dataset.theme = theme;
  localStorage.setItem(THEME_KEY, theme);
  btnTheme.textContent = theme === 'dark' ? '☀' : '☾';
  btnTheme.title = theme === 'dark' ? 'Passer en mode clair' : 'Passer en mode sombre';
}

// Helpers
function uid(prefix) {
  return `${prefix}_${Math.random().toString(36).slice(2, 9)}`;
}

function initials(name) {
  return (
    name
      .trim()
      .split(/\s+/)
      .slice(0, 2)
      .map((w) => w[0]?.toUpperCase() || '')
      .join('') || '?'
  );
}

function snapCoord(val) {
  return Math.round(val / GRID_SIZE) * GRID_SIZE;
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function screenToWorld(sx, sy) {
  const rect = viewport.getBoundingClientRect();
  return {
    x: (sx - rect.left - view.x) / view.scale,
    y: (sy - rect.top - view.y) / view.scale,
  };
}

function findExistingLink(a, b) {
  return state.links.find(
    (l) => (l.source === a && l.target === b) || (l.source === b && l.target === a)
  );
}

function nodeDisplayName(n) {
  if (!n) return '?';
  if (n.isJunction) return n.name ? `● ${n.name}` : '● Jonction';
  return n.name;
}

function getNeighborSet(nodeId) {
  const set = new Set([nodeId]);
  const nodeMap = Object.fromEntries(state.nodes.map((n) => [n.id, n]));
  const directJunctions = [];
  state.links.forEach((l) => {
    let other = null;
    if (l.source === nodeId) other = l.target;
    else if (l.target === nodeId) other = l.source;
    if (other) {
      set.add(other);
      if (nodeMap[other]?.isJunction) directJunctions.push(other);
    }
  });
  // Traverse 1 hop through connected junction nodes
  directJunctions.forEach((jid) => {
    state.links.forEach((l) => {
      if (l.source === jid) set.add(l.target);
      if (l.target === jid) set.add(l.source);
    });
  });
  return set;
}

function isFilterActive() {
  return Boolean(activeGroupFilter || searchQuery);
}

function matchesFilter(node) {
  if (node.isMe) return true;
  if (node.isJunction) {
    if (!isFilterActive()) return true;
    if (searchQuery && node.name && node.name.toLowerCase().includes(searchQuery.toLowerCase())) {
      return true;
    }
    const nodeMap = Object.fromEntries(state.nodes.map((n) => [n.id, n]));
    return state.links.some((l) => {
      const otherId = l.source === node.id ? l.target : l.target === node.id ? l.source : null;
      const other = otherId ? nodeMap[otherId] : null;
      return other && !other.isJunction && !other.isMe && matchesFilter(other);
    });
  }
  if (activeGroupFilter && !node.groups.includes(activeGroupFilter)) return false;
  if (searchQuery) {
    const q = searchQuery.toLowerCase();
    const nameMatch = node.name.toLowerCase().includes(q);
    const subMatch = (node.subtitle || '').toLowerCase().includes(q);
    const notesMatch = (node.notes || '').toLowerCase().includes(q);
    const groupNames = node.groups
      .map((gid) => state.groups.find((g) => g.id === gid)?.name || '')
      .join(' ')
      .toLowerCase();
    return nameMatch || subMatch || notesMatch || groupNames.includes(q);
  }
  return true;
}

function showToast(message, actionLabel, onAction) {
  clearTimeout(toastTimer);
  toastEl.innerHTML = '';
  const span = document.createElement('span');
  span.textContent = message;
  toastEl.appendChild(span);

  if (actionLabel && onAction) {
    const btn = document.createElement('button');
    btn.className = 'toast-action';
    btn.textContent = actionLabel;
    btn.onclick = () => {
      toastEl.classList.add('hidden');
      onAction();
    };
    toastEl.appendChild(btn);
  }

  toastEl.classList.remove('hidden');
  toastTimer = setTimeout(() => {
    toastEl.classList.add('hidden');
  }, 3600);
}

// View Transform & Camera
function applyTransform() {
  world.style.transform = `translate(${view.x}px, ${view.y}px) scale(${view.scale})`;
  viewport.style.backgroundPosition = `${view.x}px ${view.y}px`;
  viewport.style.backgroundSize = `${GRID_SIZE * view.scale}px ${GRID_SIZE * view.scale}px`;
  zoomLevelEl.textContent = `${Math.round(view.scale * 100)}%`;
}

function recenterOnMe() {
  const rect = viewport.getBoundingClientRect();
  const me = state.nodes.find((n) => n.isMe) || { x: 0, y: 0 };
  view.scale = 1;
  view.x = rect.width / 2 - me.x;
  view.y = rect.height / 2 - me.y;
  applyTransform();
}

function fitToView() {
  const rect = viewport.getBoundingClientRect();
  const bounds = computeGraphBounds();
  const pad = 70;
  const bw = Math.max(200, bounds.maxX - bounds.minX);
  const bh = Math.max(140, bounds.maxY - bounds.minY);
  const scaleX = (rect.width - pad * 2) / bw;
  const scaleY = (rect.height - pad * 2) / bh;
  view.scale = Math.min(1.4, Math.max(0.25, Math.min(scaleX, scaleY)));
  const cx = (bounds.minX + bounds.maxX) / 2;
  const cy = (bounds.minY + bounds.maxY) / 2;
  view.x = rect.width / 2 - cx * view.scale;
  view.y = rect.height / 2 - cy * view.scale;
  applyTransform();
}

function computeGraphBounds() {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  state.nodes.forEach((n) => {
    minX = Math.min(minX, n.x - 105);
    maxX = Math.max(maxX, n.x + 105);
    minY = Math.min(minY, n.y - 45);
    maxY = Math.max(maxY, n.y + 45);
  });

  state.zones.forEach((z) => {
    minX = Math.min(minX, z.x);
    maxX = Math.max(maxX, z.x + z.w);
    minY = Math.min(minY, z.y - 16);
    maxY = Math.max(maxY, z.y + z.h);
  });

  if (!Number.isFinite(minX)) {
    return { minX: -200, minY: -150, maxX: 200, maxY: 150 };
  }
  return { minX, minY, maxX, maxY };
}

function zoomBy(factor) {
  const rect = viewport.getBoundingClientRect();
  const cx = rect.width / 2;
  const cy = rect.height / 2;
  const newScale = Math.min(2.5, Math.max(0.25, view.scale * factor));
  view.x = cx - ((cx - view.x) / view.scale) * newScale;
  view.y = cy - ((cy - view.y) / view.scale) * newScale;
  view.scale = newScale;
  applyTransform();
}

// Rendering
function renderAll() {
  renderFilters();
  renderZones();
  renderLinks();
  renderNodes();
  renderStats();
  applyTransform();
}

function renderStats() {
  const people = state.nodes.filter((n) => !n.isJunction);
  const totalNodes = people.length;
  const totalLinks = state.links.length;
  if (isFilterActive()) {
    const visible = people.filter((n) => matchesFilter(n)).length;
    graphStatsEl.textContent = `${visible}/${totalNodes} affichées · ${totalLinks} lien${totalLinks > 1 ? 's' : ''}`;
  } else {
    graphStatsEl.textContent = `${totalNodes} personne${totalNodes > 1 ? 's' : ''} · ${totalLinks} lien${totalLinks > 1 ? 's' : ''}`;
  }
}

function renderFilters() {
  groupFiltersEl.innerHTML = '';
  const allBtn = document.createElement('button');
  allBtn.className = `filter-pill ${activeGroupFilter === null ? 'active' : ''}`;
  allBtn.textContent = 'Tous';
  allBtn.onclick = () => {
    activeGroupFilter = null;
    renderAll();
  };
  groupFiltersEl.appendChild(allBtn);

  state.groups.forEach((g) => {
    const btn = document.createElement('button');
    btn.className = `filter-pill ${activeGroupFilter === g.id ? 'active' : ''}`;
    btn.innerHTML = `<span class="filter-dot" style="background:${g.color}"></span>${escapeHtml(g.name)}`;
    btn.onclick = () => {
      activeGroupFilter = activeGroupFilter === g.id ? null : g.id;
      renderAll();
    };
    groupFiltersEl.appendChild(btn);
  });
}

function renderZones() {
  zonesLayer.innerHTML = '';
  state.zones.forEach((z) => {
    const el = document.createElement('div');
    const isZoneSelected =
      (selection?.type === 'zone' && selection.id === z.id) || multiSelection.zones.has(z.id);
    el.className = `zone-box ${isZoneSelected ? 'selected' : ''}`;
    el.style.left = `${z.x}px`;
    el.style.top = `${z.y}px`;
    el.style.width = `${z.w}px`;
    el.style.height = `${z.h}px`;
    el.style.borderColor = z.color;
    el.style.background = `${z.color}16`;

    const header = document.createElement('div');
    header.className = 'zone-header';
    header.style.background = z.color;
    header.textContent = z.name;
    header.onmousedown = (e) => startDragZone(e, z);
    header.onclick = (e) => {
      e.stopPropagation();
      if (suppressNextClick) {
        suppressNextClick = false;
        return;
      }
      if (e.shiftKey) {
        toggleMultiSelect('zone', z.id);
      } else {
        clearMultiSelection();
        selectItem('zone', z.id);
      }
    };

    const resize = document.createElement('div');
    resize.className = 'zone-resize';
    resize.onmousedown = (e) => startResizeZone(e, z);

    el.appendChild(header);
    el.appendChild(resize);
    zonesLayer.appendChild(el);
  });
}

function renderLinks() {
  linksLayer.innerHTML = '';
  const nodeMap = Object.fromEntries(state.nodes.map((n) => [n.id, n]));
  const filtering = isFilterActive();
  const focusNodeId = !filtering && selection?.type === 'node' ? selection.id : null;
  const focusJunctionIds = new Set();
  if (focusNodeId) {
    state.links.forEach((l) => {
      if (l.source === focusNodeId && nodeMap[l.target]?.isJunction) focusJunctionIds.add(l.target);
      if (l.target === focusNodeId && nodeMap[l.source]?.isJunction) focusJunctionIds.add(l.source);
    });
  }

  state.links.forEach((l) => {
    const s = nodeMap[l.source];
    const t = nodeMap[l.target];
    if (!s || !t) return;

    const x1 = s.x + SVG_OFFSET;
    const y1 = s.y + SVG_OFFSET;
    const x2 = t.x + SVG_OFFSET;
    const y2 = t.y + SVG_OFFSET;
    const mx = (x1 + x2) / 2;
    const my = (y1 + y2) / 2;
    const dx = x2 - x1;
    const dy = y2 - y1;
    const cx = mx - dy * 0.08;
    const cy = my + dx * 0.08;
    const d = `M ${x1} ${y1} Q ${cx} ${cy} ${x2} ${y2}`;

    const isSelected = selection?.type === 'link' && selection.id === l.id;
    const linkMatchesFilter = !filtering || (matchesFilter(s) && matchesFilter(t));
    const isNeighborLink =
      focusNodeId &&
      (l.source === focusNodeId ||
        l.target === focusNodeId ||
        focusJunctionIds.has(l.source) ||
        focusJunctionIds.has(l.target));

    let opacity = 0.85;
    let strokeWidth = 2;
    if (isSelected) {
      opacity = 1;
      strokeWidth = 3;
    } else if (!linkMatchesFilter) {
      opacity = 0.12;
    } else if (focusNodeId) {
      opacity = isNeighborLink ? 0.98 : 0.16;
      strokeWidth = isNeighborLink ? 2.6 : 1.7;
    }

    const color = l.color || '#94a3b8';

    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('d', d);
    path.setAttribute('fill', 'none');
    path.setAttribute('stroke', isSelected ? '#3b82f6' : color);
    path.setAttribute('stroke-width', String(strokeWidth));
    path.setAttribute('opacity', String(opacity));

    const hit = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    hit.setAttribute('d', d);
    hit.setAttribute('fill', 'none');
    hit.setAttribute('stroke', 'transparent');
    hit.setAttribute('stroke-width', '14');
    hit.classList.add('link-hit');
    hit.onclick = (e) => {
      e.stopPropagation();
      selectItem('link', l.id);
    };

    linksLayer.appendChild(path);
    linksLayer.appendChild(hit);

    if (l.label && opacity > 0.2) {
      const lx = 0.25 * x1 + 0.5 * cx + 0.25 * x2;
      const ly = 0.25 * y1 + 0.5 * cy + 0.25 * y2;
      const textWidth = Math.max(42, l.label.length * 6.5 + 16);

      const g = document.createElementNS('http://www.w3.org/2000/svg', 'g');
      g.setAttribute('opacity', String(opacity));

      const rect = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
      rect.setAttribute('x', lx - textWidth / 2);
      rect.setAttribute('y', ly - 10);
      rect.setAttribute('width', textWidth);
      rect.setAttribute('height', 20);
      rect.setAttribute('rx', 10);
      rect.classList.add('link-label-bg');

      const txt = document.createElementNS('http://www.w3.org/2000/svg', 'text');
      txt.setAttribute('x', lx);
      txt.setAttribute('y', ly + 4);
      txt.setAttribute('text-anchor', 'middle');
      txt.classList.add('link-label-text');
      txt.textContent = l.label;

      g.appendChild(rect);
      g.appendChild(txt);
      linksLayer.appendChild(g);
    }
  });

  // Live preview dashed line while linking
  if (linkMode && linkSourceId && linkMouseWorld) {
    const src = nodeMap[linkSourceId];
    if (src) {
      const preview = document.createElementNS('http://www.w3.org/2000/svg', 'line');
      preview.setAttribute('x1', src.x + SVG_OFFSET);
      preview.setAttribute('y1', src.y + SVG_OFFSET);
      preview.setAttribute('x2', linkMouseWorld.x + SVG_OFFSET);
      preview.setAttribute('y2', linkMouseWorld.y + SVG_OFFSET);
      preview.setAttribute('stroke', '#16a34a');
      preview.setAttribute('stroke-width', '2');
      preview.setAttribute('stroke-dasharray', '6 4');
      linksLayer.appendChild(preview);
    }
  }
}

function renderNodes() {
  nodesLayer.innerHTML = '';
  const groupMap = Object.fromEntries(state.groups.map((g) => [g.id, g]));
  const filtering = isFilterActive();
  const focusNeighbors = !filtering && selection?.type === 'node' ? getNeighborSet(selection.id) : null;

  state.nodes.forEach((n) => {
    const card = document.createElement('div');
    const isSelected =
      (selection?.type === 'node' && selection.id === n.id) || multiSelection.nodes.has(n.id);
    const isLinkSource = linkMode && linkSourceId === n.id;
    const dimmed = !matchesFilter(n);
    const softDimmed = !dimmed && focusNeighbors && !focusNeighbors.has(n.id);
    const isNeighbor = focusNeighbors && focusNeighbors.has(n.id) && !isSelected;

    if (n.isJunction) {
      const hasLabel = Boolean(n.name && n.name.trim());
      card.className = [
        'junction-node',
        hasLabel ? 'has-label' : '',
        isSelected ? 'selected' : '',
        isLinkSource ? 'link-source' : '',
        dimmed ? 'dimmed' : '',
        softDimmed ? 'soft-dimmed' : '',
      ]
        .filter(Boolean)
        .join(' ');
      card.style.left = `${n.x}px`;
      card.style.top = `${n.y}px`;
      card.style.borderColor = n.color || '#64748b';
      if (hasLabel) card.textContent = n.name;
      card.title = hasLabel ? n.name : 'Nœud intermédiaire';
    } else {
      card.className = [
        'person-card',
        n.isMe ? 'is-me' : '',
        isSelected ? 'selected' : '',
        isNeighbor ? 'neighbor' : '',
        isLinkSource ? 'link-source' : '',
        dimmed ? 'dimmed' : '',
        softDimmed ? 'soft-dimmed' : '',
      ]
        .filter(Boolean)
        .join(' ');

      card.style.left = `${n.x}px`;
      card.style.top = `${n.y}px`;

      const primaryColor = n.groups[0] && groupMap[n.groups[0]] ? groupMap[n.groups[0]].color : '#64748b';
      const tagsHtml = n.groups
        .map((gid) => groupMap[gid])
        .filter(Boolean)
        .map((g) => `<span class="tag-pill" style="background:${g.color}">${escapeHtml(g.name)}</span>`)
        .join('');

      card.innerHTML = `
        <div class="card-top">
          <div class="avatar" style="${n.isMe ? '' : `background:${primaryColor}`}">${initials(n.name)}</div>
          <div class="card-name">${escapeHtml(n.name)}</div>
        </div>
        ${n.subtitle ? `<div class="card-subtitle">${escapeHtml(n.subtitle)}</div>` : ''}
        ${tagsHtml ? `<div class="card-tags">${tagsHtml}</div>` : ''}
      `;
    }

    card.onmousedown = (e) => {
      if (linkMode || e.button !== 0) return;
      startDragNode(e, n);
    };

    card.onclick = (e) => {
      e.stopPropagation();
      if (suppressNextClick) {
        suppressNextClick = false;
        return;
      }
      if (linkMode) {
        handleLinkClick(n.id);
      } else if (e.shiftKey) {
        toggleMultiSelect('node', n.id);
      } else {
        clearMultiSelection();
        selectItem('node', n.id);
      }
    };

    nodesLayer.appendChild(card);
  });
}

// Interactions: Pan, Marquee Selection, Zoom, Drag
let isPanning = false;
let panMoved = false;
let panStart = { x: 0, y: 0 };
let isMarquee = false;
let marqueeStart = { x: 0, y: 0 };

function clearMultiSelection() {
  multiSelection.nodes.clear();
  multiSelection.zones.clear();
}

function hasMultiSelection() {
  return multiSelection.nodes.size + multiSelection.zones.size > 0;
}

function toggleMultiSelect(type, id) {
  if (selection && selection.type !== 'groups' && selection.type !== 'link') {
    if (selection.type === 'node') multiSelection.nodes.add(selection.id);
    if (selection.type === 'zone') multiSelection.zones.add(selection.id);
    selection = null;
    sidePanel.classList.add('hidden');
  }
  const set = type === 'node' ? multiSelection.nodes : multiSelection.zones;
  if (set.has(id)) set.delete(id);
  else set.add(id);
  renderAll();
}

viewport.addEventListener('mousedown', (e) => {
  if (e.button !== 0) return;
  if (e.target !== viewport && e.target !== world) return;
  closeDropdowns();

  if (e.shiftKey && !linkMode) {
    isMarquee = true;
    const rect = viewport.getBoundingClientRect();
    marqueeStart = { x: e.clientX - rect.left, y: e.clientY - rect.top };
    selectionBoxEl.style.left = `${marqueeStart.x}px`;
    selectionBoxEl.style.top = `${marqueeStart.y}px`;
    selectionBoxEl.style.width = '0px';
    selectionBoxEl.style.height = '0px';
    selectionBoxEl.classList.remove('hidden');
    return;
  }

  isPanning = true;
  panMoved = false;
  panStart = { x: e.clientX - view.x, y: e.clientY - view.y };
  viewport.classList.add('panning');
});

window.addEventListener('mousemove', (e) => {
  if (linkMode && linkSourceId) {
    linkMouseWorld = screenToWorld(e.clientX, e.clientY);
    renderLinks();
  }
  if (isMarquee) {
    const rect = viewport.getBoundingClientRect();
    const curX = e.clientX - rect.left;
    const curY = e.clientY - rect.top;
    const left = Math.min(marqueeStart.x, curX);
    const top = Math.min(marqueeStart.y, curY);
    const width = Math.abs(curX - marqueeStart.x);
    const height = Math.abs(curY - marqueeStart.y);
    selectionBoxEl.style.left = `${left}px`;
    selectionBoxEl.style.top = `${top}px`;
    selectionBoxEl.style.width = `${width}px`;
    selectionBoxEl.style.height = `${height}px`;
    return;
  }
  if (!isPanning) return;
  const nx = e.clientX - panStart.x;
  const ny = e.clientY - panStart.y;
  if (Math.abs(nx - view.x) > 2 || Math.abs(ny - view.y) > 2) panMoved = true;
  view.x = nx;
  view.y = ny;
  applyTransform();
});

window.addEventListener('mouseup', (e) => {
  if (isMarquee) {
    isMarquee = false;
    selectionBoxEl.classList.add('hidden');
    const rect = viewport.getBoundingClientRect();
    const curX = e.clientX - rect.left;
    const curY = e.clientY - rect.top;
    const minSx = Math.min(marqueeStart.x, curX);
    const maxSx = Math.max(marqueeStart.x, curX);
    const minSy = Math.min(marqueeStart.y, curY);
    const maxSy = Math.max(marqueeStart.y, curY);

    if (maxSx - minSx > 4 || maxSy - minSy > 4) {
      const w1 = screenToWorld(rect.left + minSx, rect.top + minSy);
      const w2 = screenToWorld(rect.left + maxSx, rect.top + maxSy);
      clearMultiSelection();
      selection = null;
      sidePanel.classList.add('hidden');

      state.nodes.forEach((n) => {
        if (n.x >= w1.x && n.x <= w2.x && n.y >= w1.y && n.y <= w2.y) {
          multiSelection.nodes.add(n.id);
        }
      });
      state.zones.forEach((z) => {
        const cx = z.x + z.w / 2;
        const cy = z.y + z.h / 2;
        if (cx >= w1.x && cx <= w2.x && cy >= w1.y && cy <= w2.y) {
          multiSelection.zones.add(z.id);
        }
      });

      const count = multiSelection.nodes.size + multiSelection.zones.size;
      if (count > 0) showToast(`${count} élément${count > 1 ? 's' : ''} sélectionné${count > 1 ? 's' : ''}`);
      renderAll();
    }
    panMoved = true;
    return;
  }
  if (isPanning) {
    isPanning = false;
    viewport.classList.remove('panning');
  }
});

viewport.addEventListener(
  'wheel',
  (e) => {
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.1 : 0.9;
    const newScale = Math.min(2.5, Math.max(0.25, view.scale * factor));
    const rect = viewport.getBoundingClientRect();
    const mx = e.clientX - rect.left;
    const my = e.clientY - rect.top;
    view.x = mx - ((mx - view.x) / view.scale) * newScale;
    view.y = my - ((my - view.y) / view.scale) * newScale;
    view.scale = newScale;
    applyTransform();
  },
  { passive: false }
);

viewport.addEventListener('dblclick', (e) => {
  if (e.target !== viewport && e.target !== world) return;
  if (linkMode) return;
  const pos = screenToWorld(e.clientX, e.clientY);
  const x = snapEnabled ? snapCoord(pos.x) : pos.x;
  const y = snapEnabled ? snapCoord(pos.y) : pos.y;
  addPersonAt(x, y);
});

viewport.addEventListener('click', (e) => {
  closeDropdowns();
  if (panMoved) {
    panMoved = false;
    return;
  }
  if (e.target === viewport || e.target === world) {
    if (linkMode) {
      linkSourceId = null;
      linkMouseWorld = null;
      updateBanner();
      renderLinks();
      renderNodes();
    } else {
      clearMultiSelection();
      closePanel();
    }
  }
});

function startDragNode(e, node) {
  e.stopPropagation();
  const startX = e.clientX;
  const startY = e.clientY;
  const isGroupDrag = multiSelection.nodes.has(node.id);
  const dragNodes = isGroupDrag
    ? state.nodes.filter((n) => multiSelection.nodes.has(n.id))
    : [node];
  const dragZones = isGroupDrag
    ? state.zones.filter((z) => multiSelection.zones.has(z.id))
    : [];
  const origNodes = new Map(dragNodes.map((n) => [n.id, { x: n.x, y: n.y }]));
  const origZones = new Map(dragZones.map((z) => [z.id, { x: z.x, y: z.y }]));
  const preSnap = snapshot();
  let moved = false;

  const onMove = (ev) => {
    let dx = (ev.clientX - startX) / view.scale;
    let dy = (ev.clientY - startY) / view.scale;
    if (!moved && (Math.abs(dx) > 3 || Math.abs(dy) > 3)) {
      moved = true;
      pushUndo(preSnap);
    }
    if (!moved) return;
    const shouldSnap = snapEnabled !== ev.shiftKey;
    if (shouldSnap) {
      const ref = origNodes.get(node.id);
      dx = snapCoord(ref.x + dx) - ref.x;
      dy = snapCoord(ref.y + dy) - ref.y;
    }
    dragNodes.forEach((n) => {
      const o = origNodes.get(n.id);
      n.x = o.x + dx;
      n.y = o.y + dy;
    });
    dragZones.forEach((z) => {
      const o = origZones.get(z.id);
      z.x = o.x + dx;
      z.y = o.y + dy;
    });
    if (dragZones.length) renderZones();
    renderLinks();
    renderNodes();
  };

  const onUp = () => {
    window.removeEventListener('mousemove', onMove);
    window.removeEventListener('mouseup', onUp);
    if (moved) {
      suppressNextClick = true;
      setTimeout(() => { suppressNextClick = false; }, 0);
      saveState();
    }
  };

  window.addEventListener('mousemove', onMove);
  window.addEventListener('mouseup', onUp);
}

function startDragZone(e, zone) {
  e.stopPropagation();
  const startX = e.clientX;
  const startY = e.clientY;
  const isGroupDrag = multiSelection.zones.has(zone.id);
  const dragZones = isGroupDrag
    ? state.zones.filter((z) => multiSelection.zones.has(z.id))
    : [zone];
  const dragNodes = isGroupDrag
    ? state.nodes.filter((n) => multiSelection.nodes.has(n.id))
    : [];
  const origZones = new Map(dragZones.map((z) => [z.id, { x: z.x, y: z.y }]));
  const origNodes = new Map(dragNodes.map((n) => [n.id, { x: n.x, y: n.y }]));
  const preSnap = snapshot();
  let moved = false;

  const onMove = (ev) => {
    let dx = (ev.clientX - startX) / view.scale;
    let dy = (ev.clientY - startY) / view.scale;
    if (!moved && (Math.abs(dx) > 3 || Math.abs(dy) > 3)) {
      moved = true;
      pushUndo(preSnap);
    }
    if (!moved) return;
    if (snapEnabled !== ev.shiftKey) {
      const ref = origZones.get(zone.id);
      dx = snapCoord(ref.x + dx) - ref.x;
      dy = snapCoord(ref.y + dy) - ref.y;
    }
    dragZones.forEach((z) => {
      const o = origZones.get(z.id);
      z.x = o.x + dx;
      z.y = o.y + dy;
    });
    dragNodes.forEach((n) => {
      const o = origNodes.get(n.id);
      n.x = o.x + dx;
      n.y = o.y + dy;
    });
    renderZones();
    if (dragNodes.length) {
      renderLinks();
      renderNodes();
    }
  };

  const onUp = () => {
    window.removeEventListener('mousemove', onMove);
    window.removeEventListener('mouseup', onUp);
    if (moved) {
      suppressNextClick = true;
      setTimeout(() => { suppressNextClick = false; }, 0);
      saveState();
    }
  };

  window.addEventListener('mousemove', onMove);
  window.addEventListener('mouseup', onUp);
}

function startResizeZone(e, zone) {
  e.stopPropagation();
  const startX = e.clientX;
  const startY = e.clientY;
  const origW = zone.w;
  const origH = zone.h;
  const preSnap = snapshot();
  let moved = false;

  const onMove = (ev) => {
    const dx = (ev.clientX - startX) / view.scale;
    const dy = (ev.clientY - startY) / view.scale;
    if (!moved && (Math.abs(dx) > 2 || Math.abs(dy) > 2)) {
      moved = true;
      pushUndo(preSnap);
    }
    if (!moved) return;
    let nw = Math.max(160, origW + dx);
    let nh = Math.max(110, origH + dy);
    if (snapEnabled !== ev.shiftKey) {
      nw = Math.max(160, snapCoord(nw));
      nh = Math.max(110, snapCoord(nh));
    }
    zone.w = nw;
    zone.h = nh;
    renderZones();
  };

  const onUp = () => {
    window.removeEventListener('mousemove', onMove);
    window.removeEventListener('mouseup', onUp);
    if (moved) saveState();
  };

  window.addEventListener('mousemove', onMove);
  window.addEventListener('mouseup', onUp);
}

// Core Actions
function addPersonAt(x, y) {
  pushUndo();
  const newNode = {
    id: uid('n'),
    name: 'Nouvelle personne',
    subtitle: '',
    x,
    y,
    groups: activeGroupFilter ? [activeGroupFilter] : [],
    notes: '',
  };
  state.nodes.push(newNode);
  saveState();
  selectItem('node', newNode.id, { focusName: true });
}

function addJunctionAt(x, y) {
  pushUndo();
  const j = {
    id: uid('j'),
    name: '',
    subtitle: '',
    x,
    y,
    groups: [],
    notes: '',
    isJunction: true,
    color: '#64748b',
  };
  state.nodes.push(j);
  saveState();
  selectItem('node', j.id);
}

function setLinkMode(enabled) {
  linkMode = enabled;
  linkSourceId = null;
  linkMouseWorld = null;
  document.getElementById('btn-link-mode').classList.toggle('active', linkMode);
  viewport.classList.toggle('linking', linkMode);
  updateBanner();
  renderLinks();
  renderNodes();
}

function handleLinkClick(nodeId) {
  if (!linkSourceId) {
    linkSourceId = nodeId;
    updateBanner();
    renderNodes();
    return;
  }
  if (linkSourceId === nodeId) {
    linkSourceId = null;
    linkMouseWorld = null;
    updateBanner();
    renderLinks();
    renderNodes();
    return;
  }

  const existing = findExistingLink(linkSourceId, nodeId);
  if (existing) {
    setLinkMode(false);
    selectItem('link', existing.id);
    showToast('Lien déjà existant — ouvert pour édition');
    return;
  }

  pushUndo();
  const newLink = {
    id: uid('l'),
    source: linkSourceId,
    target: nodeId,
    label: '',
    color: '#94a3b8',
  };
  state.links.push(newLink);
  saveState();
  setLinkMode(false);
  selectItem('link', newLink.id, { focusLinkLabel: true });
}

function updateBanner() {
  if (!linkMode) {
    modeBanner.classList.add('hidden');
    return;
  }
  modeBanner.classList.remove('hidden');
  modeBanner.textContent = linkSourceId
    ? 'Clique sur la 2e personne pour créer le lien (Échap pour annuler)'
    : 'Mode Lien : clique sur la 1re personne (Échap pour annuler)';
}

function deleteSelectedItem() {
  if (hasMultiSelection()) {
    const nodeIdsToDelete = new Set(
      [...multiSelection.nodes].filter((id) => {
        const n = state.nodes.find((x) => x.id === id);
        return n && !n.isMe;
      })
    );
    const zoneIdsToDelete = new Set(multiSelection.zones);
    const total = nodeIdsToDelete.size + zoneIdsToDelete.size;
    if (total === 0) return;

    pushUndo();
    state.nodes = state.nodes.filter((n) => !nodeIdsToDelete.has(n.id));
    state.links = state.links.filter(
      (l) => !nodeIdsToDelete.has(l.source) && !nodeIdsToDelete.has(l.target)
    );
    state.zones = state.zones.filter((z) => !zoneIdsToDelete.has(z.id));
    clearMultiSelection();
    saveState();
    renderAll();
    showToast(`${total} élément${total > 1 ? 's' : ''} supprimé${total > 1 ? 's' : ''}`, 'Annuler', undo);
    return;
  }

  if (!selection || selection.type === 'groups') return;

  if (selection.type === 'node') {
    const node = state.nodes.find((n) => n.id === selection.id);
    if (!node || node.isMe) return;
    pushUndo();
    state.nodes = state.nodes.filter((n) => n.id !== node.id);
    state.links = state.links.filter((l) => l.source !== node.id && l.target !== node.id);
    saveState();
    closePanel();
    showToast(node.isJunction ? 'Nœud intermédiaire supprimé' : `« ${node.name} » supprimé`, 'Annuler', undo);
  } else if (selection.type === 'link') {
    pushUndo();
    state.links = state.links.filter((l) => l.id !== selection.id);
    saveState();
    closePanel();
    showToast('Lien supprimé', 'Annuler', undo);
  } else if (selection.type === 'zone') {
    pushUndo();
    state.zones = state.zones.filter((z) => z.id !== selection.id);
    saveState();
    closePanel();
    showToast('Zone supprimée', 'Annuler', undo);
  }
}

// Color Swatches Helper
function createColorPickerField({ currentColor, onSelect, includeGroupThemes = false }) {
  const wrap = document.createElement('div');
  wrap.className = 'field';

  if (includeGroupThemes && state.groups.length > 0) {
    const gLabel = document.createElement('div');
    gLabel.className = 'swatch-group-label';
    gLabel.textContent = 'Thèmes de tes groupes';
    wrap.appendChild(gLabel);

    const gRow = document.createElement('div');
    gRow.className = 'swatches';
    state.groups.forEach((g) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `swatch ${currentColor.toLowerCase() === g.color.toLowerCase() ? 'active' : ''}`;
      btn.style.background = g.color;
      btn.title = `Thème ${g.name}`;
      btn.onclick = () => onSelect(g.color);
      gRow.appendChild(btn);
    });
    wrap.appendChild(gRow);
  }

  const pLabel = document.createElement('div');
  pLabel.className = 'swatch-group-label';
  pLabel.textContent = 'Palette & couleur libre';
  wrap.appendChild(pLabel);

  const row = document.createElement('div');
  row.className = 'swatches';
  PALETTE.forEach((color) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `swatch ${currentColor.toLowerCase() === color.toLowerCase() ? 'active' : ''}`;
    btn.style.background = color;
    btn.title = color;
    btn.onclick = () => onSelect(color);
    row.appendChild(btn);
  });

  const custom = document.createElement('input');
  custom.type = 'color';
  custom.className = 'color-input';
  custom.value = currentColor;
  custom.title = 'Couleur personnalisée';
  let colorSnapTaken = false;
  custom.addEventListener('click', () => { colorSnapTaken = false; });
  custom.oninput = (e) => {
    const push = !colorSnapTaken;
    colorSnapTaken = true;
    onSelect(e.target.value, true, push);
  };
  row.appendChild(custom);

  wrap.appendChild(row);
  return wrap;
}

// Side Panel
function selectItem(type, id, opts = {}) {
  selection = { type, id };
  sidePanel.classList.remove('hidden');
  renderAll();
  renderPanel(opts);
}

function closePanel() {
  selection = null;
  sidePanel.classList.add('hidden');
  renderAll();
}

function renderPanel(opts = {}) {
  if (!selection) return;
  if (selection.type === 'node') renderNodePanel(selection.id, opts);
  if (selection.type === 'link') renderLinkPanel(selection.id, opts);
  if (selection.type === 'zone') renderZonePanel(selection.id);
  if (selection.type === 'groups') renderGroupsManagerPanel();
}

function attachTextEditHistory(inputEl, onValue) {
  let snapTaken = false;
  inputEl.addEventListener('focus', () => {
    snapTaken = false;
  });
  inputEl.addEventListener('input', (e) => {
    if (!snapTaken) {
      pushUndo();
      snapTaken = true;
    }
    onValue(e.target.value);
  });
}

function renderNodePanel(id, opts = {}) {
  const node = state.nodes.find((n) => n.id === id);
  if (!node) return closePanel();
  if (node.isJunction) return renderJunctionPanel(node);
  panelTitle.textContent = node.isMe ? 'Moi (Centre)' : 'Fiche personne';

  const nodeLinks = state.links.filter((l) => l.source === node.id || l.target === node.id);
  const connectedIds = new Set(nodeLinks.map((l) => (l.source === node.id ? l.target : l.source)));
  const availableTargets = state.nodes.filter((n) => n.id !== node.id && !connectedIds.has(n.id));

  panelBody.innerHTML = `
    <div class="field">
      <label>Nom</label>
      <input id="edit-name" type="text" value="${escapeHtml(node.name)}" />
    </div>
    <div class="field">
      <label>Note courte (affichée sur la carte)</label>
      <input id="edit-subtitle" type="text" value="${escapeHtml(node.subtitle || '')}" placeholder="Ex : sœur, père, collègue…" />
    </div>
    <div class="field">
      <div class="field-header">
        <label>Groupes / Tags</label>
        <button id="btn-open-groups-from-node" class="link-btn" type="button">Gérer les groupes</button>
      </div>
      <div id="edit-tags" class="tag-selector"></div>
      <div class="inline-row" style="margin-top:4px">
        <input id="new-group-name" type="text" placeholder="Nouveau groupe…" />
        <input id="new-group-color" type="color" class="color-input" value="#8b5cf6" />
        <button id="btn-create-group" class="btn" type="button">+</button>
      </div>
    </div>
    <div class="field">
      <label>Notes / Infos</label>
      <textarea id="edit-notes" placeholder="Contexte, téléphone, où on s'est rencontrés…">${escapeHtml(node.notes || '')}</textarea>
    </div>
    <div class="field">
      <label>Liens (${nodeLinks.length})</label>
      <div id="node-links-list" class="links-list"></div>
      ${
        availableTargets.length
          ? `<div class="inline-row" style="margin-top:4px">
              <select id="quick-link-target" style="flex:1">
                <option value="">Relier à…</option>
                ${availableTargets.map((o) => `<option value="${o.id}">${escapeHtml(nodeDisplayName(o))}</option>`).join('')}
              </select>
              <button id="btn-quick-link" class="btn" type="button">Lier</button>
            </div>`
          : `<p class="panel-hint">Déjà relié à toutes les personnes du graphe.</p>`
      }
    </div>
    ${!node.isMe ? `<button id="btn-delete-node" class="btn btn-danger" type="button" style="margin-top:4px">Supprimer cette personne</button>` : ''}
  `;

  const nameInput = document.getElementById('edit-name');
  attachTextEditHistory(nameInput, (val) => {
    node.name = val;
    saveState();
    renderNodes();
  });

  if (opts.focusName) {
    nameInput.focus();
    nameInput.select();
  }

  attachTextEditHistory(document.getElementById('edit-subtitle'), (val) => {
    node.subtitle = val;
    saveState();
    renderNodes();
  });

  attachTextEditHistory(document.getElementById('edit-notes'), (val) => {
    node.notes = val;
    saveState();
  });

  document.getElementById('btn-open-groups-from-node').onclick = () => selectItem('groups');

  const tagsEl = document.getElementById('edit-tags');
  state.groups.forEach((g) => {
    const active = node.groups.includes(g.id);
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `tag-option ${active ? 'active' : ''}`;
    btn.textContent = g.name;
    if (active) btn.style.background = g.color;
    btn.onclick = () => {
      pushUndo();
      if (active) {
        node.groups = node.groups.filter((gid) => gid !== g.id);
      } else {
        node.groups.push(g.id);
      }
      saveState();
      renderAll();
      renderNodePanel(node.id);
    };
    tagsEl.appendChild(btn);
  });

  const createGroup = () => {
    const input = document.getElementById('new-group-name');
    const name = input.value.trim();
    const color = document.getElementById('new-group-color').value;
    if (!name) return;
    pushUndo();
    const g = { id: uid('g'), name, color };
    state.groups.push(g);
    node.groups.push(g.id);
    saveState();
    renderAll();
    renderNodePanel(node.id);
  };

  document.getElementById('btn-create-group').onclick = createGroup;
  document.getElementById('new-group-name').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      createGroup();
    }
  });

  const linksListEl = document.getElementById('node-links-list');
  const nodeMap = Object.fromEntries(state.nodes.map((n) => [n.id, n]));
  nodeLinks.forEach((l) => {
    const otherId = l.source === node.id ? l.target : l.source;
    const other = nodeMap[otherId];
    if (!other) return;
    const row = document.createElement('div');
    row.className = 'link-item';
    row.innerHTML = `
      <span class="link-item-main">
        <span class="link-dot" style="background:${l.color || '#94a3b8'}"></span>
        <span><strong>${escapeHtml(nodeDisplayName(other))}</strong>${l.label ? ` — ${escapeHtml(l.label)}` : ''}</span>
      </span>
      <button class="icon-btn" type="button" title="Modifier le lien">✎</button>
    `;
    row.querySelector('button').onclick = () => selectItem('link', l.id);
    linksListEl.appendChild(row);
  });

  const quickLinkBtn = document.getElementById('btn-quick-link');
  if (quickLinkBtn) {
    quickLinkBtn.onclick = () => {
      const targetId = document.getElementById('quick-link-target').value;
      if (!targetId) return;
      if (findExistingLink(node.id, targetId)) return;
      pushUndo();
      const l = { id: uid('l'), source: node.id, target: targetId, label: '', color: '#94a3b8' };
      state.links.push(l);
      saveState();
      renderAll();
      renderNodePanel(node.id);
    };
  }

  const delBtn = document.getElementById('btn-delete-node');
  if (delBtn) delBtn.onclick = deleteSelectedItem;
}

function renderJunctionPanel(node) {
  panelTitle.textContent = 'Nœud intermédiaire';
  const nodeLinks = state.links.filter((l) => l.source === node.id || l.target === node.id);
  const connectedIds = new Set(nodeLinks.map((l) => (l.source === node.id ? l.target : l.source)));
  const availableTargets = state.nodes.filter((n) => n.id !== node.id && !connectedIds.has(n.id));
  const nodeMap = Object.fromEntries(state.nodes.map((n) => [n.id, n]));

  panelBody.innerHTML = `
    <p class="panel-hint">Point commun pour regrouper des liens (ex : deux parents reliés ici, puis leurs enfants en dessous).</p>
    <div class="field">
      <label>Étiquette (optionnelle)</label>
      <input id="edit-junction-name" type="text" value="${escapeHtml(node.name || '')}" placeholder="Laisser vide pour un simple point, ou ♥, Parents…" />
    </div>
    <div id="junction-color-slot"></div>
    <div class="field">
      <label>Éléments reliés (${nodeLinks.length})</label>
      <div id="junction-links-list" class="links-list"></div>
      ${
        availableTargets.length
          ? `<div class="inline-row" style="margin-top:4px">
              <select id="junction-link-target" style="flex:1">
                <option value="">Relier à…</option>
                ${availableTargets.map((o) => `<option value="${o.id}">${escapeHtml(nodeDisplayName(o))}</option>`).join('')}
              </select>
              <button id="btn-junction-link" class="btn" type="button">Lier</button>
            </div>`
          : ''
      }
    </div>
    <button id="btn-delete-junction" class="btn btn-danger" type="button">Supprimer ce nœud</button>
  `;

  attachTextEditHistory(document.getElementById('edit-junction-name'), (val) => {
    node.name = val;
    saveState();
    renderNodes();
  });

  document.getElementById('junction-color-slot').appendChild(
    createColorPickerField({
      currentColor: node.color || '#64748b',
      includeGroupThemes: true,
      onSelect: (color, silent, shouldPush = true) => {
        if (shouldPush) pushUndo();
        node.color = color;
        saveState();
        renderNodes();
        if (!silent) renderJunctionPanel(node);
      },
    })
  );

  const listEl = document.getElementById('junction-links-list');
  nodeLinks.forEach((l) => {
    const otherId = l.source === node.id ? l.target : l.source;
    const other = nodeMap[otherId];
    if (!other) return;
    const row = document.createElement('div');
    row.className = 'link-item';
    row.innerHTML = `
      <span class="link-item-main">
        <span class="link-dot" style="background:${l.color || '#94a3b8'}"></span>
        <span><strong>${escapeHtml(nodeDisplayName(other))}</strong>${l.label ? ` — ${escapeHtml(l.label)}` : ''}</span>
      </span>
      <button class="icon-btn" type="button" title="Modifier le lien">✎</button>
    `;
    row.querySelector('button').onclick = () => selectItem('link', l.id);
    listEl.appendChild(row);
  });

  const linkBtn = document.getElementById('btn-junction-link');
  if (linkBtn) {
    linkBtn.onclick = () => {
      const targetId = document.getElementById('junction-link-target').value;
      if (!targetId || findExistingLink(node.id, targetId)) return;
      pushUndo();
      state.links.push({ id: uid('l'), source: node.id, target: targetId, label: '', color: node.color || '#94a3b8' });
      saveState();
      renderAll();
      renderJunctionPanel(node);
    };
  }

  document.getElementById('btn-delete-junction').onclick = deleteSelectedItem;
}

function renderLinkPanel(id, opts = {}) {
  const link = state.links.find((l) => l.id === id);
  if (!link) return closePanel();
  const s = state.nodes.find((n) => n.id === link.source);
  const t = state.nodes.find((n) => n.id === link.target);
  panelTitle.textContent = 'Modifier le lien';

  panelBody.innerHTML = `
    <p class="panel-hint"><strong>${escapeHtml(nodeDisplayName(s))}</strong> ↔ <strong>${escapeHtml(nodeDisplayName(t))}</strong></p>
    <div class="field">
      <label>Étiquette (optionnelle)</label>
      <input id="edit-link-label" type="text" value="${escapeHtml(link.label || '')}" placeholder="Ex : collègue, frère, voisin…" />
    </div>
    <div id="link-color-slot"></div>
    <button id="btn-delete-link" class="btn btn-danger" type="button">Supprimer le lien</button>
  `;

  const labelInput = document.getElementById('edit-link-label');
  attachTextEditHistory(labelInput, (val) => {
    link.label = val;
    saveState();
    renderLinks();
  });
  if (opts.focusLinkLabel) labelInput.focus();

  const colorSlot = document.getElementById('link-color-slot');
  colorSlot.appendChild(
    createColorPickerField({
      currentColor: link.color || '#94a3b8',
      includeGroupThemes: true,
      onSelect: (color, silent, shouldPush = true) => {
        if (shouldPush) pushUndo();
        link.color = color;
        saveState();
        renderLinks();
        if (!silent) renderLinkPanel(link.id);
      },
    })
  );

  document.getElementById('btn-delete-link').onclick = deleteSelectedItem;
}

function renderZonePanel(id) {
  const zone = state.zones.find((z) => z.id === id);
  if (!zone) return closePanel();
  panelTitle.textContent = 'Zone de groupe';

  panelBody.innerHTML = `
    <div class="field">
      <label>Nom de la zone</label>
      <input id="edit-zone-name" type="text" value="${escapeHtml(zone.name)}" />
    </div>
    <div id="zone-color-slot"></div>
    <button id="btn-delete-zone" class="btn btn-danger" type="button">Supprimer la zone</button>
  `;

  attachTextEditHistory(document.getElementById('edit-zone-name'), (val) => {
    zone.name = val;
    saveState();
    renderZones();
  });

  document.getElementById('zone-color-slot').appendChild(
    createColorPickerField({
      currentColor: zone.color,
      includeGroupThemes: true,
      onSelect: (color, silent, shouldPush = true) => {
        if (shouldPush) pushUndo();
        zone.color = color;
        saveState();
        renderZones();
        if (!silent) renderZonePanel(zone.id);
      },
    })
  );

  document.getElementById('btn-delete-zone').onclick = deleteSelectedItem;
}

function renderGroupsManagerPanel() {
  panelTitle.textContent = 'Gérer les groupes';
  let newColor = PALETTE[state.groups.length % PALETTE.length];

  panelBody.innerHTML = `
    <p class="panel-hint">Renomme, change la couleur ou supprime tes tags de groupes.</p>
    <div id="groups-manage-list" class="groups-manage-list"></div>
    <div class="field" style="margin-top:6px">
      <label>Nouveau groupe</label>
      <div class="inline-row">
        <input id="mgr-new-name" type="text" placeholder="Ex : Sport, Promo, Voisins…" />
        <button id="mgr-add-btn" class="btn btn-primary" type="button">Ajouter</button>
      </div>
      <div id="mgr-new-color-slot"></div>
    </div>
  `;

  const listEl = document.getElementById('groups-manage-list');
  if (state.groups.length === 0) {
    listEl.innerHTML = `<p class="panel-hint">Aucun groupe pour le moment.</p>`;
  } else {
    state.groups.forEach((g) => {
      const count = state.nodes.filter((n) => n.groups.includes(g.id)).length;
      const row = document.createElement('div');
      row.className = 'group-manage-row';

      const colorIn = document.createElement('input');
      colorIn.type = 'color';
      colorIn.className = 'color-input';
      colorIn.value = g.color;
      colorIn.title = 'Couleur du groupe';
      colorIn.onchange = () => {
        pushUndo();
        g.color = colorIn.value;
        saveState();
        renderAll();
      };

      const nameIn = document.createElement('input');
      nameIn.type = 'text';
      nameIn.value = g.name;
      attachTextEditHistory(nameIn, (val) => {
        g.name = val;
        saveState();
        renderAll();
      });

      const countSpan = document.createElement('span');
      countSpan.className = 'panel-hint';
      countSpan.textContent = String(count);
      countSpan.title = `${count} personne(s) dans ce groupe`;

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'icon-btn';
      delBtn.textContent = '✕';
      delBtn.title = 'Supprimer ce groupe';
      delBtn.onclick = () => {
        pushUndo();
        state.groups = state.groups.filter((x) => x.id !== g.id);
        state.nodes.forEach((n) => {
          n.groups = n.groups.filter((gid) => gid !== g.id);
        });
        if (activeGroupFilter === g.id) activeGroupFilter = null;
        saveState();
        renderAll();
        renderGroupsManagerPanel();
        showToast(`Groupe « ${g.name} » supprimé`, 'Annuler', undo);
      };

      row.appendChild(colorIn);
      row.appendChild(nameIn);
      row.appendChild(countSpan);
      row.appendChild(delBtn);
      listEl.appendChild(row);
    });
  }

  const slot = document.getElementById('mgr-new-color-slot');
  const renderNewSwatches = () => {
    slot.innerHTML = '';
    slot.appendChild(
      createColorPickerField({
        currentColor: newColor,
        onSelect: (c, silent) => {
          newColor = c;
          if (!silent) renderNewSwatches();
        },
      })
    );
  };
  renderNewSwatches();

  const addNewGroup = () => {
    const name = document.getElementById('mgr-new-name').value.trim();
    if (!name) return;
    pushUndo();
    state.groups.push({ id: uid('g'), name, color: newColor });
    saveState();
    renderAll();
    renderGroupsManagerPanel();
  };

  document.getElementById('mgr-add-btn').onclick = addNewGroup;
  document.getElementById('mgr-new-name').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      addNewGroup();
    }
  });
}

// Export SVG & PNG
function buildExportSvgString() {
  const cs = getComputedStyle(document.documentElement);
  const bg = cs.getPropertyValue('--bg').trim() || '#ffffff';
  const dot = cs.getPropertyValue('--dot').trim() || '#cbd5e1';
  const surface = cs.getPropertyValue('--surface').trim() || '#ffffff';
  const border = cs.getPropertyValue('--border').trim() || '#e2e8f0';
  const text = cs.getPropertyValue('--text').trim() || '#0f172a';
  const textMuted = cs.getPropertyValue('--text-muted').trim() || '#64748b';
  const primary = cs.getPropertyValue('--primary').trim() || '#0f172a';
  const primaryFg = cs.getPropertyValue('--primary-fg').trim() || '#ffffff';
  const meAvatar = cs.getPropertyValue('--me-avatar').trim() || '#334155';

  const pad = 60;
  const b = computeGraphBounds();
  const minX = b.minX - pad;
  const minY = b.minY - pad;
  const width = Math.max(400, b.maxX - b.minX + pad * 2);
  const height = Math.max(300, b.maxY - b.minY + pad * 2);

  const nodeMap = Object.fromEntries(state.nodes.map((n) => [n.id, n]));
  const groupMap = Object.fromEntries(state.groups.map((g) => [g.id, g]));

  const zonesSvg = state.zones
    .map((z) => {
      const badgeW = Math.max(54, z.name.length * 7 + 18);
      return `
        <g>
          <rect x="${z.x}" y="${z.y}" width="${z.w}" height="${z.h}" rx="14" fill="${z.color}" fill-opacity="0.09" stroke="${z.color}" stroke-width="1.5" stroke-dasharray="6 4"/>
          <rect x="${z.x + 12}" y="${z.y - 11}" width="${badgeW}" height="20" rx="8" fill="${z.color}"/>
          <text x="${z.x + 12 + badgeW / 2}" y="${z.y + 3}" text-anchor="middle" fill="#ffffff" font-size="11" font-weight="700">${escapeHtml(z.name)}</text>
        </g>`;
    })
    .join('');

  const linksSvg = state.links
    .map((l) => {
      const s = nodeMap[l.source];
      const t = nodeMap[l.target];
      if (!s || !t) return '';
      const mx = (s.x + t.x) / 2;
      const my = (s.y + t.y) / 2;
      const cx = mx - (t.y - s.y) * 0.08;
      const cy = my + (t.x - s.x) * 0.08;
      const d = `M ${s.x} ${s.y} Q ${cx} ${cy} ${t.x} ${t.y}`;
      let labelSvg = '';
      if (l.label) {
        const lx = 0.25 * s.x + 0.5 * cx + 0.25 * t.x;
        const ly = 0.25 * s.y + 0.5 * cy + 0.25 * t.y;
        const tw = Math.max(42, l.label.length * 6.5 + 16);
        labelSvg = `
          <rect x="${lx - tw / 2}" y="${ly - 10}" width="${tw}" height="20" rx="10" fill="${surface}" stroke="${border}"/>
          <text x="${lx}" y="${ly + 4}" text-anchor="middle" fill="${textMuted}" font-size="11" font-weight="500">${escapeHtml(l.label)}</text>`;
      }
      return `<path d="${d}" fill="none" stroke="${l.color || '#94a3b8'}" stroke-width="2" opacity="0.85"/>${labelSvg}`;
    })
    .join('');

  const nodesSvg = state.nodes
    .map((n) => {
      if (n.isJunction) {
        const jColor = n.color || '#64748b';
        if (n.name && n.name.trim()) {
          const pw = Math.max(28, n.name.length * 6.5 + 18);
          return `
            <g>
              <rect x="${n.x - pw / 2}" y="${n.y - 12}" width="${pw}" height="24" rx="12" fill="${surface}" stroke="${jColor}" stroke-width="2.5"/>
              <text x="${n.x}" y="${n.y + 4}" text-anchor="middle" fill="${text}" font-size="11" font-weight="600">${escapeHtml(n.name)}</text>
            </g>`;
        }
        return `<circle cx="${n.x}" cy="${n.y}" r="9" fill="${surface}" stroke="${jColor}" stroke-width="2.5"/>`;
      }
      const tags = n.groups.map((gid) => groupMap[gid]).filter(Boolean);
      const nameW = Math.max(60, n.name.length * 7.5);
      const subW = n.subtitle ? n.subtitle.length * 6 + 24 : 0;
      const cardW = Math.min(220, Math.max(132, nameW + 58, subW));
      const cardH = 44 + (n.subtitle ? 15 : 0) + (tags.length ? 22 : 0);
      const x = n.x - cardW / 2;
      const y = n.y - cardH / 2;
      const fill = n.isMe ? primary : surface;
      const stroke = n.isMe ? primary : border;
      const txtColor = n.isMe ? primaryFg : text;
      const subColor = n.isMe ? (document.documentElement.dataset.theme === 'dark' ? 'rgba(15,23,42,0.72)' : 'rgba(255,255,255,0.72)') : textMuted;
      const avatarColor = n.isMe ? meAvatar : tags[0]?.color || '#64748b';
      const avatarTextColor = n.isMe && document.documentElement.dataset.theme === 'dark' ? '#0f172a' : '#ffffff';

      let tx = x + 12;
      const tagsY = y + 40 + (n.subtitle ? 15 : 0);
      const tagsSvg = tags
        .slice(0, 3)
        .map((g) => {
          const pw = Math.max(32, g.name.length * 6 + 14);
          const item = `
            <rect x="${tx}" y="${tagsY}" width="${pw}" height="16" rx="8" fill="${g.color}"/>
            <text x="${tx + pw / 2}" y="${tagsY + 11.5}" text-anchor="middle" fill="#ffffff" font-size="10" font-weight="600">${escapeHtml(g.name)}</text>`;
          tx += pw + 4;
          return item;
        })
        .join('');

      const subSvg = n.subtitle
        ? `<text x="${x + 12}" y="${y + 49}" fill="${subColor}" font-size="11">${escapeHtml(n.subtitle)}</text>`
        : '';

      return `
        <g>
          <rect x="${x}" y="${y}" width="${cardW}" height="${cardH}" rx="12" fill="${fill}" stroke="${stroke}" stroke-width="1.5"/>
          <circle cx="${x + 25}" cy="${y + 22}" r="13" fill="${avatarColor}"/>
          <text x="${x + 25}" y="${y + 26}" text-anchor="middle" fill="${avatarTextColor}" font-size="11" font-weight="700">${escapeHtml(initials(n.name))}</text>
          <text x="${x + 46}" y="${y + 26}" fill="${txtColor}" font-size="13" font-weight="600">${escapeHtml(n.name)}</text>
          ${subSvg}
          ${tagsSvg}
        </g>`;
    })
    .join('');

  return {
    width,
    height,
    svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${minX} ${minY} ${width} ${height}" width="${Math.round(width)}" height="${Math.round(height)}" font-family="system-ui, -apple-system, Segoe UI, Roboto, sans-serif">
  <defs>
    <pattern id="dotgrid" width="24" height="24" patternUnits="userSpaceOnUse">
      <circle cx="2" cy="2" r="1.2" fill="${dot}"/>
    </pattern>
  </defs>
  <rect x="${minX}" y="${minY}" width="${width}" height="${height}" fill="${bg}"/>
  <rect x="${minX}" y="${minY}" width="${width}" height="${height}" fill="url(#dotgrid)"/>
  ${zonesSvg}
  ${linksSvg}
  ${nodesSvg}
</svg>`,
  };
}

function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function exportSvg() {
  const { svg } = buildExportSvgString();
  downloadBlob(new Blob([svg], { type: 'image/svg+xml;charset=utf-8' }), 'pivot-graphe.svg');
  showToast('Image SVG exportée');
}

function exportPng() {
  const { svg, width, height } = buildExportSvgString();
  const scale = 2;
  const img = new Image();
  const svgBlob = new Blob([svg], { type: 'image/svg+xml;charset=utf-8' });
  const url = URL.createObjectURL(svgBlob);

  img.onload = () => {
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(width * scale);
    canvas.height = Math.round(height * scale);
    const ctx = canvas.getContext('2d');
    ctx.scale(scale, scale);
    ctx.drawImage(img, 0, 0);
    URL.revokeObjectURL(url);
    canvas.toBlob((blob) => {
      if (blob) {
        downloadBlob(blob, 'pivot-graphe.png');
        showToast('Image PNG exportée');
      }
    }, 'image/png');
  };
  img.src = url;
}

// Dropdowns & Popovers
function closeDropdowns() {
  dataMenu.classList.add('hidden');
  btnDataMenu.setAttribute('aria-expanded', 'false');
}

btnDataMenu.onclick = (e) => {
  e.stopPropagation();
  const open = dataMenu.classList.toggle('hidden') === false;
  btnDataMenu.setAttribute('aria-expanded', String(open));
};

document.addEventListener('click', (e) => {
  if (!e.target.closest('#data-dropdown')) closeDropdowns();
  if (!e.target.closest('#help-popover') && !e.target.closest('#btn-help')) {
    helpPopover.classList.add('hidden');
  }
});

// Toolbar & Controls Wiring
document.getElementById('btn-add-person').onclick = () => {
  const rect = viewport.getBoundingClientRect();
  const center = screenToWorld(rect.left + rect.width / 2, rect.top + rect.height / 2);
  let x = center.x + (Math.random() * 80 - 40);
  let y = center.y + (Math.random() * 80 - 40);
  if (snapEnabled) {
    x = snapCoord(x);
    y = snapCoord(y);
  }
  addPersonAt(x, y);
};

document.getElementById('btn-add-junction').onclick = () => {
  const rect = viewport.getBoundingClientRect();
  const center = screenToWorld(rect.left + rect.width / 2, rect.top + rect.height / 2);
  const x = snapCoord(center.x);
  const y = snapCoord(center.y);
  addJunctionAt(x, y);
};

document.getElementById('btn-link-mode').onclick = () => setLinkMode(!linkMode);

document.getElementById('btn-add-zone').onclick = () => {
  pushUndo();
  const rect = viewport.getBoundingClientRect();
  const center = screenToWorld(rect.left + rect.width / 2, rect.top + rect.height / 2);
  const z = {
    id: uid('z'),
    name: 'Nouvelle zone',
    x: snapCoord(center.x - 120),
    y: snapCoord(center.y - 80),
    w: 240,
    h: 168,
    color: PALETTE[state.zones.length % PALETTE.length],
  };
  state.zones.push(z);
  saveState();
  selectItem('zone', z.id);
};

document.getElementById('btn-manage-groups').onclick = () => {
  if (selection?.type === 'groups') {
    closePanel();
  } else {
    selectItem('groups');
  }
};

btnUndo.onclick = undo;
btnRedo.onclick = redo;

document.getElementById('btn-export-json').onclick = () => {
  closeDropdowns();
  downloadBlob(new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' }), 'pivot-relations.json');
  showToast('Fichier JSON exporté');
};

document.getElementById('btn-export-svg').onclick = () => {
  closeDropdowns();
  exportSvg();
};

document.getElementById('btn-export-png').onclick = () => {
  closeDropdowns();
  exportPng();
};

document.getElementById('btn-reset-graph').onclick = () => {
  closeDropdowns();
  if (!confirm('Réinitialiser le graphe ? Toutes les cartes actuelles seront remplacées par un graphe vierge (annulable avec Ctrl+Z).')) {
    return;
  }
  pushUndo();
  state = structuredClone(EMPTY_STATE);
  activeGroupFilter = null;
  searchQuery = '';
  searchInput.value = '';
  btnClearSearch.classList.add('hidden');
  saveState();
  closePanel();
  recenterOnMe();
  showToast('Graphe réinitialisé', 'Annuler', undo);
};

document.getElementById('input-import').onchange = (e) => {
  closeDropdowns();
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    try {
      const parsed = JSON.parse(reader.result);
      const validated = validateGraphData(parsed);
      if (!validated) {
        alert('Ce fichier ne semble pas être un export Pivot valide.');
        return;
      }
      const ok = confirm(
        `Importer ${validated.nodes.length} personne(s) et ${validated.links.length} lien(s) ?\nCela remplacera le graphe actuel (annulable avec Ctrl+Z).`
      );
      if (!ok) return;
      pushUndo();
      state = validated;
      activeGroupFilter = null;
      saveState();
      closePanel();
      fitToView();
      showToast('Graphe importé avec succès', 'Annuler', undo);
    } catch {
      alert('Impossible de lire ce fichier JSON.');
    }
  };
  reader.readAsText(file);
};

btnTheme.onclick = () => {
  const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
  applyTheme(next);
};

document.getElementById('btn-zoom-in').onclick = () => zoomBy(1.15);
document.getElementById('btn-zoom-out').onclick = () => zoomBy(0.85);
document.getElementById('btn-recenter').onclick = recenterOnMe;
document.getElementById('btn-fit-view').onclick = fitToView;

btnSnapGrid.onclick = () => {
  snapEnabled = !snapEnabled;
  btnSnapGrid.classList.toggle('active', snapEnabled);
  showToast(snapEnabled ? 'Alignement sur la grille activé' : 'Alignement libre');
};

document.getElementById('btn-help').onclick = (e) => {
  e.stopPropagation();
  helpPopover.classList.toggle('hidden');
};
document.getElementById('btn-close-help').onclick = () => helpPopover.classList.add('hidden');
document.getElementById('btn-close-panel').onclick = closePanel;

searchInput.oninput = (e) => {
  searchQuery = e.target.value.trim();
  btnClearSearch.classList.toggle('hidden', !searchQuery);
  renderLinks();
  renderNodes();
  renderStats();
};

btnClearSearch.onclick = () => {
  searchQuery = '';
  searchInput.value = '';
  btnClearSearch.classList.add('hidden');
  renderLinks();
  renderNodes();
  renderStats();
  searchInput.focus();
};

// Keyboard Shortcuts
window.addEventListener('keydown', (e) => {
  const tag = document.activeElement?.tagName;
  const isTyping = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';

  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') {
    e.preventDefault();
    searchInput.focus();
    searchInput.select();
    return;
  }

  if (e.key === 'Escape') {
    if (linkMode) {
      setLinkMode(false);
    } else if (!helpPopover.classList.contains('hidden')) {
      helpPopover.classList.add('hidden');
    } else if (!dataMenu.classList.contains('hidden')) {
      closeDropdowns();
    } else if (hasMultiSelection()) {
      clearMultiSelection();
      renderAll();
    } else if (selection) {
      closePanel();
    } else if (isTyping) {
      document.activeElement.blur();
    }
    return;
  }

  if (isTyping) return;

  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
    e.preventDefault();
    if (e.shiftKey) redo();
    else undo();
    return;
  }

  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
    e.preventDefault();
    redo();
    return;
  }

  if (e.key === '/') {
    e.preventDefault();
    searchInput.focus();
    searchInput.select();
    return;
  }

  if (e.key === '0') {
    e.preventDefault();
    recenterOnMe();
    return;
  }

  if (!e.ctrlKey && !e.metaKey && !e.altKey && e.key.toLowerCase() === 'l') {
    e.preventDefault();
    if (linkMode) {
      setLinkMode(false);
    } else {
      setLinkMode(true);
      if (selection?.type === 'node') {
        linkSourceId = selection.id;
        updateBanner();
        renderLinks();
        renderNodes();
      }
    }
    return;
  }

  if (e.key === 'Delete' || e.key === 'Backspace') {
    if (hasMultiSelection() || (selection && selection.type !== 'groups')) {
      e.preventDefault();
      deleteSelectedItem();
    }
  }
});

// Init
initTheme();
recenterOnMe();
updateHistoryButtons();
renderAll();
