# structured-markdown

Turn long LLM markdown responses into a scannable UI: sections as cards, long parts collapsible, short bullet lists as grids, and inline questions as real forms. It works while the response is still streaming.

```
# Title                      →  page title
intro text                   →  highlighted intro box
## Section                   →  card with a sticky header (collapsible if long)
### Subsection               →  inner card (collapsed with a preview line if long)
- short  - flat  - bullets   →  2-column grid
```ui:choice ... ```          →  radio / checkbox / text-input form
```

No new syntax for the model to learn: it already writes `##` and `###`. You only teach it the optional `ui:` blocks.

It's generic by default. Your own recurring outputs can get custom widgets, and anything that doesn't match a rule falls back to the generic layout (see [Tune it to your own patterns](#tune-it-to-your-own-patterns-recommended)).

---

## The technique (read this if you just want to build your own)

The whole idea is to **split the markdown on headings first, then render each piece with your normal markdown renderer**, instead of trying to restyle one big markdown tree.

1. **Clean the text.** Remove anything that should not render as prose:
   - complete ` ```ui:<type> ` blocks (they get rendered as forms, separately)
   - `:::thinking ... :::` blocks (model reasoning)
   - **while streaming:** anything from the last unclosed ` ```ui: ` or `:::thinking` onward, so half-written YAML never flashes on screen. Remember that one was open so you can show a skeleton.
2. **Parse line by line** into `{ title, intro, sections[{ title, content, subsections[{ title, content }] }] }`:
   - the first `# ` is the title, text before the first `## ` is the intro
   - `## ` opens a section, `### ` opens a subsection in the current section
   - **track code fences** (` ``` ` / `~~~`) and ignore headings inside them
   - drop `---` horizontal rules, since the cards already separate content
   - **streaming guard:** if the last line is a heading shorter than 3 characters, skip it. Otherwise `## Re` becomes a section, then gets renamed on the next token, and the UI flickers
3. **Choose the layout from the size of the content:**
   - no `##` at all: render plain markdown, since there is nothing to structure
   - section longer than ~1000 chars: collapsible (open by default)
   - subsection longer than ~1000 chars: collapsed, showing a 150-char preview
   - bullet list with average item < 50 chars, longest item ≤ 150, and no nesting: render it as a 2-column grid
4. **Render every heading and title with an inline markdown renderer** that has no `<p>` wrapper, so `## **Bold** title` doesn't show raw asterisks.
5. **Pull out the `ui:` blocks** with a small YAML-subset parser and render them after the content as one form with a single Submit button. Send the answers back as the user's next message.
6. **Give users an escape hatch:** a toggle back to raw markdown.

Parsing is a single pass of `O(lines)`, so re-running it on every streamed chunk is fine. Memoize it on `content`.

---

## Use it

Copy `src/` into your project (shadcn-style, nothing to install from npm), then:

```bash
npm i react-markdown remark-gfm
```

```tsx
import { StructuredMarkdown } from './structured-markdown/StructuredMarkdown';
import './structured-markdown/styles.css';

<StructuredMarkdown
  content={message.text}
  isStreaming={isLatest && isGenerating}
  onUIBlocksSubmit={(answers) => sendMessage(JSON.stringify(answers))}
/>
```

| Prop | Default | |
|---|---|---|
| `content` | required | Markdown, partial or complete |
| `isStreaming` | `false` | Turns on the streaming guards, the skeleton, and the cursor |
| `view` | `'structured'` | Set to `'raw'` for plain markdown (connect it to your own toggle) |
| `collapseAfter` | `1000` | Character count above which a section becomes collapsible |
| `subsectionCollapseAfter` | `1000` | Character count above which a subsection starts collapsed |
| `subsectionMode` | `'threshold'` | `'threshold'`: only long subsections are collapsible. `'accordion'`: every subsection is collapsible, and short ones start open |
| `uiBlocksLocked` | `false` | Shows the built-in form as already answered. You persist this yourself (see below) |
| `components` | — | Extra `react-markdown` components, such as your code highlighter or link handler |
| `renderSection` | — | `(section) => ReactNode \| undefined`. Use it to render specific sections your own way (for example `## Pricing` as a table widget). Return `undefined` to keep the default |
| `renderUIBlocks` | — | Replaces the built-in form. Return `null` to hide it |
| `onUIBlocksSubmit` | — | Receives `{ [blockId]: optionId \| optionId[] \| text }` |

**Questions that stay answered.** A typical setup shows the form only on the latest message, and keeps it locked after a reload:

```tsx
const key = `ui-answered:${message.id}`;
const [answered, setAnswered] = useState(() => localStorage.getItem(key) === 'true');

<StructuredMarkdown
  content={message.text}
  subsectionMode="accordion"
  subsectionCollapseAfter={500}
  uiBlocksLocked={answered}
  renderUIBlocks={isLatest ? undefined : () => null} // hide questions on older messages
  onUIBlocksSubmit={(answers) => {
    localStorage.setItem(key, 'true');
    setAnswered(true);
    sendMessage(JSON.stringify(answers));
  }}
/>
```

**RTL and font size.** The component inherits both, so wrap it in a container: `<div dir="rtl" style={{ fontSize: 15 }}>…</div>`.

Want only the parser, or using Vue, Svelte, or a server? `src/parse.ts` has zero dependencies:

```ts
import { parseMarkdownStructure, extractUIBlocks, stripNonDisplayBlocks } from './parse';
```

Theming: override the `--sm-*` CSS variables on `.sm-root`. Dark mode follows the OS setting or a `.dark` ancestor.

---

## Teach your model the `ui:` blocks

Add this to your system prompt:

````text
When you need the user to choose or answer something, end your reply with one fenced
block per question, using exactly this format (2-space indents):

```ui:choice
id: deploy_target
label: Where should this deploy?
options:
  - id: vercel
    label: Vercel
  - id: aws
    label: AWS
```

Types: ui:choice (one answer), ui:multi (several answers), ui:input (free text: id, label, placeholder).
Structure long answers with ## sections and ### subsections.
````

---

## Tune it to your own patterns (recommended)

The generic layout works on any markdown. But every product has a few outputs it sees all the time: a `## Pricing` section, a `## Next Steps` checklist, a `## Risks` list, a block of JSON at the end. These deserve their own UI. Write explicit rules for those few, and let everything else fall through to the generic logic.

```
section → does a pattern rule match? ── yes → your custom widget
                    │
                    no
                    ↓
          generic logic (cards, collapse, grid lists)
```

### Ask before you build

**Coding agents:** before you implement this, ask the user these questions. Don't guess. If they have no examples yet, build only the generic version and leave space for patterns to be added later.

1. Paste 2–3 real responses from your model. Which sections or headings come up again and again?
2. For each recurring section, what is it, and what should it look like? For example: a table, a checklist, a timeline, step cards, key-value pairs, a code or JSON viewer, a form, or hidden by default.
3. Is the heading wording fixed, or does it vary ("Next Steps", "Next steps:", "**Action Items**")? Do you control the system prompt, so you can pin the exact wording?
4. Is there content that should never be shown to the user, or should always start collapsed (internal JSON, debug output, handoff data)?
5. Are there questions the model asks the user that should become inputs, so the user doesn't have to type answers?
6. Do some patterns only apply to one agent, mode or screen?

### Implement as a small rule list

```tsx
type Rule = { match: RegExp; render: (s: Section) => React.ReactNode };

// Order matters: the first match wins. Keep the patterns specific and anchored.
const rules: Rule[] = [
  { match: /^next\s+steps|action\s+items/i, render: (s) => <Checklist markdown={s.content} /> },
  { match: /^pricing/i,                     render: (s) => <PricingTable markdown={s.content} /> },
  { match: /handoff[\s_]json/i,             render: (s) => <CollapsedJson raw={s.content} /> },
];

<StructuredMarkdown
  content={text}
  renderSection={(s) => {
    const title = s.title.replace(/\*\*/g, '').replace(/:$/, '').trim(); // normalize before matching
    return rules.find((r) => r.match.test(title))?.render(s); // undefined → generic fallback
  }}
/>
```

Rules that keep this from getting fragile:

- **Match on the heading, not the body.** Headings are short and stable; body text isn't.
- **A pattern renderer must never throw or show an empty box.** If it can't parse the body (say, the table has the wrong shape), return `undefined` so the section falls back to the generic render. Wrong-but-readable beats broken.
- **Expect it to stream.** A pattern section arrives a few tokens at a time, so render partial content or a skeleton while `section.isStreaming` is true.
- **Pin the wording in the system prompt** for every heading you match on ("Always title this section exactly `## Next Steps`"). The prompt and the rules form a contract, so keep them next to each other in the code.
- **Start with 2–5 rules.** Add one only when you have seen the pattern in real output several times.
- **Test each rule** with one real sample response, plus one malformed version that should fall back.

Patterns don't have to be whole sections. The same idea works for subsections (`### Option A` / `### Option B` → side-by-side comparison cards), for list items (`- [ ]` → checkboxes), or for a fenced language tag you define yourself (` ```ui:timeline `), with a new case added to `extractUIBlocks`.

---

## Hand this to your AI coding assistant

If you'd rather have your assistant implement it in your own stack, paste this README and say:

> Implement the technique in "The technique" section for our chat message renderer. Reuse our existing markdown renderer and UI components, keep the parser pure and unit-tested, and port the tests from `src/parse.test.ts`. Before building, ask me the questions in "Ask before you build", then add pattern rules only for the recurring outputs I confirm, with everything else falling back to the generic layout.

---

## Files

| File | What |
|---|---|
| `src/parse.ts` | Section parser, `ui:` block parser, and streaming-safe stripping. No dependencies |
| `src/StructuredMarkdown.tsx` | React renderer, using native `<details>` for collapse |
| `src/styles.css` | Theme tokens, layout, and dark mode |
| `src/parse.test.ts` | `npx tsx --test src/parse.test.ts` |

## Known limits

- The `ui:` parser handles a small YAML subset (flat keys plus one list of objects). Swap in the `yaml` package if your prompts need more.
- Setext headings (`Title\n=====`) are not detected. LLMs almost always write `#` headings.
- Sticky section headers use CSS `position: sticky`, so they stick inside whichever scroll container holds them.

## License

MIT
