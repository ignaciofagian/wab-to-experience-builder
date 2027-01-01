import type { ExbConfig, Json } from '../src/types.ts';
import { list, obj, text } from '../src/json.ts';
import { create } from './dom.ts';

/** Window that the preview draws, in pixels. */
const WIDTH = 1280;
const HEIGHT = 720;

const SIDES = ['left', 'right', 'top', 'bottom', 'width', 'height'] as const;

function placed(item: Json, element: HTMLElement): HTMLElement {
  const box = obj(item.bbox);
  for (const side of SIDES) {
    const value = text(box[side]);
    if (value) element.style[side] = value;
  }
  if (obj(item.setting).hCenter === true) {
    element.style.left = '50%';
    element.style.transform = 'translateX(-50%)';
  }
  return element;
}

/** Visible text of the HTML of a widget, which is never added to the page. */
const textOf = (html: string): string =>
  new DOMParser().parseFromString(html, 'text/html').body.textContent.replace(/\s+/g, ' ').trim();

/** A drawing of the new app with its own layout and colors. It shows where things are, not the map or its data. */
export function drawPreview(config: ExbConfig, title: string): HTMLElement {
  const screen = create('div', '', 'preview-screen');
  const layoutOf = (reference: unknown): Json[] => {
    const layout = obj(config.layouts[text(obj(reference).LARGE) ?? '']);
    const content = obj(layout.content);
    return (Array.isArray(layout.order) ? layout.order : []).map((key) => obj(content[String(key)]));
  };

  const draw = (item: Json): HTMLElement => {
    const widget = obj(config.widgets[text(item.widgetId) ?? '']);
    const uri = text(widget.uri) ?? '';
    const settings = obj(widget.config);
    const element = create('div', '', 'preview-item');
    const background = text(obj(obj(widget.style).background).color);
    if (background) element.style.backgroundColor = background;
    if (uri.endsWith('/arcgis-map/')) {
      element.classList.add('preview-map');
      element.append(...layoutOf(obj(widget.layouts).MapFixedLayout).map(draw));
    } else if (uri.endsWith('/controller/')) {
      element.classList.add('preview-buttons');
      element.classList.toggle('vertical', obj(settings.behavior).vertical === true);
      const buttons = layoutOf(obj(widget.layouts).controller ?? Object.values(obj(widget.layouts))[0]);
      element.append(
        ...buttons.map(({ widgetId }) => {
          const button = create('span');
          button.title = text(obj(config.widgets[text(widgetId) ?? '']).label) ?? '';
          return button;
        }),
      );
    } else if (uri.endsWith('/text/')) {
      element.classList.add('preview-text');
      const html = text(settings.text) ?? '';
      element.textContent = textOf(html);
      const color = /color: ?(#[0-9a-f]{3,8})/i.exec(html)?.[1];
      if (color) element.style.color = color;
    } else if (uri.endsWith('/image/')) element.classList.add('preview-image');
    else {
      element.classList.add(uri.endsWith('/search/') ? 'preview-search' : 'preview-panel');
      element.textContent = text(widget.label) ?? '';
    }
    return placed(item, element);
  };

  const bar = (part: Json, name: string): HTMLElement | undefined => {
    const height = text(obj(part.height).LARGE);
    if (!height) return undefined;
    const element = create('div', '', name);
    element.style.height = height;
    element.style.backgroundColor = text(part.backgroundColor) ?? '';
    element.style.color = text(part.textColor) ?? '';
    element.append(...layoutOf(part.layout).map(draw));
    return element;
  };

  const { header, footer, pages } = config as unknown as Json;
  const body = create('div', '', 'preview-body');
  const [page] = list(Object.values(obj(pages)));
  body.append(...layoutOf(page?.layout).map(draw));
  const [top, bottom] = [bar(obj(header), 'preview-header'), bar(obj(footer), 'preview-footer')];
  screen.append(...(top ? [top] : []), body, ...(bottom ? [bottom] : []));

  const frame = create('div', '', 'preview');
  frame.role = 'img';
  frame.ariaLabel = `Layout of ${title}`;
  screen.style.width = `${WIDTH}px`;
  screen.style.height = `${HEIGHT}px`;
  frame.style.aspectRatio = `${WIDTH} / ${HEIGHT}`;
  new ResizeObserver(() => {
    screen.style.transform = `scale(${frame.clientWidth / WIDTH})`;
  }).observe(frame);
  frame.append(screen);
  return frame;
}
