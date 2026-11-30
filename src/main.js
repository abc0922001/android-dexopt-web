import { AdbController } from './adb-controller.js';
import { getAppIcon, ICONS, createGoogleSearchLink, escapeHtml } from './icons.js';
import { sortApps, formatCpuConfigSummary, parseSystemDexoptProps, formatUsageDuration } from './parser.js';
import { classifySmartAotApps, formatApkSize } from './smart-aot.js';
import { AotQueueManager } from './queue-manager.js';
import { APP_VERSION, getFormattedVersion } from './version.js';

// Application State
const state = {
  dexoptMode: 'speed', // 'speed' | 'speed-profile' | 'everything'
  currentFilter: 'smart_aot',  // 'smart_aot' | 'all' | 'frequently_used' | 'user' | 'system' | 'general' | 'cannot_aot'
  searchQuery: '',
  sortOrder: 'default',        // 'default' | 'status_unknown_first' | 'status_speed_first' | 'name_asc' | 'usage_desc'
  compilerReason: 'default',   // 'default' | 'cmdline' | 'bg-dexopt'
  checkProfFalse: false,       // boolean (--check-prof false)
  clearProfile: false,         // boolean (-c)
  systemProps: null,           // parsed dexopt properties from getprop
  rootExpert: {
    enabled: false,
    inlining: false,
    stripDebug: false,
    armFeatures: false,
    threads: 8,
    cpuSet: '',
    extraFlags: '',
  },
  pendingSplitApp: null,
  theme: localStorage.getItem('theme') || (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'),
  connectedDevice: null,
  apps: {
    frequentlyUsed: [],
    general: [],
    cannotAot: [],
  },
  isScanning: false,
  isBgDexoptRunning: false,
  isBatchRunning: false,
  batchTargetMode: 'speed',
  batchMethod: 'all_direct', // 'all_direct' (-f -a) | 'sequential'
  fastAotMode: 'speed',
  pendingForceStop: null, // null | { mode: 'single', packageName, displayName } | { mode: 'batch' }
  logDrawerOpen: false,
  logs: [],
  smartAot: {
    result: null,
    deviceContext: null,
    subFilter: 'all',
    selectedPkgs: new Set(),
    overrides: new Map(),
    runtimeOutcomes: new Map(),
  },
};

// UI Elements
const el = {
  html: document.documentElement,
  themeToggle: document.getElementById('btnThemeToggle'),
  themeIcon: document.getElementById('themeIcon'),
  btnOpenQueueModal: document.getElementById('btnOpenQueueModal'),
  queueBadge: document.getElementById('queueBadge'),
  toggleLog: document.getElementById('btnToggleLog'),
  logActiveDot: document.getElementById('logActiveDot'),
  logDrawer: document.getElementById('logDrawer'),
  btnCloseLog: document.getElementById('btnCloseLog'),
  btnClearLog: document.getElementById('btnClearLog'),
  btnCopyLog: document.getElementById('btnCopyLog'),
  terminalContent: document.getElementById('terminalContent'),

  connectionContainer: document.getElementById('connectionContainer'),
  btnConnect: document.getElementById('btnConnect'),
  btnDemoMode: document.getElementById('btnDemoMode'),
  btnConnectHero: document.getElementById('btnConnectHero'),
  btnDemoHero: document.getElementById('btnDemoHero'),

  btnTriggerBgDexopt: document.getElementById('btnTriggerBgDexopt'),
  btnCancelBgDexopt: document.getElementById('btnCancelBgDexopt'),
  bgDexoptBtnText: document.getElementById('bgDexoptBtnText'),
  btnFastAot: document.getElementById('btnFastAot'),
  fastAotVerifyBadge: document.getElementById('fastAotVerifyBadge'),
  btnBatchSpeedProfile: document.getElementById('btnBatchSpeedProfile'),
  btnBatchSpeed: document.getElementById('btnBatchSpeed'),
  btnBatchForceStop: document.getElementById('btnBatchForceStop'),
  btnBatchCheckProfile: document.getElementById('btnBatchCheckProfile'),
  btnCancelBatch: document.getElementById('btnCancelBatch'),

  batchProgressBarContainer: document.getElementById('batchProgressBarContainer'),
  batchProgressTitle: document.getElementById('batchProgressTitle'),
  batchProgressCount: document.getElementById('batchProgressCount'),
  batchProgressBar: document.getElementById('batchProgressBar'),
  batchProgressCurrentApp: document.getElementById('batchProgressCurrentApp'),
  btnStopBatchProgress: document.getElementById('btnStopBatchProgress'),

  checkProfileConfirmModal: document.getElementById('checkProfileConfirmModal'),
  checkProfileScopeFrequentlyUsedCount: document.getElementById('checkProfileScopeFrequentlyUsedCount'),
  checkProfileScopeUserCount: document.getElementById('checkProfileScopeUserCount'),
  checkProfileScopeAllCount: document.getElementById('checkProfileScopeAllCount'),
  btnCancelCheckProfileModal: document.getElementById('btnCancelCheckProfileModal'),
  btnConfirmCheckProfileModal: document.getElementById('btnConfirmCheckProfileModal'),

  batchConfirmModal: document.getElementById('batchConfirmModal'),
  batchModalTargetMode: document.getElementById('batchModalTargetMode'),
  batchCommandPreview: document.getElementById('batchCommandPreview'),
  batchDirectNotice: document.getElementById('batchDirectNotice'),
  batchScopeContainer: document.getElementById('batchScopeContainer'),
  batchScopeUserCount: document.getElementById('batchScopeUserCount'),
  batchScopeAllCount: document.getElementById('batchScopeAllCount'),
  batchScopeSystemCount: document.getElementById('batchScopeSystemCount'),
  btnCancelBatchModal: document.getElementById('btnCancelBatchModal'),
  btnConfirmBatchModal: document.getElementById('btnConfirmBatchModal'),
  btnConfirmBatchText: document.getElementById('btnConfirmBatchText'),

  forceStopConfirmModal: document.getElementById('forceStopConfirmModal'),
  forceStopModalTitle: document.getElementById('forceStopModalTitle'),
  forceStopTargetPkg: document.getElementById('forceStopTargetPkg'),
  forceStopModalDesc: document.getElementById('forceStopModalDesc'),
  forceStopGoogleSearchLink: document.getElementById('forceStopGoogleSearchLink'),
  forceStopScopeContainer: document.getElementById('forceStopScopeContainer'),
  btnCancelForceStopModal: document.getElementById('btnCancelForceStopModal'),
  btnConfirmForceStopModal: document.getElementById('btnConfirmForceStopModal'),

  fastAotConfirmModal: document.getElementById('fastAotConfirmModal'),
  fastAotModalSubtitle: document.getElementById('fastAotModalSubtitle'),
  fastAotCommandPreview: document.getElementById('fastAotCommandPreview'),
  fastAotCandidateCount: document.getElementById('fastAotCandidateCount'),
  fastAotPreviewList: document.getElementById('fastAotPreviewList'),
  btnCancelFastAotModal: document.getElementById('btnCancelFastAotModal'),
  btnConfirmFastAotModal: document.getElementById('btnConfirmFastAotModal'),

  fastAotResultModal: document.getElementById('fastAotResultModal'),
  fastAotResultSubtitle: document.getElementById('fastAotResultSubtitle'),
  fastAotMetricTotal: document.getElementById('fastAotMetricTotal'),
  fastAotMetricSuccess: document.getElementById('fastAotMetricSuccess'),
  fastAotMetricFailed: document.getElementById('fastAotMetricFailed'),
  fastAotMetricDuration: document.getElementById('fastAotMetricDuration'),
  fastAotResultList: document.getElementById('fastAotResultList'),
  btnCloseFastAotResultModal: document.getElementById('btnCloseFastAotResultModal'),

  queueFloatingBanner: document.getElementById('queueFloatingBanner'),
  queueFloatingText: document.getElementById('queueFloatingText'),
  btnViewQueueFromBanner: document.getElementById('btnViewQueueFromBanner'),
  queueStatusModal: document.getElementById('queueStatusModal'),
  btnCloseQueueModal: document.getElementById('btnCloseQueueModal'),
  btnCloseQueueModalHeader: document.getElementById('btnCloseQueueModalHeader'),
  queueStatRunning: document.getElementById('queueStatRunning'),
  queueStatWaiting: document.getElementById('queueStatWaiting'),
  queueStatCompleted: document.getElementById('queueStatCompleted'),
  queueStatFailed: document.getElementById('queueStatFailed'),
  btnCancelAllPendingQueue: document.getElementById('btnCancelAllPendingQueue'),
  btnClearFinishedQueue: document.getElementById('btnClearFinishedQueue'),
  btnClearAllQueue: document.getElementById('btnClearAllQueue'),
  queueTableBody: document.getElementById('queueTableBody'),
  queueEmptyState: document.getElementById('queueEmptyState'),

  modeSpeed: document.getElementById('modeSpeed'),
  modeSpeedProfile: document.getElementById('modeSpeedProfile'),
  modeEverything: document.getElementById('modeEverything'),
  modeHintText: document.getElementById('modeHintText'),

  btnToggleAdvancedOptions: document.getElementById('btnToggleAdvancedOptions'),
  advancedOptionsChevron: document.getElementById('advancedOptionsChevron'),
  advancedOptionsBadge: document.getElementById('advancedOptionsBadge'),
  advancedOptionsPanel: document.getElementById('advancedOptionsPanel'),
  btnOpenDevicePropsQuick: document.getElementById('btnOpenDevicePropsQuick'),
  btnOpenRootQuick: document.getElementById('btnOpenRootQuick'),
  chkCheckProfFalse: document.getElementById('chkCheckProfFalse'),
  chkClearProfile: document.getElementById('chkClearProfile'),
  advancedCpuHintText: document.getElementById('advancedCpuHintText'),

  btnOpenDevicePropsModal: document.getElementById('btnOpenDevicePropsModal'),
  devicePropsModal: document.getElementById('devicePropsModal'),
  btnCloseDevicePropsModal: document.getElementById('btnCloseDevicePropsModal'),
  btnCloseDevicePropsModalHeader: document.getElementById('btnCloseDevicePropsModalHeader'),
  btnRefreshDeviceProps: document.getElementById('btnRefreshDeviceProps'),
  dpDefaultThreads: document.getElementById('dpDefaultThreads'),
  dpDefaultCpuSet: document.getElementById('dpDefaultCpuSet'),
  dpBgThreads: document.getElementById('dpBgThreads'),
  dpBgCpuSet: document.getElementById('dpBgCpuSet'),
  dpBootThreads: document.getElementById('dpBootThreads'),
  dpImageThreads: document.getElementById('dpImageThreads'),
  dpDex2oatFilter: document.getElementById('dpDex2oatFilter'),
  dpExtraFlags: document.getElementById('dpExtraFlags'),
  dpPmFiltersList: document.getElementById('dpPmFiltersList'),

  splitModal: document.getElementById('splitModal'),
  splitModalPkg: document.getElementById('splitModalPkg'),
  splitCountBadge: document.getElementById('splitCountBadge'),
  splitListContainer: document.getElementById('splitListContainer'),
  btnCloseSplitModal: document.getElementById('btnCloseSplitModal'),
  btnCloseSplitModalHeader: document.getElementById('btnCloseSplitModalHeader'),
  btnClearAndReprofile: document.getElementById('btnClearAndReprofile'),
  btnCompileSelectedSplit: document.getElementById('btnCompileSelectedSplit'),

  btnOpenRootModal: document.getElementById('btnOpenRootModal'),
  rootExpertModal: document.getElementById('rootExpertModal'),
  btnCloseRootModal: document.getElementById('btnCloseRootModal'),
  btnCloseRootModalHeader: document.getElementById('btnCloseRootModalHeader'),
  btnProbeRoot: document.getElementById('btnProbeRoot'),
  rootStatusIndicator: document.getElementById('rootStatusIndicator'),
  rootStatusText: document.getElementById('rootStatusText'),
  chkRootInlining: document.getElementById('chkRootInlining'),
  chkRootStripDebug: document.getElementById('chkRootStripDebug'),
  chkRootArmFeatures: document.getElementById('chkRootArmFeatures'),
  sliderRootThreads: document.getElementById('sliderRootThreads'),
  labelRootThreadsVal: document.getElementById('labelRootThreadsVal'),
  inputRootCpuSet: document.getElementById('inputRootCpuSet'),
  btnRestoreRootNow: document.getElementById('btnRestoreRootNow'),
  btnSaveRootConfig: document.getElementById('btnSaveRootConfig'),

  searchInput: document.getElementById('searchInput'),
  btnClearSearch: document.getElementById('btnClearSearch'),
  sortSelect: document.getElementById('sortSelect'),
  btnReapplySort: document.getElementById('btnReapplySort'),
  filterPills: document.querySelectorAll('.filter-pill'),

  countAll: document.getElementById('countAll'),
  countSmartAot: document.getElementById('countSmartAot'),
  countFrequentlyUsed: document.getElementById('countFrequentlyUsed'),
  countUser: document.getElementById('countUser'),
  countSystem: document.getElementById('countSystem'),
  countGeneral: document.getElementById('countGeneral'),
  countCannotAot: document.getElementById('countCannotAot'),

  sectionSmartAot: document.getElementById('sectionSmartAot'),
  smartHardwareTierBadge: document.getElementById('smartHardwareTierBadge'),
  smartMemTotalLabel: document.getElementById('smartMemTotalLabel'),
  smartVmConfigLabel: document.getElementById('smartVmConfigLabel'),
  smartCountEverything: document.getElementById('smartCountEverything'),
  smartQuotaEverything: document.getElementById('smartQuotaEverything'),
  smartCountSpeed: document.getElementById('smartCountSpeed'),
  smartCountSpeedProfile: document.getElementById('smartCountSpeedProfile'),
  smartCountOverCompiled: document.getElementById('smartCountOverCompiled'),
  smartCountSkip: document.getElementById('smartCountSkip'),
  smartSafetyValveBanner: document.getElementById('smartSafetyValveBanner'),
  smartSafetyValveText: document.getElementById('smartSafetyValveText'),
  smartSubfilterPills: document.querySelectorAll('.smart-subfilter-pill'),
  btnSmartSelectRecommended: document.getElementById('btnSmartSelectRecommended'),
  btnSmartSelectVisible: document.getElementById('btnSmartSelectVisible'),
  btnSmartClearSelection: document.getElementById('btnSmartClearSelection'),
  btnSmartRefresh: document.getElementById('btnSmartRefresh'),
  btnExecuteSmartAot: document.getElementById('btnExecuteSmartAot'),
  smartSelectedExecCount: document.getElementById('smartSelectedExecCount'),
  smartAotList: document.getElementById('smartAotList'),

  mainAppArea: document.getElementById('mainAppArea'),
  scanningState: document.getElementById('scanningState'),
  scanningTitle: document.getElementById('scanningTitle'),
  scanningDesc: document.getElementById('scanningDesc'),
  disconnectedState: document.getElementById('disconnectedState'),
  appListContainer: document.getElementById('appListContainer'),

  sectionApps: document.getElementById('sectionApps'),
  gridApps: document.getElementById('gridApps'),
  labelAppsTitle: document.getElementById('labelAppsTitle'),
  labelAppsSubtitle: document.getElementById('labelAppsSubtitle'),
  labelAppsCount: document.getElementById('labelAppsCount'),
  sectionCannotAot: document.getElementById('sectionCannotAot'),
  gridCannotAot: document.getElementById('gridCannotAot'),
  labelCannotAotCount: document.getElementById('labelCannotAotCount'),
  emptySearchNotice: document.getElementById('emptySearchNotice'),
  emptySearchQuery: document.getElementById('emptySearchQuery'),
  offlineIndicatorBadge: document.getElementById('offlineIndicatorBadge'),

  toast: document.getElementById('toast'),
  toastIcon: document.getElementById('toastIcon'),
  toastTitle: document.getElementById('toastTitle'),
  toastMessage: document.getElementById('toastMessage'),
  toastClose: document.getElementById('toastClose'),
};

// Initialize Controller
const adbController = new AdbController({
  onLog: (msg) => appendTerminalLog(msg),
  onStatusChange: (status) => handleConnectionChange(status),
  onDeviceDisconnected: () => {
    showToast('裝置已中斷', 'USB 裝置連線已斷開。', 'warning');
    queueManager.clearAll({ cancelRunning: true });
    renderDisconnectedState();
  },
});

function findApp(packageName) {
  return (
    state.apps.frequentlyUsed.find((a) => a.packageName === packageName) ||
    state.apps.general.find((a) => a.packageName === packageName) ||
    state.apps.cannotAot.find((a) => a.packageName === packageName)
  );
}

// Initialize AOT Task Queue Manager
const queueManager = new AotQueueManager({
  onProcessItem: async (item) => {
    appendTerminalLog(`\n[AOT 佇列] 正在編譯 [${item.displayName}] (${item.packageName})，模式: ${item.mode}...\n`);
    try {
      const app = findApp(item.packageName);
      const compileOptions = {
        filter: item.mode,
        onOutput: (chunk) => appendTerminalLog(chunk),
        appInfo: app,
        ...(item.options || {}),
      };
      const updated = await adbController.compilePackage(item.packageName, compileOptions);

      if (app) {
        app.status = updated.status;
        app.reason = updated.reason;
        if (updated.splits) app.splits = updated.splits;
        if (updated.secondaryDex) app.secondaryDex = updated.secondaryDex;
        if (updated.hasSecondaryDex !== undefined) app.hasSecondaryDex = updated.hasSecondaryDex;
        if (updated.hasOptimizableSecondaryDex !== undefined) app.hasOptimizableSecondaryDex = updated.hasOptimizableSecondaryDex;
        if (updated.secondaryDexSummary !== undefined) app.secondaryDexSummary = updated.secondaryDexSummary;

        if (item.mode === 'speed-profile' && updated.status === 'verify') {
          app.overrideMode = 'speed';
          showToast(
            'Profile 未就緒，已切換按鈕',
            `[${app.displayName}] 暫退回 verify，已為此 App 切換為 Optimize (speed)。`,
            'warning'
          );
        } else if ((item.mode === 'speed' && updated.status === 'speed') || (item.mode === 'everything' && updated.status === 'everything')) {
          delete app.overrideMode;
          showToast('最佳化成功', `已將 [${app.displayName}] 編譯為 ${updated.status}。`, 'info');
        } else {
          showToast('最佳化完成', `[${app.displayName}] 編譯結果: ${updated.status}。`, 'info');
        }
      }

      return updated;
    } catch (err) {
      appendTerminalLog(`❌ [AOT 佇列] [${item.displayName}] 編譯失敗: ${err.message}\n`);
      showToast('編譯失敗', `[${item.displayName}] ${err.message}`, 'error');
      throw err;
    }
  },
  onQueueStart: async () => {
    if (state.rootExpert.enabled) {
      appendTerminalLog('\n[Root 專家] 佇列啟動，正在動態注入自訂 dex2oat 核心調校參數...\n');
      try {
        await adbController.applyCustomDex2oatProps({
          threads: state.rootExpert.threads,
          cpuSet: state.rootExpert.cpuSet,
          extraFlags: state.rootExpert.extraFlags,
        });
      } catch (err) {
        appendTerminalLog(`⚠️ [Root 專家] 參數注入失敗: ${err.message}\n`);
      }
    }
  },
  onQueueComplete: async () => {
    if (state.rootExpert.enabled) {
      appendTerminalLog('\n[Root 專家] 佇列全數完成，正在還原系統原始屬性...\n');
      try {
        await adbController.restoreDex2oatProps();
      } catch (err) {
        appendTerminalLog(`⚠️ [Root 專家] 還原失敗: ${err.message}\n`);
      }
    }
  },
  onQueueCancel: async () => {
    if (state.rootExpert.enabled) {
      appendTerminalLog('\n[Root 專家] 佇列中斷/取消，正在還原系統原始屬性...\n');
      try {
        await adbController.restoreDex2oatProps();
      } catch (err) {
        appendTerminalLog(`⚠️ [Root 專家] 還原失敗: ${err.message}\n`);
      }
    }
  },
  onItemStatusChange: (item) => {
    const app = findApp(item.packageName);
    if (app) {
      updateAppCardInDom(app);
      updatePillCounts();
    }
  },
  onQueueChange: (items) => {
    updateQueueUi(items);
  },
});

/* ---------------- Theme Setup ---------------- */

const themeMediaQuery = window.matchMedia?.('(prefers-color-scheme: dark)');

function applyTheme(theme, { persist = true } = {}) {
  state.theme = theme;
  if (persist) {
    localStorage.setItem('theme', theme);
  }
  const colorSchemeMeta = document.querySelector('meta[name="color-scheme"]');
  if (colorSchemeMeta) {
    const hasSaved = Boolean(localStorage.getItem('theme'));
    colorSchemeMeta.setAttribute('content', hasSaved ? (theme === 'dark' ? 'dark' : 'light') : 'light dark');
  }
  if (theme === 'dark') {
    el.html.classList.add('dark');
    el.themeIcon.innerHTML = ICONS.sun;
  } else {
    el.html.classList.remove('dark');
    el.themeIcon.innerHTML = ICONS.moon;
  }
}

el.themeToggle.addEventListener('click', () => {
  applyTheme(state.theme === 'dark' ? 'light' : 'dark');
});

themeMediaQuery?.addEventListener('change', (e) => {
  if (!localStorage.getItem('theme')) {
    applyTheme(e.matches ? 'dark' : 'light', { persist: false });
  }
});

window.addEventListener('storage', (e) => {
  if (e.key === 'theme') {
    const nextTheme = e.newValue || (themeMediaQuery?.matches ? 'dark' : 'light');
    applyTheme(nextTheme, { persist: false });
  }
});

/* ---------------- Native Modal Dialog & Progress Helpers ---------------- */

const modalCloseCallbacks = new WeakMap();

function registerModalDialog(dialogEl, onClose) {
  if (!dialogEl) return;
  if (onClose) {
    modalCloseCallbacks.set(dialogEl, onClose);
  }
  if (dialogEl.dataset.dialogInit === 'true') return;
  dialogEl.dataset.dialogInit = 'true';

  dialogEl.addEventListener('close', () => {
    dialogEl.classList.add('hidden');
    const cb = modalCloseCallbacks.get(dialogEl);
    if (cb) cb();
  });

  // Fallback light-dismiss for browsers without native closedby="any" support
  if (!('closedBy' in HTMLDialogElement.prototype)) {
    let pointerStartedOutside = false;
    const isOutsideDialogBox = (e) => {
      const rect = dialogEl.getBoundingClientRect();
      return (
        e.clientX < rect.left ||
        e.clientX > rect.right ||
        e.clientY < rect.top ||
        e.clientY > rect.bottom
      );
    };
    dialogEl.addEventListener('pointerdown', (e) => {
      pointerStartedOutside = e.target === dialogEl && isOutsideDialogBox(e);
    });
    dialogEl.addEventListener('click', (e) => {
      if (pointerStartedOutside && e.target === dialogEl && isOutsideDialogBox(e)) {
        closeModalDialog(dialogEl);
      }
      pointerStartedOutside = false;
    });
  }
}

function openModalDialog(dialogEl, onClose) {
  if (!dialogEl) return;
  registerModalDialog(dialogEl, onClose);
  dialogEl.classList.remove('hidden');
  if (typeof dialogEl.showModal === 'function' && !dialogEl.open) {
    dialogEl.showModal();
  }
}

function closeModalDialog(dialogEl) {
  if (!dialogEl) return;
  dialogEl.classList.add('hidden');
  if (typeof dialogEl.close === 'function' && dialogEl.open) {
    dialogEl.close();
  } else {
    const cb = modalCloseCallbacks.get(dialogEl);
    if (cb) cb();
  }
}

function setBatchProgressValue(value, indeterminate = false) {
  if (!el.batchProgressBar) return;
  if (indeterminate) {
    el.batchProgressBar.removeAttribute('value');
  } else {
    el.batchProgressBar.value = value;
  }
}

/* ---------------- Terminal Drawer ---------------- */

function appendTerminalLog(message) {
  state.logs.push(message);
  if (state.logs.length > 500) state.logs.shift();

  const line = document.createElement('div');
  line.textContent = message;
  el.terminalContent.appendChild(line);
  el.terminalContent.scrollTop = el.terminalContent.scrollHeight;

  // Pulse dot if drawer is closed
  if (!state.logDrawerOpen) {
    el.logActiveDot.classList.remove('hidden');
  }
}

function setLogDrawer(open) {
  state.logDrawerOpen = open;
  if (open) {
    el.logDrawer.classList.remove('translate-y-full');
    el.logActiveDot.classList.add('hidden');
    el.terminalContent.scrollTop = el.terminalContent.scrollHeight;
  } else {
    el.logDrawer.classList.add('translate-y-full');
  }
}

el.toggleLog.addEventListener('click', () => setLogDrawer(!state.logDrawerOpen));
el.btnCloseLog.addEventListener('click', () => setLogDrawer(false));
el.btnClearLog.addEventListener('click', () => {
  state.logs = [];
  el.terminalContent.innerHTML = '';
});
el.btnCopyLog.addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText(state.logs.join('\n'));
    showToast('已複製', '終端日誌已複製至剪貼簿。', 'info');
  } catch (e) {
    showToast('複製失敗', e.message, 'error');
  }
});

