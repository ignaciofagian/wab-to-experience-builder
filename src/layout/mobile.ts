import type { ExbConfig, LayoutItem } from '../types.ts';
import { MAP_WIDGET_ID, type AppBuilder } from '../convert/app-builder.ts';
import {
  addController,
  addTabs,
  background,
  fill,
  pin,
  place,
  type ControllerOptions,
} from './arrangement.ts';
import { addText, escapeHtml } from '../convert/helpers.ts';

/**
 * The layout for phones, the same for every theme: title, one bar with all the
 * buttons, and the map. Experience Builder opens the panels of those buttons as
 * a sheet at the bottom, and uses the LARGE layout where there is no SMALL one.
 */

export const PHONE_HEADER_HEIGHT = 48;
const BAR_HEIGHT = 44;
const TABS_HEIGHT = 36;

const ACROSS = { left: false, right: false, top: false, bottom: true, width: 'STRETCH' };
const ACROSS_BOTTOM = { ...ACROSS, top: true, bottom: false };

const LINK_ICON = {
  svg:
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><path d="M7 4H4a4 4 0 0 0 0 8h3v-1.5H4a2.5 2.5 0 0 1 ' +
    '0-5h3zm2 0h3a4 4 0 0 1 0 8H9v-1.5h3a2.5 2.5 0 0 0 0-5H9zM5 7.25h6v1.5H5z"/></svg>',
  properties: { filename: 'link.svg', originalName: 'link.svg', inlineSvg: true },
};

export interface PhoneParts {
  /** Title over the content; apps without one only have the map and its buttons. */
  heading?: { title: string; color: string; background: string; logo?: string };
  /** The heading goes in the header of the app instead of the page. */
  inHeader: boolean;
  links: ReadonlyArray<{ label: string; url: string }>;
  buttons: readonly string[];
  /** Look of the buttons, taken from the theme. */
  controller: Pick<ControllerOptions, 'open' | 'color' | 'iconColor' | 'activeColor'>;
  searches: readonly string[];
  coordinates: readonly string[];
  /** Widgets that are always open beside the map. */
  docked: ReadonlyArray<{ id: string; label: string }>;
  /** Tools of the Map widget, whose corners are left free. */
  tools: Readonly<Record<string, boolean>>;
}

export interface PhoneLayouts {
  body: string;
  map: string;
  header?: string;
}

/** Title in one or two lines: the one of the large screen is cut after a few words. */
function headingItems(app: AppBuilder, heading: NonNullable<PhoneParts['heading']>): LayoutItem[] {
  const { title, color, logo } = heading;
  const size = title.length > 60 ? 13 : 16;
  const id = addText(
    app,
    'Title',
    `<p style="line-height: 1.25;"><span style="color: ${color}; font-size: ${size}px;">${escapeHtml(title)}</span></p>`,
    { ...background(heading.background), padding: { unit: 'px', number: [0, 8, 0, logo ? 52 : 10] } },
  );
  const text = app.widgets[id];
  if (text) text.config.style = { verticalAlignment: 'middle', wrap: true };
  const bbox = { left: '0px', right: '0px', top: '0px', height: `${PHONE_HEADER_HEIGHT}px` };
  return [place(id, bbox, ACROSS), ...(logo ? [pin(logo, { left: 8, top: 6 }, 36, 36)] : [])];
}

function addLinks(app: AppBuilder, links: PhoneParts['links']): string {
  const lines = links.map(
    ({ label, url }) =>
      `<p><a href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer"><u>${escapeHtml(label)}</u></a></p>`,
  );
  const id = addText(app, 'Links', lines.join(''), { padding: { unit: 'px', number: [12, 12, 12, 12] } });
  const widget = app.widgets[id];
  if (widget) widget.icon = LINK_ICON;
  return id;
}

export function addPhoneLayouts(
  app: AppBuilder,
  controllerPanels: ExbConfig['controllerPanels'],
  parts: PhoneParts,
): PhoneLayouts {
  const { heading, inHeader, controller, tools } = parts;
  const page: LayoutItem[] = [];
  let top = 0;
  let header: string | undefined;
  if (heading) {
    const items = headingItems(app, heading);
    if (inHeader) header = app.addLayout(items, 'Header');
    else {
      page.push(...items);
      top += PHONE_HEADER_HEIGHT;
    }
  }

  const buttons = [...parts.buttons, ...(parts.links.length > 0 ? [addLinks(app, parts.links)] : [])];
  if (buttons.length > 0) {
    const look = { ...controller, button: 40, step: BAR_HEIGHT, icon: 22, size: 'SMALL' as const };
    const id = addController(app, controllerPanels, buttons, look);
    app.addStyle(id, background(controller.color));
    page.push(place(id, { left: '0px', right: '0px', top: `${top}px`, height: `${BAR_HEIGHT}px` }, ACROSS));
    top += BAR_HEIGHT;
  }

  const hasDocked = parts.docked.length > 0;
  page.unshift(fill(MAP_WIDGET_ID, { top: `${top}px`, ...(hasDocked ? { bottom: '50%' } : {}) }));
  if (hasDocked) {
    const { tabs, section } = addTabs(app, parts.docked, controller.color, controller.iconColor, 'SMALL');
    const strip = { left: '0px', right: '0px', top: '50%', height: `${TABS_HEIGHT}px` };
    page.push(place(tabs, strip, ACROSS));
    const { bbox, setting } = fill('', { top: `calc(50% + ${TABS_HEIGHT}px)` });
    page.push({ type: 'SECTION', sectionId: section, bbox, ...(setting ? { setting } : {}) });
  }

  // On phones the map keeps full screen at the top right, zoom at the bottom right and extents at the bottom left.
  const onMap: LayoutItem[] = [
    ...parts.searches.map((id, index) => {
      const right = tools.canFullScreen ? '52px' : '8px';
      return place(id, { left: '8px', right, top: `${8 + index * 40}px`, height: '32px' }, ACROSS);
    }),
    ...parts.coordinates.map((id, index) => {
      const left = tools.canExtentNavigate ? '48px' : '8px';
      const bbox = { left, right: '52px', bottom: `${58 + index * 40}px`, height: '32px' };
      return place(id, bbox, ACROSS_BOTTOM);
    }),
  ];
  return {
    body: app.addLayout(page, 'Phone'),
    map: app.addLayout(onMap, 'Map FixedLayout'),
    ...(header ? { header } : {}),
  };
}

/** Logo placed on the large screen, to show the same one. */
export function placedLogo(app: AppBuilder, items: readonly LayoutItem[]): string | undefined {
  return items.find(({ widgetId = '' }) => app.widgets[widgetId]?.uri === 'widgets/common/image/')?.widgetId;
}
