import type { ExbWidget, Json, LayoutItem, WabConfig, WabPosition, WabWidget } from '../types.ts';
import { pin, type MapButton } from '../layout/arrangement.ts';
import type { Frame } from '../layout/frame.ts';
import { obj, type WidgetContext } from './helpers.ts';
import { mapToolOptions } from '../widgets/map-tools.ts';
import { widgetKind, widgetLabel, widgetName } from './names.ts';
import { addSplash } from '../layout/splash.ts';
import { MANUAL_REPLACEMENTS, widgetConverters } from '../widgets/registry.ts';

/** On-screen widgets that are tools of the Map widget in Experience Builder. */
const MAP_TOOLS: Record<string, string> = {
  ExtentNavigate: 'canExtentNavigate',
  FullScreen: 'canFullScreen',
  Compass: 'canCompass',
  Home: 'canHome',
  HomeButton: 'canHome',
  MyLocation: 'canLocate',
  Navigate: 'canNavigation',
  OverviewMap: 'canOverviewMap',
  Scalebar: 'canScaleBar',
  ZoomSlider: 'canZoom',
};

/** Converts a widget and returns its new id; undefined when it was not converted. */
export type ConvertWidget = (widget: WabWidget) => Promise<string | undefined>;

/** The widgets of an app, already converted, by the place where they go. */
export interface Collected {
  /** Tools of the map, with their settings and where they were. */
  tools: Record<string, boolean>;
  toolOptions: Json;
  toolPlaces: Array<{ name: string; position: WabPosition }>;
  /** What is always visible over the map. */
  onMap: LayoutItem[];
  /** Widgets that open from a button over the map. */
  mapButtons: MapButton[];
  /** Widgets that open from the bar of the theme, and which of them start open. */
  buttons: string[];
  openAtStart: string[];
  tables: Array<{ id: string; open: boolean }>;
  headerSearch?: string;
  searches: string[];
  coordinates: string[];
}

/** Images the author chose; the ones of Web AppBuilder have an equivalent in each new widget. */
function ownIcon(icon: string | undefined, { assetUrl }: WidgetContext): Json | undefined {
  if (!icon || !/^(https:|data:image)/i.test(icon)) return undefined;
  return { svg: assetUrl(icon), properties: { filename: 'icon', originalName: 'icon', inlineSvg: false } };
}

export function widgetConverter(context: WidgetContext): ConvertWidget {
  const { app } = context;
  const { report } = app;
  return async (widget) => {
    const name = widgetName(widget);
    const label = widgetLabel(widget);
    const converter = widgetConverters[name];
    if (!converter) {
      const manual = MANUAL_REPLACEMENTS[name];
      const advice = manual ? `Add it by hand: ${manual}.` : 'It has no direct counterpart.';
      report.unsupported('widget', label, `The ${name} widget is not converted. ${advice}`);
      return undefined;
    }
    const config = widget.config && typeof widget.config === 'object' ? widget.config : {};
    const undo = app.checkpoint();
    try {
      if (name !== 'AttributeTable') await app.readLayers(config);
      const id = await converter(config, label, context);
      const icon = id && ownIcon(widget.icon, context);
      if (id && icon) app.widgets[id] = { ...app.widgets[id], icon } as ExbWidget;
      if (id) report.done(name, label, widgetKind(app.widgets[id]?.uri));
      else undo();
      return id;
    } catch (error) {
      undo();
      report.unsupported('widget', label, `Conversion failed: ${(error as Error).message}`);
      return undefined;
    }
  };
}

