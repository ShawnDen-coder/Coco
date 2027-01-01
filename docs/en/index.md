---
pageType: home
hero:
  name: Coco
  text: Ask in chat. Review before you act.
  tagline: Coco is a desktop AI assistant. Check a forecast or explore project records without leaving the conversation. Sessions are stored locally. Models and services may use the network.
  image:
    src: /coco-icon.png
    alt: Coco
  actions:
    - theme: brand
      text: Download Coco
      link: https://github.com/ShawnDen-coder/Coco/releases/latest
    - theme: alt
      text: Install or migrate
      link: /en/deployment
    - theme: alt
      text: Architecture
      link: /en/architecture
features:
  - title: Try a read-only query
    details: Check that your model can use Weather. Learn how to tell one page of results from the full set.
    link: /en/workflows
  - title: Build a plugin
    details: Run Typed Hello, trace its button to the operation, and decide whether your plugin needs resources.
    link: /en/plugins
  - title: Trace a change
    details: You submit a move from the 12th to the 17th, then edit the date to the 19th. Which date should survive the receipt?
    link: /en/execution
---

## Start with a question

> Check the hourly rain forecast for Hangzhou tomorrow afternoon. Show the time, chance of rain and time zone.

[Connect a model](/en/providers), then enable Weather under Settings → Extensions. Send the question and expand the tool call to check the location, date and source. Weather needs no separate weather key. Your model provider may still charge for the request. [Follow the walkthrough](/en/workflows).

## What can I use today?

- **Desktop**: chat, attachments, tool results, app views and approvals. The installer includes Weather and ShotGrid. ShotGrid also requires a CLI and site access.
- **Developer APIs**: the [resource protocol](/en/resources) supports column selection, drafts, proposals and governed single-record submissions. Version 0.8.0 introduced dynamic resources. The current source tree uses them for read-only ShotGrid tables inside chat.
- **Not wired into the desktop yet**: a general editable resource table, shared drafts across views and automatic resource proposals. A result table in chat does not grant editing rights.

[Back up your data](/en/deployment) before upgrading. For source builds, see [Development & packaging](/en/development).
