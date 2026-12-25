# FudoKit design

**Correctness as code.** Help a TypeScript developer see a failure, understand the rule it breaks, and try a fix. Assume they know how to write a test, not what a counterexample is.

## Show the consequence first

Start with a concrete question: **Can this checkout oversell?** A cinema has four seats left. Three customers ask for one ticket, two tickets, then two more. Only one seat remains for the last customer, so the checkout must decline the whole order. Show the result before introducing terms like _invariant_ or _counterexample_.

- Keep the inputs, model and capacity fixed. In `nextSold(sold, qty)`, change only the guard: `sold < capacity` → `sold + qty <= capacity`.
- Show the running total, not just a verdict. **Before** shows `1 → 3 → 5` (oversold). **After fix** shows `1 → 3 → 3` (declined). The return value is the total sold, not the size of the order.
- Distinguish the evidence. The browser plays through a recorded input sequence locally. FudoKit checks the model and generates cases in Node.js. A model check covers the chosen instance. The checkout test covers the sequential orders it ran, not concurrent transactions.
- Use **FudoKit** in prose and UI and `fudokit` in imports and install commands. Use “Formal verification in TypeScript.” for the hero and “Correctness as code.” for the brand signature.

## Use Inlay sparingly

The three layers represent **Specify the rules → Verify the model → Test the code**. Keep the glass stack in the hero, the wireframe in the footer, and the flat mark beside the wordmark in navigation. Do not turn reading surfaces into glass panels.

| Role                      | Light                 | Dark                  |
| ------------------------- | --------------------- | --------------------- |
| Page / quiet surface      | `#ffffff` / `#f6f7f4` | `#171a19` / `#202523` |
| Primary / supporting text | `#181a19` / `#535a57` | `#f8f9f6` / `#b5bfb9` |
| Hairline                  | `#d9ddda`             | `#383f3b`             |
| Link / active text        | `#b1340c`             | `#ff986d`             |
| Handbook code surface     | `#191d1c`             | `#191d1c`             |
| Homepage code surface     | `#191d1c`             | `#101312`             |

Use Inlay orange (`#f4511b`) for a small mark, a punctuation point or a current-position indicator, not small text on white. Reserve green for success. Pair state colors with words, symbols or amounts. Use thin rules, alignment and space before adding another box. Round controls by about 8px and code panels by 12px.

Use **Outfit** for headings, prose and controls, and **DM Mono** for code, commands and technical values. Set headings at medium weight with tight spacing. Give handbook prose a line height near 1.7. Preserve indentation in code.

Serve the Latin WOFF2 files locally with their licenses in `apps/web/src/styles/fonts/`. Reconsider a typeface for a concrete issue such as missing glyphs or poor legibility. Check the wordmark, code wrapping and both themes before changing fonts.

The homepage and documentation share one theme preference. Follow the system until the reader chooses a theme. Keep the orange core, lit glass edges and dark code surfaces in both themes. Adapt the surrounding light, diagram labels and status colors to the canvas.

## Homepage: demonstrate one failure

Keep the first screen compact enough to reveal the start of the demo on a typical laptop. Use the Fumadocs `HomeLayout` header with links to Docs and GitHub. Pair “Get started” (to Quickstart) with a compact copyable install command for FudoKit and TLA-ts in the hero, and keep the full package-manager switcher and setup links in **Try FudoKit** at the bottom.

1. **Checkout.** Put the highlighted guard beside a ledger of orders, totals and outcomes. Show four capacity blocks and a striped fifth block for overflow. Keep the verdict beside the case number. Present the failing sequence immediately. The only choice is **Before** or **After fix**.
2. **How it works.** Pair each explanation with a short excerpt from [the runnable guide](apps/web/content/docs/tickets.mdx). Show the model definition, initial state, order actions and invariant; the driver calling `nextSold`; then `Cases.check` and the failing sequence. Keep all three steps visible without tabs or a scrolling editor. Leave setup and replay in the guide.
3. **One spec. Your choice of tools.** Show two independent choices branching from “Your spec”: verify with TLA-ts or TLC, and test in TypeScript or Rust. Align labels and tool names on opposite sides of a shared divider. Keep the gaps equal so each row reads as a phrase.
4. **Try FudoKit.** Show one copyable registry command for the selected package manager. Link to checker setup or the Rust adapter. Keep local build instructions in the contributor guide.

On wide screens, place the walkthrough heading and “Full example” link beside the longer model excerpt. Align each step with its code and keep their dividers level. On narrow screens, put each explanation immediately above its snippet. Preserve that reading order without shrinking the body text.

## Organize the docs as a developer handbook

A reader should be able to start with a failed check, not just chapter one. Let Fumadocs handle search, navigation, heading links, theme selection and Markdown actions. Prefer its theme variables and component props over replacement components.

Use a flat sidebar. Set the order in `apps/web/content/docs/meta.json` so the first link from Overview and the Next button agree. Keep existing URLs and heading links when changing a title.

- **Get started** has exactly two pages. **Overview** gives the mental model and points to **Quickstart**. Quickstart is one complete checkout example: set up the checker, model SAVE10, find the double discount, change the write and check the same rule again. Explain how to test the handler and point to the runnable driver guides under **Test an implementation**.
- **Specify** explains how to describe behavior and choose what a test can request or observe. Declaring that interface does not run a test.
- **Verify** helps readers run checks, interpret evidence and fail a test for the right reason.
- **Test an implementation** starts with the ticket example from the homepage. Use the SQLite payment example to show why the whole history matters. Fix the handler and rerun the same test. Present saved scenarios as an option, not a prerequisite. Show how the Rust adapter uses the same TypeScript model.
- **Reference** gives direct answers about calls, results and errors. Link to the guide for the reasoning instead of repeating it.

Name guides for the reader's task. Put prerequisites before the first command and show the expected result beside the change that causes it. Keep setup in one place and link to it. Check runnable snippets against a packed build of the target version, including the failure path. Omit empty sections and pages for future features.

On desktop, anchor the sidebar to the left edge and keep the table of contents beside the article. Keep navigation quieter than the text. Underline links in prose and mark the active page with position and weight as well as color. Keep search and navigation reachable on phones.

Let the page scroll vertically through long examples. Confine horizontal scrolling to wide code blocks and tables. Keep copy controls clear of the text. Suppress vertical bounce at the page boundary without disabling normal scrolling or horizontal navigation.

## Make motion explain a change

The hero opens once and settles. The checkout fills the ledger in order on entry and when the reader switches versions. Never switch versions automatically. Reserve space for the longest state so text and controls stay put.

Alternate tool names while the diagram is visible. Hover or focus holds one tool without stopping the other. With reduced motion, show the completed ledger and all tool choices immediately. Keep the walkthrough and handbook still.

## Review in context

1. Can someone describe the bug and the fix without reading an API reference?
2. Check a phone, a laptop and a wide screen. Try a long heading, a long line of code and a table. Check the opening frame, transitions and final state for overlap and layout shifts.
3. Use the keyboard to switch checkout versions, follow the example link, search and copy. Keep focus visible. Check that manual controls still work with reduced motion.
4. Check both themes across the homepage and docs, including the diagram, search, code, active navigation and links. Aim for at least 4.5:1 contrast for body text and 3:1 for large text and essential controls.
5. Run the guide before and after the fix. Confirm the case number, sequence and verdicts match the homepage. Check package and checker availability before publishing.
