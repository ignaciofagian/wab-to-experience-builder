/**
 * Rewrites the free HTML of Web AppBuilder in the few tags the Experience
 * Builder text widget understands; it prints any other tag as text.
 */

/** Tags that start a new paragraph. Tables become one paragraph per row. */
const BLOCKS = new Set(
  'address article aside blockquote center dd div dl dt fieldset footer form header hr main nav p pre section table tbody tfoot thead tr'.split(
    ' ',
  ),
);
const HEADINGS = new Set(['h1', 'h2', 'h3', 'h4', 'h5', 'h6']);
const LISTS = new Set(['ul', 'ol']);
const DROPPED_CONTENT =
  /<(style|script|title|head|iframe|object|video|audio|select|button)\b[\s\S]*?<\/\1\s*>/gi;
const INLINE: Record<string, string> = {
  a: 'a',
  b: 'strong',
  del: 's',
  em: 'em',
  font: 'span',
  i: 'em',
  s: 's',
  span: 'span',
  strike: 's',
  strong: 'strong',
  sub: 'sub',
  sup: 'sup',
  u: 'u',
};
/** Text properties worth keeping; positions and boxes would break the layout of the widget. */
const STYLES = new Set([
  'background-color',
  'color',
  'font-family',
  'font-size',
  'font-style',
  'font-weight',
  'text-decoration',
]);
/** Pixels of the sizes 1 to 7 of the old `font` tag. */
const FONT_SIZES = ['10px', '13px', '16px', '18px', '24px', '32px', '48px'];

/** A tag: its quoted attributes may contain `>`. One with an unclosed quote ends at the first `>`. */
const TAG = /<\/?[a-zA-Z](?:"[^"<]*"|'[^'<]*'|[^'"<>])*>|<\/?[a-zA-Z][^>]*>|[^<]+|</g;
const MEDIA = /<(iframe|video|audio|object|embed)\b([^>]*)>/gi;

