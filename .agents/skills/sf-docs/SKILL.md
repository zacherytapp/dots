---
name: sf-docs
description: Retrieve official Salesforce documentation from Salesforce-owned domains, including JS-heavy and shell-rendered pages. Use when the user asks for official Salesforce docs, Apex/API reference, LWC, Agentforce, SLDS, or setup/help articles, or when an answer needs grounding in official sources rather than blogs.
disable-model-invocation: true
---

# Get Salesforce Docs

Ground the answer in an official Salesforce page that **actually contains the requested concept**. Never a blog, never a PDF, never a landing page that merely links to the answer.

## 1. Classify

Search only these official domains unless the user explicitly asks for third-party sources:

| Domain                                             | Covers                                                                                           |
| -------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| `developer.salesforce.com/docs/...`                | Apex, APIs, LWC, metadata, Agentforce dev; legacy `atlas.en-us.*` guides when the real reference |
| `help.salesforce.com/...`                          | setup, admin, product configuration                                                              |
| `architect.salesforce.com`, `admin.salesforce.com` | patterns, Well-Architected, admin enablement                                                     |
| `lightningdesignsystem.com`                        | SLDS, Cosmos, tokens, component guidance                                                         |

## 2. Name the exact target

Pull out the literal identifier or phrase before searching — `System.StubProvider`, `Lightning Message Service`, `Wire Service`, `Agentforce Actions`, `Messaging for In-App and Web allowed domains`. Search for that string, not a paraphrase.

## 3. Retrieve narrowly

Go to the most likely official guide root or article → check the exact concept appears → if not, follow **1–3** best-matching official child links → stop on grounded evidence. Do not broad-crawl.

For `help.salesforce.com`: prefer exact `articleView?id=...` URLs, and use browser-rendered extraction (Chrome tools) — plain fetch usually returns a shell.

## 4. Verify before answering

**Accept** when the exact identifier appears, the exact concept phrase appears, or several query-specific phrases appear in the right official context.

**Reject** and keep looking on a hub page without the concept; a shell or soft-404 (mostly navigation, `Loading`, `Sorry to interrupt`, `CSS Error`, "couldn't find that page"), which is a failed extraction, not evidence; a right title with the wrong body or product area; release notes or an admin post where a reference was asked for; or a third-party page when an official one exists.

If extraction keeps failing, return the best official URLs found and say plainly that the article body could not be extracted.

## 5. Report

Give the title, exact official URL and source type (developer doc, atlas reference, help article), and say when extraction was partial or browser-rendered. State weak evidence as weak.