/* ---------------- Toast Notification ---------------- */

let toastTimer = null;
let toastVisible = false;

function hideToast() {
  clearTimeout(toastTimer);
  toastTimer = null;
  toastVisible = false;
  el.toast?.classList.add('translate-y-[-120%]', 'opacity-0', 'pointer-events-none');
}

function scheduleToastDismiss(delay = 4000) {
  clearTimeout(toastTimer);
  toastTimer = null;
  if (!toastVisible || el.toast?.contains(document.activeElement)) return;
  toastTimer = setTimeout(hideToast, delay);
}

function showToast(title, message, type = 'info') {
  clearTimeout(toastTimer);
  el.toastTitle.textContent = title;
  el.toastMessage.textContent = message;

  const isError = type === 'error';
  el.toast.setAttribute('role', isError ? 'alert' : 'status');
  el.toast.setAttribute('aria-live', isError ? 'assertive' : 'polite');

  let iconSvg = ICONS.zap;
  if (type === 'error') {
    iconSvg = `<svg class="w-5 h-5 text-rose-400" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="10" stroke-width="2"/><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 8v4m0 4h.01"/></svg>`;
  } else if (type === 'warning') {
    iconSvg = `<svg class="w-5 h-5 text-amber-400" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z"/></svg>`;
  }
  el.toastIcon.innerHTML = iconSvg;

  toastVisible = true;
  el.toast.classList.remove('translate-y-[-120%]', 'opacity-0', 'pointer-events-none');
  scheduleToastDismiss(4000);
}

el.toast?.addEventListener('focusin', () => {
  clearTimeout(toastTimer);
  toastTimer = null;
});

el.toast?.addEventListener('focusout', (e) => {
  if (!el.toast.contains(e.relatedTarget)) {
    scheduleToastDismiss(4000);
  }
});

el.toastClose.addEventListener('click', hideToast);

/* ---------------- Dexopt Mode Selector ---------------- */

function setDexoptMode(mode) {
  state.dexoptMode = mode;
  
  const activeClass = 'px-3.5 py-1 text-xs font-semibold rounded-lg bg-cyan-400 text-slate-950 shadow-sm transition-all cursor-pointer';
  const activeAmberClass = 'px-3.5 py-1 text-xs font-semibold rounded-lg bg-amber-400 text-slate-950 shadow-sm transition-all cursor-pointer';
  const inactiveClass = 'px-3.5 py-1 text-xs font-medium rounded-lg text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white transition-all cursor-pointer';

  if (mode === 'speed') {
    if (el.modeSpeed) {
      el.modeSpeed.className = activeClass;
      el.modeSpeed.setAttribute('aria-selected', 'true');
    }
    if (el.modeSpeedProfile) {
      el.modeSpeedProfile.className = inactiveClass;
      el.modeSpeedProfile.setAttribute('aria-selected', 'false');
    }
    if (el.modeEverything) {
      el.modeEverything.className = inactiveClass;
      el.modeEverything.setAttribute('aria-selected', 'false');
    }
    if (el.modeHintText) el.modeHintText.textContent = 'Hint: speed 強制完整 AOT 編譯所有位元碼，不依賴使用紀錄，啟動最快。';
  } else if (mode === 'speed-profile') {
    if (el.modeSpeedProfile) {
      el.modeSpeedProfile.className = activeClass;
      el.modeSpeedProfile.setAttribute('aria-selected', 'true');
    }
    if (el.modeSpeed) {
      el.modeSpeed.className = inactiveClass;
      el.modeSpeed.setAttribute('aria-selected', 'false');
    }
    if (el.modeEverything) {
      el.modeEverything.className = inactiveClass;
      el.modeEverything.setAttribute('aria-selected', 'false');
    }
    if (el.modeHintText) el.modeHintText.textContent = 'Hint: speed-profile 僅針對熱點設定檔編譯；若 App 尚無 Profile 將退回 verify。';
  } else if (mode === 'everything') {
    if (el.modeEverything) {
      el.modeEverything.className = activeAmberClass;
      el.modeEverything.setAttribute('aria-selected', 'true');
    }
    if (el.modeSpeed) {
      el.modeSpeed.className = inactiveClass;
      el.modeSpeed.setAttribute('aria-selected', 'false');
    }
    if (el.modeSpeedProfile) {
      el.modeSpeedProfile.className = inactiveClass;
      el.modeSpeedProfile.setAttribute('aria-selected', 'false');
    }
    if (el.modeHintText) el.modeHintText.textContent = 'Hint: everything 強制全量編譯所有類別與方法（含靜態初始化與超大方法），空間佔用最大、編譯時間最長，追求零 JIT。';
  }

  // Update existing app optimize button labels
  renderAppGrids();
}

el.modeSpeed?.addEventListener('click', () => setDexoptMode('speed'));
el.modeSpeedProfile?.addEventListener('click', () => setDexoptMode('speed-profile'));
el.modeEverything?.addEventListener('click', () => setDexoptMode('everything'));

/* ---------------- Connection Handling ---------------- */

function renderHeaderConnection() {
  if (state.connectedDevice) {
    const isDemo = adbController.isDemoMode;
    const badgeHtml = isDemo
      ? `<div class="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-xl border border-purple-500/40 bg-purple-500/10 text-purple-600 dark:text-purple-300 text-xs font-semibold shadow-sm">
        <span class="w-2 h-2 rounded-full bg-purple-500 animate-pulse"></span>
        <span class="font-bold tracking-wide">[示範模式] 虛擬 Pixel 8 (模擬環境)</span>
        <button id="btnDisconnect" aria-label="結束示範模式 (Exit demo mode)" title="結束示範模式" class="ml-1 w-6 h-6 min-w-[24px] min-h-[24px] rounded hover:bg-purple-500/20 text-slate-400 hover:text-rose-400 cursor-pointer flex items-center justify-center">
          ${ICONS.clear}
        </button>
      </div>`
      : `<div class="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-xl border border-emerald-500/40 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 text-xs font-semibold shadow-sm">
        <span class="w-2 h-2 rounded-full bg-emerald-500 animate-pulse"></span>
        <span>Connected: ${state.connectedDevice.title}</span>
        <button id="btnDisconnect" aria-label="中斷裝置連線 (Disconnect device)" title="中斷連線" class="ml-1 w-6 h-6 min-w-[24px] min-h-[24px] rounded hover:bg-emerald-500/20 text-slate-400 hover:text-rose-400 cursor-pointer flex items-center justify-center">
          ${ICONS.clear}
        </button>
      </div>`;

    el.connectionContainer.innerHTML = `
      ${badgeHtml}
      <button id="btnRescan" aria-label="重新掃描裝置應用 (Rescan apps)" title="重新掃描裝置" class="w-10 h-10 min-w-[40px] min-h-[40px] rounded-xl border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-all cursor-pointer flex items-center justify-center">
        ${ICONS.refresh}
      </button>
    `;

    document.getElementById('btnDisconnect')?.addEventListener('click', () => {
      adbController.disconnect();
      renderDisconnectedState();
    });

    document.getElementById('btnRescan')?.addEventListener('click', () => {
      startAppScan();
    });
  } else {
    el.connectionContainer.innerHTML = `
      <button id="btnConnect" aria-label="連接 USB 裝置 (Connect device)" class="min-h-[40px] px-4 py-2 rounded-xl text-sm font-semibold bg-cyan-500 hover:bg-cyan-400 text-slate-950 shadow-md shadow-cyan-500/20 transition-all flex items-center gap-2 cursor-pointer active:scale-95">
        ${ICONS.usb}
        連接裝置 (Connect)
      </button>
      <button id="btnDemoMode" aria-label="切換示範模式 (Switch to demo mode)" class="min-h-[40px] px-3.5 py-2 rounded-xl text-xs font-medium text-slate-700 dark:text-slate-200 bg-slate-200/90 dark:bg-slate-800 hover:bg-slate-300 dark:hover:bg-slate-700 transition-all cursor-pointer flex items-center justify-center">
        示範模式 (Demo)
      </button>
    `;

    document.getElementById('btnConnect')?.addEventListener('click', handleConnect);
    document.getElementById('btnDemoMode')?.addEventListener('click', handleDemoMode);
  }
}

function handleConnectionChange({ state: connState, device, message }) {
  if (connState === 'connected') {
    state.connectedDevice = device;
    renderHeaderConnection();
    startAppScan();
  } else if (connState === 'connecting') {
    el.scanningState.classList.remove('hidden');
    el.disconnectedState.classList.add('hidden');
    el.appListContainer.classList.add('hidden');
    el.scanningTitle.textContent = '正在連接裝置...';
    el.scanningDesc.textContent = message || '請留意手機螢幕是否跳出 USB 偵錯授權詢問。';
  } else if (connState === 'disconnected') {
    renderDisconnectedState();
  }
}

function renderDisconnectedState() {
  queueManager.clearAll({ cancelRunning: true });
  state.connectedDevice = null;
  state.apps = { frequentlyUsed: [], general: [], cannotAot: [] };
  state.smartAot.result = null;
  state.smartAot.deviceContext = null;
  state.smartAot.selectedPkgs.clear();
  state.smartAot.overrides.clear();
  state.smartAot.runtimeOutcomes.clear();
  renderHeaderConnection();
  updatePillCounts();

  el.scanningState.classList.add('hidden');
  el.appListContainer.classList.add('hidden');
  el.disconnectedState.classList.remove('hidden');
}

async function handleConnect() {
  try {
    queueManager.clearAll({ cancelRunning: true });
    await adbController.connect();
  } catch (err) {
    showToast('連線失敗', err.message, 'error');
    renderDisconnectedState();
  }
}

async function handleDemoMode() {
  try {
    queueManager.clearAll({ cancelRunning: true });
    await adbController.enableDemoMode();
    showToast('示範模式已啟動', '已載入 Pixel 8 模擬環境，可自由測試模式切換與編譯。', 'info');
  } catch (err) {
    showToast('啟動失敗', err.message, 'error');
  }
}

el.btnConnect?.addEventListener('click', handleConnect);
el.btnDemoMode?.addEventListener('click', handleDemoMode);
el.btnConnectHero?.addEventListener('click', handleConnect);
el.btnDemoHero?.addEventListener('click', handleDemoMode);

/* ---------------- App Scan & List Rendering ---------------- */

function applySortOrder(sortMode = state.sortOrder) {
  state.sortOrder = sortMode;
  if (!state.apps || !Array.isArray(state.apps.frequentlyUsed)) return;

  state.apps.frequentlyUsed = sortApps(state.apps.frequentlyUsed, sortMode);
  state.apps.general = sortApps(state.apps.general, sortMode);
  state.apps.cannotAot = sortApps(state.apps.cannotAot, sortMode === 'default' ? 'name_asc' : sortMode);
}

async function startAppScan() {
  if (state.isScanning) return;
  state.isScanning = true;

  el.scanningState.classList.remove('hidden');
  el.disconnectedState.classList.add('hidden');
  el.appListContainer.classList.add('hidden');

  try {
    const classified = await adbController.scanApps({
      onProgress: ({ message }) => {
        el.scanningTitle.textContent = '正在掃描 Android ART 狀態...';
        el.scanningDesc.textContent = message;
      },
    });

    state.apps = {
      frequentlyUsed: classified.frequentlyUsed || [],
      general: classified.general || [],
      cannotAot: classified.cannotAot || [],
    };
    state.smartAot.deviceContext = classified.smartDeviceContext || adbController.lastSmartDeviceContext || null;
    state.smartAot.overrides.clear();
    state.smartAot.runtimeOutcomes.clear();
    applySortOrder(state.sortOrder);
    recomputeSmartAot({ preserveSelection: false });
    updatePillCounts();
    renderAppGrids();

    // Fetch system props in background for hardware scheduler diagnostics
    adbController.getDexoptSystemProps()
      .then((props) => {
        state.systemProps = props;
        updateAdvancedCpuHint();
      })
      .catch(() => {});

    el.scanningState.classList.add('hidden');
    el.appListContainer.classList.remove('hidden');
  } catch (err) {
    showToast('掃描失敗', err.message, 'error');
    el.scanningState.classList.add('hidden');
    el.appListContainer.classList.remove('hidden');
  } finally {
    state.isScanning = false;
  }
}

