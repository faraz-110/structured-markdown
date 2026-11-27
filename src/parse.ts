/**
 * Zero-dependency parsers that turn an LLM markdown blob into a tree the UI can render.
 *
 *   # H1            -> title
 *   text before H2  -> intro
 *   ## H2           -> section   (card, collapsible when long)
 *   ### H3          -> subsection (accordion item)
 *   ```ui:choice    -> interactive block (pulled out of the text, rendered separately)
 */

export interface Subsection {
  id: string;
  title: string;
  content: string;
}

export interface Section {
  id: string;
  title: string;
  /** Markdown between the H2 and its first H3. */
  content: string;
  subsections: Subsection[];
  /** True for the last section while the response is still streaming. */
  isStreaming: boolean;
}

export interface MarkdownStructure {
  title: string | null;
  intro: string;
  sections: Section[];
}

const FENCE = /^\s*(```|~~~)/;
const HR = /^\s*(-{3,}|\*{3,}|_{3,})\s*$/;

/**
 * Split markdown on H1/H2/H3. Safe to call on every streamed chunk:
 * a half-typed heading on the last line ("## Re") is ignored until it is long enough.
 */
export function parseMarkdownStructure(markdown: string, isStreaming = false): MarkdownStructure {
  const lines = markdown.split('\n');
  let title: string | null = null;
  let intro = '';
  const sections: Section[] = [];
  let section: Section | null = null;
  let sub: Subsection | null = null;
  let inFence = false;

  const isPartial = (i: number, text: string) => isStreaming && i === lines.length - 1 && text.length < 3;
  const append = (prev: string, line: string) => (prev ? `${prev}\n${line}` : line);

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];

    if (FENCE.test(line)) inFence = !inFence;

    // Headings inside code fences are content, not structure.
    if (!inFence) {
      if (/^# /.test(line)) {
        title ??= line.slice(2).trim();
        continue;
      }
      if (/^## /.test(line)) {
        const text = line.slice(3).trim();
        if (text && !isPartial(i, text)) {
          if (sub && section) section.subsections.push(sub);
          if (section) sections.push(section);
          sub = null;
          section = { id: `section-${sections.length}`, title: text, content: '', subsections: [], isStreaming: false };
        }
        continue;
      }
      if (/^### /.test(line) && section) {
        const text = line.slice(4).trim();
        if (text && !isPartial(i, text)) {
          if (sub) section.subsections.push(sub);
          sub = { id: `${section.id}-sub-${section.subsections.length}`, title: text, content: '' };
        }
        continue;
      }
      // Cards already separate content visually; horizontal rules just add noise.
      if (HR.test(line)) continue;
    }

    if (sub) sub.content = append(sub.content, line);
    else if (section) section.content = append(section.content, line);
    else intro = append(intro, line);
  }

  if (sub && section) section.subsections.push(sub);
  if (section) {
    section.isStreaming = isStreaming;
    sections.push(section);
  }

  for (const s of sections) {
    s.content = s.content.trim();
    for (const ss of s.subsections) ss.content = ss.content.trim();
  }

  return { title, intro: intro.trim(), sections };
}

// ---------------------------------------------------------------------------
// UI blocks: fenced code blocks tagged ```ui:<type> carrying a tiny YAML subset.
// ---------------------------------------------------------------------------

export type UIBlockType = 'choice' | 'multi' | 'input' | 'action';

export interface UIBlock {
  type: UIBlockType;
  id: string;
  label?: string;
  [key: string]: unknown;
}

const UI_BLOCK = /```ui:(\w+)\n([\s\S]*?)```/g;
const UI_TYPES: UIBlockType[] = ['choice', 'multi', 'input', 'action'];

/**
 * Parse the YAML subset LLMs reliably produce:
 *   id: color
 *   label: Pick a color
 *   options:
 *     - id: red
 *       label: Red
 * shortcut: not a real YAML parser (no nesting past one list level, no quotes/multiline); swap in `yaml` if your prompts need more.
 */
export function parseUIBlockBody(body: string, type: UIBlockType): UIBlock | null {
  const data: Record<string, unknown> = {};
  let list: Record<string, string>[] | null = null;

  for (const line of body.split('\n')) {
    let m: RegExpMatchArray | null;
    if ((m = line.match(/^(\w+):\s*$/))) {
      list = [];
      data[m[1]] = list;
    } else if ((m = line.match(/^(\w+):\s*(.+)$/))) {
      data[m[1]] = m[2].trim();
      list = null;
    } else if ((m = line.match(/^\s*-\s+(\w+):\s*(.+)$/)) && list) {
      list.push({ [m[1]]: m[2].trim() });
    } else if ((m = line.match(/^\s+(\w+):\s*(.+)$/)) && list?.length) {
      list[list.length - 1][m[1]] = m[2].trim();
    }
  }

  if (typeof data.id !== 'string') return null;
  return { ...data, type, id: data.id };
}

/** All complete ```ui:*``` blocks, in order. Unknown types and blocks without an id are skipped. */
export function extractUIBlocks(markdown: string): UIBlock[] {
  const blocks: UIBlock[] = [];
  for (const [, type, body] of markdown.matchAll(UI_BLOCK)) {
    if (!UI_TYPES.includes(type as UIBlockType)) continue;
    const block = parseUIBlockBody(body, type as UIBlockType);
    if (block) blocks.push(block);
  }
  return blocks;
}

/**
 * Remove what should not render as text: complete ui blocks (rendered separately),
 * :::thinking::: blocks, and — while streaming — any block still being typed.
 * Returns `pendingUIBlock: true` when a ui block is mid-stream, so you can show a skeleton.
 */
export function stripNonDisplayBlocks(markdown: string, isStreaming = false): { text: string; pendingUIBlock: boolean } {
  let text = markdown.replace(/:::thinking[\s\S]*?:::/g, '').replace(UI_BLOCK, '');
  let pendingUIBlock = false;

  if (isStreaming) {
    const openThinking = text.lastIndexOf(':::thinking');
    if (openThinking !== -1) text = text.slice(0, openThinking);

    const openUI = text.lastIndexOf('```ui:');
    if (openUI !== -1) {
      text = text.slice(0, openUI);
      pendingUIBlock = true;
    }
  }

  return { text: text.trim(), pendingUIBlock };
}
