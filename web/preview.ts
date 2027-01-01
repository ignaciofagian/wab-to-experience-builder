import type { ExbConfig, Json } from '../src/types.ts';
import { list, obj, text, texts } from '../src/json.ts';
import { create } from './dom.ts';
import { glyph } from './glyphs.ts';
import type { WebMapPicture } from './web-map.ts';

/** Window that the preview draws, in pixels. */
const WIDTH = 1280;
const HEIGHT = 720;

const SIDES = ['left', 'right', 'top', 'bottom', 'width', 'height'] as const;
const STYLES = ['color', 'fontSize', 'fontWeight', 'fontStyle', 'textAlign'] as const;
const MAP_TOOLS: Record<string, string[]> = {
  Zoom: ['zoomIn', 'zoomOut'],
  Home: ['home'],
  Locate: ['my-location'],
};

/** Name of a widget in its address: `legend` in `widgets/arcgis/legend/`. */
const kindOf = (widget: Json): string => (text(widget.uri) ?? '').split('/').filter(Boolean).at(-1) ?? '';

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

/** Copies the text and its styles. The HTML of a widget is never added to the page. */
function copyText(html: string): HTMLElement {
  const copy = (source: Node, target: HTMLElement): void => {
    for (const node of source.childNodes) {
      if (node.nodeType === Node.TEXT_NODE) target.append(node.textContent ?? '');
      if (!(node instanceof HTMLElement) || ['SCRIPT', 'STYLE'].includes(node.tagName)) continue;
      // Numbers are worked out when the app opens.
      if (node.tagName === 'EXP') {
        target.append('0,000');
        continue;
      }
      const isBlock = /^(P|DIV|H\d|LI|UL|OL|BR)$/.test(node.tagName);
      const element = create(isBlock ? 'div' : 'span');
      for (const name of STYLES) element.style[name] = node.style[name];
      if (/^(B|STRONG|H\d)$/.test(node.tagName)) element.style.fontWeight = '700';
      copy(node, element);
      target.append(element);
    }
  };
  const result = create('div');
  copy(new DOMParser().parseFromString(html, 'text/html').body, result);
  return result;
}

