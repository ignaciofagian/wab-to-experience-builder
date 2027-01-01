import type { LayoutItem, WabConfig } from '../types.ts';
import type { AppBuilder } from '../convert/app-builder.ts';
import { background, pin, place } from './arrangement.ts';
import { blends } from './colors.ts';
import { addHtml, addImage, escapeHtml, plainText, type WidgetContext } from '../convert/helpers.ts';
import { linkAddress } from '../convert/html.ts';

/** Rough width of a text, to leave room for what comes after it. */
const textWidth = (text: string, size: number): number => Math.ceil(text.length * size * 0.6);

const MAX_LOGO_WIDTH = 180;

/** Width of a logo in the header, which Web AppBuilder drew 30 pixels high. */
async function logoWidth(url: string, height: number, app: AppBuilder): Promise<number> {
  const image = await app.imageSize(url);
  const width = image ? Math.round((30 * image.width) / image.height) : height;
  return Math.min(Math.max(width, height), MAX_LOGO_WIDTH);
}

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
export function headerLinks(source: WabConfig): Array<{ label: string; url: string }> {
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
export async function addHeader(
  source: WabConfig,
  title: string,
  color: string,
  bar: string,
  height: number,
  controller: { id: string; width: number } | undefined,
  searchId: string | undefined,
  context: WidgetContext,
): Promise<string> {
  const items: LayoutItem[] = [];
  const subtitle = plainText(source.subtitle);
  let left = 10;
  const logo = addLogo(source, title, context);
  if (logo && source.logo) {
    const size = Math.min(40, height - 6);
    const width = await logoWidth(context.assetUrl(source.logo), size, context.app);
    items.push(pin(logo, { left, top: (height - size) / 2 }, width, size));
    left += width + 8;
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
export function floatingHeader(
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
