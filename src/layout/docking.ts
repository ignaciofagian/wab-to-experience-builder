import type { LayoutItem, WabConfig } from '../types.ts';
import { addTabs, background, fill, gridCells, place } from './arrangement.ts';
import type { ConvertWidget } from '../convert/collect.ts';
import { readableOn } from './colors.ts';
import { addHtml, escapeHtml, plainText, type WidgetContext } from '../convert/helpers.ts';
import { widgetLabel, widgetName } from '../convert/names.ts';

const TOP_LEFT = { left: false, right: true, top: false, bottom: true };

/** Widgets that were always open beside the map: the grid of Dashboard and the docked panels. */
export async function dockWidgets(
  source: WabConfig,
  convert: ConvertWidget,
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