/** The new app with its own layout, colors, texts and images, and a picture of its map. */
export function drawPreview(
  config: ExbConfig,
  title: string,
  webMap: Promise<WebMapPicture | undefined>,
): HTMLElement {
  const screen = create('div', '', 'preview-screen');
  const widgetOf = (id: unknown): Json => obj(config.widgets[text(id) ?? '']);
  const layoutOf = (reference: unknown): Json[] => {
    const layout = obj(config.layouts[text(obj(reference).LARGE) ?? '']);
    const content = obj(layout.content);
    return (Array.isArray(layout.order) ? layout.order : []).map((key) => obj(content[String(key)]));
  };
  const viewsOf = (sectionId: unknown): Json[] =>
    texts(obj(config.sections[text(sectionId) ?? '']).views).map((id) => obj(config.views[id]));

  const drawMap = (element: HTMLElement, settings: Json): void => {
    const corner = obj(obj(settings.customLayoutPlacement).leftTop);
    const names = [...texts(corner.cornerGroupChildren), ...texts(corner.verticalGroupChildren)];
    const tools = create('div', '', 'preview-tools');
    for (const name of names) {
      const icons = MAP_TOOLS[name];
      if (!icons) continue;
      const tool = create('div');
      tool.append(...icons.map(glyph));
      tools.append(tool);
    }
    element.append(tools);
    void (async () => {
      try {
        const map = await webMap;
        if (!map) throw new Error('No web map');
        const image = create('img', '', 'preview-map-image');
        image.alt = '';
        image.src = await map.draw(element.offsetWidth || WIDTH, element.offsetHeight || HEIGHT);
        await image.decode();
        element.prepend(image);
        frame.dataset.map = 'ready';
      } catch {
        frame.dataset.map = 'missing';
      }
    })();
  };

  const drawLayers = (element: HTMLElement): void => {
    const names = create('ul', '', 'preview-layers');
    element.append(names);
    void webMap
      .then((map) => names.append(...(map?.layers ?? []).map((name) => create('li', name))))
      .catch(() => undefined);
  };

  const drawButtons = (element: HTMLElement, widget: Json): void => {
    const { behavior, appearance } = obj(widget.config);
    const card = obj(obj(appearance).card);
    const { bg, iconColor } = obj(obj(card.variant).default);
    const size = Number(obj(card.avatar).buttonSize) || 32;
    element.classList.toggle('vertical', obj(behavior).vertical === true);
    element.classList.toggle('at-end', obj(behavior).alignment === 'end');
    const layouts = obj(widget.layouts);
    for (const { widgetId } of layoutOf(layouts.controller ?? Object.values(layouts)[0])) {
      const inner = widgetOf(widgetId);
      const button = create('span');
      button.title = text(inner.label) ?? '';
      button.style.width = button.style.height = `${size}px`;
      button.style.backgroundColor = text(bg) ?? '';
      button.style.color = text(iconColor) ?? '';
      button.append(glyph(kindOf(inner)));
      element.append(button);
    }
  };

  const drawWidget = (element: HTMLElement, widget: Json): void => {
    const kind = kindOf(widget);
    const settings = obj(widget.config);
    const layouts = Object.values(obj(widget.layouts));
    const background = text(obj(obj(widget.style).background).color);
    if (background) element.style.backgroundColor = background;
    const { number: sides } = obj(obj(widget.style).padding);
    if (Array.isArray(sides)) element.style.padding = sides.map((side) => `${Number(side) || 0}px`).join(' ');
    element.classList.add(`preview-${kind}`);
    switch (kind) {
      case 'arcgis-map':
        drawMap(element, settings);
        element.append(...layoutOf(obj(widget.layouts).MapFixedLayout).map(draw));
        break;
      case 'controller':
        drawButtons(element, widget);
        break;
      case 'text': {
        const style = obj(settings.style);
        element.classList.toggle('no-wrap', style.wrap === false);
        element.classList.toggle('at-top', style.verticalAlignment === 'top');
        element.append(copyText(text(settings.text) ?? ''));
        break;
      }
      case 'image': {
        const address = text(obj(obj(settings.functionConfig).imageParam).url);
        if (!address || !/^(https?:|data:image\/)/i.test(address)) break;
        const image = create('img');
        image.alt = '';
        image.src = address;
        image.addEventListener('error', () => image.remove());
        element.append(image);
        break;
      }
      case 'search':
        element.append(create('span', text(settings.hint) ?? 'Find address or place'), glyph('search'));
        break;
      case 'navigator': {
        const { root, item } = obj(obj(settings.display).variant);
        element.style.backgroundColor = text(obj(root).bg) ?? '';
        element.style.color = text(obj(obj(item).default).color) ?? '';
        for (const view of viewsOf(obj(settings.data).section))
          element.append(create('span', text(view.label) ?? ''));
        break;
      }
      case 'chart':
        element.classList.toggle('gauge', settings.template === 'gauge');
        for (let bar = 0; bar < 7; bar++) element.append(create('i'));
        break;
      case 'legend':
      case 'map-layers':
        element.classList.add('preview-panel');
        drawLayers(element);
        break;
      default:
        if (layouts.length > 0) element.append(...layoutOf(layouts[0]).map(draw));
        else {
          element.classList.add('preview-panel');
          element.append(text(widget.label) ?? '');
        }
    }
  };

  const draw = (item: Json): HTMLElement => {
    const element = create('div', '', 'preview-item');
    if (item.type === 'SECTION') element.append(...layoutOf(viewsOf(item.sectionId)[0]?.layout).map(draw));
    else {
      element.dataset.widget = text(item.widgetId) ?? '';
      drawWidget(element, widgetOf(item.widgetId));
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

  /** The panel of a button that the app opens at start. */
  const openPanel = (id: string, place: Json): HTMLElement[] => {
    const controller = widgetOf(id);
    const [first] = texts(obj(obj(controller.config).behavior).openStarts);
    const isShown = [...screen.querySelectorAll<HTMLElement>('.preview-controller')].some(
      ({ dataset }) => dataset.widget === id,
    );
    if (!first || !isShown || place.position !== 'TOP_RIGHT') return [];
    const widget = widgetOf(first);
    const panel = create('div', '', 'preview-open');
    const name = create('strong', text(widget.label) ?? '');
    name.style.backgroundColor = text(obj(obj(config.customTheme).colors).primary) ?? '';
    const content = create('div');
    drawWidget(content, widget);
    Object.assign(panel.style, {
      top: text(place.top) ?? '0',
      bottom: text(place.bottom) ?? '0',
      right: `${-Number(place.offsetX ?? 0)}px`,
      width: text(place.width) ?? '360px',
    });
    panel.append(name, content);
    return [panel];
  };

  const frame = create('div', '', 'preview');
  frame.role = 'img';
  frame.ariaLabel = `Preview of ${title}`;
  frame.dataset.map = 'loading';

  const { header, footer, pages } = config as unknown as Json;
  const body = create('div', '', 'preview-body');
  const [page] = list(Object.values(obj(pages)));
  body.append(...layoutOf(page?.layout).map(draw));
  const [top, bottom] = [bar(obj(header), 'preview-header'), bar(obj(footer), 'preview-footer')];
  screen.append(...(top ? [top] : []), body, ...(bottom ? [bottom] : []));
  screen.append(...Object.entries(config.controllerPanels).flatMap(([id, place]) => openPanel(id, place)));

  screen.style.width = `${WIDTH}px`;
  screen.style.height = `${HEIGHT}px`;
  frame.style.aspectRatio = `${WIDTH} / ${HEIGHT}`;
  new ResizeObserver(() => {
    screen.style.transform = `scale(${frame.clientWidth / WIDTH})`;
  }).observe(frame);
  frame.append(screen);
  return frame;
}
