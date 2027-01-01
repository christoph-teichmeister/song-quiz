// What the quiz TV and phone pages share: numbers in the chosen language, the DE | EN switch, drawings, lobby pickers.
import { t, getLang, setLang } from './i18n.js';
import { QUIZ_RULES } from './rules.js';
import { STYLES, CATS, isDrawing } from './quiz.js';
import { $ } from './room.js';

export const num = (n) => Number(n).toLocaleString(getLang() === 'de' ? 'de-DE' : 'en-GB');
export const langPill = () => `<button class=langpill data-on=lang aria-label=Language>${getLang() === 'de' ? '<b>DE</b> · EN' : 'DE · <b>EN</b>'}</button>`;
export const toggleLang = () => { setLang(getLang() === 'de' ? 'en' : 'de'); offlineText(); };
export const offlineText = () => { $('off').textContent = t('offlineBanner'); };
export const drawing = (d) => `<svg class=draw viewBox="0 0 320 240" role=img><path d="${isDrawing(d) ? d : ''}"/></svg>`;
export const cats = (on) => `<div class=cats><button class="${on.length ? '' : 'on'}" data-on=allcats>${t('q.allCats')}</button>${Object.keys(CATS).map((k) => `<button class="${on.includes(k) ? 'on' : ''}" data-on="cat:${k}">${t('q.cat.' + k)}</button>`).join('')}</div>`;
export const pickers = (style, teams) => `<div class=seg>${STYLES.map((x) => `<button class="${style === x ? 'on' : ''}" data-on="style:${x}">${t('q.style.' + x)}</button>`).join('')}</div>
  <div class=seg>${[false, true].map((x) => `<button class="${!!teams === x ? 'on' : ''}" data-on="teams:${x ? 1 : 0}">${t(x ? 'q.teams' : 'q.solo')}</button>`).join('')}</div>`;
export const rules = (cls, open) => `<details class=how${open ? ' open' : ''}><summary>${t('q.how')}</summary><div class=${cls}>${QUIZ_RULES().map((r) => `<div class=rule><i>${r.icon}</i><div><b>${r.title}</b><p>${r.text}</p></div></div>`).join('')}</div></details>`;
