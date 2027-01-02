# Changelog
All notable changes to this project will be documented in this file. See [conventional commits](https://www.conventionalcommits.org/) for commit guidelines.

- - -
## [v0.18.0](https://github.com/ShawnDen-coder/Coco/compare/003b5c4119b79b2d4a39c3f904dc4819aa6538ae..v0.18.0) - 2027-01-02
#### Features
- (**plugins**) support host-managed isolated CLI dependency install - ([1d71611](https://github.com/ShawnDen-coder/Coco/commit/1d7161107ec09f9a6130d084a147bf6ae9e6379e)) - ShawnDeng-code
- (**sidebar**) add attention states, ungrouped section, and cwd folders - ([003b5c4](https://github.com/ShawnDen-coder/Coco/commit/003b5c4119b79b2d4a39c3f904dc4819aa6538ae)) - ShawnDeng-code
- (**vault**) add portable data directory switching, ui-prefs sync, and hot snapshot export - ([4109aba](https://github.com/ShawnDen-coder/Coco/commit/4109abaf34ef9f1cedfdcfeccef65c0a9c5becfc)) - ShawnDeng-code
#### Bug Fixes
- (**desktop**) respawn electron cleanly on dev vault switch - ([6692df6](https://github.com/ShawnDen-coder/Coco/commit/6692df6683318addedc45408da70c23eee61258f)) - ShawnDeng-code
- (**vault**) avoid overwriting fresh localStorage prefs on reload - ([995db4d](https://github.com/ShawnDen-coder/Coco/commit/995db4d50c74f7b3f14197e0b0ff6ac5bc97a2fd)) - ShawnDeng-code
#### Tests
- (**desktop**) add dev relaunch unit tests and vault switch e2e smoke - ([feb484d](https://github.com/ShawnDen-coder/Coco/commit/feb484d5c499746986fd0e84eb3431a17583cab5)) - ShawnDeng-code
- (**vault**) cover prefs validation, cli deps, import exclusions, and UI states - ([948af19](https://github.com/ShawnDen-coder/Coco/commit/948af19a48a692a4dc8a985857efe62eda7eeb3a)) - ShawnDeng-code
#### Style
- (**plugin-shotgrid**) redesign missing CLI state card to match host UI - ([ac97461](https://github.com/ShawnDen-coder/Coco/commit/ac974619cf483b0ed6897823cacb5bc66cb5d750)) - ShawnDeng-code
- (**ui**) refine vault, sidebar status, and plugin CLI card design - ([c7b0bfb](https://github.com/ShawnDen-coder/Coco/commit/c7b0bfb92c8c0d16b2028b3587322e9edc4e906f)) - ShawnDeng-code

- - -

## [v0.17.0](https://github.com/ShawnDen-coder/Coco/compare/ab7aa126558df251657065d3fe8035d2b4f140a1..v0.17.0) - 2027-01-02
#### Features
- (**sidebar**) add workspace folders, message rail, and soften dark prose - ([ab7aa12](https://github.com/ShawnDen-coder/Coco/commit/ab7aa126558df251657065d3fe8035d2b4f140a1)) - ShawnDeng-code
#### Tests
- (**smoke**) update expected prose line height to match CJK leading - ([50468b6](https://github.com/ShawnDen-coder/Coco/commit/50468b6b83469580c97027881fc6393c63e7d64b)) - ShawnDeng-code
#### Refactoring
- (**inspector**) remove side chat tab and keep single overview panel - ([f19a515](https://github.com/ShawnDen-coder/Coco/commit/f19a51570450a68b6c712377cfbe3457c75a70dd)) - ShawnDeng-code
#### Style
- (**inspector**) animate right panel expand and collapse - ([800887b](https://github.com/ShawnDen-coder/Coco/commit/800887b5d4d9a82fa0fd541d71cef4037be449f0)) - ShawnDeng-code
- (**layout**) highlight open-state panel toggle buttons - ([f72255a](https://github.com/ShawnDen-coder/Coco/commit/f72255a82e0f3f56fd3dccbddf318e423e5377a1)) - ShawnDeng-code

- - -

## [v0.16.0](https://github.com/ShawnDen-coder/Coco/compare/97e5d5fb52f3af35387e5dfa5e23c93d2fcf966c..v0.16.0) - 2027-01-02
#### Features
- (**chat**) add message timestamps, lighten transcript, and remove share image - ([8b55c48](https://github.com/ShawnDen-coder/Coco/commit/8b55c48264ca9d35bade398f921aac587fc0bb34)) - ShawnDeng-code
#### Bug Fixes
- (**schedules**) use secondary variant for new schedule button - ([97e5d5f](https://github.com/ShawnDen-coder/Coco/commit/97e5d5fb52f3af35387e5dfa5e23c93d2fcf966c)) - ShawnDeng-code

- - -

## [v0.15.0](https://github.com/ShawnDen-coder/Coco/compare/2dffc844216dc654fb9802f53a4b61253d5333db..v0.15.0) - 2027-01-02
#### Features
- (**chat**) add single-message pin, quotes, queue controls, fork, turn stats, and share image (#39) - ([2dffc84](https://github.com/ShawnDen-coder/Coco/commit/2dffc844216dc654fb9802f53a4b61253d5333db)) - shawndeng

- - -

## [v0.14.0](https://github.com/ShawnDen-coder/Coco/compare/826dcb75c582773daba3795e698976f30933526b..v0.14.0) - 2027-01-02
#### Features
- (**scheduler**) redesign prompt-based schedules panel and chat creation flow - ([826dcb7](https://github.com/ShawnDen-coder/Coco/commit/826dcb75c582773daba3795e698976f30933526b)) - ShawnDeng-code
- (**schedules**) center RunQueueView empty state with sleeping Coco - ([47e7716](https://github.com/ShawnDen-coder/Coco/commit/47e771688689214bf624ce0d0e2f85dfa7ab88c4)) - ShawnDeng-code
- (**schedules**) center empty state with sleeping Coco and add job pagination - ([7fe2515](https://github.com/ShawnDen-coder/Coco/commit/7fe2515fe662a4208f5c00012d64579edd457e90)) - ShawnDeng-code
#### Bug Fixes
- (**smoke**) retry smokeRpc calls when stream reconnect closes port - ([d8b7fa5](https://github.com/ShawnDen-coder/Coco/commit/d8b7fa5e2b4084c51a98bf23d769525c0293da3d)) - ShawnDeng-code
#### Refactoring
- (**schedules**) remove duplicate create button from empty state - ([60e418d](https://github.com/ShawnDen-coder/Coco/commit/60e418d0e9970c117477fa160a4dfac0c1165b68)) - ShawnDeng-code
#### Style
- (**ui**) simplify PanelEmptyState and refine schedule empty copy - ([178c034](https://github.com/ShawnDen-coder/Coco/commit/178c034d0a29f4cdf26781449eb616b7ddd5221e)) - ShawnDeng-code

- - -

## [v0.13.0](https://github.com/ShawnDen-coder/Coco/compare/36fd7d8825ddec656c62b02ae59ef4011b0f399c..v0.13.0) - 2027-01-02
#### Features
- (**chat**) add PlanCard step checklist and categorized process summary - ([36fd7d8](https://github.com/ShawnDen-coder/Coco/commit/36fd7d8825ddec656c62b02ae59ef4011b0f399c)) - ShawnDeng-code
#### Style
- (**chat**) refine PlanCard in-progress pie indicator and step hierarchy - ([42b876e](https://github.com/ShawnDen-coder/Coco/commit/42b876ea391655ed118db9af2e00ee163fbd010b)) - ShawnDeng-code

- - -

## [v0.12.0](https://github.com/ShawnDen-coder/Coco/compare/1df093bee0231f5c9f3c51ffdc9fb920538664a3..v0.12.0) - 2027-01-01
#### Features
- (**genui**) add dev-only CocoGenUIDevtools for UI provenance and debugging (#36) - ([d189bfc](https://github.com/ShawnDen-coder/Coco/commit/d189bfc4ddcd85fce2ee400cce3a5b490e93a51b)) - shawndeng

- - -

## [v0.11.0](https://github.com/ShawnDen-coder/Coco/compare/58a49771a54be40a7c40d13d9e440d7cac875350..v0.11.0) - 2027-01-01
#### Features
- (**desktop**) add sidebar drag reordering and reset CJK tracking - ([faddd20](https://github.com/ShawnDen-coder/Coco/commit/faddd20b574864ab639e34f23bdafc8d5b021ba0)) - ShawnDeng-code
- (**providers**) add extensible gateway provider foundation - ([58a4977](https://github.com/ShawnDen-coder/Coco/commit/58a49771a54be40a7c40d13d9e440d7cac875350)) - ShawnDeng-code

- - -

## [v0.10.0](https://github.com/ShawnDen-coder/Coco/compare/d0571706193d86cfcda465e1863be9a787122ee0..v0.10.0) - 2027-01-01
#### Features
- (**desktop**) separate answer rendering from contextual app views - ([35ef731](https://github.com/ShawnDen-coder/Coco/commit/35ef73114a2be567caa48d678cf1222651da7fa3)) - ShawnDen-coder
- (**planner**) separate snapshot answers from live schedule edits - ([3cdbe2a](https://github.com/ShawnDen-coder/Coco/commit/3cdbe2afcb5b3251f70153084c791ca1f4be8acd)) - ShawnDen-coder
- (**resources**) verify exclusive selection handoffs across views - ([4ccf01e](https://github.com/ShawnDen-coder/Coco/commit/4ccf01e8408c772ade98d095b786bce1c88ba444)) - ShawnDen-coder
- (**runtime**) reserve view submissions through the change set engine - ([5b73a25](https://github.com/ShawnDen-coder/Coco/commit/5b73a258261de7bcb291b894dc9af6048ea38b41)) - ShawnDen-coder
- (**runtime**) select installed answer widgets by operation and owner - ([d057170](https://github.com/ShawnDen-coder/Coco/commit/d0571706193d86cfcda465e1863be9a787122ee0)) - ShawnDen-coder
- (**shotgrid**) open verified selections and creation drafts inline - ([edb5fe7](https://github.com/ShawnDen-coder/Coco/commit/edb5fe785944dcc8de7b9fd263030af4120dde44)) - ShawnDen-coder
- (**weather**) replay answer snapshots and open live views on demand - ([ee54ade](https://github.com/ShawnDen-coder/Coco/commit/ee54ade263d2f90294f3b604e28dd07911178960)) - ShawnDen-coder
#### Bug Fixes
- (**chat**) reconcile settled Pi entries and preserve answer identity on reload - ([9351f05](https://github.com/ShawnDen-coder/Coco/commit/9351f055f9fa85e76270151e9ec39517f4882e70)) - ShawnDen-coder
- (**desktop**) share action guards and preserve blank numeric inputs - ([172b64f](https://github.com/ShawnDen-coder/Coco/commit/172b64f94e3e8d346ea6651f1983716e3287cb47)) - ShawnDen-coder
- (**protocol**) share contextual view addresses and validation - ([7e34fff](https://github.com/ShawnDen-coder/Coco/commit/7e34fff99adec39ef7b851feb2b6136892defa64)) - ShawnDen-coder
- (**resources**) bound selection verification and isolate snapshot requests - ([c2e7ce6](https://github.com/ShawnDen-coder/Coco/commit/c2e7ce668df51e3086187a5f89e6ded8a0919a74)) - ShawnDen-coder
- (**runtime**) allow fresh approvals only after safe submission failures - ([328b057](https://github.com/ShawnDen-coder/Coco/commit/328b0571d0ea572db6b073b5a2424b9e0acb5792)) - ShawnDen-coder
- (**runtime**) bind tool receipts to registered operations and owners - ([449d5a2](https://github.com/ShawnDen-coder/Coco/commit/449d5a27db60a0aa3aa2b79b99b36fe6c777731a)) - ShawnDen-coder
#### Documentation
- (**plugins**) clarify submission recovery and retry conditions - ([282b733](https://github.com/ShawnDen-coder/Coco/commit/282b73310ecdce927d993eb9c7f3bd4e10518b13)) - ShawnDen-coder
- (**plugins**) explain answer widgets and app view handoffs - ([a1e28f5](https://github.com/ShawnDen-coder/Coco/commit/a1e28f583f9deb38595359ae5ce435b29c795701)) - ShawnDen-coder
#### Tests
- (**desktop**) exercise plugin replay and contextual view interactions - ([928ce6d](https://github.com/ShawnDen-coder/Coco/commit/928ce6d9ce5c97308a12e275f7b3ae432f10de29)) - ShawnDen-coder
#### Refactoring
- (**genui**) select answer widgets once per agent start - ([b8b376c](https://github.com/ShawnDen-coder/Coco/commit/b8b376cedf76060dcce62ccd9c59b3cd060bf9b8)) - ShawnDen-coder

- - -

## [v0.9.0](https://github.com/ShawnDen-coder/Coco/compare/482e62c0c6bf86cb1376c0b04edb7ec6e0ffb510..v0.9.0) - 2027-01-01
#### Features
- (**desktop**) protect plugin credentials with system storage - ([fd19c7b](https://github.com/ShawnDen-coder/Coco/commit/fd19c7b984fc3d8b04252b203306aa1933c3b433)) - ShawnDen-coder
- (**desktop**) open scoped resource tables under the originating answer - ([0890e33](https://github.com/ShawnDen-coder/Coco/commit/0890e3357f2fdcbbe1e67488313be8fd4721e691)) - ShawnDen-coder
- (**desktop**) filter answer tables and inspect rows in place - ([d9234eb](https://github.com/ShawnDen-coder/Coco/commit/d9234eb4764aa16ef2b228c99102649e13d11d94)) - ShawnDen-coder
- (**plugins**) support a default scope for inline resource tables - ([6c5f22e](https://github.com/ShawnDen-coder/Coco/commit/6c5f22ec29608abf3e134ab60758c8f3066ae57e)) - ShawnDen-coder
- (**protocol**) declare inline views and host-rendered resource tables - ([775a1f8](https://github.com/ShawnDen-coder/Coco/commit/775a1f8f9eac4c71f9a05122cc8ae137a47340fe)) - ShawnDen-coder
- (**runtime**) scope encrypted plugin connections to active installations - ([fcfb14f](https://github.com/ShawnDen-coder/Coco/commit/fcfb14f1029b07f38588d07ae8dec66516f3cfdf)) - ShawnDen-coder
- (**shotgrid**) restore verified connections and default projects across restarts - ([903c5f7](https://github.com/ShawnDen-coder/Coco/commit/903c5f745ddf1f9da47501de19f0c34b30f3dd4a)) - ShawnDen-coder
- (**shotgrid**) replace the workbench with inline project browsing - ([b3b63f0](https://github.com/ShawnDen-coder/Coco/commit/b3b63f03052c042a4809c8f7ce2111a95131e336)) - ShawnDen-coder
- (**shotgrid**) verify project scope and expose read-only resource queries - ([eb41b6a](https://github.com/ShawnDen-coder/Coco/commit/eb41b6a8593ce798bbdab4fc3eb3293839c80dd6)) - ShawnDen-coder
#### Bug Fixes
- (**execution**) require durable approval evidence and isolate write previews - ([d8625f1](https://github.com/ShawnDen-coder/Coco/commit/d8625f159d75aa9dac76de529b86dcf377814991)) - ShawnDen-coder
- (**execution**) revalidate preview evidence and scheduler grants before writes - ([ada4bd3](https://github.com/ShawnDen-coder/Coco/commit/ada4bd3cc5c372223f6523f5c44c8906a3447b97)) - ShawnDen-coder
- (**planner**) share persisted overlay state across tools and views - ([51f19aa](https://github.com/ShawnDen-coder/Coco/commit/51f19aa6c98225091bb5a8300967c0d3eed76baa)) - ShawnDen-coder
- (**plugins**) invalidate stale form previews and load weather on tab selection - ([a93b169](https://github.com/ShawnDen-coder/Coco/commit/a93b169d7a10a7106dabc28abe7a02232fe5f4d3)) - ShawnDen-coder
- (**plugins**) publish isolated revisions and roll back failed host transitions - ([05772df](https://github.com/ShawnDen-coder/Coco/commit/05772dfea0b69054834e00b834706ec890106e34)) - ShawnDen-coder
- (**runtime**) enforce approval at dispatch and preserve settled write outcomes - ([f84f5be](https://github.com/ShawnDen-coder/Coco/commit/f84f5bec286d0f60678faa66320ffa5825d0a387)) - ShawnDen-coder
- (**shotgrid**) restrict local profile management to desktop settings - ([7483a63](https://github.com/ShawnDen-coder/Coco/commit/7483a633e7fcaf4c175898a9dbe5ef15abf8e2c4)) - ShawnDen-coder
#### Documentation
- (**desktop**) explain local credentials and profile import boundaries - ([b6ce24e](https://github.com/ShawnDen-coder/Coco/commit/b6ce24ea14e9aeb1c5e28cd2047aadf4fec43b0a)) - ShawnDen-coder
- (**research**) outline external identity and access controls - ([c560f30](https://github.com/ShawnDen-coder/Coco/commit/c560f3075ae44c84ecabef739f0b4233b4e04d54)) - ShawnDen-coder
- (**resources**) explain inline browsing and snapshot limits - ([35d48a3](https://github.com/ShawnDen-coder/Coco/commit/35d48a3e40d4c8a853f8f384f757c942185dd4fe)) - ShawnDen-coder
#### Tests
- (**coverage**) measure host and shipped plugin behavior separately - ([4df4c8f](https://github.com/ShawnDen-coder/Coco/commit/4df4c8f91620bb95fc35be0936cbabc11c4b4a56)) - ShawnDen-coder
- (**desktop**) cover session isolation and resource navigation - ([67dfe18](https://github.com/ShawnDen-coder/Coco/commit/67dfe187fdfea895242380c02210eeeb79c3a42b)) - ShawnDen-coder
#### Refactoring
- (**agent**) isolate tool completion and turn settlement - ([434696c](https://github.com/ShawnDen-coder/Coco/commit/434696c1d4de2a85c9a627127ef5070440497ff9)) - ShawnDen-coder
- (**agent**) bound tool receipts and select task-relevant widget signatures - ([7a5a541](https://github.com/ShawnDen-coder/Coco/commit/7a5a5415ce4d61dcbb8412bb15c8034433cbb0f8)) - ShawnDen-coder
- (**architecture**) decouple state contracts and reject type cycles - ([c2cb74f](https://github.com/ShawnDen-coder/Coco/commit/c2cb74fbf1c49133cf6bd6072fafd28a5548f3ac)) - ShawnDen-coder
- (**desktop**) separate session, navigation, attachment and settings interactions - ([c2e12be](https://github.com/ShawnDen-coder/Coco/commit/c2e12be92365414a54174abfd07fe5e210020935)) - ShawnDen-coder
- (**plugins**) isolate alert loading and connection and schema form state - ([172c5fb](https://github.com/ShawnDen-coder/Coco/commit/172c5fb6a760787d757535593ccab309bdd3e572)) - ShawnDen-coder
- (**protocol**) declare duration and scope semantics and move trust defaults to desktop - ([6d4a819](https://github.com/ShawnDen-coder/Coco/commit/6d4a81917d7e048d0109564f8beaf78664d51eb2)) - ShawnDen-coder
- (**runtime**) keep standalone CLI contract adapters in tests only - ([3e581f9](https://github.com/ShawnDen-coder/Coco/commit/3e581f942130e7fa15407c33f5cb9ccd116b4df5)) - ShawnDen-coder
- (**runtime**) isolate lease management, tool names and plugin components - ([1f78117](https://github.com/ShawnDen-coder/Coco/commit/1f781178df1065c6030091f9f73c3b877120501b)) - ShawnDen-coder
- (**sdk**) separate manifest, component and package validation - ([d7771e0](https://github.com/ShawnDen-coder/Coco/commit/d7771e0c8e36f1f112a2a9f0934d23c7f4923fb6)) - ShawnDen-coder
- (**storage**) migrate domain schemas and legacy SQLite history to Drizzle Kit - ([4df2f68](https://github.com/ShawnDen-coder/Coco/commit/4df2f68213017028ad0600761cf438930521cace)) - ShawnDen-coder
#### Miscellaneous Chores
- (**db**) enforce migration checks in development and CI - ([4866d39](https://github.com/ShawnDen-coder/Coco/commit/4866d39314d2f276ebecd28b8090f615af5863aa)) - ShawnDen-coder
- (**skills**) install Cuvii skills and define Coco interface guidelines - ([482e62c](https://github.com/ShawnDen-coder/Coco/commit/482e62c0c6bf86cb1376c0b04edb7ec6e0ffb510)) - ShawnDen-coder

- - -

## [v0.8.0](https://github.com/ShawnDen-coder/Coco/compare/4ca2720d3cc5f196b39fee45eccca2aa670acb8e..v0.8.0) - 2027-01-01
#### Features
- (**plugin-sdk**) declare optional dynamic resource providers - ([4ca2720](https://github.com/ShawnDen-coder/Coco/commit/4ca2720d3cc5f196b39fee45eccca2aa670acb8e)) - ShawnDen-coder
- (**runtime**) bound resource discovery and model context across turns - ([ce282aa](https://github.com/ShawnDen-coder/Coco/commit/ce282aa1ff0af01398ec96fac81eeb4aca4cba91)) - ShawnDen-coder
- (**runtime**) bind workspace approvals and resource queries to live field rules - ([cf1ebbf](https://github.com/ShawnDen-coder/Coco/commit/cf1ebbf5b2a31ca969eaf281cdc836eb03cd9f15)) - ShawnDen-coder
- (**runtime**) resolve scoped resource schemas and isolate draft rules - ([a4cbef9](https://github.com/ShawnDen-coder/Coco/commit/a4cbef98ffd71f8af075e8c3e87bb8606dae3bc8)) - ShawnDen-coder
#### Documentation
- (**architecture**) diagram the runtime and explain verification coverage - ([409f536](https://github.com/ShawnDen-coder/Coco/commit/409f53640e72b6740fbdbef9b28fa4059b7dd8a9)) - ShawnDen-coder
- (**desktop**) clarify installation, migration and model billing - ([755c0f5](https://github.com/ShawnDen-coder/Coco/commit/755c0f553ce63a0974ec4adae0b41b543c794aec)) - ShawnDen-coder
- (**resources**) document schema evolution and offline verification - ([4076dd4](https://github.com/ShawnDen-coder/Coco/commit/4076dd4cc490e9af603a5898d0a2a50b6518a9e2)) - ShawnDen-coder
- (**site**) expose walkthroughs and keyboard-accessible paths on the homepage - ([fcbe1ea](https://github.com/ShawnDen-coder/Coco/commit/fcbe1ea2dbb828b794b6214a5e1e7161c65fdbec)) - ShawnDen-coder
- (**site**) organize bilingual task guides and validate navigation - ([a69fcfd](https://github.com/ShawnDen-coder/Coco/commit/a69fcfd553d5ff4e2a9c53d06a109c9f5dab4d63)) - ShawnDen-coder
#### Tests
- (**shotgrid**) replay scoped resource queries with offline SDK fixtures - ([b4ea06e](https://github.com/ShawnDen-coder/Coco/commit/b4ea06e6a9446cb4958da9c9a344aa706e293e2f)) - ShawnDen-coder

- - -

## [v0.7.0](https://github.com/ShawnDen-coder/Coco/compare/39f7c0b2903029c8a230d6ea842ab528f36e57e9..v0.7.0) - 2027-01-01
#### Features
- (**plugin-sdk**) declare optional resources and validate field contracts - ([f3bace0](https://github.com/ShawnDen-coder/Coco/commit/f3bace0a6d51e90c175c015d438d201ddc831bb9)) - ShawnDen-coder
- (**runtime**) expose resource queries and workspace controls over RPC - ([b530561](https://github.com/ShawnDen-coder/Coco/commit/b5305613f18aa2238229fb4e507c9fd6b4978aa7)) - ShawnDen-coder
- (**runtime**) bind resource workspaces and proposals to governed actions - ([ee24496](https://github.com/ShawnDen-coder/Coco/commit/ee24496fc8289a64442cc0cb316ce2b4d4adc2a8)) - ShawnDen-coder
#### Bug Fixes
- (**runtime**) preserve newer receipts when earlier turns acknowledge changes - ([fa83491](https://github.com/ShawnDen-coder/Coco/commit/fa83491704b75da5e8e8651f0d860a8299c6b0f3)) - ShawnDen-coder
#### Documentation
- (**plugins**) document resource workspace contracts and verification - ([33b7e94](https://github.com/ShawnDen-coder/Coco/commit/33b7e94836002b8bf2fac028c7d3dc9a82f6b15d)) - ShawnDen-coder
- (**plugins**) propose resource workspaces and AI proposal review - ([cff4377](https://github.com/ShawnDen-coder/Coco/commit/cff43779f023f0a224a809c636370b98095389cc)) - ShawnDen-coder
- (**plugins**) analyze work context handoff from chat to app views - ([fa84044](https://github.com/ShawnDen-coder/Coco/commit/fa84044f6709eb79ae8d9322c55ebc482d0fb87c)) - ShawnDen-coder
- (**plugins**) document ShotGrid table action research and proposal - ([39f7c0b](https://github.com/ShawnDen-coder/Coco/commit/39f7c0b2903029c8a230d6ea842ab528f36e57e9)) - ShawnDen-coder
- redact internal business references from research and RFC docs - ([7699e9c](https://github.com/ShawnDen-coder/Coco/commit/7699e9c5f937c561c6008f3ccf502eb560ae6067)) - ShawnDen-coder
#### Refactoring
- (**genui**) remove internal avatar URL and expose resolver context - ([35cbf86](https://github.com/ShawnDen-coder/Coco/commit/35cbf869dc0437d2aaab6ac8a4c8a2d94494bf91)) - ShawnDen-coder
- (**planner**) replace vendor-specific demo sources with generic labels - ([3ce756e](https://github.com/ShawnDen-coder/Coco/commit/3ce756ea902e5a56a546106d5f52f38b5f0df89c)) - ShawnDen-coder
#### Miscellaneous Chores
- (**shotgrid**) replace example project ID 91 with 101 - ([5d10494](https://github.com/ShawnDen-coder/Coco/commit/5d1049444a4ec49997d3f1988fc9504b4aacbb7d)) - ShawnDen-coder

- - -

## [v0.6.0](https://github.com/ShawnDen-coder/Coco/compare/c37f1b12ed40135de60c6eaa934fc1c1664d7261..v0.6.0) - 2026-12-31
#### Features
- (**desktop**) watch plugin sources and include TSX in typography checks - ([340a8c5](https://github.com/ShawnDen-coder/Coco/commit/340a8c50efbf71c28ecb3fb976faad258db69cd1)) - ShawnDen-coder
- (**desktop**) trace runtime lifecycle in the terminal and rotating logs - ([ded9dc5](https://github.com/ShawnDen-coder/Coco/commit/ded9dc50301569a802b38cf531c606052dd49248)) - ShawnDen-coder
- (**genui**) display task effort in eight-hour workdays using column formats - ([1fcb063](https://github.com/ShawnDen-coder/Coco/commit/1fcb063b609a5c83277fc1f357d384cf2631ef10)) - ShawnDen-coder
- (**genui**) render people with WOA avatars in cards and tables - ([0f51317](https://github.com/ShawnDen-coder/Coco/commit/0f51317014cebf5f651d1c27ec31e6d242d445f1)) - ShawnDen-coder
- (**plugin-sdk**) type renderer operation calls and resolve installable packages - ([aceaf73](https://github.com/ShawnDen-coder/Coco/commit/aceaf73bcec0e11099ab2c95647f7fcf3ccc0834)) - ShawnDen-coder
- (**plugins**) discover and reload compiled packages alongside JavaScript plugins - ([f676b57](https://github.com/ShawnDen-coder/Coco/commit/f676b57434a16cbe8a50bf61e26cdc7bfc5d804a)) - ShawnDen-coder
- (**runtime**) emit structured diagnostics without raw error details - ([859e1fc](https://github.com/ShawnDen-coder/Coco/commit/859e1fc3fc627efe41356c7f430a1611f405e277)) - ShawnDen-coder
- (**runtime**) preserve source pagination in plugin tool receipts - ([c37f1b1](https://github.com/ShawnDen-coder/Coco/commit/c37f1b12ed40135de60c6eaa934fc1c1664d7261)) - ShawnDen-coder
- (**shotgrid**) advertise plugin capabilities and verify the approval flow - ([7b2f0de](https://github.com/ShawnDen-coder/Coco/commit/7b2f0deb4844e2a7644ae0fed1fa0d91f010137e)) - ShawnDen-coder
- (**shotgrid**) open the workbench from chat and page through project records - ([45724c9](https://github.com/ShawnDen-coder/Coco/commit/45724c90c11d48769e192f051ca12925cef06916)) - ShawnDen-coder
- (**shotgrid**) guard updates, soft deletes and restores with approval previews - ([645f5e1](https://github.com/ShawnDen-coder/Coco/commit/645f5e12853bd484d2a651325c782c79f4e4069b)) - ShawnDen-coder
- (**shotgrid**) scope queries by project and support pagination and summaries - ([07e880b](https://github.com/ShawnDen-coder/Coco/commit/07e880b6295731b0fd70ed55bf350e4e03808454)) - ShawnDen-coder
- (**shotgrid**) detect CLI compatibility and isolate login credentials - ([285d743](https://github.com/ShawnDen-coder/Coco/commit/285d743529b5311e56cf44ab93b3607d99dc7809)) - ShawnDen-coder
#### Bug Fixes
- (**desktop**) open plugin settings from login prompts without replacing drafts - ([8138eac](https://github.com/ShawnDen-coder/Coco/commit/8138eac38ce7cb5ee9db38734385e4da8ef4472a)) - ShawnDen-coder
- (**desktop**) load query tables only when a tool call is expanded - ([fbe14a3](https://github.com/ShawnDen-coder/Coco/commit/fbe14a3a9623124345f6371143936c2ad9f7d802)) - ShawnDen-coder
- (**genui**) guide models to show only requested final tables - ([16bf8a6](https://github.com/ShawnDen-coder/Coco/commit/16bf8a62a937718f6fa17195994d69145197630f)) - ShawnDen-coder
- (**shotgrid**) keep account settings separate from the workbench - ([6329a37](https://github.com/ShawnDen-coder/Coco/commit/6329a377959e008e46197ff3ea83e3a75d822911)) - ShawnDen-coder
- (**shotgrid**) bind create previews to the connection and submitted fields - ([2e81a3f](https://github.com/ShawnDen-coder/Coco/commit/2e81a3fd3ea566b69c4d74e0ac3fa3d1f8060ffd)) - ShawnDen-coder
#### Documentation
- (**plugins**) describe TypeScript sources and native ESM distribution - ([d007781](https://github.com/ShawnDen-coder/Coco/commit/d007781651259cde2dad59d19b77ba92e7432588)) - ShawnDen-coder
- (**plugins**) explain TypeScript authoring, hot reload and distribution - ([0231235](https://github.com/ShawnDen-coder/Coco/commit/0231235211eb7d1a9571e7464a0f246bdb41984c)) - ShawnDen-coder
- explain where to find runtime diagnostics - ([045086e](https://github.com/ShawnDen-coder/Coco/commit/045086e9ed30aa3e2799cd12e575e5ef1f570919)) - ShawnDen-coder
#### Tests
- (**plugins**) verify compiled distributions and legacy JavaScript reloads - ([0ff8262](https://github.com/ShawnDen-coder/Coco/commit/0ff82620c798637ebde74fddfc60f60abcc22b06)) - ShawnDen-coder
#### Build system
- (**plugins**) compile TypeScript hooks and migrate the MCP demo - ([9a4c16d](https://github.com/ShawnDen-coder/Coco/commit/9a4c16def635a458e1bac0ad0af82d681daef037)) - ShawnDen-coder
- (**plugins**) compile TypeScript plugins and add a typed starter workspace - ([32583ea](https://github.com/ShawnDen-coder/Coco/commit/32583eaaee06b1ed46b358249d2237bdff4988ea)) - ShawnDen-coder
#### Refactoring
- (**planner**) migrate the schedule workbench and operations to TypeScript - ([a97e6c5](https://github.com/ShawnDen-coder/Coco/commit/a97e6c50ac0a110e094a118a2901bc60b8454ea6)) - ShawnDen-coder
- (**plugins**) type sidebar navigation and migrate Hello Notes to TSX - ([46a44c7](https://github.com/ShawnDen-coder/Coco/commit/46a44c7584f9df151d455bbb1da9dd3854838ace)) - ShawnDen-coder
- (**shotgrid**) migrate server operations to TypeScript and views to TSX - ([5f44be6](https://github.com/ShawnDen-coder/Coco/commit/5f44be6902dcbf7404b2a17d0858008512fea0ea)) - ShawnDen-coder
- (**weather**) share typed forecast and alert contracts across server and TSX views - ([af0697a](https://github.com/ShawnDen-coder/Coco/commit/af0697a090f9241c0a0760f533403737cf106bbf)) - ShawnDen-coder

- - -

## [v0.5.0](https://github.com/ShawnDen-coder/Coco/compare/e580fda8fdbd1c75414fb0a9ae717fc21d02ef4d..v0.5.0) - 2026-12-31
#### Features
- (**desktop**) adapt answer layouts and expose turn-scoped plugin previews - ([bec70f5](https://github.com/ShawnDen-coder/Coco/commit/bec70f506d4b0d51a913fca1ef957cca825a2d27)) - ShawnDen-coder
- (**desktop**) style inline app links for light and dark themes - ([d4eb352](https://github.com/ShawnDen-coder/Coco/commit/d4eb3528ff0c9da32d46bea776c90dea1b823ab6)) - ShawnDen-coder
- (**desktop**) open inline chat links in dialogs and plugin views - ([b0448cc](https://github.com/ShawnDen-coder/Coco/commit/b0448cce4092157b70cf3b7077bc32bb2131a833)) - ShawnDen-coder
- (**mcp**) refresh tool lists atomically on server notifications - ([950ff8b](https://github.com/ShawnDen-coder/Coco/commit/950ff8bf97edc0cf1731c73d76d329e28502f3e9)) - ShawnDen-coder
- (**plugins**) validate optional capability discovery metadata - ([b7e7816](https://github.com/ShawnDen-coder/Coco/commit/b7e7816ab13b3834bfac0fb8ed45f2558e9cf572)) - ShawnDen-coder
- (**plugins**) register app views by owner and validate replacements - ([40374fe](https://github.com/ShawnDen-coder/Coco/commit/40374fe38314605649bfa15231c2c079d439cab2)) - ShawnDen-coder
- (**protocol**) validate optional plugin view descriptions - ([1610476](https://github.com/ShawnDen-coder/Coco/commit/1610476a313e052f44fb2fbbfd32fa5ce8c09231)) - ShawnDen-coder
- (**protocol**) add validated app links and workspace integration - ([e580fda](https://github.com/ShawnDen-coder/Coco/commit/e580fda8fdbd1c75414fb0a9ae717fc21d02ef4d)) - ShawnDen-coder
- (**runtime**) rank session capabilities and load tools on demand - ([8754814](https://github.com/ShawnDen-coder/Coco/commit/8754814837966956e123d5c4f3e30f83682b0850)) - ShawnDen-coder
- (**runtime**) isolate plugin view descriptions in discovery prompts - ([2e46031](https://github.com/ShawnDen-coder/Coco/commit/2e460312885359a5c2f82bab72b9ee02fb039cca)) - ShawnDen-coder
- (**runtime**) isolate Coco profiles and migrate legacy agent data - ([339f9b4](https://github.com/ShawnDen-coder/Coco/commit/339f9b48750796ee10af7081ddd6571cce0e0b85)) - ShawnDen-coder
- (**runtime**) validate and advertise available app views per turn - ([d547a3d](https://github.com/ShawnDen-coder/Coco/commit/d547a3d735cf74adcfd87579be53200fc5ca601b)) - ShawnDen-coder
- (**settings**) support direct navigation and focus for MCP services - ([e14b300](https://github.com/ShawnDen-coder/Coco/commit/e14b3005311cfd194ae264eb542f2d6c5fed82a4)) - ShawnDen-coder
- (**weather**) declare forecast coverage and discovery scenarios - ([408e6cb](https://github.com/ShawnDen-coder/Coco/commit/408e6cbe3444bd31acee1ee509b9fede0f5048f6)) - ShawnDen-coder
- (**weather**) expose up to 48 hours of local forecast data - ([243e1eb](https://github.com/ShawnDen-coder/Coco/commit/243e1eb4ad481c846135f6819a5b09d73639c4f8)) - ShawnDen-coder
#### Bug Fixes
- (**runtime**) refresh specialist tools and guide discovery each turn - ([30457de](https://github.com/ShawnDen-coder/Coco/commit/30457de332bf5dfe4682e46b0368673db01114eb)) - ShawnDen-coder
- (**smoke**) compare canonical Electron profile paths on macOS - ([cea4695](https://github.com/ShawnDen-coder/Coco/commit/cea4695f81d82c8535fb8ed28baf74985bca915f)) - ShawnDen-coder
- (**weather**) render hourly cards from matching turn previews - ([7693bd4](https://github.com/ShawnDen-coder/Coco/commit/7693bd42e26c8859f1acf8a54a661a9a9700fb13)) - ShawnDen-coder
- (**weather**) reuse matching observations in chat cards without rounding - ([91b96de](https://github.com/ShawnDen-coder/Coco/commit/91b96de685ee659896d1045dfb20276aee1d1f82)) - ShawnDen-coder
#### Documentation
- (**protocol**) explain feature registration and adaptive plugin cards - ([da85036](https://github.com/ShawnDen-coder/Coco/commit/da8503623ab527ba826285fe9a9e9dacf47f38f6)) - ShawnDen-coder
- (**protocol**) describe app navigation and Lody design references - ([d705848](https://github.com/ShawnDen-coder/Coco/commit/d705848d8ea51c9a13974daa2fff747ee4fcc67b)) - ShawnDen-coder
- (**runtime**) describe capability discovery and tool selection - ([f927bea](https://github.com/ShawnDen-coder/Coco/commit/f927bea57fb15e9a9cb55c0e262eb57fa1353717)) - ShawnDen-coder
#### Tests
- (**desktop**) verify adaptive answers and weather replay in Electron - ([1b9be78](https://github.com/ShawnDen-coder/Coco/commit/1b9be78ecd1f2e6f83053c6b0212f2d27230108f)) - ShawnDen-coder
- (**desktop**) exercise app navigation and plugin lifecycles in Electron - ([7d304cd](https://github.com/ShawnDen-coder/Coco/commit/7d304cdc5864b4ed1223ccc6a90e5c291e0c8cc6)) - ShawnDen-coder
- (**runtime**) evaluate tool discovery and model selection in isolation - ([8b3937e](https://github.com/ShawnDen-coder/Coco/commit/8b3937e52104dce2fe2cdf1d1c011e3f7b24adf0)) - ShawnDen-coder
- (**runtime**) cover weather tool activation alongside MCP fetch - ([fd923a6](https://github.com/ShawnDen-coder/Coco/commit/fd923a6548c670a269a9bab8a75828981a634def)) - ShawnDen-coder
#### Refactoring
- (**protocol**) discover built-in views from feature declarations - ([bca2515](https://github.com/ShawnDen-coder/Coco/commit/bca251512aea6659451b414284c6de6cf5fc316d)) - ShawnDen-coder

- - -

## [v0.4.0](https://github.com/ShawnDen-coder/Coco/compare/a7502a4289e10b5473993a77ec2a712cacc12fc6..v0.4.0) - 2026-12-31
#### Features
- (**plugins**) adopt Agent Plugins 1.1.0 with MCP host, Hooks, approval policy, and session picker - ([a7502a4](https://github.com/ShawnDen-coder/Coco/commit/a7502a4289e10b5473993a77ec2a712cacc12fc6)) - ShawnDen-coder
#### Bug Fixes
- (**plugins**) enforce portable component contracts and clear stale load errors - ([2ee642e](https://github.com/ShawnDen-coder/Coco/commit/2ee642e065f51af93d193bc2f8adcc3cb3498d65)) - ShawnDen-coder

- - -

## [v0.3.0](https://github.com/ShawnDen-coder/Coco/compare/45fda2e714adc827953f50de5cf1b7ff4fd29984..v0.3.0) - 2026-12-31
#### Features
- (**desktop**) clamp and persist window zoom factor - ([45fda2e](https://github.com/ShawnDen-coder/Coco/commit/45fda2e714adc827953f50de5cf1b7ff4fd29984)) - ShawnDen-coder
- (**planner**) add unified calendar and today kanban plugin frontend - ([2eb0afe](https://github.com/ShawnDen-coder/Coco/commit/2eb0afe862cfcbe67948530741086c0911b6c3c3)) - ShawnDen-coder
#### Bug Fixes
- (**planner**) use shared typography scale classes - ([332b1b3](https://github.com/ShawnDen-coder/Coco/commit/332b1b3b5831e4f35acda64be3e71e6646eb78ce)) - ShawnDen-coder

- - -

## [v0.2.0](https://github.com/ShawnDen-coder/Coco/compare/7b5062f13e12d7291e63899503d73b5003f009ec..v0.2.0) - 2026-12-31
#### Features
- (**desktop**) unify typography and apply five font sizes across the app - ([e4a21d4](https://github.com/ShawnDen-coder/Coco/commit/e4a21d41fef13cb41d70ea942dfeacc6529044ab)) - ShawnDen-coder
- (**desktop**) simplify default and title model selection in settings - ([d8d4e57](https://github.com/ShawnDen-coder/Coco/commit/d8d4e57b7d4f5798b98ab98acf7b22c2600571cd)) - ShawnDen-coder
#### Bug Fixes
- (**packaging**) resolve the Electron distribution root on macOS - ([7ea7367](https://github.com/ShawnDen-coder/Coco/commit/7ea73672640c65ec8bb5f9f259ab617ab70a812f)) - ShawnDen-coder
- (**plugins**) verify legacy installations and render weather forecast cards - ([75a6819](https://github.com/ShawnDen-coder/Coco/commit/75a68197435d677d661e896cd081432b2df44666)) - ShawnDen-coder
#### Miscellaneous Chores
- (**ci**) preserve generated changelog formatting - ([7b5062f](https://github.com/ShawnDen-coder/Coco/commit/7b5062f13e12d7291e63899503d73b5003f009ec)) - ShawnDen-coder

- - -

## [v0.1.0](https://github.com/ShawnDen-coder/Coco/compare/f17e285cba45a1d794cad1406e3b3384135cf84e..v0.1.0) - 2026-12-30
#### Features
- (**desktop**) integrate model preferences, audit logs and extension management in settings - ([5d12fca](https://github.com/ShawnDen-coder/Coco/commit/5d12fca7919bad926a41e3188a4250df19b8487b)) - ShawnDen-coder
- (**desktop**) connect ChatGPT subscriptions and expose native Pi reasoning levels - ([58b65dd](https://github.com/ShawnDen-coder/Coco/commit/58b65dd1146a761314e33e31b404bb6d4bdd6d13)) - ShawnDen-coder
- (**desktop**) separate plan access, browser authorization and model purposes - ([abe72cc](https://github.com/ShawnDen-coder/Coco/commit/abe72cc207337c06be3c129a418f4f3ee9758a42)) - ShawnDen-coder
- (**desktop**) keep the AI Provider catalog accessible and support multiple API keys - ([858672f](https://github.com/ShawnDen-coder/Coco/commit/858672f189c40f050b702839282b9d54f46f12d4)) - ShawnDen-coder
- (**desktop**) manage DeepSeek balances, model choices and reasoning in place - ([20ceac7](https://github.com/ShawnDen-coder/Coco/commit/20ceac7947f001fc245b94cbec85c51269143940)) - ShawnDen-coder
- (**desktop**) add reusable icons for Pi model providers - ([867a777](https://github.com/ShawnDen-coder/Coco/commit/867a77740cdc0acd2c67b134b8efef9d3e4dceee)) - ShawnDen-coder
- ![BREAKING](https://img.shields.io/badge/BREAKING-red) (**desktop**) replace standalone web and HTTP server with a local Electron runtime - ([dacb147](https://github.com/ShawnDen-coder/Coco/commit/dacb147969565d71a3ca5476235609c41057b4d7)) - ShawnDen-coder
- (**electron**) set runtime dock and taskbar icon from Coco logo - ([9e9fe53](https://github.com/ShawnDen-coder/Coco/commit/9e9fe53527197e381fd1f497c82138a98fe2808b)) - ShawnDeng-code
- (**genui**) add component groups, widget thumbnails, and GenUI gallery tab - ([a4ef9d6](https://github.com/ShawnDen-coder/Coco/commit/a4ef9d666d5a91e74791d66dd2ddba8273ee0bbe)) - ShawnDeng-code
- (**genui**) split weather into 9 composable widgets and steer OpenUI selection - ([032b381](https://github.com/ShawnDen-coder/Coco/commit/032b381675403414f1a3e33bc4ba0f2289f6e945)) - ShawnDeng-code
- (**genui**) support plugin-declared composable OpenUI widgets and split weather - ([a44a4f6](https://github.com/ShawnDen-coder/Coco/commit/a44a4f6455ea289d7a22f5babf0364d25f9bab78)) - ShawnDeng-code
- (**plugin-shotgrid**) add schema-driven ShotGrid plugin with in-memory env auth and form UI - ([d9078c5](https://github.com/ShawnDen-coder/Coco/commit/d9078c5091ab3e75ac2914617fe4dea606ea00ba)) - ShawnDen-coder
- (**plugins**) move extensions to settings, add catalog discovery, settingsCard, and read-only Pi tools - ([4ad2edb](https://github.com/ShawnDen-coder/Coco/commit/4ad2edbb227240e716a83da65e746e7dfdbf6eab)) - ShawnDen-coder
- (**plugins,verify**) complete plugin lifecycle, web runtime, sample plugin, and formal model - ([61125c0](https://github.com/ShawnDen-coder/Coco/commit/61125c0d30d47c74fd153bf81992a841a9d36e4d)) - ShawnDen-coder
- (**runtime**) bind sessions to explicit model and credential selections - ([4beab85](https://github.com/ShawnDen-coder/Coco/commit/4beab8564c9ddd5db71bfaa1880c62685633121f)) - ShawnDen-coder
- (**runtime**) import offline personal profiles and validate local attachments - ([921c252](https://github.com/ShawnDen-coder/Coco/commit/921c252af895c9f41fb841fa15111c46271e4de4)) - ShawnDen-coder
- (**server**) add extensions, findings, dataRef snapshots, Pi UI bridge, maintenance, and streaming upload - ([6611a59](https://github.com/ShawnDen-coder/Coco/commit/6611a599ddc3c7860b4003875054e5a2c3d0114d)) - ShawnDen-coder
- (**server**) add Slice 3A approvals, grants, ChangeSet outbox, and fail-closed tool guard - ([c9ebb22](https://github.com/ShawnDen-coder/Coco/commit/c9ebb22dcbd5442a28206e5671a29c8c775372be)) - ShawnDen-coder
- (**server**) harden session concurrency, queueing, and restart recovery - ([14db790](https://github.com/ShawnDen-coder/Coco/commit/14db790ce1fbba38b2e617be8cbd79192c945dc1)) - ShawnDeng-code
- (**server**) add concurrent multi-session bridge and RPC endpoints - ([45b857e](https://github.com/ShawnDen-coder/Coco/commit/45b857e272e2cbaaba2e8fb78c9fe8699d430dd4)) - ShawnDeng-code
- (**server,web**) add Slice 2A entity links, CredentialPort, ConnectorRegistry, DatasetStore, Scheduler, and foundation panels - ([e9f7e58](https://github.com/ShawnDen-coder/Coco/commit/e9f7e58a0f182b4180c1f795828bc622484a7bd7)) - ShawnDen-coder
- (**server,web**) add Slice 1 SQLite WAL kernel, instance lock, AuthPort, audit log, and drain guard - ([f1fded0](https://github.com/ShawnDen-coder/Coco/commit/f1fded01e890a5a78a41f4dec62d9623c5341ddc)) - ShawnDen-coder
- (**weather**) upgrade to live Open-Meteo data and iOS widget UI - ([5a713ce](https://github.com/ShawnDen-coder/Coco/commit/5a713ce7611fb1cf050d56752fabdc4a9d1c9568)) - ShawnDeng-code
- (**web**) make settings dialog proportional and sidebar drag-resizable - ([74fbcaf](https://github.com/ShawnDen-coder/Coco/commit/74fbcaf87d37aa2525b9ab64a27feff2a3aa46f3)) - ShawnDeng-code
- (**web**) animate empty-chat Coco mascot and swap sidebar toggle icons - ([b7c15b1](https://github.com/ShawnDen-coder/Coco/commit/b7c15b123a792e59f02eea3c849a3565314cd7cd)) - ShawnDeng-code
- (**web**) add Electron desktop shell and Lody-inspired UI polish - ([314413c](https://github.com/ShawnDen-coder/Coco/commit/314413c3962f018549e13d6080a33c3d25396a86)) - ShawnDen-coder
- (**web**) preserve drafts on failure and add queue and failure UX - ([9e5ff03](https://github.com/ShawnDen-coder/Coco/commit/9e5ff03b36ff1853489ebd6e3ecbf49e2f396997)) - ShawnDeng-code
- (**web**) add extensible sidebar, settings dialog, and Lody-inspired UI - ([587821e](https://github.com/ShawnDen-coder/Coco/commit/587821e7d138b7f1c35e51a3400d448cac319abe)) - ShawnDeng-code
- (**web,verify**) add governance/extensions panels, rpcHandlers, boundary guard, and formal models - ([73bf6eb](https://github.com/ShawnDen-coder/Coco/commit/73bf6ebc6307a9bbbea654890f35279b21a966a8)) - ShawnDen-coder
- remove governance and datasets UI and fix cli_preview/cli_call GenUI hints - ([a3e3d49](https://github.com/ShawnDen-coder/Coco/commit/a3e3d49fa3cec21b72c040ca23014e01dec64d23)) - ShawnDeng-code
- wire HeadlessUiBridge, CLI factory, audit UI, and weather demo plugin - ([7abaa9f](https://github.com/ShawnDen-coder/Coco/commit/7abaa9fc95f9248039de9a589eb12854fe92ccec)) - ShawnDeng-code
- audit fixes, ReUI refresh, Bloub logo, and CLI GenUI pipeline - ([13341f5](https://github.com/ShawnDen-coder/Coco/commit/13341f532d680b46db22cdae10c8c9d0c22cb4fd)) - ShawnDeng-code
- add plugin package contract, lockfile discovery, and CliConnector - ([abcd349](https://github.com/ShawnDen-coder/Coco/commit/abcd3498fd6e0f5ce4e7a14259a16c1a26318db9)) - ShawnDen-coder
- add OpenUI safe-mutation foundation and harden registries - ([0d3b6a1](https://github.com/ShawnDen-coder/Coco/commit/0d3b6a1eb6bc8dd18ab695adcbe52d00017d4ea9)) - ShawnDen-coder
- support multi-provider oauth and runtime api keys - ([11488fc](https://github.com/ShawnDen-coder/Coco/commit/11488fc4b5c2074a894a23344f8419f18ffaab44)) - ShawnDeng-code
- scaffold coco mvp - ([c7178a7](https://github.com/ShawnDen-coder/Coco/commit/c7178a79654e29bdd3a0fb011ad7bd052a157e34)) - ShawnDeng-code
#### Bug Fixes
- (**ci**) scope master conventional-commits check to pushed range - ([c221ed5](https://github.com/ShawnDen-coder/Coco/commit/c221ed5d876fd5802ff00a9755e99d96e94cda79)) - ShawnDeng-code
- (**desktop**) prevent stale Vite startup failures and restore Coco taskbar branding - ([c74f857](https://github.com/ShawnDen-coder/Coco/commit/c74f857f6174de235debe3c1f23b7a71c2c5cbd8)) - ShawnDen-coder
- (**desktop**) match the provider shortcut to composer toolbar icons - ([f62ef6c](https://github.com/ShawnDen-coder/Coco/commit/f62ef6cf835cd24c6a4ec16bfb04fc463ac52f08)) - ShawnDen-coder
- (**desktop**) respect new chat defaults and separate context and cache usage from model selection - ([a8ebc5d](https://github.com/ShawnDen-coder/Coco/commit/a8ebc5dc4450c90854f55893faf5449a9bcb19eb)) - ShawnDen-coder
- (**desktop**) report plugin errors and require absolute HTTP links - ([8599f7a](https://github.com/ShawnDen-coder/Coco/commit/8599f7ac01e8e773e7a133b74172d54adfb6fcbe)) - ShawnDen-coder
- (**desktop**) reconnect closed runtime ports without retrying writes - ([6192c66](https://github.com/ShawnDen-coder/Coco/commit/6192c664d0c785fd48e5bc6c5a2a15d476d12b43)) - ShawnDen-coder
- (**docs**) exclude agent-cli-contract spec from rspress build - ([fcb4af6](https://github.com/ShawnDen-coder/Coco/commit/fcb4af6cadec322b46383e223f3d9b49ed08618f)) - ShawnDeng-code
- (**domain**) unify operation execution and recover approval and plugin state - ([d2b4a77](https://github.com/ShawnDen-coder/Coco/commit/d2b4a778d6df1e56d2ad9cfdff2071e5b7675429)) - ShawnDen-coder
- (**genui**) parse inline openui fences, dedup pinned cards, add forecast UV - ([196418c](https://github.com/ShawnDen-coder/Coco/commit/196418cd37457f3e2e5275f08e41356c3068eeb7)) - ShawnDeng-code
- (**genui**) omit outer Card box around self-framed plugin widgets - ([88b8e87](https://github.com/ShawnDen-coder/Coco/commit/88b8e87bb177f0689aecc8d43ecd9755d51d3178)) - ShawnDeng-code
- (**genui**) instruct models not to re-wrap pinned tool dataRefs in OpenUI - ([6cb2da4](https://github.com/ShawnDen-coder/Coco/commit/6cb2da40f4051dc10cdfb497b339adee05e94c60)) - ShawnDeng-code
- (**genui**) fix OpenUI streaming lock, action IDs, and expand tests - ([5b2eae7](https://github.com/ShawnDen-coder/Coco/commit/5b2eae7fc4ee48e0d57bc15b73c29c1ff84f0307)) - ShawnDeng-code
- (**genui**) enforce positional OpenUI syntax in server and web prompts - ([e8b1c7b](https://github.com/ShawnDen-coder/Coco/commit/e8b1c7b81b8cd0b2e4cfdfd84d570a394cc480da)) - ShawnDeng-code
- (**plugins**) serve companion web subdir; polish settings layout and DeepSeek card - ([68dc782](https://github.com/ShawnDen-coder/Coco/commit/68dc782b0e38813a6bdc2e73d0e98d405dd292b3)) - ShawnDeng-code
- (**plugins**) cache-bust web plugin entryUrl and reload on checksum change - ([845bf30](https://github.com/ShawnDen-coder/Coco/commit/845bf30fad31c427ddf2d2c5e96563e4c6524567)) - ShawnDeng-code
- (**release**) checkout master branch and parse linked changelog headings - ([0938dad](https://github.com/ShawnDen-coder/Coco/commit/0938dadcbb4818e03b0201ba1b781538fd1d17f5)) - ShawnDeng-code
- (**runtime**) merge consecutive assistant messages per turn in normalizeMessages - ([d3ae923](https://github.com/ShawnDen-coder/Coco/commit/d3ae923da49a615f8517d0630bea375d968d3ad6)) - ShawnDen-coder
- (**runtime**) surface terminal Pi failures and pause exhausted connections - ([e9c729e](https://github.com/ShawnDen-coder/Coco/commit/e9c729eaccf156173aa59a0f3898302a8f19f791)) - ShawnDen-coder
- (**runtime**) validate offline backups before migration and retire unused credential adapters - ([c9ebe31](https://github.com/ShawnDen-coder/Coco/commit/c9ebe312fa64eae22ef42f2ca0fffae608cc626c)) - ShawnDen-coder
- (**sessions**) isolate team events and preserve concurrent sends and snapshot deltas - ([4f86bba](https://github.com/ShawnDen-coder/Coco/commit/4f86bbac72dacf63f7cce319bcf699f0c6dbe029)) - ShawnDen-coder
- (**verify**) extend Naturals, add terminal Done states, and avoid BEq warnings in formal models - ([127d71d](https://github.com/ShawnDen-coder/Coco/commit/127d71de12b13f6a0425771ebc13c13638a00ec3)) - ShawnDen-coder
- (**verify**) replace deprecated if_pos/if_neg with ite_eq_left/ite_eq_right - ([47999ef](https://github.com/ShawnDen-coder/Coco/commit/47999ef44319af3a3c47c0945a8843fa71a165a1)) - ShawnDeng-code
- (**verify**) rewrite conditional explicitly in emit_keeps_buffer_bounded - ([040bef7](https://github.com/ShawnDen-coder/Coco/commit/040bef779e56dbc90d1fd821ddfc585af81b328a)) - ShawnDeng-code
- (**verify**) handle resync and terminal state in EventStream model - ([8af9479](https://github.com/ShawnDen-coder/Coco/commit/8af94797069e714fe463247eca5007070072e861)) - ShawnDeng-code
- (**weather**) render pinned plugin widget in chat and tighten SummaryChart prompt - ([760ca23](https://github.com/ShawnDen-coder/Coco/commit/760ca237c77960d706e9d03d06119cfce0ad8d21)) - ShawnDeng-code
- (**web**) fill settings panes symmetrically and align header baseline - ([1dee2d8](https://github.com/ShawnDen-coder/Coco/commit/1dee2d8c5904c2aaeba8c9ced76b031c3c9307da)) - ShawnDeng-code
- (**web**) keep custom plugin widgets visible even when OpenUI echoes dataRef - ([de39ed6](https://github.com/ShawnDen-coder/Coco/commit/de39ed6f6b5cc79636f15bfbebf1e6daa6d721d5)) - ShawnDeng-code
- (**web**) hide unsent draft sessions from sidebar and search - ([4708180](https://github.com/ShawnDen-coder/Coco/commit/4708180838d273aaabdf2d751a11c5b4a8598fdb)) - ShawnDeng-code
- harden approval, scheduler, stream, plugin, and desktop reliability - ([876d452](https://github.com/ShawnDen-coder/Coco/commit/876d452b999df4e8b14ee1cb6ddbc20cb1aa5a68)) - ShawnDeng-code
#### Documentation
- (**desktop**) describe local setup, credential handling and profile imports - ([fbe90e0](https://github.com/ShawnDen-coder/Coco/commit/fbe90e0b569f324b9ceb25d804532d1be0a7f23d)) - ShawnDen-coder
- (**readme**) describe Coco desktop architecture, setup and verification - ([6073c99](https://github.com/ShawnDen-coder/Coco/commit/6073c9963ee6ab3d853b69df968a17482d4ecd0c)) - ShawnDen-coder
- (**readme**) center the Coco app logo above the title - ([c623004](https://github.com/ShawnDen-coder/Coco/commit/c623004cf84296579eaa61b420157145ca4e9551)) - ShawnDen-coder
- (**research**) add domain data, OpenUI, and multi-platform CLI foundation research - ([7630891](https://github.com/ShawnDen-coder/Coco/commit/76308912cf10c7581fd3f09f47f86db7298f5102)) - ShawnDeng-code
- (**rfc**) define provider connections, model selection and billing safeguards - ([49fe80f](https://github.com/ShawnDen-coder/Coco/commit/49fe80f0e594eb9338c2b99612492311c21d56a5)) - ShawnDen-coder
- (**rfc**) add P0 domain ADE foundation contract - ([01cada2](https://github.com/ShawnDen-coder/Coco/commit/01cada25452b8d95eeab2677ec3002293e63dee2)) - ShawnDen-coder
- (**web**) add design baseline and Lody design rules reference - ([b45990c](https://github.com/ShawnDen-coder/Coco/commit/b45990c648be684f9f0c86dfc682c98dce75e278)) - ShawnDeng-code
- document panel toggle icons, OpenUI syntax, and draft session rules - ([66a51bb](https://github.com/ShawnDen-coder/Coco/commit/66a51bb47bc508492e8a86fa0cb435a6f983e94a)) - ShawnDeng-code
#### Tests
- (**genui**) add parity, jsdom, eval tests; split weather web modules and widen settings - ([8252169](https://github.com/ShawnDen-coder/Coco/commit/8252169193bf1f4cca46d36cc719df911a180352)) - ShawnDeng-code
- (**runtime**) verify ChatGPT tool and usage limit handling offline with Pi - ([6022760](https://github.com/ShawnDen-coder/Coco/commit/6022760fc80324d379b5da05a2108d505b9d56fb)) - ShawnDen-coder
- add unit coverage for protocol, runtime host, attachments, and session helpers - ([a34794c](https://github.com/ShawnDen-coder/Coco/commit/a34794cee14aa97e29d87fc6d2dfdfed33459df9)) - ShawnDeng-code
#### Continuous Integration
- harden multi-platform release checksums, smoke tests, and signing config - ([66bbc46](https://github.com/ShawnDen-coder/Coco/commit/66bbc46be0da23a4352df9f26a4f4564848b3867)) - ShawnDeng-code
- align docs, verification, and release workflows with shotgrid-js-sdk - ([7c8e31b](https://github.com/ShawnDen-coder/Coco/commit/7c8e31b5071a09de7f126f334e527540df1423c9)) - ShawnDeng-code
#### Refactoring
- (**desktop**) remove browser fallbacks and obsolete renderer code - ([768a966](https://github.com/ShawnDen-coder/Coco/commit/768a966899affbe36abc90e0756c4fb5e768b23e)) - ShawnDen-coder
- (**packages**) share OpenUI catalog and typed plugin facets - ([0a17234](https://github.com/ShawnDen-coder/Coco/commit/0a17234558bef9b9ecc143f65d4afe5eeacf8624)) - ShawnDen-coder
- (**plugin-sdk**) extract shared plugin SDK and deduplicate server logic - ([634c3bf](https://github.com/ShawnDen-coder/Coco/commit/634c3bf35c71e3319447dc0b4b7e43bf7b5b179e)) - ShawnDeng-code
- (**plugins**) split facets by responsibility and isolate recent creates by actor - ([5caba7c](https://github.com/ShawnDen-coder/Coco/commit/5caba7c031656ac11a8308c2b0af9c98a49d0e6a)) - ShawnDen-coder
- (**runtime**) remove retired login schemas and standalone server assumptions - ([3902887](https://github.com/ShawnDen-coder/Coco/commit/390288751c051e6bc085beff17b08a81fb5faca7)) - ShawnDen-coder
- (**runtime**) extract an embeddable Pi lifecycle from HTTP startup - ([5f39cf5](https://github.com/ShawnDen-coder/Coco/commit/5f39cf579ed376c612d4469e2a7bc4cce77364b1)) - ShawnDen-coder
- (**server**) centralize UI action transitions and use typed errors - ([cbdb402](https://github.com/ShawnDen-coder/Coco/commit/cbdb4027e67f90791062114e246a9f5554af189d)) - ShawnDen-coder
- (**server**) replace custom cron parser with croner - ([7ac2043](https://github.com/ShawnDen-coder/Coco/commit/7ac2043697d72ff7991c21eaf2dc8d332c2dcc58)) - ShawnDen-coder
- (**web**) share OpenUI action builders and separate extension tabs - ([3a817d7](https://github.com/ShawnDen-coder/Coco/commit/3a817d71c59a2284b90145690189f52add7e521d)) - ShawnDen-coder
- (**web**) centralize owner registries and shared data views - ([8f29ea0](https://github.com/ShawnDen-coder/Coco/commit/8f29ea030e8f2e6d7118a4d00731e5941614abde)) - ShawnDeng-code
- (**web**) unify left/right panel toggles with square-padding icons - ([c318973](https://github.com/ShawnDen-coder/Coco/commit/c318973093171fa43aac0645be7dc80a68dbd005)) - ShawnDeng-code
- (**web**) move governance panel from sidebar into settings - ([01491c1](https://github.com/ShawnDen-coder/Coco/commit/01491c1e86e54c7a1e9b5a959963aea0251a38f5)) - ShawnDeng-code
- split large server and web modules and lazy-load views - ([dd2b630](https://github.com/ShawnDen-coder/Coco/commit/dd2b6304ce851a523c46fedcd6bdc2680ddc46f8)) - ShawnDen-coder
- adopt Drizzle ORM and consolidate types, errors, and helpers - ([d51607e](https://github.com/ShawnDen-coder/Coco/commit/d51607e1501c1744fb208fb3b653f65abd29c194)) - ShawnDen-coder
- restrict provider support to deepseek api key only - ([15032f6](https://github.com/ShawnDen-coder/Coco/commit/15032f67b22118d98ef9509d1ae09d982ee03a08)) - ShawnDeng-code
- extract core abstractions, add tests, and allow tokenless dev mode - ([5c605c7](https://github.com/ShawnDen-coder/Coco/commit/5c605c780d14e5c4403e841fe6da655c2e547c2f)) - ShawnDeng-code
#### Miscellaneous Chores
- (**verify**) add tla+ and lean 4 formal verification specs and ci - ([67a1c24](https://github.com/ShawnDen-coder/Coco/commit/67a1c2430631222dd66f97953d31d533bbd48c18)) - ShawnDeng-code
- retire container deployment and podman commands - ([a2ea60c](https://github.com/ShawnDen-coder/Coco/commit/a2ea60c387363d644582d00304c515691ba15bdf)) - ShawnDen-coder
- add rspress docs site and dev-only react-grab - ([c5ddba8](https://github.com/ShawnDen-coder/Coco/commit/c5ddba873c1a09330aae7d78e2ba118e749ee6d6)) - ShawnDeng-code
- initial commit - ([f17e285](https://github.com/ShawnDen-coder/Coco/commit/f17e285cba45a1d794cad1406e3b3384135cf84e)) - ShawnDeng-code

- - -

Changelog generated by [cocogitto](https://github.com/cocogitto/cocogitto).