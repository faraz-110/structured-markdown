import React, { Children, isValidElement, useMemo, useState } from 'react';
import ReactMarkdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { parseMarkdownStructure, extractUIBlocks, stripNonDisplayBlocks, type UIBlock, type Section } from './parse';

export interface StructuredMarkdownProps {
  content: string;
  /** Pass true while tokens are still arriving. */
  isStreaming?: boolean;
  /** 'structured' (default) or 'raw' to show plain markdown. Wire it to your own toggle. */
  view?: 'structured' | 'raw';
  /** Sections whose total text exceeds this get a collapse toggle. */
  collapseAfter?: number;
  /** Subsections longer than this start collapsed with a preview line. */
  subsectionCollapseAfter?: number;
  /** 'threshold' (default): only long subsections can collapse. 'accordion': every subsection can, short ones start open. */
  subsectionMode?: 'threshold' | 'accordion';
  /** Show the built-in form as already answered (disabled). Store this yourself, e.g. in localStorage per message. */
  uiBlocksLocked?: boolean;
  /** Extra react-markdown components (code highlighting, links, etc.). */
  components?: Components;
  /** Replace the built-in renderer for a section, e.g. to turn "## FAQ" into a custom widget. Return undefined to fall back. */
  renderSection?: (section: Section) => React.ReactNode | undefined;
  /** Replace the built-in ```ui:*``` form. Return null to hide it (e.g. on older messages). */
  renderUIBlocks?: (blocks: UIBlock[]) => React.ReactNode;
  /** Called by the built-in form with { blockId: answer }. */
  onUIBlocksSubmit?: (answers: Record<string, string | string[]>) => void;
}

const textOf = (node: React.ReactNode): string =>
  typeof node === 'string' || typeof node === 'number'
    ? String(node)
    : Array.isArray(node)
      ? node.map(textOf).join('')
      : isValidElement(node)
        ? textOf((node.props as { children?: React.ReactNode }).children)
        : '';

const hasNestedList = (node: React.ReactNode): boolean =>
  Array.isArray(node)
    ? node.some(hasNestedList)
    : isValidElement(node) &&
      (node.type === 'ul' || node.type === 'ol' || hasNestedList((node.props as { children?: React.ReactNode }).children));

/** Short, flat bullet lists become a 2-column grid; long or nested ones stay a normal list. */
function CompactList({ children }: { children?: React.ReactNode }) {
  const items = Children.toArray(children).filter(isValidElement);
  const lengths = items.map((li) => textOf(li).length);
  const avg = lengths.reduce((a, b) => a + b, 0) / (lengths.length || 1);
  const compact = lengths.length > 0 && avg < 50 && Math.max(...lengths) <= 150 && !items.some(hasNestedList);
  return <ul className={compact ? 'sm-grid-list' : undefined}>{children}</ul>;
}

/** Render **bold** etc. in headings without a wrapping <p>. */
const Inline = ({ children }: { children: string }) => (
  <ReactMarkdown remarkPlugins={[remarkGfm]} components={{ p: ({ children }) => <>{children}</> }}>
    {children}
  </ReactMarkdown>
);

// Module-level so React keeps the same component type across streamed renders (no remounts).
const remarkPlugins = [remarkGfm];
const Md = ({ children, components }: { children: string; components: Components }) => (
  <ReactMarkdown remarkPlugins={remarkPlugins} components={components}>
    {children}
  </ReactMarkdown>
);

function DefaultUIBlocks({
  blocks,
  onSubmit,
  locked = false,
}: {
  blocks: UIBlock[];
  onSubmit?: StructuredMarkdownProps['onUIBlocksSubmit'];
  locked?: boolean;
}) {
  const [answers, setAnswers] = useState<Record<string, string | string[]>>({});
  const [submitted, setSubmitted] = useState(false);
  const sent = submitted || locked;
  const set = (id: string, v: string | string[]) => setAnswers((a) => ({ ...a, [id]: v }));
  const opts = (b: UIBlock) => (Array.isArray(b.options) ? (b.options as { id: string; label: string }[]) : []);

  return (
    <form
      className="sm-ui"
      onSubmit={(e) => {
        e.preventDefault();
        setSubmitted(true);
        onSubmit?.(answers);
      }}
    >
      <fieldset disabled={sent}>
        {blocks.map((b) => (
          <div key={b.id} className="sm-ui-block">
            {b.label && <div className="sm-ui-label">{b.label}</div>}
            {(b.type === 'choice' || b.type === 'multi') && (
              <div className="sm-grid-list">
                {opts(b).map((o) => {
                  const cur = answers[b.id];
                  const checked = b.type === 'multi' ? Array.isArray(cur) && cur.includes(o.id) : cur === o.id;
                  return (
                    <label key={o.id} className="sm-option">
                      <input
                        type={b.type === 'multi' ? 'checkbox' : 'radio'}
                        name={b.id}
                        checked={checked}
                        onChange={() => {
                          if (b.type !== 'multi') return set(b.id, o.id);
                          const list = Array.isArray(cur) ? cur : [];
                          set(b.id, checked ? list.filter((x) => x !== o.id) : [...list, o.id]);
                        }}
                      />
                      {o.label}
                    </label>
                  );
                })}
              </div>
            )}
            {b.type === 'input' && (
              <input
                className="sm-input"
                aria-label={b.label ?? b.id}
                placeholder={typeof b.placeholder === 'string' ? b.placeholder : undefined}
                value={(answers[b.id] as string) ?? ''}
                onChange={(e) => set(b.id, e.target.value)}
              />
            )}
          </div>
        ))}
        <button type="submit" className="sm-submit">
          {sent ? 'Submitted' : 'Submit'}
        </button>
      </fieldset>
    </form>
  );
}