function updatePillCounts() {
  const allApps = [...state.apps.frequentlyUsed, ...state.apps.general, ...state.apps.cannotAot];
  const userCount = allApps.filter((a) => !a.isSystem && !a.isCannotAot).length;
  const systemCount = allApps.filter((a) => a.isSystem && !a.isCannotAot).length;

  el.countAll.textContent = allApps.length;
  if (el.countSmartAot) {
    el.countSmartAot.textContent = state.smartAot.result?.summary?.actionableCount ?? 0;
  }
  el.countFrequentlyUsed.textContent = state.apps.frequentlyUsed.length;
  if (el.countUser) el.countUser.textContent = userCount;
  if (el.countSystem) el.countSystem.textContent = systemCount;
  el.countGeneral.textContent = state.apps.general.length;
  el.countCannotAot.textContent = state.apps.cannotAot.length;

  if (el.labelAppsCount) el.labelAppsCount.textContent = `${userCount + systemCount} apps`;
  if (el.labelCannotAotCount) el.labelCannotAotCount.textContent = `${state.apps.cannotAot.length} apps`;

  if (el.batchScopeUserCount) el.batchScopeUserCount.textContent = `${userCount} 個`;
  if (el.batchScopeAllCount) el.batchScopeAllCount.textContent = `${userCount + systemCount} 個`;
  if (el.batchScopeSystemCount) el.batchScopeSystemCount.textContent = `${systemCount} 個`;

  if (el.checkProfileScopeFrequentlyUsedCount) el.checkProfileScopeFrequentlyUsedCount.textContent = `${state.apps.frequentlyUsed.length} 個`;
  if (el.checkProfileScopeUserCount) el.checkProfileScopeUserCount.textContent = `${userCount} 個`;
  if (el.checkProfileScopeAllCount) el.checkProfileScopeAllCount.textContent = `${userCount + systemCount} 個`;

  const verifyCount = allApps.filter((a) => !a.isCannotAot && (a.status || '').toLowerCase() === 'verify').length;
  if (el.fastAotVerifyBadge) {
    el.fastAotVerifyBadge.textContent = `${verifyCount}`;
    if (verifyCount > 0) {
      el.fastAotVerifyBadge.classList.remove('hidden');
    } else {
      el.fastAotVerifyBadge.classList.add('hidden');
    }
  }
}

function renderAppGrids() {
  if (state.currentFilter === 'smart_aot') {
    if (el.sectionSmartAot) el.sectionSmartAot.classList.remove('hidden');
    if (el.sectionApps) el.sectionApps.style.display = 'none';
    if (el.sectionCannotAot) el.sectionCannotAot.style.display = 'none';
    renderSmartAotSection();
    return;
  }

  if (el.sectionSmartAot) el.sectionSmartAot.classList.add('hidden');

  const query = state.searchQuery.trim().toLowerCase();

  const filterFn = (app) => {
    if (query) {
      const match = app.displayName.toLowerCase().includes(query) || app.packageName.toLowerCase().includes(query);
      if (!match) return false;
    }
    return true;
  };

  // Determine which apps belong to the main optimizable grid based on state.currentFilter
  let targetApps = [];
  let title = 'Applications';
  let subtitle = '(可最佳化應用程式)';

  if (state.currentFilter === 'all') {
    targetApps = [...state.apps.frequentlyUsed, ...state.apps.general];
    title = 'Applications';
    subtitle = '(可最佳化應用程式)';
  } else if (state.currentFilter === 'frequently_used') {
    targetApps = [...state.apps.frequentlyUsed];
    title = 'Frequently Used Apps';
    subtitle = '(常用應用程式)';
  } else if (state.currentFilter === 'user') {
    targetApps = [...state.apps.frequentlyUsed, ...state.apps.general].filter((a) => !a.isSystem && !a.isCannotAot);
    title = 'User Apps';
    subtitle = '(使用者安裝應用程式)';
  } else if (state.currentFilter === 'system') {
    targetApps = [...state.apps.frequentlyUsed, ...state.apps.general].filter((a) => a.isSystem && !a.isCannotAot);
    title = 'System Apps';
    subtitle = '(系統內建應用程式)';
  } else if (state.currentFilter === 'general') {
    targetApps = [...state.apps.general];
    title = 'General Apps';
    subtitle = '(其他已安裝應用程式)';
  } else if (state.currentFilter === 'cannot_aot') {
    targetApps = [];
  }

  // Sort target apps with current sortOrder
  const sortedApps = sortApps(targetApps, state.sortOrder);
  const filteredApps = sortedApps.filter(filterFn);

  // Cannot AOT section
  const showCannotAotSection = state.currentFilter === 'all' || state.currentFilter === 'cannot_aot';
  const sortedCannotAot = sortApps(state.apps.cannotAot, state.sortOrder === 'default' ? 'name_asc' : state.sortOrder);
  const filteredCannotAot = showCannotAotSection ? sortedCannotAot.filter(filterFn) : [];

  const showApps = filteredApps.length > 0;
  const showCannotAot = showCannotAotSection && filteredCannotAot.length > 0;

  if (el.sectionApps) {
    el.sectionApps.style.display = showApps ? 'block' : 'none';
  }
  if (el.labelAppsTitle) el.labelAppsTitle.textContent = title;
  if (el.labelAppsSubtitle) el.labelAppsSubtitle.textContent = subtitle;
  if (el.labelAppsCount) el.labelAppsCount.textContent = `${filteredApps.length} apps`;

  if (el.sectionCannotAot) {
    el.sectionCannotAot.style.display = showCannotAot ? 'block' : 'none';
  }
  if (el.labelCannotAotCount) el.labelCannotAotCount.textContent = `${filteredCannotAot.length} apps`;

  // Render cards
  if (el.gridApps) {
    el.gridApps.innerHTML = filteredApps.map((app) => createAppCardHtml(app)).join('');
  }
  if (el.gridCannotAot) {
    el.gridCannotAot.innerHTML = filteredCannotAot.map((app) => createAppCardHtml(app)).join('');
  }

  // Attach optimize event listeners
  document.querySelectorAll('.btn-optimize-app').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const pkg = btn.dataset.package;
      await handleOptimizeApp(pkg, btn);
    });
  });

  // Attach force-stop event listeners
  document.querySelectorAll('.btn-force-stop-app').forEach((btn) => {
    btn.addEventListener('click', () => {
      const pkg = btn.dataset.package;
      const name = btn.dataset.name;
      openSingleForceStopModal(pkg, name);
    });
  });

  // Attach check-profile event listeners
  document.querySelectorAll('.btn-check-profile').forEach((btn) => {
    btn.addEventListener('click', async (e) => {
      e.stopPropagation();
      const pkg = btn.dataset.package;
      await handleCheckSingleAppProfile(pkg, btn);
    });
  });

  // Attach split modal event listeners
  document.querySelectorAll('.btn-open-split-modal').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const pkg = btn.dataset.package;
      openSplitModal(pkg);
    });
  });

  const totalVisible = (showApps ? filteredApps.length : 0) +
                       (showCannotAot ? filteredCannotAot.length : 0);

  if (totalVisible === 0) {
    el.emptySearchNotice.classList.remove('hidden');
    el.emptySearchQuery.textContent = query || state.currentFilter;
  } else {
    el.emptySearchNotice.classList.add('hidden');
  }
}

/**
 * Creates card HTML matching Dark.jfif and Light.jfif with high contrast badges
 */
function createAppCardHtml(app) {
  const isAotSupported = !app.isCannotAot;
  const safeDisplayName = escapeHtml(app.displayName || app.packageName);
  const safePackageName = escapeHtml(app.packageName);

  // High-contrast status badge styling compliant with WCAG AA (>= 4.5:1)
  let statusBadgeClass = 'border-slate-400 bg-slate-100 text-slate-700 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-200';
  if (app.status === 'speed' || app.status === 'speed-profile' || app.status === 'everything') {
    statusBadgeClass = 'border-emerald-600 dark:border-emerald-500 bg-emerald-50 dark:bg-emerald-950 text-emerald-800 dark:text-emerald-200';
  } else if (app.status === 'verify' || app.status === 'quicken') {
    statusBadgeClass = 'border-amber-600 dark:border-amber-500 bg-amber-50 dark:bg-amber-950 text-amber-800 dark:text-amber-200';
  }

  // Reason badge styling
  const reasonBadgeClass = statusBadgeClass;

  // Issue #5: 有可用 Profile 顯示 speed-profile，無可用 Profile 顯示 speed
  // 未手動檢查 Profile 前一律遵循頂部 Dexopt modes；檢查後才依結果動態調整
  let appMode;
  if (app.overrideMode) {
    appMode = app.overrideMode;
  } else if (app.hasProfile === true) {
    appMode = 'speed-profile';
  } else if (app.hasProfile === false) {
    appMode = 'speed';
  } else {
    appMode = state.dexoptMode;
  }
  const isSpeedOverride = app.hasProfile === false && appMode === 'speed';

  // System vs User App badge
  const typeBadge = app.isSystem
    ? `<span class="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-semibold bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-400 border border-slate-300 dark:border-slate-700" title="系統內建應用程式">系統內建</span>`
    : `<span class="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-semibold bg-sky-50 text-sky-700 dark:bg-sky-950/60 dark:text-sky-300 border border-sky-200 dark:border-sky-800" title="使用者自行安裝的應用程式">使用者安裝</span>`;

  // Split APK badge
  let splitBadge = '';
  if (app.splits && app.splits.length > 0) {
    const uncompiledSplits = app.splits.filter((s) => s.status && s.status !== 'speed' && s.status !== 'speed-profile' && s.status !== 'everything');
    const splitColor = uncompiledSplits.length > 0
      ? 'border-amber-500/40 bg-amber-50 dark:bg-amber-950/50 text-amber-700 dark:text-amber-300'
      : 'border-slate-300 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400';
    const splitTooltip = `包含 ${app.splits.length} 個 Split APK 模組${uncompiledSplits.length > 0 ? ` (${uncompiledSplits.length} 個狀態為 ${uncompiledSplits[0].status})` : ' (已最佳化)'}，點擊管理 Split 模組與 Profile`;
    splitBadge = `
      <button
        type="button"
        data-package="${app.packageName}"
        class="btn-open-split-modal inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-mono font-medium border ${splitColor} hover:ring-1 hover:ring-purple-400 cursor-pointer transition-all active:scale-95"
        title="${splitTooltip}"
      >
        [split: ${app.splits.length}]
      </button>
    `;
  }

  // Secondary DEX badge
  let secondaryDexBadge = '';
  if (app.secondaryDex && app.secondaryDex.length > 0) {
    const summary = app.secondaryDexSummary || {
      total: app.secondaryDex.length,
      optimizableCount: app.secondaryDex.filter((s) => s.isOptimizable).length,
      restrictedCount: app.secondaryDex.filter((s) => s.isUnsupportedContext || s.isRemoved).length,
      compiledCount: app.secondaryDex.filter((s) => s.status === 'speed' || s.status === 'speed-profile' || s.status === 'everything').length,
    };

    const hasEverythingSec = app.secondaryDex.some((s) => s.status === 'everything');
    const compiledModeLabel = hasEverythingSec ? 'everything' : 'speed';
    let secColor = 'border-emerald-500/40 bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300';
    let secText = `[sec-dex: ${compiledModeLabel}]`;
    let secTooltip = `次要 DEX: 共 ${summary.total} 個 (${summary.compiledCount} 已最佳化)`;

    if (summary.restrictedCount === summary.total) {
      secColor = 'border-slate-300 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400';
      secText = `[sec-dex: 受限 (${summary.total})]`;
      secTooltip = `${summary.total} 個動態插件受 Android ART 規範限制 (UnsupportedClassLoaderContext)，維持 verify 不影響主效能`;
    } else if (summary.optimizableCount > 0) {
      secColor = 'border-amber-500/40 bg-amber-50 dark:bg-amber-950/50 text-amber-700 dark:text-amber-300';
      secText = `[sec-dex: 待最佳化 (${summary.optimizableCount})]`;
      secTooltip = `含有 ${summary.optimizableCount} 個可編譯之次要 DEX，最佳化時將自動執行 --secondary-dex`;
    }

    secondaryDexBadge = `
      <span class="inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-mono font-medium border ${secColor}" title="${secTooltip}">
        ${secText}
      </span>
    `;
  }

  // Profile readiness badge
  let profileBadge = '';
  if (isAotSupported) {
    if (app.hasProfile === true) {
      let lineText = '';
      if (typeof app.profileLines === 'number' && app.profileLines > 0) {
        lineText = ` (${app.profileLines}L)`;
      } else {
        lineText = ' (已生效)';
      }
      profileBadge = `
        <button
          type="button"
          data-package="${app.packageName}"
          title="Profile 熱點資料齊全${typeof app.profileLines === 'number' && app.profileLines > 0 ? ` (${app.profileLines} 行)` : ' (系統狀態已生效)'}，點擊重新檢查"
          class="btn-check-profile inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-mono font-semibold border border-indigo-500/40 bg-indigo-50 dark:bg-indigo-950/50 text-indigo-700 dark:text-indigo-300 hover:bg-indigo-100 dark:hover:bg-indigo-900/60 cursor-pointer transition-all active:scale-95"
        >
          <svg class="w-3 h-3 fill-none stroke-current stroke-2" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z"/></svg>
          <span>profile: ready${lineText}</span>
        </button>
      `;
    } else if (app.hasProfile === false) {
      profileBadge = `
        <button
          type="button"
          data-package="${app.packageName}"
          title="無可用 Profile 熱點資料 (0 行)，已自動切換為 speed 編譯，點擊重新檢查"
          class="btn-check-profile inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-mono font-semibold border border-amber-500/40 bg-amber-50 dark:bg-amber-950/50 text-amber-700 dark:text-amber-300 hover:bg-amber-100 dark:hover:bg-amber-900/60 cursor-pointer transition-all active:scale-95"
        >
          <svg class="w-3 h-3 fill-none stroke-current stroke-2" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z"/></svg>
          <span>profile: none</span>
        </button>
      `;
    } else {
      profileBadge = `
        <button
          type="button"
          data-package="${app.packageName}"
          title="點擊檢查此 App 是否有可用 Profile 熱點資料"
          class="btn-check-profile inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-mono font-medium border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-600 dark:text-slate-400 hover:border-indigo-400 hover:text-indigo-600 dark:hover:text-indigo-300 cursor-pointer transition-all active:scale-95"
        >
          <svg class="w-3 h-3 fill-none stroke-current stroke-2" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M8.228 9c.549-1.165 2.03-2 3.772-2 2.21 0 4 1.343 4 3 0 1.4-1.278 2.575-3.006 2.907-.542.104-.994.54-.994 1.093m0 3h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z"/></svg>
          <span>profile: 檢查</span>
        </button>
      `;
    }
  }

  const queueItem = queueManager.getItem(app.packageName);
  let actionButton = '';

  if (!isAotSupported) {
    actionButton = `
      <button
        disabled
        aria-label="${app.displayName} 不支援 AOT 編譯"
        class="min-h-[38px] px-3.5 py-2 rounded-xl text-xs font-medium text-slate-500 dark:text-slate-400 bg-slate-100 dark:bg-slate-800/60 border border-slate-300 dark:border-slate-700 cursor-not-allowed shrink-0 flex items-center justify-center"
      >
        不支援 AOT
      </button>
    `;
  } else if (queueItem?.status === 'running') {
    actionButton = `
      <button
        disabled
        data-package="${app.packageName}"
        aria-label="${app.displayName} 正在 AOT 編譯中"
        class="btn-optimize-app min-h-[38px] px-3.5 py-2 rounded-xl text-xs font-semibold bg-cyan-500/10 border border-cyan-500/30 text-cyan-700 dark:text-cyan-300 cursor-not-allowed shrink-0 flex items-center justify-center gap-1.5"
      >
        ${ICONS.spinner}
        <span class="truncate">編譯中...</span>
      </button>
    `;
  } else if (queueItem?.status === 'waiting') {
    actionButton = `
      <button
        disabled
        data-package="${app.packageName}"
        aria-label="${app.displayName} 已排入 AOT 佇列等待中"
        class="btn-optimize-app min-h-[38px] px-3.5 py-2 rounded-xl text-xs font-semibold bg-amber-500/10 border border-amber-500/30 text-amber-700 dark:text-amber-300 cursor-not-allowed shrink-0 flex items-center justify-center gap-1.5"
      >
        <svg class="w-3.5 h-3.5 fill-none stroke-current stroke-2" viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path stroke-linecap="round" stroke-linejoin="round" d="M12 7v5l3 3"/></svg>
        <span class="truncate">佇列等待中...</span>
      </button>
    `;
  } else {
    actionButton = `
      <button
        data-package="${app.packageName}"
        data-mode="${appMode}"
        aria-label="最佳化 ${app.displayName} (使用 ${appMode} 模式)"
        class="btn-optimize-app min-h-[38px] px-3.5 py-2 rounded-xl text-xs font-semibold ${
          isSpeedOverride
            ? 'bg-amber-600 hover:bg-amber-500 active:bg-amber-700 text-white shadow-md shadow-amber-500/20 ring-1 ring-amber-400'
            : 'bg-blue-600 hover:bg-blue-500 active:bg-blue-700 text-white shadow-sm'
        } transition-all cursor-pointer flex items-center justify-center gap-1.5 active:scale-95 shrink-0"
      >
        ${ICONS.zap}
        <span class="truncate">Optimize (${appMode})</span>
      </button>
    `;
  }

  // Usage & Priority badges (Issue #9: only render when usage history exists, keep clean when 0)
  const hasUsageHistory = (typeof app.foregroundMs === 'number' && app.foregroundMs > 0) || Boolean(app.usageTimeFormatted);
  let usageBadgesHtml = '';
  if (hasUsageHistory) {
    const timeDisplay = app.usageTimeFormatted || '< 1m';
    const priorityDisplay = typeof app.priorityScore === 'number' && app.priorityScore > 0 ? app.priorityScore.toFixed(2) : null;
    usageBadgesHtml = `
      <span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-mono font-medium border border-cyan-300 dark:border-cyan-800 bg-cyan-50 dark:bg-cyan-950/60 text-cyan-800 dark:text-cyan-300 ml-auto" title="近期前景使用時間: ${timeDisplay}${priorityDisplay ? ` (AOT 優先評分: ${priorityDisplay})` : ''}">
        ⏱️ ${timeDisplay}
      </span>
      ${priorityDisplay ? `
      <span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-mono font-semibold border border-purple-300 dark:border-purple-800 bg-purple-50 dark:bg-purple-950/60 text-purple-800 dark:text-purple-300" title="AOT 編譯多尺度優先級評分: ${priorityDisplay}">
        ⚡ 優先級: ${priorityDisplay}
      </span>
      ` : ''}
    `;
  }

  return `
    <div id="card-${app.packageName.replace(/\./g, '_')}" class="app-card bg-white dark:bg-[#131d2e] border border-slate-200/90 dark:border-slate-800/80 hover:border-slate-300 dark:hover:border-slate-700/80 rounded-2xl p-4 shadow-sm transition-all flex flex-col justify-between gap-3">
      <div class="app-card-header">
        <div class="app-card-info flex items-start gap-3 min-w-0">
          <div class="shrink-0 mt-0.5">
            ${getAppIcon(app.packageName)}
          </div>
          <div class="min-w-0 flex-1">
            <h3 class="font-bold text-sm text-slate-900 dark:text-white leading-snug break-words" title="${safeDisplayName}">
              ${safeDisplayName}
            </h3>
            <div class="flex items-center gap-1.5 mt-0.5 min-w-0">
              <p class="text-xs text-slate-500 dark:text-slate-400 font-mono break-all min-w-0" title="${safePackageName}">
                ${safePackageName}
              </p>
              ${createGoogleSearchLink(app.packageName)}
            </div>
          </div>
        </div>

        <div class="app-card-actions flex items-center gap-1.5">
          <button
            data-package="${app.packageName}"
            data-name="${app.displayName}"
            aria-label="強制停止 ${app.displayName} (Force Stop)"
            title="強制停止應用程式 (am force-stop)"
            class="btn-force-stop-app min-h-[38px] w-[38px] rounded-xl text-slate-500 hover:text-rose-600 dark:text-slate-400 dark:hover:text-rose-400 bg-slate-100 hover:bg-rose-50 dark:bg-slate-800 dark:hover:bg-rose-950/40 border border-slate-200 dark:border-slate-700/80 transition-all cursor-pointer flex items-center justify-center active:scale-95 shrink-0"
          >
            ${ICONS.stop}
          </button>
          ${actionButton}
        </div>
      </div>

      <!-- Badges Row with high contrast & type identifier -->
      <div class="app-card-badges flex items-center gap-2 flex-wrap pt-2 border-t border-slate-100 dark:border-slate-800/50">
        ${typeBadge}
        <span class="inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-mono font-semibold border ${statusBadgeClass}">
          [status=${app.status}]
        </span>
        <span class="inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-mono font-semibold border ${reasonBadgeClass}">
          [reason=${app.reason}]
        </span>
        ${splitBadge}
        ${secondaryDexBadge}
        ${profileBadge}
        ${usageBadgesHtml}
      </div>
    </div>
  `;
}

