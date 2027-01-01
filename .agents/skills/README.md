# Coco project skills

These are development instructions for agents working in this repository, not plugins distributed to Coco users. In Pi, use `/reload` after installation and `/skill:controls` (for example) to explicitly load a skill.

- **Cuvii**: `controls`, `typography`, `wording` and `code-review` are unmodified directories from [thecuvii/skills at bfd1155](https://github.com/thecuvii/skills/tree/bfd1155ea9e5fb74a88d96662531346dcced44e5), including their references. See [the MIT license](LICENSE.cuvii). The upstream command is plural: `controls`.
- **Coco**: `ia`, `layout`, `motion` and `empty-states` are project-specific guidance, not releases from Cuvii.

The project install used `npx skills@latest add thecuvii/skills --agent pi --skill '*' --yes`. The CLI records the revision in `skills-lock.json`. To update, review the upstream diff and skill names first, refresh the upstream skills and license, then update the pinned revision here. Check for naming conflicts before adopting additional skills. Do not replace the Coco-specific instructions silently.
