import { describe, expect, it } from 'vitest';
import { convertHtml } from './html.ts';

const convert = (html: string): string => convertHtml(html, (url) => `https://example.com/${url}`);

describe('convertHtml', () => {
  it('turns boxes into paragraphs and keeps their alignment', () => {
    expect(convert('<div style="text-align: center;"><div>One</div><div align="right">Two</div></div>')).toBe(
      '<p style="text-align: center;">One</p><p style="text-align: right;">Two</p>',
    );
  });

  it('replaces the font tag with styles', () => {
    expect(convert('<font color="#ff0000" size="4" face="Arial">Red</font>')).toBe(
      '<p><span style="font-size: 18px; font-family: Arial; color: #ff0000;">Red</span></p>',
    );
  });

  it('carries open formatting over to the next paragraph', () => {
    expect(convert('<b>One<div>Two</div></b>')).toBe(
      '<p><strong>One</strong></p><p><strong>Two</strong></p>',
    );
  });

  it('never crosses tags', () => {
    expect(convert('<b>a<i>b</b>c</i>')).toBe('<p><strong>a<em>b</em></strong><em>c</em></p>');
  });

  it('keeps lists, links and images', () => {
    expect(convert('<ul><li><div>A</div></li><li><a href="https://a.com/?x=1">B</a></li></ul>')).toBe(
      '<ul><li>A</li><li><a href="https://a.com/?x=1" target="_blank" rel="noopener noreferrer">B</a></li></ul>',
    );
    expect(convert('<img src="logo.png" width="50">')).toBe(
      '<p><img src="https://example.com/logo.png" width="50"></p>',
    );
  });

  it('drops scripts, unsafe links and empty boxes', () => {
    expect(convert('<script>alert(1)</script><div></div><a href="javascript:x()">Go</a>')).toBe(
      '<p><a>Go</a></p>',
    );
  });

  it('keeps the text of unknown tags and of table rows', () => {
    expect(convert('<o:p>x</o:p><table><tr><td>a</td><td>b</td></tr></table>')).toBe('<p>x</p><p>a b</p>');
  });

  it('reads attributes that contain a closing bracket', () => {
    expect(convertHtml('<p><img alt="a > b" src="https://x.org/i.png">Hi</p>', (url) => url)).toBe(
      '<p><img src="https://x.org/i.png" alt="a > b">Hi</p>',
    );
    expect(convertHtml('<p class="open>Hi</p>', (url) => url)).toBe('<p>Hi</p>');
  });

  it('keeps the size of images given as a percentage', () => {
    expect(convertHtml('<img src="https://x.org/i.png" width="100%">', (url) => url)).toContain(
      'width="100%"',
    );
    expect(convertHtml('<img src="https://x.org/i.png" style="width:40.5px">', (url) => url)).toContain(
      'width="40"',
    );
  });

  it('keeps links without protocol and names what it leaves out', () => {
    const lost: string[] = [];
    const html = convertHtml(
      '<a href=" //x.org/a">A</a><a href="page.html">B</a><a href="#top">C</a><iframe src="https://x.org/video"></iframe>',
      (url) => url,
      (what) => lost.push(what),
    );
    expect(html).toContain('href="https://x.org/a"');
    expect(lost).toEqual(['iframe https://x.org/video', 'link page.html']);
  });
});