/**
 * Updates a single app card in the DOM in-place without reordering or shifting the grid
 */
function updateAppCardInDom(app) {
  const cardId = `card-${app.packageName.replace(/\./g, '_')}`;
  const cardEl = document.getElementById(cardId);
  if (!cardEl) {
    renderAppGrids();
    return;
  }

  const temp = document.createElement('div');
  temp.innerHTML = createAppCardHtml(app);
  const newCard = temp.firstElementChild;
  if (!newCard) return;

  cardEl.replaceWith(newCard);

  // Bind single optimize action
  const optBtn = newCard.querySelector('.btn-optimize-app');
  optBtn?.addEventListener('click', async () => {
    await handleOptimizeApp(app.packageName, optBtn);
  });

  // Bind single force-stop action
  const stopBtn = newCard.querySelector('.btn-force-stop-app');
  stopBtn?.addEventListener('click', () => {
    openSingleForceStopModal(app.packageName, app.displayName);
  });

  // Bind single check-profile action
  const checkProfileBtn = newCard.querySelector('.btn-check-profile');
  checkProfileBtn?.addEventListener('click', async (e) => {
    e.stopPropagation();
    await handleCheckSingleAppProfile(app.packageName, checkProfileBtn);
  });

  // Bind split modal action
  const splitBtn = newCard.querySelector('.btn-open-split-modal');
  splitBtn?.addEventListener('click', (e) => {
    e.stopPropagation();
    openSplitModal(app.packageName);
  });
}

/* ---------------- Single App Optimization via Queue ---------------- */

async function handleOptimizeApp(packageName, buttonEl) {
  if (state.isBatchRunning || state.isBgDexoptRunning) {
    showToast('系統忙碌中', '批次最佳化或系統背景任務進行中，請稍候再操作個別應用。', 'warning');
    return;
  }

  const app = findApp(packageName);
  if (!app) return;

  const targetMode = buttonEl?.dataset?.mode || app.overrideMode || state.dexoptMode;
  const options = {};
  if (state.compilerReason && state.compilerReason !== 'default') {
    options.compilerReason = state.compilerReason;
  }
  if (state.checkProfFalse) {
    options.checkProfFalse = true;
  }
  if (state.clearProfile) {
    options.clearProfile = true;
  }

  const res = queueManager.enqueue(app, targetMode, options);

  if (!res.success && res.reason === 'already_queued') {
    showToast('已在佇列中', `[${app.displayName}] 已經在 AOT 執行佇列中等待或執行。`, 'info');
    return;
  }

  if (queueManager.waitingCount > 0) {
    showToast(
      '已加入 AOT 佇列',
      `[${app.displayName}] 已排入 AOT 佇列 (目前佇列共 ${queueManager.pendingCount} 個任務)。`,
      'info'
    );
  }
}

/* ---------------- Batch AOT Optimization ---------------- */

function openBatchModal(targetMode) {
  if (state.isBatchRunning || state.isBgDexoptRunning) return;
  if (queueManager.pendingCount > 0) {
    showToast('單一佇列進行中', '目前尚有單一 App AOT 佇列正在執行中，請等待完成後再啟動批次任務。', 'warning');
    return;
  }
  state.batchTargetMode = targetMode;

  if (el.batchModalTargetMode) {
    el.batchModalTargetMode.textContent = targetMode;
  }
  const checkedMethod = document.querySelector('input[name="batchMethod"]:checked');
  if (checkedMethod) {
    state.batchMethod = checkedMethod.value;
  }
  updatePillCounts();
  updateBatchModalPreview();
  openModalDialog(el.batchConfirmModal);
}

function updateBatchModalPreview() {
  const targetMode = state.batchTargetMode || 'speed';
  const method = state.batchMethod || 'all_direct';

  if (el.batchCommandPreview) {
    if (method === 'all_direct') {
      el.batchCommandPreview.textContent = `cmd package compile -m ${targetMode} -f -a`;
    } else {
      el.batchCommandPreview.textContent = `cmd package compile -m ${targetMode} -f <package>`;
    }
  }

  if (method === 'all_direct') {
    el.batchDirectNotice?.classList.remove('hidden');
    el.batchScopeContainer?.classList.add('hidden');
    if (el.btnConfirmBatchText) {
      el.btnConfirmBatchText.textContent = '開始極速全機編譯 (-f -a)';
    }
  } else {
    el.batchDirectNotice?.classList.add('hidden');
    el.batchScopeContainer?.classList.remove('hidden');
    if (el.btnConfirmBatchText) {
      el.btnConfirmBatchText.textContent = '開始循序逐一編譯';
    }
  }
}

function closeBatchModal() {
  closeModalDialog(el.batchConfirmModal);
}

async function handleStartBatch() {
  closeBatchModal();
  if (state.isBatchRunning) return;

  const targetMode = state.batchTargetMode || 'speed';
  const method = state.batchMethod || 'all_direct';

  // Issue #7: -f -a all packages direct mode
  if (method === 'all_direct') {
    state.isBatchRunning = true;
    state.batchAbortController = new AbortController();
    setLogDrawer(true);

    el.batchProgressBarContainer?.classList.remove('hidden');
    el.btnFastAot?.setAttribute('disabled', 'true');
    el.btnBatchSpeed?.setAttribute('disabled', 'true');
    el.btnBatchSpeedProfile?.setAttribute('disabled', 'true');
    el.btnBatchCheckProfile?.setAttribute('disabled', 'true');
    el.btnTriggerBgDexopt?.setAttribute('disabled', 'true');
    el.btnCancelBatch?.classList.remove('hidden');

    if (el.batchProgressCount) el.batchProgressCount.textContent = '全機極速模式 (-f -a)';
    el.batchProgressBar?.classList.add('animate-pulse');
    setBatchProgressValue(0, true);
    if (el.batchProgressCurrentApp) {
      el.batchProgressCurrentApp.textContent = `正在執行全機極速最佳化: cmd package compile -m ${targetMode} -f -a`;
    }

    appendTerminalLog(`\n========== 開始極速全機 AOT 編譯 (cmd package compile -m ${targetMode} -f -a) ==========\n`);
    appendTerminalLog(`⚡ 正由 Android 原生系統接管全機應用最佳化，免除個別通訊延遲，請檢視終端機即時輸出...\n\n`);

    let compileErr = null;
    let compileRes = null;
    try {
      compileRes = await adbController.compileAll(targetMode, {
        signal: state.batchAbortController.signal,
        onOutput: (chunk) => {
          appendTerminalLog(chunk);
          const m = chunk.match(/(?:Compiling|Optimizing|optimizing):\s*([a-zA-Z0-9_.]+)/i);
          if (m && el.batchProgressCurrentApp) {
            el.batchProgressCurrentApp.textContent = `正在編譯: ${m[1]}`;
          }
        },
      });
    } catch (err) {
      compileErr = err;
      if (!state.isBatchRunning || adbController._batchCancelled || state.batchAbortController?.signal.aborted) {
        appendTerminalLog(`\n⚠️ 全機 AOT 編譯任務已由使用者中斷。\n`);
      } else {
        appendTerminalLog(`❌ 全機 AOT 編譯執行異常: ${err.message}\n`);
      }
    }

    const wasCancelled = !state.isBatchRunning || adbController._batchCancelled || state.batchAbortController?.signal.aborted || compileRes?.exitCode === 130;
    appendTerminalLog(`\n========== 全機 AOT 編譯指令執行${wasCancelled ? '已中斷' : '完畢'}，正在同步裝置最新狀態... ==========\n`);

    if (wasCancelled) {
      showToast('全機編譯已中斷', '任務已由使用者中斷，正在同步目前狀態...', 'warning');
    } else if (compileErr || (compileRes && compileRes.exitCode !== 0)) {
      const errMsg = compileErr?.message || compileRes?.stderr || `Exit code ${compileRes?.exitCode}`;
      showToast('全機編譯異常', `執行時發生問題: ${errMsg}，正在嘗試同步目前狀態...`, 'error');
    } else {
      showToast('全機編譯完成', `已成功下達 ${targetMode} (-f -a) 全機編譯，正在同步最新狀態...`, 'info');
    }

    try {
      await refreshAppStatuses(targetMode, { wasCancelled });
    } catch (err) {
      appendTerminalLog(`⚠️ 狀態更新失敗: ${err.message}\n`);
    } finally {
      state.isBatchRunning = false;
      state.batchAbortController = null;
      el.batchProgressBar?.classList.remove('animate-pulse');
      setBatchProgressValue(100);
      el.btnFastAot?.removeAttribute('disabled');
      el.btnBatchSpeed?.removeAttribute('disabled');
      el.btnBatchSpeedProfile?.removeAttribute('disabled');
      el.btnBatchCheckProfile?.removeAttribute('disabled');
      el.btnTriggerBgDexopt?.removeAttribute('disabled');
      el.btnCancelBatch?.classList.add('hidden');

      setTimeout(() => {
        if (!state.isBatchRunning) {
          el.batchProgressBarContainer?.classList.add('hidden');
          setBatchProgressValue(0);
        }
      }, 4000);
    }
    return;
  }

  // Sequential mode
  const scopeEl = document.querySelector('input[name="batchScope"]:checked');
  const scope = scopeEl ? scopeEl.value : 'user';

  const allApps = [...state.apps.frequentlyUsed, ...state.apps.general, ...state.apps.cannotAot];
  
  let targetList = [];
  if (scope === 'user') {
    targetList = allApps.filter((a) => !a.isSystem && !a.isCannotAot);
  } else if (scope === 'system') {
    targetList = allApps.filter((a) => a.isSystem && !a.isCannotAot);
  } else {
    targetList = allApps.filter((a) => !a.isCannotAot);
  }

  if (targetList.length === 0) {
    showToast('無法執行', '選定範圍內沒有可進行 AOT 編譯的應用程式。', 'warning');
    return;
  }

  state.isBatchRunning = true;

  // Open log drawer for visibility
  setLogDrawer(true);

  // UI state updates
  el.batchProgressBarContainer?.classList.remove('hidden');
  el.btnFastAot?.setAttribute('disabled', 'true');
  el.btnBatchSpeed?.setAttribute('disabled', 'true');
  el.btnBatchSpeedProfile?.setAttribute('disabled', 'true');
  el.btnBatchCheckProfile?.setAttribute('disabled', 'true');
  el.btnTriggerBgDexopt?.setAttribute('disabled', 'true');
  el.btnCancelBatch?.classList.remove('hidden');

  let successCount = 0;
  let failedCount = 0;

  appendTerminalLog(`\n========== 開始批次 AOT 編譯 (目標模式: ${targetMode}, 範圍: ${scope}, 總數: ${targetList.length}) ==========\n`);

  try {
    for (let i = 0; i < targetList.length; i++) {
      if (!state.isBatchRunning) {
        appendTerminalLog(`\n⚠️ 批次編譯已由使用者中斷。\n`);
        showToast('批次編譯已中斷', `已執行 ${i}/${targetList.length} 個應用程式。`, 'warning');
        break;
      }

      const app = targetList[i];
      const pct = Math.round(((i + 1) / targetList.length) * 100);

      if (el.batchProgressCount) el.batchProgressCount.textContent = `[${i + 1}/${targetList.length}] (${pct}%)`;
      setBatchProgressValue(pct);
      if (el.batchProgressCurrentApp) el.batchProgressCurrentApp.textContent = `正在編譯 [${i + 1}/${targetList.length}]: ${app.displayName} (${app.packageName})`;

      // Highlight app card
      const cardBtn = document.querySelector(`[data-package="${app.packageName}"]`);
      if (cardBtn) {
        cardBtn.disabled = true;
        cardBtn.innerHTML = `${ICONS.spinner} <span>編譯中...</span>`;
      }

      try {
        const compileOpts = {
          onOutput: (chunk) => appendTerminalLog(chunk),
          skipQueryStatus: true,
          appInfo: app,
        };
        if (state.compilerReason && state.compilerReason !== 'default') {
          compileOpts.compilerReason = state.compilerReason;
        }
        if (state.checkProfFalse) {
          compileOpts.checkProfFalse = true;
        }
        if (state.clearProfile) {
          compileOpts.clearProfile = true;
        }
        const updated = await adbController.compileApp(app.packageName, targetMode, compileOpts);
        app.status = updated.status;
        app.reason = updated.reason;
        successCount++;
      } catch (err) {
        failedCount++;
        appendTerminalLog(`❌ [${app.packageName}] 編譯失敗: ${err.message}\n`);
      } finally {
        // Re-render this app's card in place
        updateAppCardInDom(app);
      }
    }

    const wasCancelled = !state.isBatchRunning;
    appendTerminalLog(`\n========== 批次 AOT 編譯${wasCancelled ? '已中斷' : '結束'} (成功: ${successCount}, 失敗: ${failedCount}) ==========\n`);

    if (!wasCancelled) {
      if (failedCount > 0 && successCount === 0) {
        showToast('批次編譯失敗', `共 ${failedCount} 個應用程式編譯失敗，請檢視終端日誌。`, 'error');
      } else if (failedCount > 0) {
        showToast('批次編譯部分完成', `成功 ${successCount} 個，失敗 ${failedCount} 個，正在同步最新狀態...`, 'warning');
      } else {
        showToast('批次編譯完成', `已成功最佳化 ${successCount} 個應用程式，正在同步最新狀態...`, 'info');
      }
    } else {
      showToast('批次編譯已中斷', `已執行 ${successCount + failedCount} 個應用程式，正在同步最新狀態...`, 'warning');
    }

    // Refresh status of all apps once at the end or upon cancellation
    await refreshAppStatuses(targetMode, { wasCancelled, isSequential: true });
  } catch (err) {
    appendTerminalLog(`⚠️ 批次任務執行異常: ${err.message}\n`);
  } finally {
    state.isBatchRunning = false;
    state.batchAbortController = null;
    el.btnFastAot?.removeAttribute('disabled');
    el.btnBatchSpeed?.removeAttribute('disabled');
    el.btnBatchSpeedProfile?.removeAttribute('disabled');
    el.btnBatchCheckProfile?.removeAttribute('disabled');
    el.btnTriggerBgDexopt?.removeAttribute('disabled');
    el.btnCancelBatch?.classList.add('hidden');

    setTimeout(() => {
      if (!state.isBatchRunning) {
        el.batchProgressBarContainer?.classList.add('hidden');
        setBatchProgressValue(0);
      }
    }, 4000);
  }
}

/**
 * Batch re-query Dexopt status for all apps from device and update UI in-place
 */
async function refreshAppStatuses(targetMode, { wasCancelled = false, isSequential = false } = {}) {
  appendTerminalLog('\n[狀態更新] 正在從裝置批次擷取最新 Dexopt 編譯狀態...\n');
  if (el.batchProgressCurrentApp) {
    el.batchProgressCurrentApp.textContent = '正在批次重新取得所有應用程式之最新 Dexopt 狀態...';
  }

  try {
    const dexoptMap = await adbController.getBatchDexoptStatusMap();
    const allApps = [...state.apps.frequentlyUsed, ...state.apps.general, ...state.apps.cannotAot];

    if (adbController.isDemoMode) {
      if (!isSequential && !wasCancelled) {
        for (const app of allApps) {
          if (!app.isCannotAot) {
            app.status = targetMode;
            app.reason = 'cmdline';
            if (targetMode === 'speed') {
              delete app.overrideMode;
            } else if (targetMode === 'speed-profile') {
              app.overrideMode = 'speed-profile';
            }
          }
        }
      }
    } else {
      for (const app of allApps) {
        const info = dexoptMap.get(app.packageName);
        if (info) {
          app.status = info.status;
          app.reason = info.reason;
          if (info.hasCode === false) {
            app.hasCode = false;
          }
          if (info.splits) app.splits = info.splits;
          if (info.secondaryDex) app.secondaryDex = info.secondaryDex;
          if (info.hasSecondaryDex !== undefined) app.hasSecondaryDex = info.hasSecondaryDex;
          if (info.hasOptimizableSecondaryDex !== undefined) app.hasOptimizableSecondaryDex = info.hasOptimizableSecondaryDex;
          if (info.secondaryDexSummary !== undefined) app.secondaryDexSummary = info.secondaryDexSummary;

          // If batch was speed-profile but app fell back to verify, switch button to speed
          if (targetMode === 'speed-profile' && app.status === 'verify') {
            app.overrideMode = 'speed';
          } else if (targetMode === 'speed' && app.status === 'speed') {
            delete app.overrideMode;
          }
        }
      }
    }

    recomputeSmartAot({ preserveSelection: true });
    renderAppGrids();
    updatePillCounts();
    appendTerminalLog('[狀態更新] 最新 Dexopt 狀態已全數同步完成。\n');
  } catch (err) {
    appendTerminalLog(`[狀態更新] 批次擷取狀態失敗: ${err.message}\n`);
  }
}

function handleCancelBatch() {
  if (!state.isBatchRunning) return;
  state.isBatchRunning = false;
  state.batchAbortController?.abort();
  adbController.cancelBatchCompile();
  if (el.batchProgressCurrentApp) {
    el.batchProgressCurrentApp.textContent = '正在中斷任務，請稍候...';
  }
}

/* ---------------- Fast AOT Mode (Issue #3) ---------------- */

function getVerifyApps() {
  const allApps = [...state.apps.frequentlyUsed, ...state.apps.general];
  return allApps.filter((a) => !a.isCannotAot && (a.status || '').toLowerCase() === 'verify');
}

function updateFastAotModalMode(mode) {
  state.fastAotMode = mode;
  if (el.fastAotModalSubtitle) {
    el.fastAotModalSubtitle.textContent = `僅針對狀態為 verify 的應用程式執行 ${mode} 編譯`;
  }
  if (el.fastAotCommandPreview) {
    el.fastAotCommandPreview.textContent = `cmd package compile -m ${mode}`;
  }
}