const attributeText = (value: string): string => value.replace(/"/g, '&quot;');

function readAttributes(source: string): Map<string, string> {
  const attributes = new Map<string, string>();
  for (const match of source.matchAll(/([\w-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/g)) {
    attributes.set((match[1] ?? '').toLowerCase(), match[2] ?? match[3] ?? match[4] ?? '');
  }
  return attributes;
}

/** Entities inside a style (`&quot;` around font names) are decoded before splitting it on semicolons. */
function readStyles(attributes: Map<string, string>): Map<string, string> {
  const styles = new Map<string, string>();
  const source = (attributes.get('style') ?? '').replace(/&quot;|&#34;/g, "'").replace(/&amp;/g, '&');
  for (const declaration of source.split(';')) {
    const colon = declaration.indexOf(':');
    if (colon > 0)
      styles.set(declaration.slice(0, colon).trim().toLowerCase(), declaration.slice(colon + 1).trim());
  }
  return styles;
}

const styleAttribute = (styles: Array<[string, string]>): string =>
  styles.length > 0
    ? ` style="${attributeText(styles.map(([name, value]) => `${name}: ${value};`).join(' '))}"`
    : '';

/** Titles may carry HTML, which is dropped along with the entities it needs. */
export function plainText(value: string | undefined): string {
  const entities: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', nbsp: ' ', '#39': "'" };
  return (value ?? '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&(#39|\w+);/g, (entity, name: string) => entities[name] ?? entity)
    .replace(/\s+/g, ' ')
    .trim();
}

/** Address of a link the reader can follow, if it is one. */
export function linkAddress(value: string | undefined): string | undefined {
  const url = (value ?? '').trim();
  if (url.startsWith('//')) return `https:${url}`;
  return /^(https?:|mailto:|tel:)/i.test(url) ? url : undefined;
}

/** `onLost` gets what the text widget cannot show. */
export function convertHtml(
  html: string,
  assetUrl: (url: string) => string,
  onLost: (what: string) => void = () => {},
): string {
  for (const [, tag = '', source = ''] of html.matchAll(MEDIA)) {
    const attributes = readAttributes(source);
    onLost(`${tag.toLowerCase()} ${attributes.get('src') ?? attributes.get('data') ?? ''}`.trim());
  }
  const source = html.replace(/<!--[\s\S]*?-->/g, '').replace(DROPPED_CONTENT, '');
  let output = '';
  /** Open paragraph, heading or list item, and what it has so far. */
  let block: { tag: string; open: string; content: string; filled: boolean } | undefined;
  let lists: string[] = [];
  const inline: Array<{ source: string; tag: string; open: string }> = [];
  const alignments: Array<{ tag: string; align: string }> = [];

  const closeBlock = (): void => {
    if (!block) return;
    const closers = inline.map(({ tag }) => `</${tag}>`).reverse();
    block.content = block.content.replace(/(\s|<br>)+$/, '');
    // Empty blocks only came from the boxes the original HTML was laid out with.
    if (block.filled) output += `${block.open}${block.content}${closers.join('')}</${block.tag}>`;
    block = undefined;
  };
  const openBlock = (tag: string): void => {
    closeBlock();
    const align = alignments.findLast((entry) => entry.align)?.align;
    block = {
      tag,
      open: `<${tag}${align && align !== 'left' ? ` style="text-align: ${align};"` : ''}>`,
      content: inline.map(({ open }) => open).join(''),
      filled: false,
    };
  };
  const add = (content: string, visible: boolean): void => {
    if (!block) {
      if (!visible) return;
      openBlock(lists.length > 0 ? 'li' : 'p');
    }
    if (!block) return;
    block.content += content;
    block.filled ||= visible;
  };

  for (const [token] of source.matchAll(TAG)) {
    const match = /^<(\/?)([a-zA-Z][\w:-]*)([\s\S]*?)\/?>$/.exec(token);
    if (!match) {
      add(token === '<' ? '&lt;' : token, token.replace(/&nbsp;/g, ' ').trim() !== '');
      continue;
    }
    const closing = match[1] === '/';
    const tag = (match[2] ?? '').toLowerCase();
    const attributes = readAttributes(match[3] ?? '');

    if (tag === 'br') {
      if (!closing) add('<br>', false);
    } else if (tag === 'img') {
      const src = attributes.get('src');
      if (!src) continue;
      const alt = attributes.get('alt');
      const size = attributes.get('width') ?? readStyles(attributes).get('width') ?? '';
      const [, amount, unit = ''] = /^\s*(\d+)(?:\.\d+)?\s*(%?)/.exec(size) ?? [];
      const width = amount && `${amount}${unit}`;
      add(
        `<img src="${attributeText(assetUrl(src))}"${alt ? ` alt="${attributeText(alt)}"` : ''}${width ? ` width="${width}"` : ''}>`,
        true,
      );
    } else if (LISTS.has(tag)) {
      closeBlock();
      if (closing) {
        if (lists.length === 0) continue;
        output += `</${lists.at(-1)}>`;
        lists = lists.slice(0, -1);
      } else {
        output += `<${tag}>`;
        lists = [...lists, tag];
      }
    } else if (tag === 'li') {
      if (closing) closeBlock();
      else openBlock(lists.length > 0 ? 'li' : 'p');
    } else if (BLOCKS.has(tag) || HEADINGS.has(tag)) {
      if (closing) {
        const index = alignments.findLastIndex((entry) => entry.tag === tag);
        if (index >= 0) alignments.splice(index, 1);
      } else if (tag !== 'hr') {
        const align = readStyles(attributes).get('text-align') ?? attributes.get('align') ?? '';
        const known = /^(left|center|right|justify)$/i.exec(align)?.[0].toLowerCase();
        alignments.push({ tag, align: tag === 'center' ? 'center' : (known ?? '') });
      }
      // Inside a list item, the text goes on: a paragraph cannot be nested there.
      if (lists.length > 0) {
        if (block?.filled) add('<br>', false);
      } else {
        closeBlock();
        if (!closing && HEADINGS.has(tag)) openBlock(tag);
      }
    } else if (tag === 'td' || tag === 'th') {
      if (closing) add(' ', false);
    } else if (INLINE[tag]) {
      const target = INLINE[tag];
      if (closing) {
        const index = inline.findLastIndex((entry) => entry.source === tag);
        if (index < 0) continue;
        // Close what was opened later too, and open it again, so tags never cross.
        const later = inline.slice(index + 1);
        if (block) {
          block.content += [...later]
            .reverse()
            .map((entry) => `</${entry.tag}>`)
            .join('');
          block.content += `</${inline[index]?.tag}>${later.map((entry) => entry.open).join('')}`;
        }
        inline.splice(index, 1);
        continue;
      }
      const styles = [...readStyles(attributes)].filter(([name]) => STYLES.has(name));
      if (tag === 'font') {
        const size = FONT_SIZES[Number(attributes.get('size')) - 1];
        if (attributes.get('color')) styles.unshift(['color', attributes.get('color') ?? '']);
        if (attributes.get('face')) styles.unshift(['font-family', attributes.get('face') ?? '']);
        if (size) styles.unshift(['font-size', size]);
      }
      const href = tag === 'a' ? attributes.get('href') : undefined;
      const link = linkAddress(href);
      if (href?.trim() && !link && !href.trim().startsWith('#')) onLost(`link ${href.trim()}`);
      const open =
        `<${target}` +
        (link ? ` href="${attributeText(link)}" target="_blank" rel="noopener noreferrer"` : '') +
        `${styleAttribute(styles)}>`;
      inline.push({ source: tag, tag: target, open });
      if (block) block.content += open;
    }
    // Other tags are dropped; their text stays.
  }
  closeBlock();
  for (const list of [...lists].reverse()) output += `</${list}>`;
  return output || '<p></p>';
}
