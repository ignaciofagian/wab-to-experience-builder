import type { GridNode } from './layout/arrangement.ts';
import { list, obj, secureAddresses, text, texts } from './json.ts';
import type { Extent, Json, WabConfig, WabPosition, WabWidget, WabWidgetSet } from './types.ts';

/** Number of pixels, also when it was saved as text. */
function pixels(value: unknown): number | undefined {
  const amount = typeof value === 'string' ? /^\s*(-?\d+(?:\.\d+)?)(?:px)?\s*$/.exec(value)?.[1] : value;
  const number = typeof amount === 'string' ? Number(amount) : amount;
  return typeof number === 'number' && Number.isFinite(number) ? number : undefined;
}

const percentage = (value: unknown): string | undefined =>
  typeof value === 'string' && /^\s*-?\d+(\.\d+)?%\s*$/.test(value) ? value.trim() : undefined;

function size(value: unknown): number | undefined {
  const length = pixels(value);
  return length !== undefined && length > 0 ? length : undefined;
}

/** Leaves out the keys without a value, as the code asks which ones exist. */
const defined = <T extends object>(value: T): T =>
  Object.fromEntries(Object.entries(value).filter(([, entry]) => entry !== undefined)) as T;

function cleanPosition(value: unknown): WabPosition {
  const position = obj(value);
  const side = (name: string): number | string | undefined =>
    pixels(position[name]) ?? percentage(position[name]);
  return defined({
    left: side('left'),
    right: side('right'),
    top: side('top'),
    bottom: side('bottom'),
    width: size(position.width),
    height: size(position.height),
    paddingRight: pixels(position.paddingRight),
    relativeTo: text(position.relativeTo),
  });
}

function cleanWidget(widget: Json): WabWidget {
  return defined({
    id: text(widget.id),
    uri: text(widget.uri),
    name: text(widget.name),
    label: text(widget.label),
    icon: text(widget.icon),
    visible: widget.visible !== false,
    openAtStart: widget.openAtStart === true,
    index: pixels(widget.index),
    position: widget.position ? cleanPosition(widget.position) : undefined,
    config: text(widget.config) ?? obj(widget.config),
  });
}

function cleanSet(value: unknown): WabWidgetSet {
  const set = obj(value);
  return {
    widgets: list(set.widgets).map(cleanWidget),
    groups: list(set.groups).map((group) =>
      defined({
        id: text(group.id),
        label: text(group.label),
        visible: group.visible !== false,
        openAtStart: group.openAtStart === true,
        index: pixels(group.index),
        panel: { position: cleanPosition(obj(group.panel).position) },
        widgets: list(group.widgets).map(cleanWidget),
      }),
    ),
  };
}

export function cleanGrid(value: unknown): GridNode[] | undefined {
  if (!Array.isArray(value)) return undefined;
  return list(value).map((node) =>
    defined({
      type: text(node.type),
      id: text(node.id),
      width: size(node.width),
      height: size(node.height),
      content: cleanGrid(node.content),
    }),
  );
}

/**
 * Copy of an app with the shape the conversion expects. Apps written by hand or by old
 * versions have values of other types, and one of them must not stop the whole app.
 */
export function cleanApp(value: unknown): WabConfig {
  const app = obj(secureAddresses(value));
  const map = obj(app.map);
  const theme = obj(app.theme);
  const extent = obj(map.mapOptions).extent;
  const viewpoint = obj(obj(map.mapOptions).initialState).viewpoint;
  const grid = cleanGrid(obj(obj(obj(app.layoutDefinition).layout).config).content);
  return defined({
    title: text(app.title),
    subtitle: text(app.subtitle),
    logo: text(app.logo),
    logoLink: text(app.logoLink),
    logoAlt: text(app.logoAlt),
    portalUrl: text(app.portalUrl),
    titleColor: text(app.titleColor),
    links: list(app.links).map(({ label, url }) => defined({ label: text(label), url: text(url) })),
    theme: defined({
      name: text(theme.name),
      styles: texts(theme.styles),
      customStyles: defined({ mainBackgroundColor: text(obj(theme.customStyles).mainBackgroundColor) }),
    }),
    map: defined({
      itemId: text(map.itemId),
      portalUrl: text(map.portalUrl),
      '3D': map['3D'] === true,
      mapOptions: defined({
        extent: extent ? (obj(extent) as unknown as Extent) : undefined,
        viewpoint: viewpoint ? obj(viewpoint) : undefined,
      }),
    }),
    widgetOnScreen: cleanSet(app.widgetOnScreen),
    widgetPool: cleanSet(app.widgetPool),
    dataSource: { dataSources: obj(obj(app.dataSource).dataSources) as Record<string, Json> },
    layoutDefinition: grid ? { layout: { config: { content: grid } } } : undefined,
  });
}