function openFastAotModal(initialMode) {
  if (state.isBatchRunning || state.isBgDexoptRunning) return;
  if (queueManager.pendingCount > 0) {
    showToast('單一佇列進行中', '目前尚有單一 App AOT 佇列正在執行中，請等待完成後再啟動快速 AOT。', 'warning');
    return;
  }

  const candidates = getVerifyApps();
  if (candidates.length === 0) {
    showToast('無需最佳化', '目前所有支援的應用程式皆已完成編譯，沒有 status=verify 的待處理項目！', 'info');
    return;
  }

  const modeToUse = (typeof initialMode === 'string' ? initialMode : null) || state.fastAotMode || 'speed';
  state.fastAotMode = modeToUse;

  const targetRadio = document.querySelector(`input[name="fastAotMode"][value="${modeToUse}"]`);
  if (targetRadio) {
    targetRadio.checked = true;
  }
  updateFastAotModalMode(modeToUse);

  if (el.fastAotCandidateCount) {
    el.fastAotCandidateCount.textContent = `${candidates.length} 個`;
  }

  if (el.fastAotPreviewList) {
    el.fastAotPreviewList.innerHTML = candidates
      .map(
        (app) => `
        <div class="flex items-center justify-between py-1 border-b border-slate-200/50 dark:border-slate-800/50 last:border-0">
          <div class="min-w-0 pr-2 flex-1">
            <span class="font-medium text-slate-800 dark:text-slate-200 truncate block">${escapeHtml(app.displayName)}</span>
            <div class="flex items-center gap-1 min-w-0">
              <span class="text-[10px] text-slate-500 font-mono truncate block min-w-0">${escapeHtml(app.packageName)}</span>
              ${createGoogleSearchLink(app.packageName)}
            </div>
          </div>
          <span class="px-1.5 py-0.5 rounded text-[10px] bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-300 font-mono shrink-0">verify</span>
        </div>
      `
      )
      .join('');
  }

  openModalDialog(el.fastAotConfirmModal);
}

function closeFastAotModal() {
  closeModalDialog(el.fastAotConfirmModal);
}

async function handleStartFastAot() {
  closeFastAotModal();
  if (state.isBatchRunning) return;

  const candidates = getVerifyApps();
  if (candidates.length === 0) {
    showToast('無法執行', '沒有找到 status=verify 的應用程式。', 'warning');
    return;
  }

  const selectedRadio = document.querySelector('input[name="fastAotMode"]:checked');
  const targetMode = selectedRadio ? selectedRadio.value : (state.fastAotMode || 'speed');
  state.fastAotMode = targetMode;

  state.isBatchRunning = true;
  setLogDrawer(true);

  // UI state updates
  el.batchProgressBarContainer?.classList.remove('hidden');
  if (el.batchProgressTitle) {
    el.batchProgressTitle.textContent = `快速 AOT 最佳化進行中 (僅 verify / ${targetMode} / 無 -f)`;
  }
  el.btnFastAot?.setAttribute('disabled', 'true');
  el.btnBatchSpeed?.setAttribute('disabled', 'true');
  el.btnBatchSpeedProfile?.setAttribute('disabled', 'true');
  el.btnBatchCheckProfile?.setAttribute('disabled', 'true');
  el.btnTriggerBgDexopt?.setAttribute('disabled', 'true');
  el.btnCancelBatch?.classList.remove('hidden');

  let successCount = 0;
  let failedCount = 0;
  const startTime = Date.now();
  const results = [];

  appendTerminalLog(`\n========== 開始快速 AOT 模式 (目標: status=verify, 模式: ${targetMode}, 無 -f 旗標, 總數: ${candidates.length}) ==========\n`);

  for (let i = 0; i < candidates.length; i++) {
    if (!state.isBatchRunning) {
      appendTerminalLog(`\n⚠️ 快速 AOT 編譯已由使用者中斷。\n`);
      showToast('快速 AOT 已中斷', `已執行 ${i}/${candidates.length} 個應用程式。`, 'warning');
      break;
    }

    const app = candidates[i];
    const pct = Math.round(((i + 1) / candidates.length) * 100);

    if (el.batchProgressCount) el.batchProgressCount.textContent = `[${i + 1}/${candidates.length}] (${pct}%)`;
    setBatchProgressValue(pct);
    if (el.batchProgressCurrentApp) el.batchProgressCurrentApp.textContent = `正在快速編譯 [${i + 1}/${candidates.length}]: ${app.displayName} (${app.packageName})`;

    const cardBtn = document.querySelector(`[data-package="${app.packageName}"]`);
    if (cardBtn) {
      cardBtn.disabled = true;
      cardBtn.innerHTML = `${ICONS.spinner} <span>快速編譯中...</span>`;
    }

    const itemStartTime = Date.now();
    try {
      const updated = await adbController.compileApp(app.packageName, targetMode, {
        onOutput: (chunk) => appendTerminalLog(chunk),
        skipQueryStatus: true,
        force: false, // Issue #3 requirement: 不加 -f
        appInfo: app,
      });
      app.status = updated.status;
      app.reason = updated.reason;
      successCount++;
      const itemDuration = ((Date.now() - itemStartTime) / 1000).toFixed(1);
      results.push({
        displayName: app.displayName,
        packageName: app.packageName,
        oldStatus: 'verify',
        newStatus: updated.status,
        success: true,
        duration: `${itemDuration}s`,
      });
    } catch (err) {
      failedCount++;
      appendTerminalLog(`❌ [${app.packageName}] 編譯失敗: ${err.message}\n`);
      results.push({
        displayName: app.displayName,
        packageName: app.packageName,
        oldStatus: 'verify',
        newStatus: 'verify',
        success: false,
        duration: '-',
        error: err.message,
      });
    } finally {
      updateAppCardInDom(app);
    }
  }

  const totalDuration = ((Date.now() - startTime) / 1000).toFixed(1);
  const wasCancelled = !state.isBatchRunning;
  appendTerminalLog(`\n========== 快速 AOT 模式${wasCancelled ? '已中斷' : '結束'} (模式: ${targetMode}, 成功: ${successCount}, 失敗: ${failedCount}, 總耗時: ${totalDuration}s) ==========\n`);

  // Refresh status of all apps once at the end
  await refreshAppStatuses(targetMode);

  state.isBatchRunning = false;
  el.btnFastAot?.removeAttribute('disabled');
  el.btnBatchSpeed?.removeAttribute('disabled');
  el.btnBatchSpeedProfile?.removeAttribute('disabled');
  el.btnBatchCheckProfile?.removeAttribute('disabled');
  el.btnTriggerBgDexopt?.removeAttribute('disabled');
  el.btnCancelBatch?.classList.add('hidden');

  setTimeout(() => {
    if (!state.isBatchRunning) {
      el.batchProgressBarContainer?.classList.add('hidden');
    }
  }, 4000);

  // Issue #3 requirement: "完全跑完再顯示執行結果"
  showFastAotResultModal({
    total: candidates.length,
    success: successCount,
    failed: failedCount,
    duration: `${totalDuration}s`,
    results,
    wasCancelled,
    mode: targetMode,
  });
}

function showFastAotResultModal({ total, success, failed, duration, results, wasCancelled, mode }) {
  if (el.fastAotMetricTotal) el.fastAotMetricTotal.textContent = `${total}`;
  if (el.fastAotMetricSuccess) el.fastAotMetricSuccess.textContent = `${success}`;
  if (el.fastAotMetricFailed) el.fastAotMetricFailed.textContent = `${failed}`;
  if (el.fastAotMetricDuration) el.fastAotMetricDuration.textContent = duration;

  if (el.fastAotResultSubtitle) {
    const modeText = mode || 'speed';
    el.fastAotResultSubtitle.textContent = wasCancelled
      ? `快速 AOT ${modeText} 編譯已由使用者中斷 (${success}/${total} 完成)`
      : `已完成所有 verify 應用的 ${modeText} 編譯與狀態同步`;
  }

  if (el.fastAotResultList) {
    el.fastAotResultList.innerHTML = results
      .map(
        (r) => `
        <div class="flex items-center justify-between p-2 rounded-lg ${r.success ? 'bg-emerald-500/5' : 'bg-rose-500/5'} border border-slate-200/40 dark:border-slate-800/40">
          <div class="min-w-0 pr-2 flex-1">
            <span class="font-medium text-slate-800 dark:text-slate-200 truncate block">${escapeHtml(r.displayName)}</span>
            <div class="flex items-center gap-1 min-w-0">
              <span class="text-[10px] text-slate-400 font-mono truncate block min-w-0">${escapeHtml(r.packageName)}</span>
              ${createGoogleSearchLink(r.packageName)}
            </div>
          </div>
          <div class="flex items-center gap-2 shrink-0">
            <span class="px-1.5 py-0.5 rounded text-[10px] bg-slate-200 dark:bg-slate-700 text-slate-600 dark:text-slate-300 font-mono">${r.oldStatus}</span>
            <span class="text-slate-400 text-xs">➔</span>
            <span class="px-1.5 py-0.5 rounded text-[10px] font-mono font-bold ${r.success ? 'bg-emerald-500/20 text-emerald-600 dark:text-emerald-300' : 'bg-rose-500/20 text-rose-600 dark:text-rose-300'}">${r.newStatus}</span>
            <span class="text-[10px] text-slate-400 font-mono">${r.duration}</span>
          </div>
        </div>
      `
      )
      .join('');
  }

  openModalDialog(el.fastAotResultModal);
}

function closeFastAotResultModal() {
  closeModalDialog(el.fastAotResultModal);
}

/* ---------------- Profile Inspection & Dynamic Mode (Issue #5) ---------------- */

async function handleCheckSingleAppProfile(packageName, buttonEl) {
  if (!state.connectedDevice) {
    showToast('尚未連線', '請先連線至 Android 裝置或啟動示範模式。', 'warning');
    return;
  }
  if (state.isBatchRunning || state.isBgDexoptRunning) {
    showToast('系統忙碌中', '目前有批次或背景任務進行中，請稍候。', 'warning');
    return;
  }

  const app = findApp(packageName);
  if (!app) return;

  if (buttonEl) {
    buttonEl.innerHTML = `${ICONS.spinner} <span>檢查中...</span>`;
    buttonEl.disabled = true;
  }

  appendTerminalLog(`\n[Profile 檢查] 開始檢查 ${app.displayName} (${packageName}) 之 Profile 熱點資料...\n`);

  try {
    const res = await adbController.checkAppProfile(packageName, {
      currentStatus: app.status,
      currentReason: app.reason,
      onOutput: (chunk) => appendTerminalLog(chunk),
    });

    app.hasProfile = res.hasProfile;
    app.profileLines = res.lineCount;
    app.overrideMode = res.hasProfile ? 'speed-profile' : 'speed';

    const lineDesc = typeof res.lineCount === 'number' && res.lineCount > 0 ? ` (${res.lineCount} 行)` : (res.source === 'dumpsys' ? ' (系統狀態已生效)' : '');
    const statusMsg = res.hasProfile
      ? `已檢測到 Profile 熱點${lineDesc}，已配置為 speed-profile 編譯。`
      : `未檢測到可用 Profile (0 行)，已自動切換為 speed 編譯以避免退回 verify。`;

    appendTerminalLog(`[Profile 檢查] ${app.displayName}: ${statusMsg}\n`);
    showToast('Profile 檢查完成', `${app.displayName}：${res.hasProfile ? `有熱點資料${lineDesc} (speed-profile)` : '無熱點資料 (自動轉為 speed)'}`, res.hasProfile ? 'success' : 'info');
  } catch (err) {
    appendTerminalLog(`❌ [Profile 檢查] ${app.displayName} 檢查失敗: ${err.message}\n`);
    showToast('檢查失敗', err.message, 'error');
  } finally {
    if (state.sortOrder === 'profile_ready_first' || state.sortOrder === 'profile_none_first') {
      applySortOrder();
      renderAppGrids();
    } else {
      updateAppCardInDom(app);
    }
  }
}

function openCheckProfileModal() {
  if (!state.connectedDevice) {
    showToast('尚未連線', '請先連線至 Android 裝置或啟動示範模式。', 'warning');
    return;
  }
  if (state.isBatchRunning || state.isBgDexoptRunning) {
    showToast('系統忙碌中', '目前已有批次或背景任務正在執行中。', 'warning');
    return;
  }
  updatePillCounts();
  openModalDialog(el.checkProfileConfirmModal);
}

function closeCheckProfileModal() {
  closeModalDialog(el.checkProfileConfirmModal);
}

async function handleStartBatchCheckProfile() {
  closeCheckProfileModal();
  if (state.isBatchRunning || !state.connectedDevice) return;

  const scopeRadio = document.querySelector('input[name="checkProfileScope"]:checked');
  const scope = scopeRadio ? scopeRadio.value : 'frequently_used';

  let targets = [];
  if (scope === 'frequently_used') {
    targets = state.apps.frequentlyUsed.filter((a) => !a.isCannotAot);
  } else if (scope === 'user') {
    const seen = new Set();
    targets = [...state.apps.frequentlyUsed, ...state.apps.general].filter((a) => {
      if (a.isCannotAot || a.isSystem || seen.has(a.packageName)) return false;
      seen.add(a.packageName);
      return true;
    });
  } else {
    const seen = new Set();
    targets = [...state.apps.frequentlyUsed, ...state.apps.general].filter((a) => {
      if (a.isCannotAot || seen.has(a.packageName)) return false;
      seen.add(a.packageName);
      return true;
    });
  }

  if (targets.length === 0) {
    showToast('無符合目標', '所選範圍內無可檢查之應用程式。', 'warning');
    return;
  }

  state.isBatchRunning = true;
  setLogDrawer(true);

  // UI state updates
  el.batchProgressBarContainer?.classList.remove('hidden');
  if (el.batchProgressTitle) {
    const scopeLabel = scope === 'frequently_used' ? '常用' : scope === 'user' ? '使用者安裝' : '全部';
    el.batchProgressTitle.textContent = `檢查 App Profile 熱點資料中 (${scopeLabel}範圍)`;
  }
  el.btnFastAot?.setAttribute('disabled', 'true');
  el.btnBatchSpeed?.setAttribute('disabled', 'true');
  el.btnBatchSpeedProfile?.setAttribute('disabled', 'true');
  el.btnBatchCheckProfile?.setAttribute('disabled', 'true');
  el.btnTriggerBgDexopt?.setAttribute('disabled', 'true');
  el.btnCancelBatch?.classList.remove('hidden');

  let withProfileCount = 0;
  let withoutProfileCount = 0;
  const startTime = Date.now();

  appendTerminalLog(`\n========== 開始批次檢查 Profile 熱點資料 (目標數: ${targets.length}, 範圍: ${scope}) ==========\n`);

  for (let i = 0; i < targets.length; i++) {
    if (!state.isBatchRunning) {
      appendTerminalLog(`\n⚠️ 批次 Profile 檢查已由使用者中斷。\n`);
      showToast('Profile 檢查已中斷', `已執行 ${i}/${targets.length} 個應用程式。`, 'warning');
      break;
    }

    const app = targets[i];
    const pct = Math.round(((i + 1) / targets.length) * 100);

    if (el.batchProgressCount) el.batchProgressCount.textContent = `[${i + 1}/${targets.length}] (${pct}%)`;
    setBatchProgressValue(pct);
    if (el.batchProgressCurrentApp) el.batchProgressCurrentApp.textContent = `正在檢查 Profile [${i + 1}/${targets.length}]: ${app.displayName} (${app.packageName})`;

    try {
      const res = await adbController.checkAppProfile(app.packageName, {
        currentStatus: app.status,
        currentReason: app.reason,
        onOutput: (chunk) => appendTerminalLog(chunk),
      });
      app.hasProfile = res.hasProfile;
      app.profileLines = res.lineCount;
      app.overrideMode = res.hasProfile ? 'speed-profile' : 'speed';

      if (res.hasProfile) {
        withProfileCount++;
      } else {
        withoutProfileCount++;
      }
    } catch (err) {
      appendTerminalLog(`❌ [${app.packageName}] Profile 檢查失敗: ${err.message}\n`);
    } finally {
      updateAppCardInDom(app);
    }
  }

  const totalDuration = ((Date.now() - startTime) / 1000).toFixed(1);
  const wasCancelled = !state.isBatchRunning;
  appendTerminalLog(`\n========== Profile 檢查${wasCancelled ? '已中斷' : '完成'} (有 Profile: ${withProfileCount}, 無 Profile: ${withoutProfileCount}, 總耗時: ${totalDuration}s) ==========\n`);

  state.isBatchRunning = false;
  el.btnFastAot?.removeAttribute('disabled');
  el.btnBatchSpeed?.removeAttribute('disabled');
  el.btnBatchSpeedProfile?.removeAttribute('disabled');
  el.btnBatchCheckProfile?.removeAttribute('disabled');
  el.btnTriggerBgDexopt?.removeAttribute('disabled');
  el.btnCancelBatch?.classList.add('hidden');

  // 如果當前選取的排序是 Profile 相關排序，於完成後重新排序卡片網格
  if (state.sortOrder === 'profile_ready_first' || state.sortOrder === 'profile_none_first') {
    applySortOrder();
    renderAppGrids();
  }

  setTimeout(() => {
    if (!state.isBatchRunning) {
      el.batchProgressBarContainer?.classList.add('hidden');
    }
  }, 3500);

  if (!wasCancelled) {
    showToast('Profile 檢查完成', `共檢查 ${targets.length} 個應用程式：${withProfileCount} 個有熱點 (speed-profile)，${withoutProfileCount} 個無熱點 (speed)。`, 'success');
  }
}

/* ---------------- Force Stop Actions ---------------- */

function openSingleForceStopModal(packageName, displayName) {
  state.pendingForceStop = { mode: 'single', packageName, displayName };

  if (el.forceStopModalTitle) {
    el.forceStopModalTitle.textContent = `強制停止「${displayName}」？`;
  }
  if (el.forceStopTargetPkg) {
    el.forceStopTargetPkg.textContent = packageName;
  }
  if (el.forceStopGoogleSearchLink) {
    if (packageName) {
      el.forceStopGoogleSearchLink.href = `https://www.google.com/search?q=${encodeURIComponent(packageName)}`;
      el.forceStopGoogleSearchLink.title = `在 Google 搜尋此套件名稱 (${packageName})`;
      el.forceStopGoogleSearchLink.setAttribute('aria-label', `在 Google 搜尋 ${packageName}`);
      el.forceStopGoogleSearchLink.classList.remove('hidden');
    } else {
      el.forceStopGoogleSearchLink.classList.add('hidden');
    }
  }
  if (el.forceStopModalDesc) {
    el.forceStopModalDesc.innerHTML = `
      強制停止將透過 <code class="px-1 py-0.5 bg-rose-200/50 dark:bg-rose-900/50 rounded font-mono text-[11px]">am force-stop ${packageName}</code> 立即終止該應用的所有進行中處理程序與背景服務，未儲存的內容可能遺失。下次開啟時，系統將重新載入最新編譯的 AOT 最佳化機器碼。
    `;
  }
  el.forceStopScopeContainer?.classList.add('hidden');
  openModalDialog(el.forceStopConfirmModal, resetForceStopModalState);
}

function resetForceStopModalState() {
  el.forceStopGoogleSearchLink?.classList.add('hidden');
  state.pendingForceStop = null;
}

