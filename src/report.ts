import type { LogLevel, MigrationLog } from './log.ts';

export type IssueLevel = 'info' | 'warning' | 'unsupported';

export type IssueScope = 'app' | 'map' | 'widget';

export interface MigrationIssue {
  level: IssueLevel;
  scope: IssueScope;
  /** What the issue is about, e.g. a layer or widget title. */
  subject: string;
  message: string;
}

/** What a widget of the original app became. */
export interface ConvertedWidget {
  name: string;
  label: string;
  result: string;
}

/** Collects what was migrated and everything that could not be migrated 1:1, so users know what to review. */
export class MigrationReport {
  readonly issues: MigrationIssue[] = [];
  readonly converted: ConvertedWidget[] = [];
  private readonly log: MigrationLog | undefined;

  constructor(log?: MigrationLog) {
    this.log = log;
  }

  done(name: string, label: string, result: string): void {
    this.converted.push({ name, label, result });
    this.log?.add('done', `${label} (${name}) → ${result}`);
  }

  info(scope: IssueScope, subject: string, message: string): void {
    this.add({ level: 'info', scope, subject, message });
  }

  warn(scope: IssueScope, subject: string, message: string): void {
    this.add({ level: 'warning', scope, subject, message });
  }

  unsupported(scope: IssueScope, subject: string, message: string): void {
    this.add({ level: 'unsupported', scope, subject, message });
  }

  private add(issue: MigrationIssue): void {
    this.issues.push(issue);
    const level: LogLevel = issue.level;
    this.log?.add(level, `${issue.subject}: ${issue.message}`);
  }

  count(level: IssueLevel): number {
    return this.issues.filter((issue) => issue.level === level).length;
  }
}

export interface ReportSummary {
  title: string;
  source: string;
  generatedAt: string;
  widgets: number;
}

export const LEVEL_TITLES: Record<IssueLevel, string> = {
  unsupported: 'Not migrated',
  warning: 'Migrated with differences',
  info: 'Notes',
};

/** Names come from the app: they must not add HTML or lines to the report. */
function escapeText(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/\r?\n/g, ' ');
}

function escapeCell(text: string): string {
  return escapeText(text).replace(/\|/g, '\\|');
}

export function reportToMarkdown(report: MigrationReport, summary: ReportSummary): string {
  const lines = [
    `# Migration report: ${escapeText(summary.title)}`,
    '',
    `- Source: ${escapeText(summary.source)}`,
    `- Generated: ${summary.generatedAt}`,
    `- Widgets migrated: ${report.converted.length}`,
    `- Widgets created: ${summary.widgets}`,
    `- Not migrated: ${report.count('unsupported')} · With differences: ${report.count('warning')} · Notes: ${report.count('info')}`,
    '',
  ];

  for (const level of ['unsupported', 'warning', 'info'] as const) {
    const issues = report.issues.filter((issue) => issue.level === level);
    if (issues.length === 0) continue;
    lines.push(`## ${LEVEL_TITLES[level]}`, '', '| Scope | Subject | Details |', '| --- | --- | --- |');
    for (const issue of issues) {
      lines.push(`| ${issue.scope} | ${escapeCell(issue.subject)} | ${escapeCell(issue.message)} |`);
    }
    lines.push('');
  }

  if (report.converted.length > 0) {
    lines.push('## Migrated', '', '| Widget | Original | Now |', '| --- | --- | --- |');
    for (const { label, name, result } of report.converted)
      lines.push(`| ${escapeCell(label)} | ${escapeCell(name)} | ${escapeCell(result)} |`);
    lines.push('');
  }

  if (report.issues.length === 0) lines.push('Everything was migrated without known differences.', '');
  return lines.join('\n');
}

/** Name for the files of an app. */
export function slugify(value: string): string {
  const plain = value.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase();
  const words = plain.replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '');
  return [...words].slice(0, 60).join('') || 'app';
}