/** Converts the widgets that were on the screen and in the bar of the theme, in their order. */
export async function collectWidgets(
  source: WabConfig,
  frame: Frame,
  convert: ConvertWidget,
  context: WidgetContext,
): Promise<Collected> {
  const { report } = context.app;
  const { design, hasHeader, shift } = frame;
  const found: Collected = {
    tools: {},
    toolOptions: {},
    toolPlaces: [],
    onMap: [],
    mapButtons: [],
    buttons: [],
    openAtStart: [],
    tables: [],
    searches: [],
    coordinates: [],
  };
  const addTool = (widget: WabWidget): boolean => {
    const tool = MAP_TOOLS[widgetName(widget)];
    if (!tool) return false;
    // These two have a place of their own in the Map widget.
    if (!found.tools[tool] && !['canScaleBar', 'canOverviewMap'].includes(tool))
      found.toolPlaces.push({ name: tool.replace(/^can/, ''), position: widget.position ?? {} });
    if (!found.tools[tool]) report.done(widgetName(widget), widgetLabel(widget), 'Tool of the map');
    found.tools[tool] = true;
    const options = mapToolOptions(widgetName(widget), obj(widget.config));
    if (options) found.toolOptions[tool.replace(/^can/, '')] = options;
    return true;
  };
  const addButton = async (widget: WabWidget): Promise<void> => {
    if (addTool(widget)) return;
    const id = await convert(widget);
    if (!id) return;
    found.buttons.push(id);
    if (widget.openAtStart) found.openAtStart.push(id);
  };

  for (const widget of source.widgetOnScreen?.widgets ?? []) {
    const name = widgetName(widget);
    // Placeholders have no address, and theme widgets are the header and controllers rebuilt below.
    if (!widget.uri || widget.visible === false || widget.uri.startsWith('themes/')) continue;
    if (name === 'Splash') {
      addSplash(widget, context);
      continue;
    }
    if (addTool(widget)) continue;
    const id = await convert(widget);
    if (!id) continue;
    const position = widget.position ?? {};
    const isPlaced = [position.left, position.right].some((value) => value !== undefined);
    if (name === 'Search') {
      found.searches.push(id);
      const inHeader = position.relativeTo === 'browser' && Number(position.top) < 10;
      if (inHeader && hasHeader && design.header === 'bar' && !found.headerSearch) found.headerSearch = id;
      else {
        const spans = position.left !== undefined && position.right !== undefined;
        // Launchpad shows the search inside its header.
        const place = shift && spans ? { left: 350, top: 24 } : isPlaced ? position : { left: 55, top: 5 };
        const moved =
          shift && typeof place.left === 'number' ? { ...place, left: place.left + shift } : place;
        found.onMap.push(pin(id, moved, position.width ?? 280, 32));
      }
    } else if (name === 'Coordinate') {
      found.coordinates.push(id);
      const { bottom } = position;
      // The scale bar of the Map widget sits lower than the original one.
      const lifted = typeof bottom === 'number' && bottom < 58 ? { ...position, bottom: 58 } : position;
      found.onMap.push(pin(id, isPlaced ? lifted : { left: 7, bottom: 58 }, 320, 32));
    } else if (name === 'AttributeTable') {
      found.tables.push({ id, open: widget.openAtStart === true });
    } else if (isPlaced) {
      found.mapButtons.push({ id, position, open: widget.openAtStart === true });
    } else {
      found.buttons.push(id);
      if (widget.openAtStart) found.openAtStart.push(id);
    }
  }
  const showsPool = design.controller !== 'none';
  const poolGroups = (source.widgetPool?.groups ?? []).filter(({ visible }) => visible !== false);
  const pooled = [
    ...(source.widgetPool?.widgets ?? []),
    ...poolGroups.flatMap(({ widgets = [] }) => widgets),
  ];
  if (!showsPool && pooled.some(({ visible }) => visible !== false))
    report.info(
      'app',
      'Widget pool',
      `The ${frame.themeName} theme has no bar for these widgets, so they were not visible and are left out.`,
    );
  const entries = [
    ...(source.widgetPool?.widgets ?? []).map((widget) => ({ index: widget.index, widgets: [widget] })),
    ...poolGroups.map(({ index, label, openAtStart, widgets = [] }) => {
      const visible = widgets.filter((widget) => widget.visible !== false);
      if (showsPool && visible.length > 1)
        report.warn('app', label || 'Widget group', 'The widgets of this group became separate buttons.');
      const [first, ...others] = visible;
      return { index, widgets: first && openAtStart ? [{ ...first, openAtStart }, ...others] : visible };
    }),
  ];
  if (entries.every(({ index }) => index !== undefined))
    entries.sort((a, b) => Number(a.index) - Number(b.index));
  for (const { widgets } of showsPool ? entries : [])
    for (const widget of widgets) if (widget.visible !== false) await addButton(widget);
  // The bar of this theme has these tools built in.
  if (design.controller === 'dart')
    for (const uri of ['ZoomSlider', 'HomeButton', 'MyLocation'])
      addTool({ uri: `widgets/${uri}/Widget`, position: { left: 10, top: 10 } });

  return found;
}