function openBatchForceStopModal() {
  if (state.isBatchRunning || state.isBgDexoptRunning) return;
  if (queueManager.pendingCount > 0) {
    showToast('佇列進行中', '目前尚有 App AOT 佇列在執行中，請等待完成後再執行批次強制停止。', 'warning');
    return;
  }
  state.pendingForceStop = { mode: 'batch' };

  if (el.forceStopModalTitle) {
    el.forceStopModalTitle.textContent = '批次強制停止應用程式？';
  }
  if (el.forceStopTargetPkg) {
    el.forceStopTargetPkg.textContent = '執行指令: am force-stop <package>';
  }
  el.forceStopGoogleSearchLink?.classList.add('hidden');
  if (el.forceStopModalDesc) {
    el.forceStopModalDesc.innerHTML = `
      批次強制停止將依所選範圍，逐一終止應用程式的所有背景處理程序與快取服務。這能確保剛編譯完畢的 AOT 最佳化機器碼在下次啟動時被立即重新載入。
    `;
  }
  el.forceStopScopeContainer?.classList.remove('hidden');
  openModalDialog(el.forceStopConfirmModal, resetForceStopModalState);
}

function closeForceStopModal() {
  el.forceStopGoogleSearchLink?.classList.add('hidden');
  state.pendingForceStop = null;
  closeModalDialog(el.forceStopConfirmModal);
}

async function handleConfirmForceStop() {
  const pending = state.pendingForceStop;
  closeForceStopModal();
  if (!pending) return;

  if (pending.mode === 'single') {
    const { packageName, displayName } = pending;
    try {
      await adbController.forceStopApp(packageName, {
        onOutput: (chunk) => appendTerminalLog(chunk),
      });
      showToast('成功強制停止', `已終止「${displayName}」之所有進行中處理程序與背景服務。`, 'info');
    } catch (err) {
      showToast('強制停止失敗', err.message, 'error');
    }
    return;
  }

  if (pending.mode === 'batch') {
    const scopeEl = document.querySelector('input[name="forceStopScope"]:checked');
    const scope = scopeEl ? scopeEl.value : 'user';

    const allApps = [...state.apps.frequentlyUsed, ...state.apps.general, ...state.apps.cannotAot];
    const targets = scope === 'user'
      ? allApps.filter((a) => !a.isSystem && !a.isCannotAot)
      : allApps.filter((a) => !a.isCannotAot);

    if (targets.length === 0) {
      showToast('無目標應用', '選定範圍內無可強制停止的應用程式。', 'warning');
      return;
    }

    appendTerminalLog(`\n========== 開始批次強制停止應用程式 (範圍: ${scope}, 總數: ${targets.length}) ==========\n`);
    let count = 0;

    for (const app of targets) {
      try {
        await adbController.forceStopApp(app.packageName, {
          onOutput: (chunk) => appendTerminalLog(chunk),
        });
        count++;
      } catch (err) {
        appendTerminalLog(`❌ [${app.packageName}] 強制停止失敗: ${err.message}\n`);
      }
    }

    appendTerminalLog(`\n========== 批次強制停止完成 (已終止 ${count} 個應用) ==========\n`);
    showToast('批次強制停止完成', `已成功強制停止 ${count} 個應用程式。`, 'info');
  }
}

/* ---------------- Global System bg-dexopt-job ---------------- */

el.btnTriggerBgDexopt.addEventListener('click', async () => {
  if (state.isBgDexoptRunning || state.isBatchRunning) return;
  if (queueManager.pendingCount > 0) {
    showToast('佇列進行中', '目前尚有 App AOT 佇列在執行中，請等待完成後再啟動系統背景最佳化。', 'warning');
    return;
  }
  state.isBgDexoptRunning = true;

  el.btnTriggerBgDexopt.disabled = true;
  el.bgDexoptBtnText.textContent = '系統背景最佳化執行中...';
  el.btnCancelBgDexopt.classList.remove('hidden');

  // Auto-open terminal drawer so user can monitor progress
  setLogDrawer(true);

  try {
    await adbController.triggerBgDexoptJob({
      onOutput: (chunk) => appendTerminalLog(chunk),
    });
    showToast('背景最佳化完成', '系統全域 bg-dexopt-job 已執行完畢，正在重新整理清單...', 'info');
    await startAppScan();
  } catch (err) {
    showToast('背景最佳化錯誤', err.message, 'error');
  } finally {
    state.isBgDexoptRunning = false;
    el.btnTriggerBgDexopt.disabled = false;
    el.bgDexoptBtnText.textContent = 'Trigger System bg-dexopt-job';
    el.btnCancelBgDexopt.classList.add('hidden');
  }
});

el.btnCancelBgDexopt.addEventListener('click', async () => {
  try {
    await adbController.cancelBgDexoptJob();
    showToast('中斷請求', '已發送中斷 bg-dexopt-job 指令。', 'warning');
  } catch (err) {
    showToast('中斷失敗', err.message, 'error');
  }
});

/* ---------------- AOT Queue Management UI ---------------- */

function updateQueueUi(items = queueManager.items) {
  const activeCount = queueManager.activeCount;
  const waitingCount = queueManager.waitingCount;
  const pendingCount = queueManager.pendingCount;

  // Header badge
  if (el.queueBadge) {
    el.queueBadge.textContent = `${pendingCount}`;
    if (pendingCount > 0) {
      el.queueBadge.classList.remove('hidden');
    } else {
      el.queueBadge.classList.add('hidden');
    }
  }

  // Floating banner
  if (el.queueFloatingBanner) {
    if (pendingCount > 0) {
      el.queueFloatingBanner.classList.remove('hidden');
      if (el.queueFloatingText) {
        const runningItem = items.find((i) => i.status === 'running');
        const runningText = runningItem ? `正在編譯 [${runningItem.displayName}]` : `${activeCount} 個執行中`;
        el.queueFloatingText.textContent = `AOT 佇列：${runningText}${waitingCount > 0 ? `，${waitingCount} 個等待中` : ''}`;
      }
    } else {
      el.queueFloatingBanner.classList.add('hidden');
    }
  }

  // Modal Counter Grid
  if (el.queueStatRunning) el.queueStatRunning.textContent = `${activeCount}`;
  if (el.queueStatWaiting) el.queueStatWaiting.textContent = `${waitingCount}`;
  if (el.queueStatCompleted) el.queueStatCompleted.textContent = `${items.filter((i) => i.status === 'completed').length}`;
  if (el.queueStatFailed) el.queueStatFailed.textContent = `${items.filter((i) => i.status === 'failed' || i.status === 'cancelled').length}`;

  // Disable "Cancel All Pending" if 0 waiting
  if (el.btnCancelAllPendingQueue) {
    el.btnCancelAllPendingQueue.disabled = waitingCount === 0;
  }

  // Render Table
  if (el.queueTableBody) {
    if (items.length === 0) {
      el.queueTableBody.innerHTML = '';
      el.queueEmptyState?.classList.remove('hidden');
    } else {
      el.queueEmptyState?.classList.add('hidden');
      el.queueTableBody.innerHTML = items
        .map((item) => {
          let statusBadge = '';
          if (item.status === 'running') {
            statusBadge = `<span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-cyan-500/15 text-cyan-600 dark:text-cyan-400 border border-cyan-500/30 font-mono"><span class="w-1.5 h-1.5 rounded-full bg-cyan-500 animate-pulse"></span>執行中</span>`;
          } else if (item.status === 'waiting') {
            statusBadge = `<span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-amber-500/15 text-amber-600 dark:text-amber-400 border border-amber-500/30 font-mono">⏳ 等待中</span>`;
          } else if (item.status === 'completed') {
            statusBadge = `<span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border border-emerald-500/30 font-mono">✅ 已完成</span>`;
          } else if (item.status === 'cancelled') {
            statusBadge = `<span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-slate-200 dark:bg-slate-700 text-slate-600 dark:text-slate-400 font-mono">已取消</span>`;
          } else {
            statusBadge = `<span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-rose-500/15 text-rose-600 dark:text-rose-400 border border-rose-500/30 font-mono" title="${escapeHtml(item.error || '')}">❌ 失敗</span>`;
          }

          let actionCell = '';
          if (item.status === 'waiting') {
            actionCell = `
              <button
                data-cancel-queue-id="${item.id}"
                data-cancel-pkg="${item.packageName}"
                class="btn-cancel-queue-item px-2 py-1 rounded text-[11px] text-rose-500 hover:text-rose-400 hover:bg-rose-500/10 transition-colors cursor-pointer"
              >
                取消
              </button>
            `;
          } else if (item.status === 'failed' && item.error) {
            actionCell = `<span class="text-[10px] text-rose-400 font-mono truncate max-w-[120px] inline-block" title="${escapeHtml(item.error)}">${escapeHtml(item.error)}</span>`;
          } else {
            actionCell = `<span class="text-slate-400 text-[10px]">-</span>`;
          }

          const typeBadge = item.isSystem
            ? `<span class="px-1.5 py-0.5 rounded text-[10px] font-medium bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300 border border-amber-300 dark:border-amber-700/60 shrink-0" title="${escapeHtml(item.path || '系統預載應用')}">系統預載</span>`
            : `<span class="px-1.5 py-0.5 rounded text-[10px] font-medium bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300 border border-emerald-300 dark:border-emerald-700/60 shrink-0" title="${escapeHtml(item.path || '使用者安裝應用')}">使用者安裝</span>`;

          return `
            <tr class="hover:bg-slate-100/50 dark:hover:bg-slate-800/40 transition-colors">
              <td class="py-2.5 px-3 whitespace-nowrap">${statusBadge}</td>
              <td class="py-2.5 px-3 min-w-0">
                <div class="font-medium text-slate-900 dark:text-slate-100 truncate flex items-center gap-1.5">
                  <span class="truncate">${escapeHtml(item.displayName)}</span>
                  ${typeBadge}
                </div>
                <div class="text-[10px] text-slate-400 font-mono truncate flex items-center gap-1" title="${escapeHtml(item.path || item.packageName)}">
                  <span class="truncate min-w-0">${escapeHtml(item.packageName)}</span>
                  ${createGoogleSearchLink(item.packageName)}
                </div>
              </td>
              <td class="py-2.5 px-3 whitespace-nowrap">
                <span class="px-1.5 py-0.5 rounded text-[10px] bg-slate-200 dark:bg-slate-700 font-mono text-slate-700 dark:text-slate-300">${item.mode}</span>
              </td>
              <td class="py-2.5 px-3 whitespace-nowrap font-mono text-[11px]">
                ${item.transition ? `<span class="px-1.5 py-0.5 rounded bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-300 font-semibold">${escapeHtml(item.transition)}</span>` : '<span class="text-slate-400">-</span>'}
              </td>
              <td class="py-2.5 px-3 whitespace-nowrap text-slate-500 dark:text-slate-400 font-mono text-[11px]">
                ${item.duration || (item.status === 'running' ? '<span class="text-cyan-500">計算中...</span>' : '-')}
              </td>
              <td class="py-2.5 px-3 whitespace-nowrap text-right">
                ${actionCell}
              </td>
            </tr>
          `;
        })
        .join('');

      // Bind cancel buttons
      el.queueTableBody.querySelectorAll('.btn-cancel-queue-item').forEach((btn) => {
        btn.addEventListener('click', () => {
          const id = parseInt(btn.dataset.cancelQueueId, 10);
          const pkg = btn.dataset.cancelPkg;
          queueManager.cancelItem(id);
          const allApps = [...state.apps.frequentlyUsed, ...state.apps.general, ...state.apps.cannotAot];
          const app = allApps.find((a) => a.packageName === pkg);
          if (app) updateAppCardInDom(app);
          showToast('已取消佇列', `[${app?.displayName || pkg}] 已從 AOT 佇列中取消。`, 'warning');
        });
      });
    }
  }
}

function openQueueModal() {
  updateQueueUi();
  openModalDialog(el.queueStatusModal);
}

function closeQueueModal() {
  closeModalDialog(el.queueStatusModal);
}

/* ---------------- AOT Queue Listeners ---------------- */

el.btnOpenQueueModal?.addEventListener('click', openQueueModal);
el.btnViewQueueFromBanner?.addEventListener('click', openQueueModal);
el.btnCloseQueueModal?.addEventListener('click', closeQueueModal);
el.btnCloseQueueModalHeader?.addEventListener('click', closeQueueModal);

el.btnCancelAllPendingQueue?.addEventListener('click', () => {
  const count = queueManager.cancelAllPending();
  if (count > 0) {
    showToast('已取消等待任務', `已取消佇列中 ${count} 個等待中的 AOT 任務。`, 'warning');
    renderAppGrids();
  }
});

el.btnClearFinishedQueue?.addEventListener('click', () => {
  queueManager.clearFinished();
  showToast('已清除紀錄', '已清空已完成與已取消的歷史任務紀錄。', 'info');
});

el.btnClearAllQueue?.addEventListener('click', () => {
  queueManager.clearAll();
  showToast('已清空佇列', 'AOT 執行佇列所有歷史記錄已全數清除。', 'info');
});

/* ---------------- Fast AOT Listeners ---------------- */

el.btnFastAot?.addEventListener('click', openFastAotModal);
el.btnCancelFastAotModal?.addEventListener('click', closeFastAotModal);
el.btnConfirmFastAotModal?.addEventListener('click', handleStartFastAot);
el.btnCloseFastAotResultModal?.addEventListener('click', closeFastAotResultModal);
document.querySelectorAll('input[name="fastAotMode"]').forEach((radio) => {
  radio.addEventListener('change', (e) => {
    if (e.target.checked) {
      updateFastAotModalMode(e.target.value);
    }
  });
});

/* ---------------- Batch Compile Listeners ---------------- */

el.btnBatchSpeedProfile?.addEventListener('click', () => openBatchModal('speed-profile'));
el.btnBatchSpeed?.addEventListener('click', () => openBatchModal('speed'));
el.btnCancelBatchModal?.addEventListener('click', closeBatchModal);
el.btnConfirmBatchModal?.addEventListener('click', handleStartBatch);
el.btnCancelBatch?.addEventListener('click', handleCancelBatch);
el.btnStopBatchProgress?.addEventListener('click', handleCancelBatch);
document.querySelectorAll('input[name="batchMethod"]').forEach((radio) => {
  radio.addEventListener('change', (e) => {
    if (e.target.checked) {
      state.batchMethod = e.target.value;
      updateBatchModalPreview();
    }
  });
});
document.querySelectorAll('input[name="batchScope"]').forEach((radio) => {
  radio.addEventListener('change', () => {
    updateBatchModalPreview();
  });
});

/* ---------------- Force Stop Listeners ---------------- */

el.btnBatchForceStop?.addEventListener('click', openBatchForceStopModal);
el.btnCancelForceStopModal?.addEventListener('click', closeForceStopModal);
el.btnConfirmForceStopModal?.addEventListener('click', handleConfirmForceStop);

/* ---------------- Check Profile Listeners (Issue #5) ---------------- */

el.btnBatchCheckProfile?.addEventListener('click', openCheckProfileModal);
el.btnCancelCheckProfileModal?.addEventListener('click', closeCheckProfileModal);
el.btnConfirmCheckProfileModal?.addEventListener('click', handleStartBatchCheckProfile);

/* ---------------- Search & Filter Pills ---------------- */

el.searchInput.addEventListener('input', (e) => {
  state.searchQuery = e.target.value;
  if (state.searchQuery) {
    el.btnClearSearch.classList.remove('hidden');
  } else {
    el.btnClearSearch.classList.add('hidden');
  }
  renderAppGrids();
});

el.btnClearSearch.addEventListener('click', () => {
  el.searchInput.value = '';
  state.searchQuery = '';
  el.btnClearSearch.classList.add('hidden');
  renderAppGrids();
});

el.filterPills.forEach((pill) => {
  pill.addEventListener('click', () => {
    el.filterPills.forEach((p) => {
      p.classList.remove('active');
      p.setAttribute('aria-selected', 'false');
    });
    pill.classList.add('active');
    pill.setAttribute('aria-selected', 'true');
    state.currentFilter = pill.dataset.filter;
    renderAppGrids();
  });
});

el.sortSelect?.addEventListener('change', (e) => {
  applySortOrder(e.target.value);
  renderAppGrids();
});

el.btnReapplySort?.addEventListener('click', () => {
  applySortOrder(el.sortSelect ? el.sortSelect.value : state.sortOrder);
  renderAppGrids();
  const selectedOption = el.sortSelect?.options[el.sortSelect.selectedIndex];
  const selectedText = selectedOption ? selectedOption.text : '目前排序';
  showToast('已重新排序', `已依「${selectedText}」重新排列所有卡片。`, 'info');
});

/* ---------------- Offline Support & Service Worker (Issue #1) ---------------- */

function initOfflineSupport() {
  function updateOnlineStatus() {
    const isOnline = navigator.onLine;
    if (el.offlineIndicatorBadge) {
      if (!isOnline) {
        el.offlineIndicatorBadge.classList.remove('hidden');
      } else {
        el.offlineIndicatorBadge.classList.add('hidden');
      }
    }
  }

  window.addEventListener('online', () => {
    updateOnlineStatus();
    showToast('網路已連線', '已偵測到網際網路連線。', 'info');
  });

  window.addEventListener('offline', () => {
    updateOnlineStatus();
    showToast('已進入離線模式', '目前無網際網路連線，WebUSB 本機傳輸運作正常。', 'warning');
  });

  updateOnlineStatus();

  // Register Service Worker for offline PWA operation
  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
      navigator.serviceWorker
        .register('./sw.js')
        .then((reg) => {
          reg.addEventListener('updatefound', () => {
            const installing = reg.installing;
            installing?.addEventListener('statechange', () => {
              if (installing.state === 'installed' && navigator.serviceWorker.controller) {
                console.log('[SW] New version available, cached for offline use.');
              }
            });
          });
        })
        .catch((err) => {
          console.warn('[SW] Registration failed:', err);
        });
    });
  }
}

/* ---------------- Application Version Display ---------------- */

function renderAppVersion() {
  const formatted = getFormattedVersion();
  const versionEls = document.querySelectorAll('#appVersion, #footerVersion, [data-app-version]');
  versionEls.forEach((item) => {
    item.textContent = formatted;
  });
}

/* ---------------- Advanced Compiler Options Panel ---------------- */

function updateAdvancedBadge() {
  let count = 0;
  if (state.compilerReason !== 'default') count++;
  if (state.checkProfFalse) count++;
  if (state.clearProfile) count++;
  if (state.rootExpert.enabled) count++;

  if (el.advancedOptionsBadge) {
    if (count > 0) {
      el.advancedOptionsBadge.textContent = `${count} 項已客製`;
      el.advancedOptionsBadge.classList.remove('hidden');
    } else {
      el.advancedOptionsBadge.classList.add('hidden');
    }
  }
}

function updateAdvancedCpuHint() {
  if (!el.advancedCpuHintText) return;
  const hint = formatCpuConfigSummary(state.systemProps, state.compilerReason);
  el.advancedCpuHintText.textContent = hint;
}

el.btnToggleAdvancedOptions?.addEventListener('click', () => {
  const isHidden = el.advancedOptionsPanel.classList.toggle('hidden');
  el.advancedOptionsChevron?.classList.toggle('rotate-180', !isHidden);
  el.btnToggleAdvancedOptions.setAttribute('aria-expanded', String(!isHidden));
});

