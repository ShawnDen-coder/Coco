---

name: mcp-hooks-demo
description: Demonstrates Agent Plugins 1.1.0 skills auto-discovery alongside MCP servers (DeepWiki, Memory, Fetch) and lifecycle hooks.
---

# MCP & Hooks Demo

When this plugin is enabled and allowed by host policy:

- Use `deepwiki` MCP tools to inspect public GitHub repository documentation.
- Use `memory` MCP tools to store and recall lightweight facts inside `${PLUGIN_DATA}`.
- Use `fetch` MCP tools to read public web pages as Markdown.
- Lifecycle hooks automatically inject a concise-answer hint on `UserPromptSubmit` and block `.env` access on `PreToolUse`.
