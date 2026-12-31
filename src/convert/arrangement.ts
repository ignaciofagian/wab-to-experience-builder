import type { ExbConfig, Json, LayoutItem, WabPosition } from '../types.ts';
import type { AppBuilder } from './app-builder.ts';

/** Places widgets where Web AppBuilder had them. */

type Bbox = LayoutItem['bbox'];

const FILL_PROPS = {
  left: false,
  right: false,
  top: false,
  bottom: false,
  width: 'STRETCH',
  height: 'STRETCH',
};

export function place(widgetId: string, bbox: Bbox, autoProps: Json, hCenter = false): LayoutItem {
  return {
    type: 'WIDGET',
    widgetId,
    bbox: hCenter ? { ...bbox, left: '50%' } : bbox,
    setting: { autoProps, vCenter: false, hCenter },
  };
}

/** Pins the widget to all four sides. */
export function fill(widgetId: string, inset: Partial<Bbox> = {}): LayoutItem {
  const bbox = { left: '0px', right: '0px', top: '0px', bottom: '0px', ...inset };
  return place(widgetId, bbox, FILL_PROPS);
}

/** Pins the widget to the sides its position names; the opposite ones stay free. */
export function pin(widgetId: string, position: WabPosition, width: number, height: number): LayoutItem {
  const right = position.left === undefined && position.right !== undefined;
  const bottom = position.top === undefined && position.bottom !== undefined;
  const px = (value: number | string | undefined): string =>
    typeof value === 'string' ? value : `${value ?? 0}px`;
  const bbox: Bbox = {
    ...(right ? { right: px(position.right) } : { left: px(position.left) }),
    ...(bottom ? { bottom: px(position.bottom) } : { top: px(position.top) }),
    width: `${width}px`,
    height: `${height}px`,
  };
  return place(widgetId, bbox, { left: right, right: !right, top: bottom, bottom: !bottom });
}

export function background(color: string, radius = 0): Json {
  return {
    background: { color, fillType: 'fill', image: { url: '' } },
    ...(radius ? { borderRadius: { unit: 'px', number: [radius, radius, radius, radius] } } : {}),
  };
}

export interface ControllerOptions {
  open?: readonly string[];
  vertical?: boolean;
  align?: 'start' | 'center' | 'end';
  /** Side of the buttons and of the icons in them. */
  button: number;
  icon: number;
  shape?: 'circle' | 'rectangle';
  /** Distance from one button to the next. */
  step: number;
  color: string;
  iconColor: string;
  activeColor: string;
  /** Where every panel opens; without it, panels open next to their button. */
  panel?: Json;
  /** Size of the panels that open next to their button. */
  sizes?: Record<string, { width: number; height: number }>;
  several?: boolean;
  /** Screen size that shows this controller. */
  size?: 'LARGE' | 'SMALL';
}

/** Length the controller gives to a button, with the padding it adds around it. */
function ownLength(button: number, shape: 'circle' | 'rectangle'): number {
  const [circle, rectangle] = button <= 24 ? [3, 5] : button <= 32 ? [2, 6] : [4, 10];
  return button + 2 * (shape === 'circle' ? circle : rectangle);
}

export function addController(
  app: AppBuilder,
  controllerPanels: ExbConfig['controllerPanels'],
  ids: readonly string[],
  options: ControllerOptions,
): string {
  const layout = app.addLayout(
    ids.map((widgetId) => ({ type: 'WIDGET', widgetId, bbox: {} })),
    'Controller layout',
  );
  const { open = [], button, icon, shape = 'rectangle', color, iconColor, activeColor, several } = options;
  const id = app.addWidget({
    uri: 'widgets/common/controller/',
    label: 'Widget Controller',
    config: {
      behavior: {
        onlyOpenOne: !several,
        openStarts: several ? [...open] : open.slice(0, 1),
        displayType: 'STACK',
        vertical: options.vertical === true,
        size: Object.fromEntries(
          ids.map((one) => [one, options.sizes?.[one] ?? { width: 360, height: 480 }]),
        ),
        arrangement: options.panel ? 'fixed' : 'floating',
        alignment: options.align ?? 'start',
        overflownStyle: 'POPUP_WINDOW',
      },
      appearance: {
        space: 0,
        advanced: true,
        card: {
          showLabel: false,
          labelGrowth: options.step - ownLength(button, shape),
          showIndicator: false,
          showTooltip: true,
          avatar: { type: 'primary', size: 'custom', shape, buttonSize: button, iconSize: icon },
          variant: {
            default: { bg: color, iconColor },
            hover: { bg: activeColor, iconColor },
            active: { bg: activeColor, iconColor },
          },
        },
      },
    },
    layouts: { controller: { [options.size ?? 'LARGE']: layout } },
  });
  if (options.panel) controllerPanels[id] = options.panel;
  return id;
}

/**
 * The viewer finds a view by its label, with hyphens for spaces and commas, so
 * two alike would open the same one. Spaces at the end tell them apart unseen.
 */
function uniqueViewLabel(app: AppBuilder, label: string): string {
  const address = (value: unknown): string => String(value).replace(/[\s,]/g, '-');
  const taken = new Set(Object.values(app.views).map((view) => address(view.label)));
  let unique = label;
  while (taken.has(address(unique))) unique += ' ';
  return unique;
}