export function StructuredMarkdown({
  content,
  isStreaming = false,
  view = 'structured',
  collapseAfter = 1000,
  subsectionCollapseAfter = 1000,
  subsectionMode = 'threshold',
  uiBlocksLocked = false,
  components,
  renderSection,
  renderUIBlocks,
  onUIBlocksSubmit,
}: StructuredMarkdownProps) {
  const { text, pendingUIBlock } = useMemo(() => stripNonDisplayBlocks(content, isStreaming), [content, isStreaming]);
  const structure = useMemo(() => parseMarkdownStructure(text, isStreaming), [text, isStreaming]);
  const uiBlocks = useMemo(() => extractUIBlocks(content), [content]);
  const md = useMemo<Components>(() => ({ ul: CompactList, hr: () => null, ...components }), [components]);

  const tail = (
    <>
      {pendingUIBlock && !uiBlocks.length && <div className="sm-skeleton" aria-busy="true" aria-label="Loading questions" />}
      {uiBlocks.length > 0 &&
        (renderUIBlocks ? (
          renderUIBlocks(uiBlocks)
        ) : (
          <DefaultUIBlocks blocks={uiBlocks} onSubmit={onUIBlocksSubmit} locked={uiBlocksLocked} />
        ))}
      {isStreaming && <span className="sm-cursor" aria-hidden />}
    </>
  );

  // No H2s, or the user asked for raw: plain markdown is the honest rendering.
  if (view === 'raw' || structure.sections.length === 0) {
    return (
      <div className="sm-root">
        <Md components={md}>{text}</Md>
        {tail}
      </div>
    );
  }

  return (
    <div className="sm-root">
      {structure.title && (
        <h1 className="sm-title">
          <Inline>{structure.title}</Inline>
        </h1>
      )}
      {structure.intro && (
        <div className="sm-intro">
          <Md components={md}>{structure.intro}</Md>
        </div>
      )}

      {structure.sections.map((section) => {
        const custom = renderSection?.(section);
        if (custom !== undefined) return <React.Fragment key={section.id}>{custom}</React.Fragment>;

        const total = section.content.length + section.subsections.reduce((n, s) => n + s.content.length, 0);
        const body = (
          <div className="sm-body">
            {section.content && <Md components={md}>{section.content}</Md>}
            {section.subsections.map((sub) => {
              const isLong = sub.content.length > subsectionCollapseAfter;
              return isLong || subsectionMode === 'accordion' ? (
                <details key={sub.id} className="sm-sub" open={!isLong}>
                  <summary>
                    <strong>
                      <Inline>{sub.title}</Inline>
                    </strong>
                    {isLong && <span className="sm-preview">{sub.content.slice(0, 150).trim()}…</span>}
                  </summary>
                  <Md components={md}>{sub.content}</Md>
                </details>
              ) : (
                <div key={sub.id} className="sm-sub">
                  <strong>
                    <Inline>{sub.title}</Inline>
                  </strong>
                  <Md components={md}>{sub.content}</Md>
                </div>
              );
            })}
          </div>
        );
        const heading = (
          <h2>
            <Inline>{section.title}</Inline>
          </h2>
        );

        return total > collapseAfter ? (
          <details key={section.id} className="sm-section" open>
            <summary className="sm-header">{heading}</summary>
            {body}
          </details>
        ) : (
          <section key={section.id} className="sm-section">
            <div className="sm-header">{heading}</div>
            {body}
          </section>
        );
      })}
      {tail}
    </div>
  );
}

export default StructuredMarkdown;