document.querySelectorAll('.btn-reason-select').forEach((btn) => {
  btn.addEventListener('click', () => {
    state.compilerReason = btn.dataset.reason || 'default';
    document.querySelectorAll('.btn-reason-select').forEach((b) => {
      if (b.dataset.reason === state.compilerReason) {
        b.className = 'btn-reason-select active px-2.5 py-1.5 rounded-lg border border-cyan-500 bg-cyan-500/10 text-cyan-800 dark:text-cyan-200 text-center font-medium transition-all cursor-pointer';
      } else {
        b.className = 'btn-reason-select px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-center font-medium transition-all cursor-pointer hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-300';
      }
    });
    updateAdvancedBadge();
    updateAdvancedCpuHint();
  });
});

el.chkCheckProfFalse?.addEventListener('change', (e) => {
  state.checkProfFalse = Boolean(e.target.checked);
  updateAdvancedBadge();
});

el.chkClearProfile?.addEventListener('change', (e) => {
  state.clearProfile = Boolean(e.target.checked);
  updateAdvancedBadge();
});

/* ---------------- Device Props Modal ---------------- */

async function openDevicePropsModal() {
  if (!state.connectedDevice) {
    showToast('尚未連線', '請先連線至 Android 裝置或開啟示範模式。', 'warning');
    return;
  }
  openModalDialog(el.devicePropsModal);
  await loadDeviceProps();
}

function closeDevicePropsModal() {
  closeModalDialog(el.devicePropsModal);
}

async function loadDeviceProps() {
  try {
    const props = await adbController.getDexoptSystemProps();
    state.systemProps = props;

    if (el.dpDefaultThreads) el.dpDefaultThreads.textContent = props.threads ? `${props.threads} (自訂)` : '8 (系統預設)';
    if (el.dpDefaultCpuSet) el.dpDefaultCpuSet.textContent = props.cpuSet || '全部核心 (未受限)';
    if (el.dpBgThreads) el.dpBgThreads.textContent = props.bgDexoptThreads ? `${props.bgDexoptThreads} (背景節能)` : '4 (背景預設)';
    if (el.dpBgCpuSet) el.dpBgCpuSet.textContent = props.bgDexoptCpuSet || '小核心 (節能遮罩)';
    if (el.dpBootThreads) el.dpBootThreads.textContent = props.bootImageThreads || '-';
    if (el.dpImageThreads) el.dpImageThreads.textContent = props.imageThreads || '-';
    if (el.dpDex2oatFilter) el.dpDex2oatFilter.textContent = props.dex2oatFilter || 'speed-profile';
    if (el.dpExtraFlags) el.dpExtraFlags.textContent = props.extraFlags || '無自訂 flags';

    if (el.dpPmFiltersList) {
      const entries = Object.entries(props.pmDexopt || {});
      if (entries.length === 0) {
        el.dpPmFiltersList.innerHTML = '<div class="text-slate-400 p-2 text-center text-xs">無自訂 pm.dexopt 設定</div>';
      } else {
        el.dpPmFiltersList.innerHTML = entries
          .map(([k, v]) => `
            <div class="flex items-center justify-between py-1 border-b border-slate-200/50 dark:border-slate-800/50 last:border-0">
              <span class="font-mono text-slate-500">${escapeHtml(k)}</span>
              <span class="font-mono font-semibold text-cyan-600 dark:text-cyan-400">${escapeHtml(v)}</span>
            </div>
          `)
          .join('');
      }
    }

    updateAdvancedCpuHint();
  } catch (err) {
    showToast('讀取硬體參數失敗', err.message, 'error');
  }
}

el.btnOpenDevicePropsModal?.addEventListener('click', openDevicePropsModal);
el.btnOpenDevicePropsQuick?.addEventListener('click', openDevicePropsModal);
el.btnCloseDevicePropsModal?.addEventListener('click', closeDevicePropsModal);
el.btnCloseDevicePropsModalHeader?.addEventListener('click', closeDevicePropsModal);
el.btnRefreshDeviceProps?.addEventListener('click', async () => {
  await loadDeviceProps();
  showToast('硬體參數已更新', '已重新讀取裝置最新 dex2oat 屬性。', 'info');
});

/* ---------------- Split APK & Profile Workflow Modal ---------------- */

function openSplitModal(packageName) {
  const app = findApp(packageName);
  if (!app) return;
  state.pendingSplitApp = app;

  if (el.splitModalPkg) {
    el.splitModalPkg.textContent = `${app.displayName} (${app.packageName})`;
  }
  const splits = app.splits || [];
  if (el.splitCountBadge) {
    el.splitCountBadge.textContent = `${splits.length} 個模組`;
  }

  if (el.splitListContainer) {
    if (splits.length === 0) {
      el.splitListContainer.innerHTML = `
        <div class="py-4 text-center text-slate-400 text-xs">
          此應用無獨立 Split APK 模組 (為單一 Base APK)。<br>
          您仍可使用上方按鈕進行 Profile 洗白與重建工作流。
        </div>
      `;
    } else {
      el.splitListContainer.innerHTML = splits
        .map((s, idx) => {
          const splitId = s.splitName || s.name;
          const statusText = s.status || 'unknown';
          const isCompiled = statusText === 'speed' || statusText === 'speed-profile' || statusText === 'everything';
          return `
            <label class="flex items-center justify-between p-2 rounded-lg border border-slate-200 dark:border-slate-800 hover:bg-slate-100/60 dark:hover:bg-slate-800/60 cursor-pointer transition-colors">
              <div class="flex items-center gap-2 min-w-0 flex-1">
                <input type="radio" name="splitSelection" value="${escapeHtml(splitId)}" ${idx === 0 ? 'checked' : ''} class="text-purple-600 focus:ring-purple-500">
                <div class="min-w-0">
                  <span class="font-mono font-medium text-slate-800 dark:text-slate-200 block truncate">${escapeHtml(splitId)}</span>
                  <span class="text-[10px] text-slate-400 font-mono block truncate">${escapeHtml(s.name || s.fileName || '')}</span>
                </div>
              </div>
              <span class="px-1.5 py-0.5 rounded text-[10px] font-mono font-semibold ${isCompiled ? 'bg-emerald-500/20 text-emerald-600 dark:text-emerald-400' : 'bg-amber-500/20 text-amber-600 dark:text-amber-400'}">
                ${statusText}
              </span>
            </label>
          `;
        })
        .join('');
    }
  }

  openModalDialog(el.splitModal, () => {
    state.pendingSplitApp = null;
  });
}

function closeSplitModal() {
  state.pendingSplitApp = null;
  closeModalDialog(el.splitModal);
}

el.btnCloseSplitModal?.addEventListener('click', closeSplitModal);
el.btnCloseSplitModalHeader?.addEventListener('click', closeSplitModal);

el.btnClearAndReprofile?.addEventListener('click', () => {
  const app = state.pendingSplitApp;
  if (!app) return;
  closeSplitModal();

  appendTerminalLog(`\n[Profile 洗白] 正在對 ${app.displayName} (${app.packageName}) 下達 -c -m verify...\n`);
  showToast('Profile 重置中', `正在清除 [${app.displayName}] 的 Profile，並重新編譯為 verify...`, 'info');

  const options = {
    clearProfile: true,
  };
  const res = queueManager.enqueue(app, 'verify', options);
  if (!res.success && res.reason === 'already_queued') {
    showToast('已在佇列中', `[${app.displayName}] 已在佇列中。`, 'warning');
  }
});

el.btnCompileSelectedSplit?.addEventListener('click', () => {
  const app = state.pendingSplitApp;
  if (!app) return;
  const selectedRadio = document.querySelector('input[name="splitSelection"]:checked');
  if (!selectedRadio) {
    showToast('請選擇模組', '請先選擇要獨立編譯的 Split 模組。', 'warning');
    return;
  }
  const splitName = selectedRadio.value;
  closeSplitModal();

  const options = {
    split: splitName,
  };
  if (state.compilerReason !== 'default') options.compilerReason = state.compilerReason;
  if (state.checkProfFalse) options.checkProfFalse = true;

  const targetMode = state.dexoptMode;
  appendTerminalLog(`\n[Split 編譯] 將 Split 模組 [${splitName}] 排入編譯佇列 (App: ${app.displayName}, 模式: ${targetMode})...\n`);
  const res = queueManager.enqueue(app, targetMode, options);
  if (!res.success && res.reason === 'already_queued') {
    showToast('已在佇列中', `[${app.displayName}] 已在佇列中。`, 'warning');
  } else {
    showToast('已排入佇列', `已將 Split 模組 [${splitName}] 排入 AOT 佇列。`, 'info');
  }
});

/* ---------------- Root Expert Mode Tuning Modal ---------------- */

async function openRootModal() {
  if (!state.connectedDevice) {
    showToast('尚未連線', '請先連線至 Android 裝置或開啟示範模式。', 'warning');
    return;
  }
  openModalDialog(el.rootExpertModal);
  await probeRootStatus();
}

function closeRootModal() {
  closeModalDialog(el.rootExpertModal);
}

async function probeRootStatus() {
  if (el.rootStatusText) el.rootStatusText.textContent = '正在探測 Root 權限 (su -c id)...';
  if (el.rootStatusIndicator) el.rootStatusIndicator.className = 'w-2.5 h-2.5 rounded-full bg-slate-400 animate-pulse';

  try {
    const res = await adbController.checkRootAccess();
    if (res.hasRoot) {
      if (el.rootStatusIndicator) el.rootStatusIndicator.className = 'w-2.5 h-2.5 rounded-full bg-emerald-500';
      if (el.rootStatusText) el.rootStatusText.textContent = 'Root 權限已就緒 (su 已授權)';
      enableRootControls(true);
    } else {
      if (el.rootStatusIndicator) el.rootStatusIndicator.className = 'w-2.5 h-2.5 rounded-full bg-amber-500';
      if (el.rootStatusText) el.rootStatusText.textContent = '未檢測到 Root 權限 (su 不可用或未授權)';
      enableRootControls(false);
    }
  } catch (err) {
    if (el.rootStatusIndicator) el.rootStatusIndicator.className = 'w-2.5 h-2.5 rounded-full bg-rose-500';
    if (el.rootStatusText) el.rootStatusText.textContent = `Root 檢測失敗: ${err.message}`;
    enableRootControls(false);
  }
}

function enableRootControls(enabled) {
  if (el.chkRootInlining) el.chkRootInlining.disabled = !enabled;
  if (el.chkRootStripDebug) el.chkRootStripDebug.disabled = !enabled;
  if (el.chkRootArmFeatures) el.chkRootArmFeatures.disabled = !enabled;
  if (el.sliderRootThreads) el.sliderRootThreads.disabled = !enabled;
  if (el.inputRootCpuSet) el.inputRootCpuSet.disabled = !enabled;
  if (el.btnSaveRootConfig) el.btnSaveRootConfig.disabled = !enabled;
}

el.sliderRootThreads?.addEventListener('input', (e) => {
  if (el.labelRootThreadsVal) el.labelRootThreadsVal.textContent = e.target.value;
});

el.btnProbeRoot?.addEventListener('click', probeRootStatus);

el.btnSaveRootConfig?.addEventListener('click', () => {
  const inlining = el.chkRootInlining?.checked || false;
  const stripDebug = el.chkRootStripDebug?.checked || false;
  const armFeatures = el.chkRootArmFeatures?.checked || false;
  const threads = parseInt(el.sliderRootThreads?.value || '8', 10);
  const cpuSet = el.inputRootCpuSet?.value.trim() || '';

  const flags = [];
  if (inlining) {
    flags.push('--inline-max-code-units=128', '--inline-depth-limit=6');
  }
  if (stripDebug) {
    flags.push('--no-generate-mini-debug-info');
  }
  if (armFeatures) {
    flags.push('--instruction-set-features=default,dotprod,fp16,i8mm');
  }

  state.rootExpert = {
    enabled: true,
    inlining,
    stripDebug,
    armFeatures,
    threads,
    cpuSet,
    extraFlags: flags.join(' '),
  };

  updateAdvancedBadge();
  closeRootModal();
  showToast('已啟用 Root 調校', `佇列執行時將自動注入自訂參數 (${threads} 緒${cpuSet ? `, cpu-set=${cpuSet}` : ''})，完成後自動還原。`, 'info');
  appendTerminalLog(`\n[Root 專家] 已儲存調校設定: threads=${threads}, cpu-set=${cpuSet || 'all'}, flags="${state.rootExpert.extraFlags}"\n`);
});

el.btnRestoreRootNow?.addEventListener('click', async () => {
  try {
    await adbController.restoreDex2oatProps();
    state.rootExpert.enabled = false;
    updateAdvancedBadge();
    showToast('已還原系統屬性', '已成功還原 Android 系統原始 dex2oat 屬性。', 'info');
    appendTerminalLog('\n[Root 專家] 已手動還原系統原始 dex2oat 屬性。\n');
  } catch (err) {
    showToast('還原失敗', err.message, 'error');
  }
});

el.btnOpenRootModal?.addEventListener('click', openRootModal);
el.btnOpenRootQuick?.addEventListener('click', openRootModal);
el.btnCloseRootModal?.addEventListener('click', closeRootModal);
el.btnCloseRootModalHeader?.addEventListener('click', closeRootModal);

/* ---------------- Smart Adaptive AOT Workbench ---------------- */

function getEffectiveSmartMode(item) {
  if (!item) return 'skip';
  const override = state.smartAot.overrides.get(item.packageName);
  if (override) return override;
  return item.targetCompileMode || item.recommendedFilter || 'skip';
}

function recomputeSmartAot({ preserveSelection = false } = {}) {
  const optimizableApps = [...state.apps.frequentlyUsed, ...state.apps.general];
  const deviceCtx = {
    ...(state.smartAot.deviceContext || {}),
    runtimeOutcomes: state.smartAot.runtimeOutcomes,
  };
  const result = classifySmartAotApps(optimizableApps, deviceCtx);
  state.smartAot.result = result;

  if (!preserveSelection) {
    state.smartAot.selectedPkgs.clear();
    for (const item of result.items) {
      const effectiveMode = getEffectiveSmartMode(item);
      if ((item.defaultChecked || state.smartAot.overrides.has(item.packageName)) && effectiveMode !== 'skip') {
        state.smartAot.selectedPkgs.add(item.packageName);
      }
    }
  } else {
    const itemMap = new Map(result.items.map((i) => [i.packageName, i]));
    for (const pkg of Array.from(state.smartAot.selectedPkgs)) {
      const item = itemMap.get(pkg);
      if (!item || (item.isAlreadyOptimal && !state.smartAot.overrides.has(pkg))) {
        state.smartAot.selectedPkgs.delete(pkg);
      }
    }
  }
}

function getVisibleSmartItems() {
  const items = state.smartAot.result?.items || [];
  const query = state.searchQuery.trim().toLowerCase();
  const sub = state.smartAot.subFilter || 'all';

  let filtered = items.filter((item) => {
    if (query) {
      const match = item.displayName.toLowerCase().includes(query) || item.packageName.toLowerCase().includes(query);
      if (!match) return false;
    }
    if (sub === 'actionable') {
      return item.defaultChecked || state.smartAot.overrides.has(item.packageName);
    }
    if (sub === 'debloat') {
      return item.isOverCompiled;
    }
    if (sub !== 'all') {
      return item.recommendedFilter === sub;
    }
    return true;
  });

  if (state.sortOrder && state.sortOrder !== 'default') {
    return sortApps(filtered, state.sortOrder);
  }

  const tierPriority = (item) => {
    if (item.isOverCompiled) return 1;
    if (item.recommendedFilter === 'everything' && !item.isAlreadyOptimal) return 2;
    if (item.recommendedFilter === 'speed' && !item.isAlreadyOptimal) return 3;
    if (item.recommendedFilter === 'speed-profile' && !item.isAlreadyOptimal) return 4;
    if (item.recommendedFilter === 'everything') return 5;
    if (item.recommendedFilter === 'speed') return 6;
    if (item.recommendedFilter === 'speed-profile') return 7;
    return 8;
  };

  return [...filtered].sort((a, b) => {
    const pDiff = tierPriority(a) - tierPriority(b);
    if (pDiff !== 0) return pDiff;
    if ((b.launchCount || 0) !== (a.launchCount || 0)) return (b.launchCount || 0) - (a.launchCount || 0);
    if ((b.priorityScore || 0) !== (a.priorityScore || 0)) return (b.priorityScore || 0) - (a.priorityScore || 0);
    return a.displayName.localeCompare(b.displayName);
  });
}

function updateSmartSelectedCount() {
  const items = state.smartAot.result?.items || [];
  const itemMap = new Map(items.map((i) => [i.packageName, i]));
  let execCount = 0;
  for (const pkg of state.smartAot.selectedPkgs) {
    const item = itemMap.get(pkg);
    if (!item) continue;
    const mode = getEffectiveSmartMode(item);
    if (mode && mode !== 'skip') execCount++;
  }
  if (el.smartSelectedExecCount) {
    el.smartSelectedExecCount.textContent = `${execCount}`;
  }
  if (el.btnExecuteSmartAot) {
    el.btnExecuteSmartAot.disabled = execCount === 0 || state.isBatchRunning || state.isBgDexoptRunning;
  }
}

