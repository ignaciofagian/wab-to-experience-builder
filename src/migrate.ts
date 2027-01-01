import type { ArcGisClient } from './arcgis/client.ts';
import { AppBuilder, EXB_VERSION, MAP_DATA_SOURCE_ID, MAP_WIDGET_ID } from './convert/app-builder.ts';
import {
  addController,
  addTabs,
  background,
  buttonRows,
  fill,
  gridCells,
  mapToolPlacement,
  pin,
  place,
  type ControllerOptions,
  type MapButton,
} from './convert/arrangement.ts';
import { addPhoneLayouts, PHONE_HEADER_HEIGHT, placedLogo } from './convert/mobile.ts';
import { hexOf, themeColor, themeDesign } from './convert/themes.ts';
import { linkAddress } from './convert/html.ts';
import { mapToolOptions } from './convert/map-tools.ts';
import { addHtml, addImage, escapeHtml, plainText, type WidgetContext } from './convert/helpers.ts';
import { MANUAL_REPLACEMENTS, widgetConverters, widgetName } from './convert/widgets.ts';
import { cleanApp } from './clean.ts';
import { obj, text } from './json.ts';
import type { ResolvedInput } from './input.ts';
import type { MigrationLog } from './log.ts';
import { MigrationReport } from './report.ts';
import type { ExbConfig, Json, ExbWidget, LayoutItem, WabConfig, WabPosition, WabWidget } from './types.ts';

export interface MigrationResult {
  title: string;
  config: ExbConfig;
  report: MigrationReport;
}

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

