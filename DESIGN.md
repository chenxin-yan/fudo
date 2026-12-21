# FudoKit design

**Correctness as code.** Help a TypeScript developer see a failure, understand the rule it breaks, and try a fix. Assume they know how to write a test, not what a counterexample is.

## Show the consequence first

Start with an outcome someone can recognize: “Can a $10 promo code take off $20?” Show the two reads and the two writes before naming the race. Introduce a technical term when it helps the reader explain what they just saw.

- Keep the starting state and rule fixed. Change the behavior under test. In the checkout example, the order starts at $50 and the rule stays `uses ≤ 1`. Only the write gains a condition.
- Put the result beside its cause. Show the actual SQL change, the failing request sequence, and the amount charged. A green check alone does not explain a fix.
- Say what the evidence covers. A model check covers the model and its assumptions. A test covers the executions it ran. One spec can replace repetitive scenarios, not every unit test.
- Use **FudoKit** in prose and UI, `fudokit` in imports and install commands, and `fudo` for the CLI. Use “Formal verification in TypeScript.” to describe the category. Keep the tagline for the brand signature.

## Use Inlay sparingly

The three layers represent **Specify the rules → Verify the model → Test the code**. Keep the glass stack in the hero, the wireframe in the footer, and the flat mark beside the wordmark in navigation. Do not turn reading surfaces into glass panels.

| Role                      | Light                 | Dark                  |
| ------------------------- | --------------------- | --------------------- |
| Page / quiet surface      | `#ffffff` / `#f6f7f4` | `#171a19` / `#202523` |
| Primary / supporting text | `#181a19` / `#535a57` | `#f8f9f6` / `#b5bfb9` |
| Hairline                  | `#d9ddda`             | `#383f3b`             |
| Link / active text        | `#b1340c`             | `#ff986d`             |
| Code surface              | `#191d1c`             | `#191d1c`             |

Use Inlay orange (`#f4511b`) for a small mark, a punctuation point or a current-position indicator, not small text on white. Reserve green for success. Pair state colors with words, symbols or amounts. Use thin rules, alignment and space before adding another box. Round controls by about 8px and code panels by 12px.

Use **Outfit** for headings, prose and controls. Use **DM Mono** for code, commands and technical values. Serve both locally. Set headings at medium weight with tight spacing; give prose normal spacing and a line height near 1.7. Keep code spacing literal.

The homepage and documentation share one theme preference. Follow the system until the reader chooses a theme. Keep the orange core, lit glass edges and dark code surfaces in both themes. Adapt the surrounding light, diagram labels and status colors to the canvas.

## Give each surface one job

**Homepage — demonstrate.** Keep the first screen compact enough to reveal the start of the example on a typical laptop. Limit header links to Documentation and GitHub. Move from the race to the spec, the implementation tests, interchangeable tools and installation. Keep the architecture independent of the example: “Your spec,” not “Coupon spec.”

**Documentation — teach.** Lead with a task or concept, a short description and the first useful step. Keep the reader’s column near 65–75 characters and navigation quieter than the article. Let Fumadocs handle search, page navigation, heading links, the table of contents, theme selection and Markdown actions. Use its theme variables and component props before replacing a component.

- Keep commands and meaningful results close together. Label a code block with a filename when it clarifies where the code goes. Never put a control over readable text.
- Keep the explanation visible. Let wide code and tables scroll inside the article, not the whole page. On phones, keep search and navigation reachable without shrinking the body text.
- Use underlined prose links with a clear destination. Mark the current page with position and weight as well as color. Keep both themes legible and respect the reader’s choice.

## Organize the docs as a developer handbook

A reader should be able to start with a failed check, not just chapter one. Use a flat Fumadocs sidebar. Set the order in `apps/web/content/docs/meta.json` so the first link from Overview and the Next button agree. Keep existing URLs and heading links when changing a title.

- **Get started** has exactly two pages. **Overview** gives the mental model and points to **Quickstart**. Quickstart is one complete checkout example: set up the checker, model SAVE10, find the double discount, change the write and check the same rule again. Explain how to test the handler and point to the runnable driver guides under **Test an implementation**.
- **Specify** explains how to describe behavior and choose what a test can request or observe. Declaring that interface does not run a test.
- **Verify** helps readers run checks, interpret evidence and fail a test for the right reason.
- **Test an implementation** covers real requests and observations across TypeScript drivers (`fudokit/testing`), portable test artifacts, and the Rust adapter (`crates/fudokit`). Use retries here to teach the difference between a correct final state and a correct history. Do not turn retries into another quickstart.
- **Reference** gives direct answers about calls, results and errors. Link to the guide for the reasoning instead of repeating it.

Name guides for the reader's task. Put prerequisites before the first command and show the expected result beside the change that causes it. Keep setup in one place and link to it. Check runnable snippets against a packed build of the target version, including the failure path. Omit empty sections and pages for future features.

## Make motion explain a change

Animate a sequence or reveal a relationship. The hero opens once, holds briefly and settles into a close stack. The demo can run once on entry; an explicit selection takes priority. Tool names may alternate while visible. Focus or hover holds one tool without stopping the other. Keep docs still.

Reserve space for the longest state. In the race, anchor both servers and the order. Draw connectors **between** amount badges, never behind a fading amount. Animate the number inside the badge. A completed frame must make sense without seeing the animation.

## Review in context

1. Can someone describe the bug and the fix without reading an API reference?
2. Check a phone, a laptop and a wide screen. Try a long heading, a long line of code and a table. Check the opening frame, transitions and final state for overlap and layout shifts.
3. Use the keyboard to navigate, search, copy and retry. Keep focus visible. With reduced motion, show the information immediately and retain manual controls.
4. Check both themes across the homepage and docs, including the diagram, search, code, active navigation and links. Aim for at least 4.5:1 contrast for body text and 3:1 for large text and essential controls.
5. Verify examples against the intended API. Distinguish an illustrative demo from a live checker, and confirm package and provider availability before publishing.
