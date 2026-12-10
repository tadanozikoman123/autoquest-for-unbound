import { SettingsPanel } from '@unbound-app/settings';
import { AutoQuestEnhanced } from './plugin';

let instance: AutoQuestEnhanced | undefined;

export { SettingsPanel };

export function start() {
  instance = new AutoQuestEnhanced();
  instance.start();
}

export function stop() {
  instance?.stop();
  instance = undefined;
}
