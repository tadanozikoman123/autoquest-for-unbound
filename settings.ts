import { defineSettings, setting } from '@unbound-app/settings/schema';

export default defineSettings({
  enableNotify: setting.boolean({
    default: true,
    title: 'ENABLE_NOTIFY',
    subtitle: 'ENABLE_NOTIFY_SUBTITLE',
  }),
  keepVideoInBackground: setting.boolean({
    default: true,
    title: 'KEEP_VIDEO_BACKGROUND',
    subtitle: 'KEEP_VIDEO_BACKGROUND_SUBTITLE',
  }),
});