function renderSmartAotSection() {
  const result = state.smartAot.result;
  if (!result) return;

  const { memInfo, hardwareProfile, summary } = result;
  const hw = hardwareProfile || summary?.hardwareProfile;

  if (el.smartHardwareTierBadge && hw) {
    el.smartHardwareTierBadge.textContent = hw.tierLabel;
    el.smartHardwareTierBadge.className = hw.isLowRamDevice
      ? 'px-1.5 py-0.5 rounded text-[10px] font-semibold bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/30 whitespace-nowrap'
      : 'px-1.5 py-0.5 rounded text-[10px] font-semibold bg-cyan-500/15 text-cyan-700 dark:text-cyan-300 border border-cyan-500/30 whitespace-nowrap';
  }
  if (el.smartMemTotalLabel) {
    el.smartMemTotalLabel.textContent = memInfo?.available && hw
      ? `${hw.memTotalGbDisplay} RAM • ${hw.zramSummary}`
      : '硬體規格未知';
  }
  if (el.smartVmConfigLabel) {
    const vmText = hw?.vmSummary || '標準核心交換參數';
    el.smartVmConfigLabel.textContent = vmText;
    el.smartVmConfigLabel.title = memInfo?.available && hw
      ? `${hw.memTotalGbDisplay} RAM • ${hw.zramSummary} • ${vmText}`
      : vmText;
  }
  if (el.smartSafetyValveBanner) {
    if (hw?.isLowRamDevice) {
      el.smartSafetyValveBanner.classList.remove('hidden');
      if (el.smartSafetyValveText) {
        el.smartSafetyValveText.textContent = `硬體配置為 ${hw.memTotalGbDisplay}（${hw.tierLabel}）：已停用 everything 配額並改採 speed／speed-profile，避免 .art 膨脹壓迫系統記憶體。`;
      }
    } else {
      el.smartSafetyValveBanner.classList.add('hidden');
    }
  }

  if (el.smartCountEverything) el.smartCountEverything.textContent = `${summary.everythingCount}`;
  if (el.smartQuotaEverything) el.smartQuotaEverything.textContent = `${summary.everythingQuotaCap}`;
  if (el.smartCountSpeed) el.smartCountSpeed.textContent = `${summary.speedCount}`;
  if (el.smartCountSpeedProfile) el.smartCountSpeedProfile.textContent = `${summary.speedProfileCount}`;
  if (el.smartCountOverCompiled) el.smartCountOverCompiled.textContent = `${summary.overCompiledCount}`;
  if (el.smartCountSkip) el.smartCountSkip.textContent = `${summary.skipCount}`;

  const visibleItems = getVisibleSmartItems();
  if (el.emptySearchNotice) {
    if (visibleItems.length === 0) {
      el.emptySearchNotice.classList.remove('hidden');
      if (el.emptySearchQuery) el.emptySearchQuery.textContent = state.searchQuery.trim() || state.smartAot.subFilter;
    } else {
      el.emptySearchNotice.classList.add('hidden');
    }
  }

  if (!el.smartAotList) return;

  const badgeStyles = {
    everything: 'bg-purple-500/15 text-purple-700 dark:text-purple-300 border-purple-500/30',
    speed: 'bg-cyan-500/15 text-cyan-700 dark:text-cyan-300 border-cyan-500/30',
    'speed-profile': 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30',
    verify: 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30',
    skip: 'bg-slate-200/80 dark:bg-slate-800 text-slate-600 dark:text-slate-400 border-slate-300 dark:border-slate-700',
  };

  el.smartAotList.innerHTML = visibleItems.map((item) => {
    const pkg = item.packageName;
    const safePkg = escapeHtml(pkg);
    const safeName = escapeHtml(item.displayName || pkg);
    const effectiveMode = getEffectiveSmartMode(item);
    const isSkipMode = effectiveMode === 'skip';
    const isChecked = !isSkipMode && state.smartAot.selectedPkgs.has(pkg);
    const hasOverride = state.smartAot.overrides.has(pkg);
    const timeText = item.foregroundMs > 0 ? (formatUsageDuration(item.foregroundMs) || '< 1m') : '0m';
    const splitCount = item.splitInfo?.featureSplitCount || 0;
    const modeStyle = badgeStyles[effectiveMode] || badgeStyles.skip;

    const tags = [];
    if (item.roleLabel) {
      tags.push(`<span class="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 border border-indigo-500/30">${escapeHtml(item.roleLabel)}</span>`);
    }
    if (item.isSideloaded) {
      tags.push(`<span class="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-fuchsia-500/15 text-fuchsia-700 dark:text-fuchsia-300 border border-fuchsia-500/30">側載 APK</span>`);
    }
    if (item.runtimeOutcome === 'upgraded_to_speed_no_profile') {
      tags.push(`<span class="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-cyan-500/15 text-cyan-700 dark:text-cyan-300 border border-cyan-500/30">無熱點改編 Speed</span>`);
    } else if (item.runtimeOutcome === 'debloated_awaiting_profile') {
      tags.push(`<span class="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30">已瘦身待累積熱點</span>`);
    } else if (item.runtimeOutcome === 'awaiting_profile') {
      tags.push(`<span class="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-slate-500/15 text-slate-700 dark:text-slate-300 border border-slate-500/30">無熱點維持輕量</span>`);
    } else if (item.runtimeOutcome === 'system_locked') {
      tags.push(`<span class="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-slate-500/15 text-slate-700 dark:text-slate-300 border border-slate-500/30">系統鎖定</span>`);
    } else if (item.isOverCompiled) {
      tags.push(`<span class="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/30">過度編譯待瘦身</span>`);
    } else if (item.isAlreadyOptimal && item.recommendedFilter !== 'skip') {
      tags.push(`<span class="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border border-emerald-500/20">已達最佳狀態</span>`);
    }

    return `
      <div class="smart-aot-row bg-white dark:bg-[#131d2e] border ${isChecked ? 'border-cyan-500/60 ring-1 ring-cyan-500/20' : 'border-slate-200 dark:border-slate-800/80'} rounded-2xl p-3.5 shadow-sm transition-all flex flex-col xl:flex-row xl:items-center justify-between gap-3">
        <div class="flex items-start gap-3 min-w-0 flex-1">
          <input type="checkbox" data-package="${safePkg}" aria-label="勾選 ${safeName}" ${isChecked ? 'checked' : ''} ${isSkipMode ? 'disabled' : ''} class="chk-smart-pkg mt-1 w-4 h-4 rounded text-cyan-500 focus:ring-cyan-500 shrink-0 disabled:opacity-40 disabled:cursor-not-allowed ${isSkipMode ? 'opacity-40 cursor-not-allowed' : 'cursor-pointer'}" />
          <div class="shrink-0">${getAppIcon(pkg)}</div>
          <div class="min-w-0 flex-1 space-y-1">
            <div class="flex items-center gap-1.5 flex-wrap">
              <span class="font-bold text-sm text-slate-900 dark:text-white truncate">${safeName}</span>
              ${tags.join('')}
            </div>
            <div class="flex items-center gap-1.5 min-w-0">
              <span class="text-xs text-slate-500 dark:text-slate-400 font-mono truncate">${safePkg}</span>
              ${createGoogleSearchLink(pkg)}
            </div>
            <p class="text-xs text-slate-600 dark:text-slate-300 leading-snug">${escapeHtml(item.reason)}</p>
          </div>
        </div>

        <div class="flex flex-wrap items-center gap-2 xl:shrink-0 pl-7 xl:pl-0 text-[11px] font-mono">
          <span class="px-2 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300" title="前景使用時長">⏱️ ${timeText}</span>
          ${item.launchCount > 0 ? `<span class="px-2 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300" title="近期啟動次數">🚀 ${item.launchCount}次</span>` : ''}
          <span class="px-2 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400" title="App Standby Bucket">Bucket ${item.standbyBucket}</span>
          <span class="px-2 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300" title="APK 總體積">📦 ${escapeHtml(item.apkSizeFormatted)}${splitCount > 0 ? ` (${splitCount} splits)` : ''}</span>
          <span class="px-2 py-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-700 dark:text-slate-300">${escapeHtml(item.status)}</span>
          <span class="text-slate-400">➔</span>
          <select data-package="${safePkg}" aria-label="${safeName} 推薦編譯模式" class="select-smart-mode px-2.5 py-1 rounded-lg border font-semibold cursor-pointer focus:outline-none focus:ring-2 focus:ring-cyan-500/50 ${modeStyle}">
            <option value="everything" ${effectiveMode === 'everything' ? 'selected' : ''}>everything</option>
            <option value="speed" ${effectiveMode === 'speed' ? 'selected' : ''}>speed</option>
            <option value="speed-profile" ${effectiveMode === 'speed-profile' ? 'selected' : ''}>speed-profile</option>
            <option value="verify" ${effectiveMode === 'verify' ? 'selected' : ''}>verify (降級瘦身)</option>
            <option value="skip" ${effectiveMode === 'skip' ? 'selected' : ''}>skip (跳過)</option>
          </select>
          ${hasOverride ? `<button type="button" data-package="${safePkg}" class="btn-smart-reset-override px-2 py-1 rounded-lg text-[10px] text-amber-600 dark:text-amber-400 hover:bg-amber-500/10 cursor-pointer" title="還原系統推薦">還原</button>` : ''}
        </div>
      </div>
    `;
  }).join('');

  el.smartAotList.querySelectorAll('.chk-smart-pkg').forEach((chk) => {
    chk.addEventListener('change', (e) => {
      const pkg = chk.dataset.package;
      if (e.target.checked) {
        state.smartAot.selectedPkgs.add(pkg);
      } else {
        state.smartAot.selectedPkgs.delete(pkg);
      }
      const rowEl = chk.closest('.smart-aot-row');
      if (rowEl) {
        rowEl.classList.toggle('border-cyan-500/60', e.target.checked);
        rowEl.classList.toggle('ring-1', e.target.checked);
        rowEl.classList.toggle('ring-cyan-500/20', e.target.checked);
        rowEl.classList.toggle('border-slate-200', !e.target.checked);
        rowEl.classList.toggle('dark:border-slate-800/80', !e.target.checked);
      }
      updateSmartSelectedCount();
    });
  });

  el.smartAotList.querySelectorAll('.select-smart-mode').forEach((sel) => {
    sel.addEventListener('change', (e) => {
      const pkg = sel.dataset.package;
      const newMode = e.target.value;
      const item = (state.smartAot.result?.items || []).find((i) => i.packageName === pkg);
      const defaultMode = item ? (item.targetCompileMode || item.recommendedFilter) : 'skip';
      if (newMode === defaultMode) {
        state.smartAot.overrides.delete(pkg);
      } else {
        state.smartAot.overrides.set(pkg, newMode);
      }
      if (newMode === 'skip') {
        state.smartAot.selectedPkgs.delete(pkg);
      } else {
        state.smartAot.selectedPkgs.add(pkg);
      }
      renderSmartAotSection();
    });
  });

  el.smartAotList.querySelectorAll('.btn-smart-reset-override').forEach((btn) => {
    btn.addEventListener('click', () => {
      const pkg = btn.dataset.package;
      state.smartAot.overrides.delete(pkg);
      const item = (state.smartAot.result?.items || []).find((i) => i.packageName === pkg);
      if (item?.defaultChecked) {
        state.smartAot.selectedPkgs.add(pkg);
      } else {
        state.smartAot.selectedPkgs.delete(pkg);
      }
      renderSmartAotSection();
    });
  });

  updateSmartSelectedCount();
}

async function handleExecuteSmartAot() {
  if (!state.connectedDevice) {
    showToast('尚未連線', '請先連線至 Android 裝置或開啟示範模式。', 'warning');
    return;
  }
  if (state.isBatchRunning || state.isBgDexoptRunning) {
    showToast('系統忙碌中', '目前已有批次或背景任務正在執行中。', 'warning');
    return;
  }
  if (queueManager.pendingCount > 0) {
    showToast('單一佇列進行中', '目前尚有單一 App AOT 佇列正在執行中，請等待完成後再啟動智慧編譯。', 'warning');
    return;
  }

  const items = state.smartAot.result?.items || [];
  const targets = items
    .filter((item) => state.smartAot.selectedPkgs.has(item.packageName))
    .map((item) => ({
      item,
      mode: getEffectiveSmartMode(item),
    }))
    .filter((entry) => ['everything', 'speed', 'speed-profile', 'verify'].includes(entry.mode));

  if (targets.length === 0) {
    showToast('未選擇套件', '請先勾選至少一個需要執行編譯或降級瘦身的套件。', 'warning');
    return;
  }

  state.isBatchRunning = true;
  setLogDrawer(true);
  el.batchProgressBarContainer?.classList.remove('hidden');
  if (el.batchProgressTitle) {
    el.batchProgressTitle.textContent = `智慧分級 AOT 執行中 (共 ${targets.length} 個套件)`;
  }
  el.btnFastAot?.setAttribute('disabled', 'true');
  el.btnBatchSpeed?.setAttribute('disabled', 'true');
  el.btnBatchSpeedProfile?.setAttribute('disabled', 'true');
  el.btnBatchCheckProfile?.setAttribute('disabled', 'true');
  el.btnTriggerBgDexopt?.setAttribute('disabled', 'true');
  el.btnCancelBatch?.classList.remove('hidden');
  updateSmartSelectedCount();

  let successCount = 0;
  let failedCount = 0;
  let fallbackCount = 0;
  appendTerminalLog(`\n========== 開始智慧分級 AOT 批次執行 (總數: ${targets.length}) ==========\n`);

  if (state.rootExpert.enabled) {
    try {
      await adbController.applyCustomDex2oatProps({
        threads: state.rootExpert.threads,
        cpuSet: state.rootExpert.cpuSet,
        extraFlags: state.rootExpert.extraFlags,
      });
    } catch (err) {
      appendTerminalLog(`⚠️ [Root 專家] 參數注入失敗: ${err.message}\n`);
    }
  }

  try {
    for (let i = 0; i < targets.length; i++) {
      if (!state.isBatchRunning) {
        appendTerminalLog('\n⚠️ 智慧分級 AOT 任務已由使用者中斷。\n');
        break;
      }

      const { item, mode } = targets[i];
      const app = findApp(item.packageName);
      const pct = Math.round(((i + 1) / targets.length) * 100);
      if (el.batchProgressCount) el.batchProgressCount.textContent = `[${i + 1}/${targets.length}] (${pct}%)`;
      setBatchProgressValue(pct);
      if (el.batchProgressCurrentApp) {
        el.batchProgressCurrentApp.textContent = `正在執行 [${i + 1}/${targets.length}]: ${item.displayName} ➔ ${mode}`;
      }

      try {
        const compileOpts = {
          onOutput: (chunk) => appendTerminalLog(chunk),
          skipQueryStatus: false,
          force: true,
          clearProfile: false, // 降級或智慧編譯一律保留既有本地 .prof 熱點
          isLargeOrCoreProfile: Boolean(item.isLargeOrCoreProfile),
          initialStatus: item.statusNorm || item.status,
          safetyValveActive: Boolean(state.smartAot.result?.summary?.safetyValveActive),
          appInfo: app || item,
        };
        if (state.compilerReason && state.compilerReason !== 'default') {
          compileOpts.compilerReason = state.compilerReason;
        }
        if (state.checkProfFalse) {
          compileOpts.checkProfFalse = true;
        }

        const updated = await adbController.compileSmartAotApp(item.packageName, mode, compileOpts);
        if (app && updated?.status) {
          app.status = updated.status;
          if (updated.reason) app.reason = updated.reason;
          if (updated.splits) app.splits = updated.splits;
          if (updated.secondaryDex) app.secondaryDex = updated.secondaryDex;
          if (updated.hasSecondaryDex !== undefined) app.hasSecondaryDex = updated.hasSecondaryDex;
          if (updated.hasOptimizableSecondaryDex !== undefined) app.hasOptimizableSecondaryDex = updated.hasOptimizableSecondaryDex;
          if (updated.secondaryDexSummary !== undefined) app.secondaryDexSummary = updated.secondaryDexSummary;
        }
        if (updated?.runtimeOutcome) {
          state.smartAot.runtimeOutcomes.set(item.packageName, updated.runtimeOutcome);
          fallbackCount++;
        } else {
          state.smartAot.runtimeOutcomes.delete(item.packageName);
        }
        if (state.smartAot.overrides.has(item.packageName)) {
          state.smartAot.overrides.delete(item.packageName);
        }
        successCount++;
      } catch (err) {
        failedCount++;
        appendTerminalLog(`❌ [${item.packageName}] 智慧編譯失敗: ${err.message}\n`);
      }
    }

    const wasCancelled = !state.isBatchRunning;
    appendTerminalLog(`\n========== 智慧分級 AOT ${wasCancelled ? '已中斷' : '執行完成'} (成功: ${successCount}, 自動備援／狀態收斂: ${fallbackCount}, 失敗: ${failedCount}) ==========\n`);
    if (wasCancelled) {
      showToast('智慧編譯已中斷', `已處理 ${successCount}/${targets.length} 個套件，正在同步狀態...`, 'warning');
    } else if (failedCount > 0 && successCount === 0) {
      showToast('智慧分級編譯失敗', `全數 ${failedCount} 個套件執行失敗，請開啟終端日誌檢視原因。`, 'error');
    } else if (failedCount > 0) {
      showToast('智慧分級部分完成', `已最佳化 ${successCount} 個套件（${failedCount} 個失敗）。`, 'warning');
    } else if (fallbackCount > 0) {
      showToast('智慧分級編譯已一次到位', `已最佳化 ${successCount} 個套件（含 ${fallbackCount} 個無熱點自動備援／狀態收斂）。`, 'info');
    } else {
      showToast('智慧分級編譯完成', `已成功最佳化 ${successCount} 個套件。`, 'info');
    }

    await refreshAppStatuses('speed-profile', { wasCancelled, isSequential: true });
    recomputeSmartAot({ preserveSelection: false });
    renderAppGrids();
    updatePillCounts();
  } finally {
    if (state.rootExpert.enabled) {
      try {
        await adbController.restoreDex2oatProps();
      } catch (err) {
        appendTerminalLog(`⚠️ [Root 專家] 還原失敗: ${err.message}\n`);
      }
    }
    state.isBatchRunning = false;
    el.btnFastAot?.removeAttribute('disabled');
    el.btnBatchSpeed?.removeAttribute('disabled');
    el.btnBatchSpeedProfile?.removeAttribute('disabled');
    el.btnBatchCheckProfile?.removeAttribute('disabled');
    el.btnTriggerBgDexopt?.removeAttribute('disabled');
    el.btnCancelBatch?.classList.add('hidden');
    updateSmartSelectedCount();
    setTimeout(() => {
      if (!state.isBatchRunning) {
        el.batchProgressBarContainer?.classList.add('hidden');
        setBatchProgressValue(0);
      }
    }, 4000);
  }
}

el.smartSubfilterPills?.forEach((pill) => {
  pill.addEventListener('click', () => {
    el.smartSubfilterPills.forEach((p) => p.classList.remove('active'));
    pill.classList.add('active');
    state.smartAot.subFilter = pill.dataset.smartSubfilter || 'all';
    renderSmartAotSection();
  });
});

el.btnSmartSelectRecommended?.addEventListener('click', () => {
  state.smartAot.selectedPkgs.clear();
  for (const item of state.smartAot.result?.items || []) {
    const mode = getEffectiveSmartMode(item);
    if ((item.defaultChecked || state.smartAot.overrides.has(item.packageName)) && mode !== 'skip') {
      state.smartAot.selectedPkgs.add(item.packageName);
    }
  }
  renderSmartAotSection();
});

el.btnSmartSelectVisible?.addEventListener('click', () => {
  for (const item of getVisibleSmartItems()) {
    if (getEffectiveSmartMode(item) !== 'skip') {
      state.smartAot.selectedPkgs.add(item.packageName);
    }
  }
  renderSmartAotSection();
});

el.btnSmartClearSelection?.addEventListener('click', () => {
  state.smartAot.selectedPkgs.clear();
  renderSmartAotSection();
});

el.btnSmartRefresh?.addEventListener('click', async () => {
  if (!state.connectedDevice || state.isBatchRunning) return;
  try {
    el.btnSmartRefresh.disabled = true;
    state.smartAot.runtimeOutcomes.clear();
    const ctx = await adbController.refreshSmartAotTelemetry();
    state.smartAot.deviceContext = ctx;
    await refreshAppStatuses('speed-profile', { isSequential: true });
    recomputeSmartAot({ preserveSelection: false });
    renderAppGrids();
    updatePillCounts();
    showToast('智慧分析已更新', '已重新讀取裝置硬體規格、Swappiness 設定與最新編譯狀態。', 'info');
  } catch (err) {
    showToast('重新整理失敗', err.message, 'error');
  } finally {
    el.btnSmartRefresh.disabled = false;
  }
});

el.btnExecuteSmartAot?.addEventListener('click', handleExecuteSmartAot);

/* ---------------- Initial Boot ---------------- */
renderAppVersion();
applyTheme(state.theme, { persist: false });
setDexoptMode(state.dexoptMode);
updateAdvancedCpuHint();
updateAdvancedBadge();
renderDisconnectedState();
initOfflineSupport();

