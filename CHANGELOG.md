# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added
- `spirits/coach.spirit.md`: a voice-first coach that rides along while you play a hard game or learn a hard system. Introduces assistance levels (`[ASSIST OFF|COACH|LORE|SCOUT|GUIDE]`), chosen like difficulty levels.
- README: "A use case: the coach in your ear", the story behind the coach and why tutorials can be replaced by a persona.

## [3.0.0] - 2026-12-17

The runtime for the v2.0 protocol. The .spirit.md format is unchanged; every v2.0 spirit works as is.

### Added
- Depth compiler: `spirit invoke <name> --depth L0..L4|FAST|FULL` sends only the sections for that level, plus the most recent LOG entries (`--log N`). L0 is about 140-185 tokens against 680-830 for the full file.
- `spirit chain <base> <overlay>`: [CHAIN X] as one prompt (§1-§3 of each).
- Spirit lookup by name or @alias across `SPIRIT_PATH`, `./spirits`, `~/.spirits` and the bundled examples. `spirit list` shows aliases, source and size per level.
- `spirit add <file|https URL|gh:user/repo/name>`: validates, runs the security checks, and installs into `~/.spirits`. Never overwrites without `--force`.
- `spirit mcp`: MCP server over stdio with no SDK. Every spirit is a prompt (arguments: depth, task, chain) and a read-only `spirit://` resource.
- Security checks in the validator: instructions to ignore rules, reveal the system prompt, bypass safety, run shell commands, or self-reported trust claims.
- Test suite (`npm test`, node:test) and CI on Linux and Windows, Node 18 and 22.

### Fixed
- Requiring the package ran the validator and could exit the host process.
- A `---` inside a frontmatter value broke parsing; files saved with a BOM were rejected.
- `spirit validate` failed on paths with spaces and built a shell command from the path.
- A missing path crashed with a stack trace instead of an error message.
- Patterns such as `spirits/a*.spirit.md` matched any file containing the letter.
- Long URLs were reported as base64 blobs.
- Error results showed the file as `undefined`.
- `spirit log` and `spirit gaps` now append at the end of the section (chronological order) and write to the file that was resolved, including `~/.spirits`.
- CI now also runs when `src/`, `bin/` or `tests/` change.

### Security
- js-yaml updated to 4.3.3 (GHSA-5p4m-2wfm-xmqj, GHSA-2883-xcg3-v3hh: CPU exhaustion on crafted YAML). Frontmatter is parsed with the core YAML schema, so downloaded spirits cannot use merge keys or custom tags.
- The MCP server and `spirit add` never run anything a spirit says; they only read and render text.

### Changed
- Package version follows the protocol line (3.0.0). The CLI reads its version from package.json.
- `main` is now `src/index.js`, a library entry with no side effects.

## [2.0.0] - 2026-09-04

### Added
- **Declarative depth levels (L0-L4):** Identity → Metacognition → Mnemonic → Archive → Action
- **Cognitive Fingerprint (§2):** heuristics, biases, anti-patterns, decision tree
- **Mnemonic Schema (§3):** core analogies, lexicon, mental models, rhetorical habits
- **Archive Shadows (§4):** distilled canon refs, bibliography, mythic sources
- **Self-Actions (§5):** on_load, on_query, on_gap, on_contradiction, self_review_trigger
- **GAPS_LOG (§6):** append-only knowledge gaps maintained by the spirit itself
- **User-Side Toggles (§7):** [FAST], [FULL], [EXTEND], [REVIEW], [CHAIN X]
- **@-mention protocol:** `alias` frontmatter field enables `@<spirit>` invocation
- **Token economy:** depth-aware loading keeps L0 at ~50 tokens
- **Backward compatibility:** v0.1 spirits remain valid; §1-§7 are optional

### Changed
- `SCHEMA.md` rewritten as v2.0 spec with seven declarative sections
- `spirits/atenea.spirit.md` upgraded to v2.0
- `spirits/sherlock.spirit.md` upgraded to v2.0
- `src/validate.js` updated to support v2.0 format detection and new optional fields
- `ARCHETYPES.md` expanded with v2.0 extraction method and migration guide
- `README.md` rewritten for v2.0 with depth levels, @-mentions, and composability examples

### Security
- GAPS_LOG explicitly declared as spirit-internal; never expose without user consent
- Self-actions cannot execute code or access external systems

## [0.1.0] - 2026-07-16

### Added
- Formal JSON Schema draft for `.spirit.md` format in `SCHEMA.md`
- Node.js validator (`src/validate.js`) with checks for:
  - Required frontmatter fields (`name`, `tag`, `invoke`, `version`)
  - Semver format validation
  - Presence of `## Boundaries` and `## LOG` sections
  - Base64 blobs and zero-width character detection
- CLI `bin/spirit` with commands:
  - `spirit list` — list available spirits
  - `spirit invoke <name>` — print spirit for copy-paste
  - `spirit log <name> <message>` — append to spirit LOG
  - `spirit validate [path]` — run schema validation
- GitHub Actions CI (`validate.yml`) running on push/PR to `spirits/`
- `package.json` for npm distribution (`spirit-md`)
- `CHANGELOG.md`

### Changed
- `SCHEMA.md` expanded with formal schema section and stricter security rules
- `.gitignore` updated for Node.js artifacts

### Security
- Explicit prohibition of base64, zero-width chars, and shell instructions in spirits
