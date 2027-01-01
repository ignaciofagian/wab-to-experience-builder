import type { ExbConfig, Json, LayoutItem } from '../types.ts';
import {
  addController,
  background,
  buttonRows,
  pin,
  place,
  type ControllerOptions,
  type MapButton,
} from './arrangement.ts';
import type { Collected } from '../convert/collect.ts';
import { mix, readableOn, withOpacity } from './colors.ts';
import type { Frame } from './frame.ts';
import { addHtml, escapeHtml, type WidgetContext } from '../convert/helpers.ts';

/** The bars of buttons of an app, and the room they take. */
export interface Bars {
  kind: string;
  panels: ExbConfig['controllerPanels'];
  /** Buttons that go inside the header. */
  header?: { id: string; width: number };
  /** What is beside the map. */
  page: LayoutItem[];
  mapInset: { left: string; right: string; top: string; bottom: string };
}

/** What every bar needs to be made. */
interface Workshop {
  frame: Frame;
  context: WidgetContext;
  /** Space that the header takes at the top of the window. */
  headerSpace: number;
  themed: (options: Partial<ControllerOptions>) => ControllerOptions;
}

/** Settings of a controller with the colors of the theme. */
export const themedController =
  ({ design, color, iconColor }: Frame, openAtStart: string[]) =>
  (options: Partial<ControllerOptions>): ControllerOptions => ({
    open: openAtStart,
    button: design.mapButton,
    step: design.mapButton,
    icon: 20,
    color,
    iconColor,
    activeColor: mix(color, '#000000', 0.3),
    ...options,
  });

const panel = (position: string, width: number, extra: Json): Json => ({
  position,
  offsetX: 0,
  offsetY: 0,
  width: `${width}px`,
  widthMode: 'CUSTOM',
  heightMode: 'STRETCH',
  ...extra,
});

const sameSize = (ids: readonly string[], width: number, height: number): ControllerOptions['sizes'] =>
  Object.fromEntries(ids.map((id) => [id, { width, height }]));

/** Buttons at the end of the header. */
function addHeaderBar(
  bars: Bars,
  { buttons }: Collected,
  { frame, context: { app }, headerSpace, themed }: Workshop,
): void {
  const { panels } = bars;
  const { design, headerHeight } = frame;
  const button = design.whiteHeader ? 45 : 40;
  const id = addController(
    app,
    panels,
    buttons,
    themed({
      button: Math.min(headerHeight, button),
      step: button,
      icon: design.whiteHeader ? 20 : 24,
      align: 'end',
      panel: panel('TOP_RIGHT', 360, { offsetX: -5, top: `${headerSpace + 5}px`, bottom: '5px' }),
    }),
  );
  bars.header = { id, width: buttons.length * button };
}

/** Column of buttons at the left of the map. */
function addSideBar(
  bars: Bars,
  { buttons }: Collected,
  { frame: { color }, context: { app }, headerSpace, themed }: Workshop,
): void {
  const { panels } = bars;
  const id = addController(
    app,
    panels,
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
  bars.page.push(place(id, bbox, auto));
  app.addStyle(id, background(color));
  bars.mapInset.left = '55px';
}

/** Colored box with the title and the buttons, in a corner of the map. */
function addBox(bars: Bars, { buttons, onMap }: Collected, { frame, context, themed }: Workshop): void {
  const { panels } = bars;
  const { app, title } = context;
  const { color, iconColor, themeWidget } = frame;
  const { position = { right: 0, top: 0 } } = themeWidget('BoxController') ?? {};
  const atBottom = position.top === undefined;
  const heading = addHtml(
    context,
    'Title',
    `<p><span style="color: ${iconColor}; font-size: 20px;">${escapeHtml(title)}</span></p>`,
    { padding: { unit: 'px', number: [18, 20, 0, 20] } },
  );
  const id =
    buttons.length > 0 &&
    addController(
      app,
      panels,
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
}

/** Dark bar with the title and the buttons, at the bottom of the map. */
function addDarkBar(bars: Bars, { buttons, onMap }: Collected, { context, themed }: Workshop): void {
  const { panels } = bars;
  const { app, title } = context;
  const heading = addHtml(
    context,
    'Title',
    `<p><span style="color: #ffffff; font-size: 28px;">${escapeHtml(title)}</span></p>`,
  );
  const id =
    buttons.length > 0 &&
    addController(
      app,
      panels,
      buttons,
      themed({ button: 40, step: 48, shape: 'circle', sizes: sameSize(buttons, 320, 450) }),
    );
  const across = { left: false, right: false, top: true, bottom: false, width: 'STRETCH' };
  const bar = { left: '0px', right: '0px', bottom: '36px', height: '100px' };
  const style = { ...background('rgba(0,0,0,0.5)'), padding: { unit: 'px', number: [8, 10, 0, 10] } };
  onMap.push(place(heading, bar, across));
  app.addStyle(heading, style);
  if (id) onMap.push(place(id, { left: '10px', right: '10px', bottom: '42px', height: '46px' }, across));
}

/** Round buttons at the bottom of the map. */
function addRoundButtons(
  bars: Bars,
  { buttons, onMap }: Collected,
  { frame: { design }, context: { app }, headerSpace, themed }: Workshop,
): void {
  const { panels } = bars;
  const button = 40;
  const width = buttons.length * (button + 10);
  const id = addController(
    app,
    panels,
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

/** Buttons that the author placed over the map. */
function addMapButtons(
  bars: Bars,
  { mapButtons, onMap }: Collected,
  { frame: { design, color }, context: { app }, themed }: Workshop,
): void {
  const { panels } = bars;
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
      panels,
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
}

/** Attribute tables, which open from the bottom edge. */
function addTables(
  bars: Bars,
  { buttons, onMap, tables }: Collected,
  { context: { app }, themed }: Workshop,
): void {
  const { panels } = bars;
  const { kind } = bars;
  if (tables.length === 0) return;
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
  const id = addController(app, panels, ids, options);
  const auto = { left: false, right: true, top: true, bottom: false };
  const taken = buttons.length > 0 && ['launchpad', 'dart', 'box'].includes(kind);
  if (taken) onMap.push(pin(id, { right: 20, bottom: kind === 'dart' ? 146 : 180 }, width, 36));
  else {
    onMap.push(place(id, { bottom: '0px', width: `${width}px`, height: '36px' }, auto, true));
  }
}

/** Adds the buttons that open the widgets, where the theme had them. */
export function addBars(collected: Collected, frame: Frame, context: WidgetContext): Bars {
  const { design, hasHeader, headerHeight } = frame;
  const kind = design.controller === 'header' && !hasHeader ? 'launchpad' : design.controller;
  const bars: Bars = {
    kind,
    panels: {},
    page: [],
    mapInset: { left: '0px', right: '0px', top: '0px', bottom: '0px' },
  };
  const workshop: Workshop = {
    frame,
    context,
    headerSpace: hasHeader && design.header === 'bar' ? headerHeight : 0,
    themed: themedController(frame, collected.openAtStart),
  };
  // These two showed the title over the map, with or without buttons.
  if (kind === 'box') addBox(bars, collected, workshop);
  else if (kind === 'dart') addDarkBar(bars, collected, workshop);
  else if (collected.buttons.length > 0) {
    if (kind === 'header') addHeaderBar(bars, collected, workshop);
    else if (kind === 'sidebar') addSideBar(bars, collected, workshop);
    else addRoundButtons(bars, collected, workshop);
  }
  addMapButtons(bars, collected, workshop);
  addTables(bars, collected, workshop);
  return bars;
}