/** An area that shows one widget at a time, and the tabs that choose it. */
export function addTabs(
  app: AppBuilder,
  widgets: ReadonlyArray<{ id: string; label: string }>,
  color: string,
  textColor: string,
  size: 'LARGE' | 'SMALL' = 'LARGE',
): { tabs: string; section: string } {
  const section = app.nextId('section');
  const views = widgets.map(({ id, label: name }) => {
    const view = app.nextId('view');
    const label = size === 'SMALL' ? uniqueViewLabel(app, name) : name;
    app.views[view] = { id: view, label, layout: { [size]: app.addLayout([fill(id)], label) } };
    return view;
  });
  app.sections[section] = { id: section, label: 'Tabs', views };
  const item = (line: string): Json => ({
    color: textColor,
    bg: 'transparent',
    border: { color: line, width: '3px' },
    borderRadius: '0px',
    size: '14px',
  });
  const tabs = app.addWidget({
    uri: 'widgets/common/navigator/',
    label: 'Tabs',
    config: {
      data: { type: 'AUTO', section, views: [] },
      display: {
        type: 'nav',
        navStyle: 'underline',
        vertical: false,
        advanced: true,
        standard: {
          gap: '0px',
          scrollable: true,
          showIcon: false,
          showText: true,
          iconPosition: 'start',
          textAlign: 'center',
        },
        variant: {
          size: { fontSize: '14px', lineHeight: 1.4, paddingX: '10px', paddingY: '2px' },
          gutter: '0px',
          root: { bg: color, border: { width: 0 }, borderRadius: 'none' },
          item: { default: item('transparent'), hover: item(textColor), active: item(textColor) },
        },
      },
    },
    style: background(color),
  });
  return { tabs, section };
}

export interface MapButton {
  id: string;
  position: WabPosition;
  open: boolean;
}

/** Groups the buttons that sit in one evenly spaced row, so each row becomes one controller. */
export function buttonRows(buttons: readonly MapButton[]): MapButton[][] {
  const side = ({ position }: MapButton): 'left' | 'right' =>
    position.left === undefined ? 'right' : 'left';
  const offset = (button: MapButton): number => Number(button.position[side(button)] ?? 0);
  const lines = new Map<string, MapButton[]>();
  for (const button of buttons) {
    const { top, bottom } = button.position;
    const key = `${side(button)} ${top === undefined ? `bottom ${bottom}` : `top ${top}`}`;
    lines.set(key, [...(lines.get(key) ?? []), button]);
  }
  const rows: MapButton[][] = [];
  for (const line of lines.values()) {
    let row: MapButton[] = [];
    for (const button of [...line].sort((one, other) => offset(one) - offset(other))) {
      // A place in percentages has no distance to the others.
      if (!Number.isFinite(offset(button))) {
        rows.push([button]);
        continue;
      }
      const [first, second] = row;
      const last = row.at(-1);
      const gap = last ? offset(button) - offset(last) : 0;
      const step = first && second ? offset(second) - offset(first) : gap;
      if (last && (gap !== step || gap > 60 || gap < 36)) {
        rows.push(row);
        row = [];
      }
      row.push(button);
    }
    if (row.length > 0) rows.push(row);
  }
  // Rows pinned to the right are read from the other end.
  return rows.map((row) => (row[0] && side(row[0]) === 'right' ? row.reverse() : row));
}

export interface GridNode {
  type?: string;
  id?: string;
  width?: number;
  height?: number;
  content?: GridNode[];
}

/** Position of a cell, in percentages of the page. */
export interface Cell {
  id: string;
  left: number;
  top: number;
  width: number;
  height: number;
}

/** Turns the nested rows and columns of the Dashboard theme into cells, skipping the empty ones. */
export function gridCells(
  nodes: readonly GridNode[],
  used: ReadonlySet<string>,
  area: Omit<Cell, 'id'> = { left: 0, top: 0, width: 100, height: 100 },
  type = 'row',
): Cell[] {
  const hasCells = (node: GridNode): boolean =>
    node.type === 'row' || node.type === 'column'
      ? (node.content ?? []).some(hasCells)
      : used.has(node.id ?? '');
  const filled = nodes.filter(hasCells);
  const side = type === 'column' ? 'height' : 'width';
  const share = 100 / Math.max(1, nodes.length);
  const total = filled.reduce((sum, node) => sum + (node[side] ?? share), 0);
  const cells: Cell[] = [];
  let offset = side === 'width' ? area.left : area.top;
  for (const node of filled) {
    const length = (area[side] * (node[side] ?? share)) / total;
    const own =
      side === 'width'
        ? { left: offset, top: area.top, width: length, height: area.height }
        : { left: area.left, top: offset, width: area.width, height: length };
    offset += length;
    if (node.type === 'row' || node.type === 'column')
      cells.push(...gridCells(node.content ?? [], used, own, node.type));
    else cells.push({ id: node.id ?? '', ...own });
  }
  return cells;
}

/** Tools of the Map widget, by corner and in the order they had. */
export function mapToolPlacement(tools: ReadonlyArray<{ name: string; position: WabPosition }>): Json {
  const corner = (vertical: 'top' | 'bottom', horizontal: 'left' | 'right'): Json => {
    const own = tools
      .filter(
        ({ position }) =>
          (position.top === undefined && position.bottom !== undefined) === (vertical === 'bottom') &&
          (position.left === undefined && position.right !== undefined) === (horizontal === 'right'),
      )
      .sort((one, other) => Number(one.position[vertical] ?? 0) - Number(other.position[vertical] ?? 0))
      .map(({ name }) => name);
    return {
      isCornerHorizontal: false,
      cornerGroupChildren: own.slice(0, 1),
      horizontalGroupChildren: [],
      verticalGroupChildren: own.slice(1),
    };
  };
  return {
    leftTop: corner('top', 'left'),
    rightTop: corner('top', 'right'),
    rightBottom: corner('bottom', 'right'),
    leftBottom: corner('bottom', 'left'),
  };
}