/** Relative luminance of a `#rrggbb` color. */
function luminance(color: string): number | undefined {
  const match = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hexOf(color) ?? '');
  if (!match) return undefined;
  const [red = 0, green = 0, blue = 0] = match.slice(1).map((part) => {
    const channel = parseInt(part, 16) / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}

/** Black or white, whichever reads better on a `#rrggbb` color. */
export function readableOn(color: string): string {
  return (luminance(color) ?? 0) > 0.4 ? '#000000' : '#ffffff';
}

/** Whether text of one color would disappear on a background of the other. */
function blends(color: string, background: string): boolean {
  const [one, other] = [luminance(color), luminance(background)];
  if (one === undefined || other === undefined) return false;
  return (Math.max(one, other) + 0.05) / (Math.min(one, other) + 0.05) < 1.6;
}

/** Mixes two `#rrggbb` colors; `amount` is the share of the second one. */
function mix(color: string, other: string, amount: number): string {
  const parts = (value: string): number[] => [1, 3, 5].map((at) => parseInt(value.slice(at, at + 2), 16));
  if (!/^#[0-9a-f]{6}$/i.test(color)) return color;
  const target = parts(other);
  const mixed = parts(color).map((part, index) => part * (1 - amount) + (target[index] ?? 0) * amount);
  return `#${mixed.map((part) => Math.round(part).toString(16).padStart(2, '0')).join('')}`;
}

function withOpacity(color: string, opacity: number): string {
  if (opacity >= 1 || !/^#[0-9a-f]{6}$/i.test(color)) return color;
  const alpha = Math.round(Math.max(0, opacity) * 255);
  return `${color}${alpha.toString(16).padStart(2, '0')}`;
}

function widgetLabel(widget: WabWidget): string {
  return plainText(widget.label) || widgetName(widget).replace(/([a-z])([A-Z])/g, '$1 $2');
}

/** Readable name of a widget of Experience Builder: `widgets/arcgis/near-me/` is Near Me. */
function widgetKind(uri = ''): string {
  if (uri === 'widgets/layout/fixed/') return 'Fixed Panel';
  const words = uri.split('/').filter(Boolean).at(-1)?.split('-') ?? [];
  return words.map((word) => word.charAt(0).toUpperCase() + word.slice(1)).join(' ');
}

const TOP_LEFT = { left: false, right: true, top: false, bottom: true };

/** Writes an Experience Builder app equivalent to a Web AppBuilder app. */
export async function migrate(
  input: ResolvedInput,
  client: ArcGisClient,
  log?: MigrationLog,
): Promise<MigrationResult> {
  const { portalUrl, appItemId } = input;
  const source = cleanApp(input.app);
  const report = new MigrationReport(log);
  const app = new AppBuilder(client, report, input.webMap);
  const title = plainText(source.title) || 'Web AppBuilder app';
  const theme = source.theme?.name ?? 'FoldableTheme';
  log?.add('info', `App "${title}" with the ${theme.replace(/Theme$/, '')} theme, from ${input.source}`);

  const isScene = source.map?.['3D'] === true;
  if (input.webMapError) {
    report.warn(
      'map',
      'Web map',
      `The web map could not be read (${input.webMapError}): layers used by widgets were not checked. Use a token for secured content.`,
    );
  }

  for (const file of input.missingFiles ?? [])
    report.warn('app', file, 'This settings file could not be read: its widget has the default settings.');

  const deadLinks = (source.links ?? []).filter((link) => !linkAddress(link.url));
  if (deadLinks.length > 0)
    report.warn(
      'app',
      'Header links',
      `Left out, as their address leads nowhere: ${deadLinks.map((link) => plainText(link.label) || link.url || 'without label').join(', ')}.`,
    );

  const isLocal = !appItemId && !/^https?:/i.test(input.source);
  const localFiles = new Set<string>();
  const context: WidgetContext = {
    app,
    title,
    dataSources: source.dataSource?.dataSources ?? {},
    assetUrl: (url) => {
      const known = url.replace(/\$\{(itemId|appId)\}/g, appItemId ?? '');
      if (/^(https?:|data:)/i.test(known)) return known;
      if (known.startsWith('//')) return `https:${known}`;
      if (isLocal) {
        localFiles.add(known);
        return known;
      }
      return new URL(known, appItemId ? `${portalUrl}/apps/webappviewer/` : input.source).href;
    },
  };

  app.dataSources[MAP_DATA_SOURCE_ID] = {
    id: MAP_DATA_SOURCE_ID,
    type: isScene ? 'WEB_SCENE' : 'WEB_MAP',
    itemId: source.map?.itemId,
    portalUrl,
    sourceLabel: title,
  };
  // The map takes the first widget id, which other widgets refer to.
  app.addWidget({ uri: 'widgets/arcgis/arcgis-map/', label: 'Map', config: {} }, app.nextId('widget'));

  const design = themeDesign(source);
  const color = themeColor(source);
  const tools: Record<string, boolean> = {};
  const toolOptions: Json = {};
  const toolPlaces: Array<{ name: string; position: WabPosition }> = [];
  const onMap: LayoutItem[] = [];
  const mapButtons: MapButton[] = [];
  const buttons: string[] = [];
  const openAtStart: string[] = [];
  const tables: Array<{ id: string; open: boolean }> = [];
  let headerSearch: string | undefined;
  const searches: string[] = [];
  const coordinates: string[] = [];
  // The floating header moves aside to leave room for the tools of the map.
  const shift = design.header === 'floating' ? 45 : 0;

  const convert = async (widget: WabWidget): Promise<string | undefined> => {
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
  const addTool = (widget: WabWidget): boolean => {
    const tool = MAP_TOOLS[widgetName(widget)];
    if (!tool) return false;
    // These two have a place of their own in the Map widget.
    if (!tools[tool] && !['canScaleBar', 'canOverviewMap'].includes(tool))
      toolPlaces.push({ name: tool.replace(/^can/, ''), position: widget.position ?? {} });
    if (!tools[tool]) report.done(widgetName(widget), widgetLabel(widget), 'Tool of the map');
    tools[tool] = true;
    const options = mapToolOptions(widgetName(widget), obj(widget.config));
    if (options) toolOptions[tool.replace(/^can/, '')] = options;
    return true;
  };
  const addButton = async (widget: WabWidget): Promise<void> => {
    if (addTool(widget)) return;
    const id = await convert(widget);
    if (!id) return;
    buttons.push(id);
    if (widget.openAtStart) openAtStart.push(id);
  };

  const themeWidget = (suffix: string): WabWidget | undefined =>
    source.widgetOnScreen?.widgets?.find(
      ({ uri }) => uri?.startsWith('themes/') && uri.endsWith(`${suffix}/Widget`),
    );
  const headerWidget = themeWidget('Header') ?? themeWidget('HeaderController');
  const hasHeader = design.header !== 'none' && headerWidget?.visible !== false;
  const headerHeight = headerWidget?.position?.height ?? design.headerHeight;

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
      searches.push(id);
      const inHeader = position.relativeTo === 'browser' && Number(position.top) < 10;
      if (inHeader && hasHeader && design.header === 'bar' && !headerSearch) headerSearch = id;
      else {
        const spans = position.left !== undefined && position.right !== undefined;
        // Launchpad shows the search inside its header.
        const place = shift && spans ? { left: 350, top: 24 } : isPlaced ? position : { left: 55, top: 5 };
        const moved =
          shift && typeof place.left === 'number' ? { ...place, left: place.left + shift } : place;
        onMap.push(pin(id, moved, position.width ?? 280, 32));
      }
    } else if (name === 'Coordinate') {
      coordinates.push(id);
      const { bottom } = position;
      // The scale bar of the Map widget sits lower than the original one.
      const lifted = typeof bottom === 'number' && bottom < 58 ? { ...position, bottom: 58 } : position;
      onMap.push(pin(id, isPlaced ? lifted : { left: 7, bottom: 58 }, 320, 32));
    } else if (name === 'AttributeTable') {
      tables.push({ id, open: widget.openAtStart === true });
    } else if (isPlaced) {
      mapButtons.push({ id, position, open: widget.openAtStart === true });
    } else {
      buttons.push(id);
      if (widget.openAtStart) openAtStart.push(id);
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
      `The ${theme.replace(/Theme$/, '')} theme has no bar for these widgets, so they were not visible and are left out.`,
    );
  for (const widget of showsPool ? (source.widgetPool?.widgets ?? []) : []) {
    if (widget.visible !== false) await addButton(widget);
  }
  for (const group of showsPool ? poolGroups : []) {
    const widgets = (group.widgets ?? []).filter((widget) => widget.visible !== false);
    if (widgets.length > 1)
      report.warn('app', group.label || 'Widget group', 'The widgets of this group became separate buttons.');
    for (const widget of widgets) await addButton(widget);
  }
  // The bar of this theme has these tools built in.
  if (design.controller === 'dart')
    for (const uri of ['ZoomSlider', 'HomeButton', 'MyLocation'])
      addTool({ uri: `widgets/${uri}/Widget`, position: { left: 10, top: 10 } });

  const controllerPanels: ExbConfig['controllerPanels'] = {};
  const iconColor = readableOn(color);
  const panel = (position: string, width: number, extra: Json): Json => ({
    position,
    offsetX: 0,
    offsetY: 0,
    width: `${width}px`,
    widthMode: 'CUSTOM',
    heightMode: 'STRETCH',
    ...extra,
  });
  const headerSpace = hasHeader && design.header === 'bar' ? headerHeight : 0;
  const themed = (options: Partial<ControllerOptions>): ControllerOptions => ({
    open: openAtStart,
    button: design.mapButton,
    step: design.mapButton,
    icon: 20,
    color,
    iconColor,
    activeColor: mix(color, '#000000', 0.3),
    ...options,
  });

  let headerController: { id: string; width: number } | undefined;
  const page: LayoutItem[] = [];
  const mapInset = { left: '0px', right: '0px', top: '0px', bottom: '0px' };
  const kind = design.controller === 'header' && !hasHeader ? 'launchpad' : design.controller;
  // These two showed the title over the map, with or without buttons.
  if (buttons.length > 0 || kind === 'box' || kind === 'dart') {
    const count = buttons.length;
    if (kind === 'header') {
      const button = design.whiteHeader ? 45 : 40;
      const id = addController(
        app,
        controllerPanels,
        buttons,
        themed({
          button: Math.min(headerHeight, button),
          step: button,
          icon: design.whiteHeader ? 20 : 24,
          align: 'end',
          panel: panel('TOP_RIGHT', 360, { offsetX: -5, top: `${headerSpace + 5}px`, bottom: '5px' }),
        }),
      );
      headerController = { id, width: count * button };
    } else if (kind === 'sidebar') {
      const id = addController(
        app,
        controllerPanels,
        buttons,
        themed({
          button: 44,
          step: 46,
          icon: 22,
          vertical: true,
          panel: panel('TOP_LEFT', 310, { offsetX: 55, top: `${headerSpace}px`, bottom: '24px' }),
        }),
      );
      const auto = { left: false, right: true, top: false, bottom: false, height: 'STRETCH' };
      const bbox = { left: '0px', top: '0px', bottom: '0px', width: '55px' };
      page.push(place(id, bbox, auto));
      app.addStyle(id, background(color));
      mapInset.left = '55px';
    } else if (kind === 'box') {
      const { position = { right: 0, top: 0 } } = themeWidget('BoxController') ?? {};
      const atBottom = position.top === undefined;
      const heading = addHtml(
        context,
        'Title',
        `<p><span style="color: ${iconColor}; font-size: 20px;">${escapeHtml(title)}</span></p>`,
        { padding: { unit: 'px', number: [18, 20, 0, 20] } },
      );
      const id =
        count > 0 &&
        addController(
          app,
          controllerPanels,
          buttons,
          themed({
            button: 48,
            step: 56,
            icon: 24,
            shape: 'circle',
            align: 'center',
            panel: panel(
              'TOP_RIGHT',
              340,
              atBottom ? { top: '0px', bottom: '160px' } : { top: '160px', bottom: '0px' },
            ),
          }),
        );
      const edge = { right: 0, ...(atBottom ? { bottom: 0 } : { top: 0 }) };
      onMap.push(pin(heading, edge, 340, 160));
      app.addStyle(heading, background(color));
      if (id) onMap.push(pin(id, { right: 10, ...(atBottom ? { bottom: 30 } : { top: 80 }) }, 320, 50));
    } else if (kind === 'dart') {
      const heading = addHtml(
        context,
        'Title',
        `<p><span style="color: #ffffff; font-size: 28px;">${escapeHtml(title)}</span></p>`,
      );
      const id =
        count > 0 &&
        addController(
          app,
          controllerPanels,
          buttons,
          themed({ button: 40, step: 48, shape: 'circle', sizes: sameSize(buttons, 320, 450) }),
        );
      const across = { left: false, right: false, top: true, bottom: false, width: 'STRETCH' };
      const bar = { left: '0px', right: '0px', bottom: '36px', height: '100px' };
      const style = { ...background('rgba(0,0,0,0.5)'), padding: { unit: 'px', number: [8, 10, 0, 10] } };
      onMap.push(place(heading, bar, across));
      app.addStyle(heading, style);
      if (id) onMap.push(place(id, { left: '10px', right: '10px', bottom: '42px', height: '46px' }, across));
    } else {
      const button = 40;
      const width = count * (button + 10);
      const id = addController(
        app,
        controllerPanels,
        buttons,
        themed({
          button,
          step: button + 10,
          icon: 24,
          shape: 'circle',
          align: 'center',
          panel: panel('TOP_LEFT', 350, {
            offsetX: 10,
            offsetY: headerSpace + (design.header === 'floating' ? 120 : 10),
            height: '480px',
            heightMode: 'CUSTOM',
          }),
        }),
      );
      const auto = { left: false, right: true, top: true, bottom: false };
      onMap.push(place(id, { bottom: '10px', width: `${width}px`, height: '44px' }, auto, true));
    }
  }

  const mapButtonColor = withOpacity(design.mapButtonColor ?? color, design.mapButtonOpacity ?? 1);
  for (const row of buttonRows(mapButtons)) {
    const [first, second] = row;
    if (!first) continue;
    const isLeft = first.position.left !== undefined;
    const offset = ({ position }: MapButton): number =>
      Number((isLeft ? position.left : position.right) ?? 0);
    const step = second ? Math.abs(offset(second) - offset(first)) : design.mapButton;
    const ids = row.map(({ id }) => id);
    const sizes = Object.fromEntries(
      row.map(({ id, position }) => [id, { width: position.width ?? 400, height: position.height ?? 410 }]),
    );
    const id = addController(
      app,
      controllerPanels,
      ids,
      themed({
        open: row.filter(({ open }) => open).map((button) => button.id),
        shape: design.header === 'floating' ? 'circle' : 'rectangle',
        color: mapButtonColor,
        iconColor: readableOn(design.mapButtonColor ?? color),
        activeColor: design.mapButtonColor ?? mix(color, '#000000', 0.3),
        step,
        several: true,
        sizes,
      }),
    );
    const { top, bottom } = first.position;
    const edge = isLeft ? first : (row.at(-1) ?? first);
    const place = isLeft ? edge.position.left : edge.position.right;
    const position = {
      ...(isLeft ? { left: place } : { right: place }),
      ...(top === undefined ? { bottom: bottom ?? 10 } : { top }),
    };
    onMap.push(pin(id, position, row.length * step, design.mapButton + 4));
  }
  if (tables.length > 0) {
    // The table opened from the bottom edge, as wide as the window.
    const table = panel('BOTTOM_LEFT', 0, {
      left: '0px',
      right: '0px',
      height: '300px',
      widthMode: 'STRETCH',
      heightMode: 'CUSTOM',
    });
    const ids = tables.map(({ id }) => id);
    const open = tables.filter((table) => table.open).map(({ id }) => id);
    const width = 36 * ids.length;
    const options = themed({ open, button: 32, step: 36, icon: 16, panel: table });
    const id = addController(app, controllerPanels, ids, options);
    const auto = { left: false, right: true, top: true, bottom: false };
    const taken = buttons.length > 0 && ['launchpad', 'dart', 'box'].includes(kind);
    if (taken) onMap.push(pin(id, { right: 20, bottom: kind === 'dart' ? 146 : 180 }, width, 36));
    else {
      onMap.push(place(id, { bottom: '0px', width: `${width}px`, height: '36px' }, auto, true));
    }
  }

  const docked = await dockWidgets(source, convert, color, context);
  app.applyExtentRules();
  await app.applyExportRules();
  const themeName = theme.replace(/Theme$/, '');
  if (['Launchpad', 'Dart', 'Box'].includes(themeName))
    report.info(
      'app',
      `${themeName} theme`,
      'Its bar of buttons was rebuilt with a widget controller: position and colors are kept, animations are not.',
    );

  app.widgets[MAP_WIDGET_ID] = {
    id: MAP_WIDGET_ID,
    uri: 'widgets/arcgis/arcgis-map/',
    version: EXB_VERSION,
    label: 'Map',
    config: {
      toolConfig: { canZoom: false, canHome: false, canSearch: false, canNavigation: false, ...tools },
      ...(Object.keys(toolOptions).length > 0 ? { toolOptions } : {}),
      layoutIndex: 'custom-layout',
      customLayoutPlacement: mapToolPlacement(toolPlaces),
      ...mapState(source),
    },
    useDataSources: [{ dataSourceId: MAP_DATA_SOURCE_ID, mainDataSourceId: MAP_DATA_SOURCE_ID }],
  };

  if (hasHeader && design.header === 'floating')
    onMap.unshift(...floatingHeader(source, title, shift, context));
  const mapLayout = app.addLayout(onMap, 'Map FixedLayout');
  const bodyLayout = app.addLayout([
    docked.map ? { ...docked.map, widgetId: MAP_WIDGET_ID } : fill(MAP_WIDGET_ID, mapInset),
    ...docked.items,
    ...page,
  ]);
  const barColor = design.whiteHeader ? '#ffffff' : color;
  const barText = source.titleColor || (design.whiteHeader ? color : readableOn(color));
  const headerLayout =
    hasHeader && design.header === 'bar'
      ? addHeader(source, title, barText, barColor, headerHeight, headerController, headerSearch, context)
      : undefined;
  const hasTitle = hasHeader || kind === 'box' || kind === 'dart';
  const logo = placedLogo(app, [...Object.values(app.layouts[headerLayout ?? '']?.content ?? {}), ...onMap]);
  const phone = addPhoneLayouts(app, controllerPanels, {
    ...(hasTitle
      ? {
          heading: {
            title,
            color: headerLayout ? barText : iconColor,
            background: headerLayout ? barColor : color,
            ...(logo ? { logo } : {}),
          },
        }
      : {}),
    inHeader: headerLayout !== undefined,
    links: hasHeader ? headerLinks(source) : [],
    buttons: [...buttons, ...mapButtons.map(({ id }) => id), ...tables.map(({ id }) => id)],
    controller: themed({
      open: [...openAtStart, ...[...mapButtons, ...tables].filter(({ open }) => open).map(({ id }) => id)],
    }),
    searches,
    coordinates,
    docked: docked.widgets,
    tools,
  });
  // Layouts are read when the app opens, so the map takes its final content here.
  app.widgets[MAP_WIDGET_ID].layouts = { MapFixedLayout: { LARGE: mapLayout, SMALL: phone.map } };
  const header =
    headerLayout && phone.header
      ? {
          layout: { LARGE: headerLayout, SMALL: phone.header },
          height: { LARGE: `${headerHeight}px`, SMALL: `${PHONE_HEADER_HEIGHT}px` },
          backgroundColor: barColor,
          textColor: barText,
        }
      : undefined;
  if (localFiles.size > 0)
    report.warn(
      'app',
      'Images',
      `They are files of the app folder: copy them to a server and set their address. ${[...localFiles].join(', ')}`,
    );
  const hasFooter = themeWidget('Footer') !== undefined && themeWidget('Footer')?.visible !== false;

  const config: ExbConfig = {
    exbVersion: EXB_VERSION,
    mainSizeMode: 'LARGE',
    theme: 'themes/default/',
    template: 'blank-fullscreen',
    ...(/^#[0-9a-f]{6}$/i.test(color) && readableOn(color) === '#ffffff'
      ? { customTheme: { colors: { primary: color } } }
      : {}),
    ...(header ? { header } : {}),
    ...(hasFooter
      ? {
          footer: { layout: { LARGE: app.addLayout([]) }, height: { LARGE: '24px' }, backgroundColor: color },
        }
      : {}),
    pages: {
      page_0: {
        id: 'page_0',
        type: 'NORMAL',
        mode: 'FIT_WINDOW',
        label: 'Map',
        layout: { LARGE: bodyLayout, SMALL: phone.body },
        isDefault: true,
        isVisible: true,
        header: header !== undefined,
        footer: hasFooter,
      },
    },
    pageStructure: [{ page_0: [] }],
    layouts: app.layouts,
    widgets: app.widgets,
    dialogs: app.dialogs,
    controllerPanels,
    dataSources: app.dataSources,
    utilities: app.utilities,
    views: app.views,
    sections: app.sections,
    messageConfigs: app.messageConfigs,
    widgetsManifest: {},
    forBuilderAttributes: { lockLayout: false },
    attributes: { portalUrl, title },
  };
  return { title, config, report };
}

/** An extent set in the app wins over the one of the web map. */
function mapState(source: WabConfig): Json {
  const viewPoint = source.map?.mapOptions?.viewpoint;
  if (source.map?.['3D'])
    return viewPoint?.camera
      ? {
          isUseCustomMapState: true,
          initialMapDataSourceID: MAP_DATA_SOURCE_ID,
          initialMapState: { viewPoint, rotation: Number(viewPoint.rotation) || 0, viewType: '3d' },
        }
      : { isUseCustomMapState: false };
  const extent = source.map?.mapOptions?.extent;
  if (!extent || ![extent.xmin, extent.ymin, extent.xmax, extent.ymax].every(Number.isFinite))
    return { isUseCustomMapState: false };
  return {
    isUseCustomMapState: true,
    initialMapDataSourceID: MAP_DATA_SOURCE_ID,
    initialMapState: { extent, rotation: 0, viewType: '2d' },
  };
}

const sameSize = (ids: readonly string[], width: number, height: number): ControllerOptions['sizes'] =>
  Object.fromEntries(ids.map((id) => [id, { width, height }]));

/** Images the author chose; the ones of Web AppBuilder have an equivalent in each new widget. */
function ownIcon(icon: string | undefined, { assetUrl }: WidgetContext): Json | undefined {
  if (!icon || !/^(https:|data:image)/i.test(icon)) return undefined;
  return { svg: assetUrl(icon), properties: { filename: 'icon', originalName: 'icon', inlineSvg: false } };
}

/** Widgets that were always open beside the map: the grid of Dashboard and the docked panels. */
async function dockWidgets(
  source: WabConfig,
  convert: (widget: WabWidget) => Promise<string | undefined>,
  color: string,
  context: WidgetContext,
): Promise<{
  map?: LayoutItem;
  items: LayoutItem[];
  widgets: Array<{ id: string; label: string }>;
}> {
  const { app } = context;
  const items: LayoutItem[] = [];
  const cells = new Map<string, Array<{ id: string; label: string }>>();
  // The viewer showed every panel with a widget, also those marked as not visible, as some themes do.
  const groups = source.widgetOnScreen?.groups ?? [];
  const grid = source.layoutDefinition?.layout?.config?.content;
  const keys = new Set(['map', ...groups.map(({ id = '' }) => id)]);
  const inGrid = grid && new Set(gridCells(grid, keys).map(({ id }) => id));
  for (const group of groups) {
    const key = group.id ?? '';
    if (inGrid && !inGrid.has(key)) {
      for (const widget of group.widgets ?? [])
        if (widget.uri && widget.visible !== false)
          app.report.unsupported('widget', widgetLabel(widget), 'It has no place in the grid of the app.');
      continue;
    }
    const widgets = cells.get(key) ?? [];
    for (const widget of group.widgets ?? []) {
      const id = widget.visible === false ? undefined : await convert(widget);
      if (id) widgets.push({ id, label: widget.label?.trim() || widgetName(widget) });
    }
    if (widgets.length > 0) cells.set(key, widgets);
  }
  // A label may carry HTML, as the title of the app.
  const widgets = [...cells.values()].flat().map(({ id, label }) => ({ id, label: plainText(label) }));
  if (cells.size === 0) return { items, widgets };
  const titleColor = readableOn(color);
  const addCell = (
    left: string,
    top: string,
    width: string,
    height: string,
    id: string,
    label: string,
  ): void => {
    const title = addHtml(
      context,
      `${label} title`,
      `<p><span style="color: ${titleColor}; font-size: 14px;">${escapeHtml(plainText(label))}</span></p>`,
    );
    const heading = { ...background(color), padding: { unit: 'px', number: [5, 8, 0, 8] } };
    items.push(place(title, { left, top, width, height: '30px' }, TOP_LEFT));
    app.addStyle(title, heading);
    const body = { left, top: `calc(${top} + 30px)`, width, height: `calc(${height} - 30px)` };
    items.push(place(id, body, TOP_LEFT));
    if (!app.widgets[id]?.style?.background) app.addStyle(id, background('#ffffff'));
  };

  /** Widgets that shared a cell are shown in tabs, as they were. */
  const addCells = (
    left: string,
    top: string,
    width: string,
    height: string,
    widgets: ReadonlyArray<{ id: string; label: string }>,
  ): void => {
    const [first, second] = widgets;
    if (!first) return;
    if (!second) {
      addCell(left, top, width, height, first.id, first.label);
      return;
    }
    const { tabs, section } = addTabs(app, widgets, color, titleColor);
    items.push(place(tabs, { left, top, width, height: '30px' }, TOP_LEFT));
    const body = { left, top: `calc(${top} + 30px)`, width, height: `calc(${height} - 30px)` };
    const { setting } = place('', body, TOP_LEFT);
    items.push({ type: 'SECTION', sectionId: section, bbox: body, ...(setting ? { setting } : {}) });
    for (const { id } of widgets)
      if (!app.widgets[id]?.style?.background) app.addStyle(id, background('#ffffff'));
  };

  if (grid) {
    let map: LayoutItem | undefined;
    const seen = new Set<string>();
    for (const cell of gridCells(grid, new Set(['map', ...cells.keys()]))) {
      if (seen.has(cell.id)) continue;
      seen.add(cell.id);
      const percent = (value: number): string => `${Math.round(value * 100) / 100}%`;
      // Cells are separated by a small gap, as in the original grid.
      const box = {
        left: percent(cell.left),
        top: percent(cell.top),
        width: `calc(${percent(cell.width)} - 4px)`,
        height: percent(cell.height),
      };
      if (cell.id === 'map') {
        const mapBox = { ...box, height: `calc(${box.height} - 4px)` };
        map = place('', mapBox, TOP_LEFT);
        continue;
      }
      const height = `${percent(cell.height)} - 4px`;
      addCells(box.left, percent(cell.top), box.width, height, cells.get(cell.id) ?? []);
    }
    return { ...(map ? { map } : {}), items, widgets };
  }

  const [first] = groups.filter((group) => cells.has(group.id ?? ''));
  const { left, width = 360 } = first?.panel?.position ?? {};
  const x = left === undefined ? `calc(100% - ${width}px)` : '0px';
  const [only] = widgets;
  if (only && widgets.length === 1) {
    // This panel had no title.
    items.push(place(only.id, { left: x, top: '0px', width: `${width}px`, height: '100%' }, TOP_LEFT));
    if (!app.widgets[only.id]?.style?.background) app.addStyle(only.id, background('#ffffff'));
  } else addCells(x, '0%', `${width}px`, '100%', widgets);
  app.report.info('app', 'Side panel', 'Its panel is always open now; the reader could fold or enlarge it.');
  return {
    map: fill('', left === undefined ? { right: `${width}px` } : { left: `${width}px` }),
    items,
    widgets,
  };
}

/** Rough width of a text, to leave room for what comes after it. */
const textWidth = (text: string, size: number): number => Math.ceil(text.length * size * 0.6);

function addLogo(source: WabConfig, title: string, context: WidgetContext): string | undefined {
  // `images/app-logo.png` is the logo every new app gets, not one the author chose.
  if (!source.logo || source.logo === 'images/app-logo.png') return undefined;
  const alt = plainText(source.logoAlt);
  // Apps without an alternative text often repeat the link there.
  return addImage(
    context,
    'Logo',
    source.logo,
    /^https?:/i.test(alt) ? title : alt || title,
    source.logoLink,
  );
}

/** Titles keep the font, size and color the author gave them. */
function inlineHtml(value: string | undefined, fallback: string, background: string): string {
  if (!value || !/<\w/.test(value)) return escapeHtml(fallback);
  return value
    .replace(/<\/?(div|p|br)\b[^>]*>/gi, '')
    .replace(/\scolor="(#[0-9a-f]{6})"/gi, (own, color: string) => (blends(color, background) ? '' : own));
}

const headingHtml = (source: WabConfig, title: string, color: string, size: number, bar: string): string => {
  const subtitle = plainText(source.subtitle);
  return (
    `<p><span style="color: ${color}; font-size: ${size}px;">${inlineHtml(source.title, title, bar)}</span>` +
    (subtitle
      ? `<span style="color: ${color}; font-size: ${size - 6}px;"> &nbsp;${inlineHtml(source.subtitle, subtitle, bar)}</span>`
      : '') +
    '</p>'
  );
};

/** Links of the header that lead somewhere. */
function headerLinks(source: WabConfig): Array<{ label: string; url: string }> {
  return (source.links ?? []).flatMap((link) => {
    const url = linkAddress(link.url);
    return url ? [{ label: plainText(link.label) || link.url || '', url }] : [];
  });
}

function linksHtml(source: WabConfig, color: string): { html: string; width: number } | undefined {
  const links = headerLinks(source);
  if (links.length === 0) return undefined;
  const anchors = links.map(
    ({ label, url }) =>
      `<a href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer">` +
      `<span style="color: ${color};">${escapeHtml(label)}</span></a>`,
  );
  const labels = links.map(({ label }) => label);
  return { html: `<p>${anchors.join(' &nbsp; ')}</p>`, width: textWidth(labels.join('    '), 16) + 16 };
}

function centerText(app: AppBuilder, id: string): void {
  const widget = app.widgets[id];
  if (widget) widget.config.style = { verticalAlignment: 'middle', wrap: false };
}

/** Header bar: logo, title, subtitle and links from the left, buttons and search from the right. */
function addHeader(
  source: WabConfig,
  title: string,
  color: string,
  bar: string,
  height: number,
  controller: { id: string; width: number } | undefined,
  searchId: string | undefined,
  context: WidgetContext,
): string {
  const items: LayoutItem[] = [];
  const subtitle = plainText(source.subtitle);
  let left = 10;
  const logo = addLogo(source, title, context);
  if (logo) {
    const size = Math.min(40, height - 6);
    items.push(pin(logo, { left, top: (height - size) / 2 }, size, size));
    left += size + 8;
  }
  const size = height > 60 ? 24 : 20;
  const width = textWidth(title, size) + (subtitle ? textWidth(subtitle, size - 6) + 12 : 0) + 8;
  const links = linksHtml(source, color);
  const titleId = addHtml(context, 'Title', headingHtml(source, title, color, size, bar));
  const titleWidth = Math.min(
    width,
    Math.max(300, (links ? 860 : 1220) - left - (controller?.width ?? 0) - (searchId ? 275 : 0)),
  );
  items.push(pin(titleId, { left, top: 0 }, titleWidth, height));
  centerText(context.app, titleId);
  if (links) {
    const linksId = addHtml(context, 'Links', links.html);
    const start = left + titleWidth + 20;
    items.push(pin(linksId, { left: start, top: 0 }, Math.min(links.width, 360), height));
    centerText(context.app, linksId);
  }
  let right = 0;
  if (searchId) {
    items.push(pin(searchId, { right: 4, top: (height - 32) / 2 }, 265, 32));
    right = 275;
  }
  if (controller) {
    const box = {
      right: `${right}px`,
      top: '0px',
      width: `min(${controller.width + 4}px, 45%)`,
      height: `${height}px`,
    };
    items.push(place(controller.id, box, { left: true, right: false, top: false, bottom: true }));
  }
  return context.app.addLayout(items, 'Header');
}

/** Rounded header of the Launchpad theme, over the map. */
function floatingHeader(
  source: WabConfig,
  title: string,
  shift: number,
  context: WidgetContext,
): LayoutItem[] {
  const heading = headingHtml(source, title, '#ffffff', 18, '#333333');
  const box = addHtml(context, 'Title', heading);
  const style = {
    ...background('rgba(51,51,51,0.9)', 23),
    padding: { unit: 'px', number: [0, 320, 0, 58] },
  };
  const items = [pin(box, { left: 15 + shift, top: 17 }, 670, 46)];
  context.app.addStyle(box, style);
  centerText(context.app, box);
  const logo = addLogo(source, title, context);
  if (logo) items.push(pin(logo, { left: 20 + shift, top: 20 }, 40, 40));
  const links = linksHtml(source, '#333333');
  if (links) {
    const linksId = addHtml(context, 'Links', links.html);
    const over = {
      ...background('rgba(255,255,255,0.85)', 4),
      padding: { unit: 'px', number: [2, 6, 0, 6] },
    };
    items.push(pin(linksId, { left: 30 + shift, top: 66 }, Math.min(links.width + 12, 600), 24));
    context.app.addStyle(linksId, over);
  }
  return items;
}

function addSplash(widget: WabWidget, context: WidgetContext): void {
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
