import { alarmManager } from './alarms.js';

export function setTitle(text) {
  alarmManager.setBaseTitle(text ? `${text} | EGOWEB` : 'EGOWEB');
}
