import { dialogs, flux, metro, storage, toasts } from '@unbound-app/api';
import { settings } from '@unbound-app/settings';

const bucket = storage.getBucket();

function compareSemver(a: string, b: string): number {
  const parse = (value: string) => value.split(/[.+-]/).slice(0, 3).map((part) => Number(part) || 0);
  const left = parse(a);
  const right = parse(b);
  for (let i = 0; i < 3; i++) {
    if ((left[i] ?? 0) !== (right[i] ?? 0)) return (left[i] ?? 0) < (right[i] ?? 0) ? -1 : 1;
  }
  return 0;
}

const stores = new Proxy({}, {
  get(_target, name: string | symbol) {
    if (typeof name !== 'string') return undefined;
    return flux.getStore(name, { short: false });
  },
});

const Webpack = {
  Stores: stores,
  getByKeys(...input: unknown[]) {
    const keys = input.filter((item): item is string => typeof item === 'string');
    return metro.findByProps(...keys);
  },
  getModule(filter: (module: unknown) => boolean) {
    return metro.find(filter);
  },
};

const Logger = {
  info: (...args: unknown[]) => logger.log(...args),
  warn: (...args: unknown[]) => logger.warn(...args),
  error: (...args: unknown[]) => logger.error(...args),
};

const Data = {
  load(_pluginName: string, key: string) {
    if (key === 'settings') {
      return {
        enableNotify: settings.enableNotify,
        keepVideoInBackground: settings.keepVideoInBackground,
      };
    }
    return bucket.get(key, null);
  },
  save(_pluginName: string, key: string, value: any) {
    if (key === 'settings' && value && typeof value === 'object') {
      if (typeof value.enableNotify === 'boolean') settings.enableNotify = value.enableNotify;
      if (typeof value.keepVideoInBackground === 'boolean') settings.keepVideoInBackground = value.keepVideoInBackground;
      return;
    }
    bucket.set(key, value);
  },
};

const UI = {
  showToast(message: unknown, options: { type?: string } = {}) {
    const content = String(message);
    toasts.show({ content, icon: options.type === 'error' ? 'WarningIcon' : undefined });
  },
  showNotification(options: any) {
    const duration = Number.isFinite(options.duration) ? options.duration : 0;
    const buttons = (options.actions ?? []).map((action: any) => ({
      content: action.label,
      onPress: () => {
        // The desktop-only file updater cannot write into Unbound's managed addon directory.
        if (action.label === 'Update Now') {
          toasts.show({ content: 'Unbound manages addon updates. Update this plugin through the Addons manager.' });
          return;
        }
        action.onClick?.();
      },
    }));
    return toasts.show({
      title: String(options.title ?? ''),
      content: String(options.content ?? ''),
      duration,
      buttons,
    });
  },
  showChangelogModal(options: any) {
    const changes = (options.changes ?? [])
      .flatMap((group: any) => [group.title, ...(group.items ?? [])])
      .join('\n');
    return dialogs.showDialog({
      title: String(options.title ?? 'Changelog'),
      body: `${options.subtitle ?? ''}\n${changes}`,
      buttons: [{ label: 'OK', onPress: () => {} }],
    });
  },
  showConfirmationModal(title: string, body: string[], options: any = {}) {
    return dialogs.showDialog({
      title,
      body: body.join('\n\n'),
      cancel: true,
      buttons: [{
        label: options.confirmText ?? 'OK',
        variant: 'destructive',
        onPress: () => options.onConfirm?.({}),
      }],
    });
  },
  // Unbound draws the settings screen from settings.ts; this method is retained
  // only as a compatibility surface for the original class.
  buildSettingsPanel() {
    return null;
  },
};

export function createBdApiCompat() {
  return {
    Webpack,
    UI,
    Logger,
    Data,
    Utils: { semverCompare: compareSemver },
    Plugins: { folder: '' },
  };
}
