import type { WabWidget } from '../types.ts';
import { fill } from './arrangement.ts';
import { readableOn, withOpacity } from './colors.ts';
import { addHtml, text, type WidgetContext } from '../convert/helpers.ts';
import { widgetLabel } from '../convert/names.ts';

/** The window that opened with the app. */
export function addSplash(widget: WabWidget, context: WidgetContext): void {
  const { app } = context;
  const config = widget.config && typeof widget.config === 'object' ? widget.config : {};
  const splash = (config.splash ?? {}) as {
    splashContent?: string;
    requireConfirm?: boolean;
    showOption?: boolean;
    confirm?: { text?: string };
    button?: { text?: string };
    size?: { mode?: string; percent?: string; wh?: { w?: number; h?: number } };
    background?: { mode?: string; color?: string; transparency?: number };
  };
  const content = text(splash.splashContent);
  if (!content) return;
  const { mode, percent = '50%', wh } = splash.size ?? {};
  const fixed = mode === 'wh' && wh?.w && wh.h;
  const width = fixed ? `${wh.w}px` : percent;
  const height = fixed ? `${wh.h}px` : percent;
  const box = { position: 'MIDDLE_CENTER', heightMode: 'CUSTOM', widthMode: 'CUSTOM' };
  const { mode: paint, color, transparency = 0 } = splash.background ?? {};
  const background = (paint === 'color' && text(color)) || '#ffffff';
  const textColor = readableOn(background);
  // Text without a color of its own is dark, which a dark background would hide.
  const readable = textColor === '#ffffff' ? `<span style="color: ${textColor}">${content}</span>` : content;
  const html = addHtml(context, 'Splash text', readable);
  const layout = app.addLayout([fill(html, { left: '16px', right: '16px', top: '16px', bottom: '8px' })]);
  const id = app.nextId('dialog');
  app.report.done('Splash', widgetLabel(widget), 'Splash window');
  app.dialogs[id] = {
    id,
    mode: 'FIXED',
    label: 'Splash',
    index: 0,
    isSplash: true,
    blockPage: true,
    sizeMode: { LARGE: { ...box, width, height }, SMALL: { ...box, width: '95%', height: '80%' } },
    layout: { LARGE: layout },
    interactionType: 'BUTTON_INLINE',
    interactionStyles: {
      text: (splash.requireConfirm && splash.confirm?.text) || '',
      textSize: '13px',
      buttonText: splash.button?.text || 'OK',
      buttonTextSize: '16px',
    },
    confirmBeforeClose: splash.requireConfirm === true,
    alwaysShowConfirmation: splash.showOption !== true || splash.requireConfirm === true,
    dialogBackground: {
      color: withOpacity(background, 1 - transparency),
      fillType: 'fill',
      image: { url: '' },
    },
    overlayColor: 'rgba(0,0,0,0.5)',
  };
}
