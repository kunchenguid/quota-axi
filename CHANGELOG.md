# Changelog

## [0.1.78](https://github.com/kunchenguid/quota-axi/compare/quota-axi-v0.1.77...quota-axi-v0.1.78) (2027-01-01)


### Features

* **models:** add the gpt-6 series Codex models to the catalog ([#448](https://github.com/kunchenguid/quota-axi/issues/448)) ([8300ae0](https://github.com/kunchenguid/quota-axi/commit/8300ae0c01fee5a5886053908bd19f794ebe3c78))


### Bug Fixes

* **codex:** start the app-server through npm's Windows shim ([#450](https://github.com/kunchenguid/quota-axi/issues/450)) ([8717300](https://github.com/kunchenguid/quota-axi/commit/87173005c2d4f05860ca92e301e59721dd351400))

## [0.1.77](https://github.com/kunchenguid/quota-axi/compare/quota-axi-v0.1.76...quota-axi-v0.1.77) (2026-12-25)


### Features

* **claude:** allow reporting only listed profiles ([#443](https://github.com/kunchenguid/quota-axi/issues/443)) ([e328057](https://github.com/kunchenguid/quota-axi/commit/e3280576725dbe18965a6ec7cf18f6eb4c570071))

## [0.1.76](https://github.com/kunchenguid/quota-axi/compare/quota-axi-v0.1.75...quota-axi-v0.1.76) (2026-12-25)


### Bug Fixes

* **lib:** bound CLI probes whose descendants outlive the timeout ([#440](https://github.com/kunchenguid/quota-axi/issues/440)) ([311418f](https://github.com/kunchenguid/quota-axi/commit/311418fbe0b2c2df9718335d2f935446ce3cc60e))

## [0.1.75](https://github.com/kunchenguid/quota-axi/compare/quota-axi-v0.1.74...quota-axi-v0.1.75) (2026-12-21)


### Features

* **cli:** add provider ID listing command ([#437](https://github.com/kunchenguid/quota-axi/issues/437)) ([8b5cbac](https://github.com/kunchenguid/quota-axi/commit/8b5cbacbf087a2c5d0ae79558ced91de39089cac))

## [0.1.74](https://github.com/kunchenguid/quota-axi/compare/quota-axi-v0.1.73...quota-axi-v0.1.74) (2026-12-11)


### Bug Fixes

* **deps:** bump undici to 6.29.2 for four undici advisories ([#427](https://github.com/kunchenguid/quota-axi/issues/427)) ([#429](https://github.com/kunchenguid/quota-axi/issues/429)) ([c35221b](https://github.com/kunchenguid/quota-axi/commit/c35221b458d19391c308b35674521586f0c4993f))

## [0.1.73](https://github.com/kunchenguid/quota-axi/compare/quota-axi-v0.1.72...quota-axi-v0.1.73) (2026-12-10)


### Features

* **providers:** read Claude, Codex and Antigravity subscription quotas from a Magpie gateway ([#398](https://github.com/kunchenguid/quota-axi/issues/398)) ([17e9acc](https://github.com/kunchenguid/quota-axi/commit/17e9accb650bc34bd20bc3c066218235e70fd39e))

## [0.1.72](https://github.com/kunchenguid/quota-axi/compare/quota-axi-v0.1.71...quota-axi-v0.1.72) (2026-12-08)


### Bug Fixes

* **tui:** keep stale and reused markers on a long card title ([#420](https://github.com/kunchenguid/quota-axi/issues/420)) ([49f91eb](https://github.com/kunchenguid/quota-axi/commit/49f91ebcb0b97c99d389861aaef48fb822c9eee5))

## [0.1.71](https://github.com/kunchenguid/quota-axi/compare/quota-axi-v0.1.70...quota-axi-v0.1.71) (2026-12-03)


### Bug Fixes

* **agy:** preserve active quota signals past epoch reset sentinels ([#408](https://github.com/kunchenguid/quota-axi/issues/408)) ([9fe50cc](https://github.com/kunchenguid/quota-axi/commit/9fe50cc2a66aade6de91de5e2c1078530a34cef9))
* **muse:** identify usage not yet reported before quota windows open ([#407](https://github.com/kunchenguid/quota-axi/issues/407)) ([ca14f6c](https://github.com/kunchenguid/quota-axi/commit/ca14f6c30d7fdfc60efe4802818e8a6b17285c4e))

## [0.1.70](https://github.com/kunchenguid/quota-axi/compare/quota-axi-v0.1.69...quota-axi-v0.1.70) (2026-11-26)


### Features

* add opt-in multiple Codex home lanes ([#390](https://github.com/kunchenguid/quota-axi/issues/390)) ([053d364](https://github.com/kunchenguid/quota-axi/commit/053d364b856c2cd469882a53f3aaf27096fa23d8))


### Bug Fixes

* **claude:** report expired refreshable --profile-only sessions as soft expiry ([#396](https://github.com/kunchenguid/quota-axi/issues/396)) ([0cd435d](https://github.com/kunchenguid/quota-axi/commit/0cd435d926924fdd9303efaba4a9944801095e66))
* **providers:** report every DeepSeek wallet instead of one masking scalar ([#280](https://github.com/kunchenguid/quota-axi/issues/280)) ([f44feb3](https://github.com/kunchenguid/quota-axi/commit/f44feb35454b2bc05b5f755d500dfa39014c592f))

## [0.1.69](https://github.com/kunchenguid/quota-axi/compare/quota-axi-v0.1.68...quota-axi-v0.1.69) (2026-10-29)


### Bug Fixes

* prevent stale Z.AI quota reuse after key rotation ([#361](https://github.com/kunchenguid/quota-axi/issues/361)) ([e56df71](https://github.com/kunchenguid/quota-axi/commit/e56df71f777c9e5824aa9379f48d0941ce44595d))

## [0.1.68](https://github.com/kunchenguid/quota-axi/compare/quota-axi-v0.1.67...quota-axi-v0.1.68) (2026-10-26)


### Features

* **providers:** read Copilot quota for GitHub Enterprise Cloud (ghe.com) hosts ([#358](https://github.com/kunchenguid/quota-axi/issues/358)) ([91dc7dd](https://github.com/kunchenguid/quota-axi/commit/91dc7dd5007eb3292a6c8b622595460830d5cb85))

## [0.1.67](https://github.com/kunchenguid/quota-axi/compare/quota-axi-v0.1.66...quota-axi-v0.1.67) (2026-10-24)


### Bug Fixes

* **deps:** update undici to 6.29.1 ([#350](https://github.com/kunchenguid/quota-axi/issues/350)) ([e68103e](https://github.com/kunchenguid/quota-axi/commit/e68103e8e65eaa22d7f6581bba78eed5d951944a))

## [0.1.66](https://github.com/kunchenguid/quota-axi/compare/quota-axi-v0.1.65...quota-axi-v0.1.66) (2026-10-22)


### Bug Fixes

* **providers:** report Gemini 4 Argon under its own Antigravity window id ([#345](https://github.com/kunchenguid/quota-axi/issues/345)) ([9bad9f3](https://github.com/kunchenguid/quota-axi/commit/9bad9f3593f02ca05cbb015e34db7e68e9650190))

## [0.1.65](https://github.com/kunchenguid/quota-axi/compare/quota-axi-v0.1.64...quota-axi-v0.1.65) (2026-10-20)


### Features

* **opencode-go:** read OpenCode 2.x credentials from opencode.db ([#341](https://github.com/kunchenguid/quota-axi/issues/341)) ([040fe36](https://github.com/kunchenguid/quota-axi/commit/040fe36178518cc04c21d35742b670fe31225e4d))

## [0.1.64](https://github.com/kunchenguid/quota-axi/compare/quota-axi-v0.1.63...quota-axi-v0.1.64) (2026-10-15)


### Features

* **tui:** name account lanes by account key in tui.accountLabels ([#335](https://github.com/kunchenguid/quota-axi/issues/335)) ([b3ccf8e](https://github.com/kunchenguid/quota-axi/commit/b3ccf8ed1b3ef6be7d7e920ac51fd620789f2d14))

## [0.1.63](https://github.com/kunchenguid/quota-axi/compare/quota-axi-v0.1.62...quota-axi-v0.1.63) (2026-10-15)


### Features

* **providers:** report Claude accounts from claude-swap ([#333](https://github.com/kunchenguid/quota-axi/issues/333)) ([5e50b51](https://github.com/kunchenguid/quota-axi/commit/5e50b51653c9bfdf7fa1621b235a49188ce36cb9))

## [0.1.62](https://github.com/kunchenguid/quota-axi/compare/quota-axi-v0.1.61...quota-axi-v0.1.62) (2026-10-14)


### Features

* **tui:** name account lanes with tui.accountLabels ([#329](https://github.com/kunchenguid/quota-axi/issues/329)) ([97fad39](https://github.com/kunchenguid/quota-axi/commit/97fad392ea67e2bffc5e7900a508af5b02ddbc23))

## [0.1.61](https://github.com/kunchenguid/quota-axi/compare/quota-axi-v0.1.60...quota-axi-v0.1.61) (2026-10-12)


### Features

* **providers:** report opt-in Claude profile lanes from QUOTA_AXI_CLAUDE_PROFILES ([#327](https://github.com/kunchenguid/quota-axi/issues/327)) ([9b66e34](https://github.com/kunchenguid/quota-axi/commit/9b66e34d0ee26c7ba3067d8a40cad655457f1323))

## [0.1.60](https://github.com/kunchenguid/quota-axi/compare/quota-axi-v0.1.59...quota-axi-v0.1.60) (2026-10-09)


### Features

* **model-kb:** replace Claude Haiku 4.5 with Haiku 5.5 ([#324](https://github.com/kunchenguid/quota-axi/issues/324)) ([da6925e](https://github.com/kunchenguid/quota-axi/commit/da6925efeb7b934114aa620a55551bdecfff1c78))
* **tui:** add opt-in light terminal theme ([#216](https://github.com/kunchenguid/quota-axi/issues/216)) ([a037ba2](https://github.com/kunchenguid/quota-axi/commit/a037ba2151737122682b279f8014a002920ed0c7))
* **tui:** add opt-in system appearance theme ([#325](https://github.com/kunchenguid/quota-axi/issues/325)) ([8ba593c](https://github.com/kunchenguid/quota-axi/commit/8ba593cc5bfadf365a8b433b9bf5fc7cc01b040c))


### Bug Fixes

* **agy:** retire stale cache when Antigravity is definitively uninstalled ([#319](https://github.com/kunchenguid/quota-axi/issues/319)) ([f3ce0fc](https://github.com/kunchenguid/quota-axi/commit/f3ce0fc83e62fc520051523a9c19c61c9b0a620f))

## [0.1.59](https://github.com/kunchenguid/quota-axi/compare/quota-axi-v0.1.58...quota-axi-v0.1.59) (2026-10-07)


### Bug Fixes

* **codex:** report spend_control cap for Business seats ([#316](https://github.com/kunchenguid/quota-axi/issues/316)) ([0f524bd](https://github.com/kunchenguid/quota-axi/commit/0f524bd7190a4c74a2245f737c0fd85a29be3f84))

## [0.1.58](https://github.com/kunchenguid/quota-axi/compare/quota-axi-v0.1.57...quota-axi-v0.1.58) (2026-10-05)


### Features

* **providers:** add read-only Higgsfield credits and jobs provider ([#302](https://github.com/kunchenguid/quota-axi/issues/302)) ([a642b5d](https://github.com/kunchenguid/quota-axi/commit/a642b5d047633b1bde4178863317bcd81931fa28))


### Bug Fixes

* **higgsfield:** expect unknown runway for a resetless full grant ([#312](https://github.com/kunchenguid/quota-axi/issues/312)) ([15ace96](https://github.com/kunchenguid/quota-axi/commit/15ace96f3b0bd14cefbbd3f45cd4946a81553b7c))
* **pace:** fail closed to unknown runway when no bound reports a reset ([#307](https://github.com/kunchenguid/quota-axi/issues/307)) ([36dd1ef](https://github.com/kunchenguid/quota-axi/commit/36dd1ef17a80200743b0e626e3d29dad8064c766))
* **providers:** enable Antigravity cycle-average pace signals ([#308](https://github.com/kunchenguid/quota-axi/issues/308)) ([6f27edf](https://github.com/kunchenguid/quota-axi/commit/6f27edfde64d39bd8e58e639869eeb96b2156ab7))

## [0.1.57](https://github.com/kunchenguid/quota-axi/compare/quota-axi-v0.1.56...quota-axi-v0.1.57) (2026-10-04)


### Bug Fixes

* **providers:** bound Kimi weekly by the more-used of both /usages shapes ([#304](https://github.com/kunchenguid/quota-axi/issues/304)) ([2b4bbaa](https://github.com/kunchenguid/quota-axi/commit/2b4bbaaa7c550062a8cb0e38a65e0cee11f773e1))
* **providers:** rank present-but-unusable credentials above plain absence ([#306](https://github.com/kunchenguid/quota-axi/issues/306)) ([17555d9](https://github.com/kunchenguid/quota-axi/commit/17555d96f2efbb40d912860b6fef46ff038f4d4c))

## [0.1.56](https://github.com/kunchenguid/quota-axi/compare/quota-axi-v0.1.55...quota-axi-v0.1.56) (2026-10-03)


### Features

* **providers:** read Xiaomi MiMo keys from Pi's auth.json ([#298](https://github.com/kunchenguid/quota-axi/issues/298)) ([b996ae2](https://github.com/kunchenguid/quota-axi/commit/b996ae27a000062f76a9e090f2aa5c303649c970))


### Bug Fixes

* **providers:** report each verified subscription once across credential routes ([#223](https://github.com/kunchenguid/quota-axi/issues/223)) ([4a5276a](https://github.com/kunchenguid/quota-axi/commit/4a5276add26b00c295918a0c8787aff2c9a68629))

## [0.1.55](https://github.com/kunchenguid/quota-axi/compare/quota-axi-v0.1.54...quota-axi-v0.1.55) (2026-09-25)


### Features

* **providers:** add Muse subscription quota provider ([#290](https://github.com/kunchenguid/quota-axi/issues/290)) ([3277b9d](https://github.com/kunchenguid/quota-axi/commit/3277b9d62cc8b23a7f4d7f94257b33ddcad78445))


### Bug Fixes

* **pace:** exclude untriggered zero-use windows from spendPriority ([#286](https://github.com/kunchenguid/quota-axi/issues/286)) ([43bd789](https://github.com/kunchenguid/quota-axi/commit/43bd789efbd2f60f0951b330d50bf04b54feadfc)), closes [#255](https://github.com/kunchenguid/quota-axi/issues/255)
* **providers:** advise which CLI restores a soft-expired Kimi login ([#285](https://github.com/kunchenguid/quota-axi/issues/285)) ([6ee88d0](https://github.com/kunchenguid/quota-axi/commit/6ee88d0d8113f37504a1a7604aa378b864a3c0d4))
* **providers:** bind Codex stale cache to account identity ([#289](https://github.com/kunchenguid/quota-axi/issues/289)) ([f840ea7](https://github.com/kunchenguid/quota-axi/commit/f840ea7c04008ba25ea59437478269ab2bf3b7ef))
* **providers:** retire cached quota on definitive sign-out ([#283](https://github.com/kunchenguid/quota-axi/issues/283)) ([a7abf51](https://github.com/kunchenguid/quota-axi/commit/a7abf510e7748bb937c938c113f6bd92e8a6db7e))
* **tui:** count stale cached readings apart from live ([#287](https://github.com/kunchenguid/quota-axi/issues/287)) ([067d1e0](https://github.com/kunchenguid/quota-axi/commit/067d1e02fb8186f7788fae87b0eb6a5cff2c64ab))

## [0.1.54](https://github.com/kunchenguid/quota-axi/compare/quota-axi-v0.1.53...quota-axi-v0.1.54) (2026-09-24)


### Features

* **cache:** add opt-in fresh reuse with single-flight cold reads ([#279](https://github.com/kunchenguid/quota-axi/issues/279)) ([9b102bc](https://github.com/kunchenguid/quota-axi/commit/9b102bc44611973e9ed1aec9ab96e7d7d8a7d414))

## [0.1.53](https://github.com/kunchenguid/quota-axi/compare/quota-axi-v0.1.52...quota-axi-v0.1.53) (2026-09-23)


### Features

* **providers:** add read-only Devin quota reporting ([#273](https://github.com/kunchenguid/quota-axi/issues/273)) ([d7e1205](https://github.com/kunchenguid/quota-axi/commit/d7e120545f69eeef8f58453a7ed27524b8b2b0fe))
* **providers:** expose credential lane membership in quota JSON ([#275](https://github.com/kunchenguid/quota-axi/issues/275)) ([32f91de](https://github.com/kunchenguid/quota-axi/commit/32f91dea5776c82405862fefa9729d019b46cde9))


### Bug Fixes

* **docs:** align TUI used-view headline example with rounded used figure ([#271](https://github.com/kunchenguid/quota-axi/issues/271)) ([98224f1](https://github.com/kunchenguid/quota-axi/commit/98224f11efb1edd0f9fd14f7830d5f8d7c5f041e))
* omit not-set-up providers from default TOON ([#274](https://github.com/kunchenguid/quota-axi/issues/274)) ([569d7cc](https://github.com/kunchenguid/quota-axi/commit/569d7cc2ce8906efae0e6521efa799f30389072c))
* **tui:** refresh immediately on r ([#187](https://github.com/kunchenguid/quota-axi/issues/187)) ([1da4d0c](https://github.com/kunchenguid/quota-axi/commit/1da4d0cd8d9ce20ee5a733dcc4f4ee5b907cf910))

## [0.1.52](https://github.com/kunchenguid/quota-axi/compare/quota-axi-v0.1.51...quota-axi-v0.1.52) (2026-09-23)


### Features

* add a user-configurable TUI quota direction ([#268](https://github.com/kunchenguid/quota-axi/issues/268)) ([654ddd0](https://github.com/kunchenguid/quota-axi/commit/654ddd08653e5f46c80b0d80448cb7a33ab65346))


### Bug Fixes

* **kimi:** derive the monthly total's cycle from the subscription reset ([#265](https://github.com/kunchenguid/quota-axi/issues/265)) ([3ac7aac](https://github.com/kunchenguid/quota-axi/commit/3ac7aac9750a68293e2e2410470813373812b55e)), closes [#263](https://github.com/kunchenguid/quota-axi/issues/263)
* **providers:** never serve stale cached windows that stopped being true ([#270](https://github.com/kunchenguid/quota-axi/issues/270)) ([ec2c865](https://github.com/kunchenguid/quota-axi/commit/ec2c865cb1094b21c7b06061dcd0018956efb1bf))

## [0.1.51](https://github.com/kunchenguid/quota-axi/compare/quota-axi-v0.1.50...quota-axi-v0.1.51) (2026-09-22)


### Features

* **tui:** fold providers that are not set up ([#259](https://github.com/kunchenguid/quota-axi/issues/259)) ([2f05e10](https://github.com/kunchenguid/quota-axi/commit/2f05e10f5ad6d245f854157f015b18a719f2f614))


### Bug Fixes

* **claude:** restore correct quota percentage polarity ([#267](https://github.com/kunchenguid/quota-axi/issues/267)) ([36cf431](https://github.com/kunchenguid/quota-axi/commit/36cf431db826daea0f0935815ce98ecd66fb819a))
* **kimi:** report authenticated empty usage as no quota ([#261](https://github.com/kunchenguid/quota-axi/issues/261)) ([a1f86a6](https://github.com/kunchenguid/quota-axi/commit/a1f86a64d62a1a45328c2180f2855807212c9539))
* **opencode-go:** stop reporting a false unresolved_windows row for a never-set-up account ([#258](https://github.com/kunchenguid/quota-axi/issues/258)) ([218351c](https://github.com/kunchenguid/quota-axi/commit/218351c6cecf1106415700ea59296528fe028af2))
* prevent Antigravity quota probes from opening sign-in tabs ([#250](https://github.com/kunchenguid/quota-axi/issues/250)) ([fcad447](https://github.com/kunchenguid/quota-axi/commit/fcad4478669fa6423b2ad97050ff60724a6396d2))

## [0.1.50](https://github.com/kunchenguid/quota-axi/compare/quota-axi-v0.1.49...quota-axi-v0.1.50) (2026-09-22)


### Bug Fixes

* **claude:** correct inverted quota percentages ([#248](https://github.com/kunchenguid/quota-axi/issues/248)) ([60c22ba](https://github.com/kunchenguid/quota-axi/commit/60c22bad2d3ab9e07e4f1cb5b122abe9f9a81a7b)), closes [#209](https://github.com/kunchenguid/quota-axi/issues/209)
* **providers:** apply plan-declared cycle lengths to OpenCode Go windows ([#242](https://github.com/kunchenguid/quota-axi/issues/242)) ([6084f24](https://github.com/kunchenguid/quota-axi/commit/6084f2447ca4895dbe99f64e94b08f66effb5e4f))
* **zai:** report coding plan quota over a reachable route ([#249](https://github.com/kunchenguid/quota-axi/issues/249)) ([110f11f](https://github.com/kunchenguid/quota-axi/commit/110f11f33d253cab70f6b5f8fa8e58f2ff9ab495))

## [0.1.49](https://github.com/kunchenguid/quota-axi/compare/quota-axi-v0.1.48...quota-axi-v0.1.49) (2026-09-21)


### Features

* **copilot:** read standalone Copilot CLI sign-ins from the native secure store ([#234](https://github.com/kunchenguid/quota-axi/issues/234)) ([64474ed](https://github.com/kunchenguid/quota-axi/commit/64474eda35dc578eae4199baa1684343ff70d5a6))


### Bug Fixes

* **claude:** report refreshable expired sessions as soft expiry ([#238](https://github.com/kunchenguid/quota-axi/issues/238)) ([e26043d](https://github.com/kunchenguid/quota-axi/commit/e26043deceb35bbc082bc95d17a15aa45c29d613))
* **providers:** decode Grok weekly and monthly quota periods ([#237](https://github.com/kunchenguid/quota-axi/issues/237)) ([d3807aa](https://github.com/kunchenguid/quota-axi/commit/d3807aaaf98ed19b1bed40c8ae34343367fb00fb))

## [0.1.48](https://github.com/kunchenguid/quota-axi/compare/quota-axi-v0.1.47...quota-axi-v0.1.48) (2026-09-20)


### Features

* **providers:** add MiniMax, MiMo, DeepSeek, and OpenRouter quota adapters ([#138](https://github.com/kunchenguid/quota-axi/issues/138)) ([e22c713](https://github.com/kunchenguid/quota-axi/commit/e22c71304cf96beb19abcf48a1a80ea141f8b1a7))
* **providers:** add read-only ElevenLabs subscription quota provider ([#221](https://github.com/kunchenguid/quota-axi/issues/221)) ([c4b4aa4](https://github.com/kunchenguid/quota-axi/commit/c4b4aa43178423f91d662ec44c91baa8ca572f33))


### Bug Fixes

* **claude:** don't treat prose 'claude' args as a live session ([#231](https://github.com/kunchenguid/quota-axi/issues/231)) ([02e808e](https://github.com/kunchenguid/quota-axi/commit/02e808e5481d69ebd9effe0f40ba018763ccc4f6))
* **kimi:** report month_code as a share of month_total, not missing data ([#222](https://github.com/kunchenguid/quota-axi/issues/222)) ([fcb5497](https://github.com/kunchenguid/quota-axi/commit/fcb549718025139b11ee105071884ace3040f389))
* **providers:** recover quota for Claude env-token sessions ([#227](https://github.com/kunchenguid/quota-axi/issues/227)) ([bc34d86](https://github.com/kunchenguid/quota-axi/commit/bc34d86e1e755ec412dddb946d654c51198e5b0f))
* **providers:** support opt-in Pi auth for OpenCode Go ([#226](https://github.com/kunchenguid/quota-axi/issues/226)) ([a6cb137](https://github.com/kunchenguid/quota-axi/commit/a6cb137fe435f50201cbfd6b6a597d733128b46a))

## [0.1.47](https://github.com/kunchenguid/quota-axi/compare/quota-axi-v0.1.46...quota-axi-v0.1.47) (2026-09-18)


### Features

* **providers:** add read-only Command Code quota provider ([#181](https://github.com/kunchenguid/quota-axi/issues/181)) ([96d7242](https://github.com/kunchenguid/quota-axi/commit/96d724202455f9a2a0c444fc5292b02f7fdf9997))
* **providers:** report each Pi openai-codex account separately ([#206](https://github.com/kunchenguid/quota-axi/issues/206)) ([36093f4](https://github.com/kunchenguid/quota-axi/commit/36093f483409c286a0c80941bb9d57d1c4a51514))


### Bug Fixes

* **lib:** pair the proxy dispatcher with its own undici fetch ([#198](https://github.com/kunchenguid/quota-axi/issues/198)) ([9e7163d](https://github.com/kunchenguid/quota-axi/commit/9e7163dcf15e9bceb16213ff5dacfadd0a6823a9))
* **providers:** confirm Claude token expiry after rate-limited usage reads ([#197](https://github.com/kunchenguid/quota-axi/issues/197)) ([08d3185](https://github.com/kunchenguid/quota-axi/commit/08d3185616de59cc79431e3cf7b3855488039d9d))

## [0.1.46](https://github.com/kunchenguid/quota-axi/compare/quota-axi-v0.1.45...quota-axi-v0.1.46) (2026-09-17)


### Bug Fixes

* **agy:** detect spaced Antigravity app bundle paths ([#194](https://github.com/kunchenguid/quota-axi/issues/194)) ([4915014](https://github.com/kunchenguid/quota-axi/commit/491501448bdc81b3bdff272a4bee321b81204729))
* **kimi:** read the current /usages response map alongside the legacy usage shape ([#201](https://github.com/kunchenguid/quota-axi/issues/201)) ([4a7d3f7](https://github.com/kunchenguid/quota-axi/commit/4a7d3f72dd75fd4547d0ff15325f2a096e7b33e5))
* **providers:** read Copilot quota from the GitHub CLI login when apps.json cannot answer ([#199](https://github.com/kunchenguid/quota-axi/issues/199)) ([30feb5a](https://github.com/kunchenguid/quota-axi/commit/30feb5af65d8d972479968186abd749e4a427b59))
* **providers:** use Copilot top-level reset date when snapshot reset is zero ([#200](https://github.com/kunchenguid/quota-axi/issues/200)) ([818654c](https://github.com/kunchenguid/quota-axi/commit/818654ce12b2e5585d3c73cf9135536d3c7b9068))

## [0.1.45](https://github.com/kunchenguid/quota-axi/compare/quota-axi-v0.1.44...quota-axi-v0.1.45) (2026-09-16)


### Features

* **claude:** read CLAUDE_CODE_OAUTH_TOKEN as a credential source ([#196](https://github.com/kunchenguid/quota-axi/issues/196)) ([d1ea843](https://github.com/kunchenguid/quota-axi/commit/d1ea843cbacae0d2b05de1c29d424e755ba90d35))
* **providers:** report Antigravity quota via CLI /quota with grouped semantics ([#159](https://github.com/kunchenguid/quota-axi/issues/159)) ([4b91f9e](https://github.com/kunchenguid/quota-axi/commit/4b91f9e9064cbadddc079729f35799ef0a996225))
* **providers:** report Z.AI coding-plan and OpenCode Go contributor-package quota ([#184](https://github.com/kunchenguid/quota-axi/issues/184)) ([408e4f5](https://github.com/kunchenguid/quota-axi/commit/408e4f508e20868e1226d769cfe30cf408a6cc6a))


### Bug Fixes

* **codex:** use supported app-server approval policy ([#190](https://github.com/kunchenguid/quota-axi/issues/190)) ([5e2a6ae](https://github.com/kunchenguid/quota-axi/commit/5e2a6aee5309445113e8cda533a893cb45ce2b4a))

## [0.1.44](https://github.com/kunchenguid/quota-axi/compare/quota-axi-v0.1.43...quota-axi-v0.1.44) (2026-09-15)


### Features

* **cli:** add opt-in --profile-only quota reads for Claude and Codex ([#168](https://github.com/kunchenguid/quota-axi/issues/168)) ([f690918](https://github.com/kunchenguid/quota-axi/commit/f690918bb58fa532643373d41efbc59e35709987))


### Bug Fixes

* **agy:** fall back to Antigravity CLI structured usage print when loopback is CSRF-protected ([#172](https://github.com/kunchenguid/quota-axi/issues/172)) ([940194b](https://github.com/kunchenguid/quota-axi/commit/940194ba63c5be61942587346d3f0eee5f84cfcd))
* **claude:** discover the selected macOS Keychain credential ([#173](https://github.com/kunchenguid/quota-axi/issues/173)) ([abcf211](https://github.com/kunchenguid/quota-axi/commit/abcf211848997ae5aa1917790b24271565dffc9f)), closes [#170](https://github.com/kunchenguid/quota-axi/issues/170)
* **providers:** read Z.AI Coding Plan keys from Pi auth.json ([#175](https://github.com/kunchenguid/quota-axi/issues/175)) ([5d915de](https://github.com/kunchenguid/quota-axi/commit/5d915dee60e26a40ed56c9d609b91687d8f09dd2))

## [0.1.43](https://github.com/kunchenguid/quota-axi/compare/quota-axi-v0.1.42...quota-axi-v0.1.43) (2026-09-14)


### Bug Fixes

* **providers:** report refreshable Kimi expiry without sign-out ([#174](https://github.com/kunchenguid/quota-axi/issues/174)) ([e1c67e0](https://github.com/kunchenguid/quota-axi/commit/e1c67e0c15b9ace936afc5339a62031da2e5dc6a))
* recognize provably unopened future model windows ([#162](https://github.com/kunchenguid/quota-axi/issues/162)) ([9e693a2](https://github.com/kunchenguid/quota-axi/commit/9e693a2cac97d64729e6953a65c90c8dde81a07c))

## [0.1.42](https://github.com/kunchenguid/quota-axi/compare/quota-axi-v0.1.41...quota-axi-v0.1.42) (2026-09-12)


### Bug Fixes

* **providers:** recognize Z.AI CREDIT_LIMIT quota windows ([#160](https://github.com/kunchenguid/quota-axi/issues/160)) ([2a8b018](https://github.com/kunchenguid/quota-axi/commit/2a8b0186ae30873d1f808f5ea464414209ab92e4))

## [0.1.41](https://github.com/kunchenguid/quota-axi/compare/quota-axi-v0.1.40...quota-axi-v0.1.41) (2026-09-08)


### Bug Fixes

* **deps:** update undici to 6.28.0 for security fixes ([#156](https://github.com/kunchenguid/quota-axi/issues/156)) ([ba32e0a](https://github.com/kunchenguid/quota-axi/commit/ba32e0a33742b247dfa48e1e972f30e5d9d621f9))
* **providers:** resolve the Kimi Code credential slot and endpoint together ([#151](https://github.com/kunchenguid/quota-axi/issues/151)) ([aa2fa97](https://github.com/kunchenguid/quota-axi/commit/aa2fa973b817f096dd2a0c448c04fc2b82b2f691))

## [0.1.40](https://github.com/kunchenguid/quota-axi/compare/quota-axi-v0.1.39...quota-axi-v0.1.40) (2026-09-07)


### Bug Fixes

* **interpretation:** publish a bound conflict instead of asserting model exhaustion ([#153](https://github.com/kunchenguid/quota-axi/issues/153)) ([213b041](https://github.com/kunchenguid/quota-axi/commit/213b041977bfe2f99323387d0d94b62b70422c28))

## [0.1.39](https://github.com/kunchenguid/quota-axi/compare/quota-axi-v0.1.38...quota-axi-v0.1.39) (2026-09-07)


### Bug Fixes

* **providers:** probe stored-expired credentials instead of skipping them ([#150](https://github.com/kunchenguid/quota-axi/issues/150)) ([bf9e0a7](https://github.com/kunchenguid/quota-axi/commit/bf9e0a74be8e2382d28583d8e894d14e860e1b4f))

## [0.1.38](https://github.com/kunchenguid/quota-axi/compare/quota-axi-v0.1.37...quota-axi-v0.1.38) (2026-09-05)


### Bug Fixes

* **providers:** fall back to working credential sources ([#147](https://github.com/kunchenguid/quota-axi/issues/147)) ([dc5accd](https://github.com/kunchenguid/quota-axi/commit/dc5accde5f8a8d6e2ec5ffa5ffdcd05a7d77e2c4))

## [0.1.37](https://github.com/kunchenguid/quota-axi/compare/quota-axi-v0.1.36...quota-axi-v0.1.37) (2026-09-04)


### Bug Fixes

* **grok:** treat consumer-billing rejection as unmeasurable, not sign-out, for SuperGrok OAuth ([#142](https://github.com/kunchenguid/quota-axi/issues/142)) ([069379f](https://github.com/kunchenguid/quota-axi/commit/069379fcd5a80d8a6f39bffbbbfb8774f5d4a43f))

## [0.1.36](https://github.com/kunchenguid/quota-axi/compare/quota-axi-v0.1.35...quota-axi-v0.1.36) (2026-09-03)


### Bug Fixes

* **agy:** discover Antigravity processes on Linux ([#141](https://github.com/kunchenguid/quota-axi/issues/141)) ([9797056](https://github.com/kunchenguid/quota-axi/commit/9797056378557a2c190beb204e875d05b4870b93))
* **claude:** preserve quota cache when Keychain access is denied ([#139](https://github.com/kunchenguid/quota-axi/issues/139)) ([de1d184](https://github.com/kunchenguid/quota-axi/commit/de1d18420365ffc57f208ab62f3269ce7a26aefc))

## [0.1.35](https://github.com/kunchenguid/quota-axi/compare/quota-axi-v0.1.34...quota-axi-v0.1.35) (2026-09-01)


### Bug Fixes

* **providers:** honor configured HTTP proxies ([#136](https://github.com/kunchenguid/quota-axi/issues/136)) ([ef403f7](https://github.com/kunchenguid/quota-axi/commit/ef403f786665b8eabcbab207e976ae3cb9e120c8))
* **providers:** read Pi Codex OAuth credentials ([#132](https://github.com/kunchenguid/quota-axi/issues/132)) ([2b1b45e](https://github.com/kunchenguid/quota-axi/commit/2b1b45ecdb687a1770830cf10cd0c9573a6dbcfe))

## [0.1.34](https://github.com/kunchenguid/quota-axi/compare/quota-axi-v0.1.33...quota-axi-v0.1.34) (2026-08-29)


### Features

* **providers:** add Alibaba and OpenCode Go quota reporting ([#124](https://github.com/kunchenguid/quota-axi/issues/124)) ([02cc64c](https://github.com/kunchenguid/quota-axi/commit/02cc64cfa4f00fe8248c30119c9a0d6c2fa77b52))


### Bug Fixes

* keep TUI viewport within terminal bounds ([#129](https://github.com/kunchenguid/quota-axi/issues/129)) ([14270a8](https://github.com/kunchenguid/quota-axi/commit/14270a8e502adf0e753ddfe7b59b1080fc251e5d))

## [0.1.33](https://github.com/kunchenguid/quota-axi/compare/quota-axi-v0.1.32...quota-axi-v0.1.33) (2026-08-28)


### Bug Fixes

* prevent unsafe Claude credential refresh ([#128](https://github.com/kunchenguid/quota-axi/issues/128)) ([7fbe64c](https://github.com/kunchenguid/quota-axi/commit/7fbe64c2fdad35b6d4a3c952f7c78fc36282e7ac))
* **tui:** make the live report reachable in short terminals ([#125](https://github.com/kunchenguid/quota-axi/issues/125)) ([a539fb0](https://github.com/kunchenguid/quota-axi/commit/a539fb0b51b46bc4cb14a0a2abdc6677c87874f9))

## [0.1.32](https://github.com/kunchenguid/quota-axi/compare/quota-axi-v0.1.31...quota-axi-v0.1.32) (2026-08-25)


### Features

* **providers:** delegate expired credential refresh to vendor CLIs ([#118](https://github.com/kunchenguid/quota-axi/issues/118)) ([3e29259](https://github.com/kunchenguid/quota-axi/commit/3e29259d41cadaa7547b3d4e93c8048b06d736d3))

## [0.1.31](https://github.com/kunchenguid/quota-axi/compare/quota-axi-v0.1.30...quota-axi-v0.1.31) (2026-08-25)


### Features

* **cursor:** report Grok Bot weekly usage as its own scope ([#113](https://github.com/kunchenguid/quota-axi/issues/113)) ([600da6f](https://github.com/kunchenguid/quota-axi/commit/600da6fc08111a64efb35eeeaf76f1184b446b24))
* fetch Grok credits via Pi OAuth and fix Claude failure handling ([#116](https://github.com/kunchenguid/quota-axi/issues/116)) ([b371079](https://github.com/kunchenguid/quota-axi/commit/b371079fe5613f6773d51b34ea704aadb47e954f))


### Bug Fixes

* defer skill guidance to the live CLI ([#114](https://github.com/kunchenguid/quota-axi/issues/114)) ([5aa046d](https://github.com/kunchenguid/quota-axi/commit/5aa046d6fb6605fbed4753e5a9cbebec2ffa8136))

## [0.1.30](https://github.com/kunchenguid/quota-axi/compare/quota-axi-v0.1.29...quota-axi-v0.1.30) (2026-08-21)


### Features

* **providers:** add Antigravity quota support ([#60](https://github.com/kunchenguid/quota-axi/issues/60)) ([9d7f942](https://github.com/kunchenguid/quota-axi/commit/9d7f942c73ddcf4cd795408ff9439f87f9a61274))
* **providers:** add Linux Cursor CLI credential source ([#2](https://github.com/kunchenguid/quota-axi/issues/2)) ([#98](https://github.com/kunchenguid/quota-axi/issues/98)) ([8c1d99e](https://github.com/kunchenguid/quota-axi/commit/8c1d99e52961384ac9b0ec499851a27bdb5c7401))


### Bug Fixes

* **cache:** scope Claude stale quota fallback to the current credential context ([#62](https://github.com/kunchenguid/quota-axi/issues/62)) ([edb9358](https://github.com/kunchenguid/quota-axi/commit/edb9358821e21ad03cba0312d5c342428ff0297f))

## [0.1.29](https://github.com/kunchenguid/quota-axi/compare/quota-axi-v0.1.28...quota-axi-v0.1.29) (2026-08-18)


### Features

* **cli:** consolidate quota output for agent decisions ([#102](https://github.com/kunchenguid/quota-axi/issues/102)) ([e3e7939](https://github.com/kunchenguid/quota-axi/commit/e3e793995bedb855f42d754d0bdad7abd998759c))

## [0.1.28](https://github.com/kunchenguid/quota-axi/compare/quota-axi-v0.1.27...quota-axi-v0.1.28) (2026-08-14)


### Bug Fixes

* **providers:** resolve Cursor monthly pace and runway ([#94](https://github.com/kunchenguid/quota-axi/issues/94)) ([ff89e7a](https://github.com/kunchenguid/quota-axi/commit/ff89e7a41fe1053781310fc842442182e7389f51))

## [0.1.27](https://github.com/kunchenguid/quota-axi/compare/quota-axi-v0.1.26...quota-axi-v0.1.27) (2026-08-14)


### Features

* **cursor:** report effective remaining across quota windows ([#92](https://github.com/kunchenguid/quota-axi/issues/92)) ([649cede](https://github.com/kunchenguid/quota-axi/commit/649cede0bbad8bf44bbe52668a722b8976f4996d))

## [0.1.26](https://github.com/kunchenguid/quota-axi/compare/quota-axi-v0.1.25...quota-axi-v0.1.26) (2026-08-13)


### Bug Fixes

* **providers:** prefer verifiably live credentials ([#90](https://github.com/kunchenguid/quota-axi/issues/90)) ([48892fc](https://github.com/kunchenguid/quota-axi/commit/48892fc92816c68f15b13039f5e886d213b7e091))

## [0.1.25](https://github.com/kunchenguid/quota-axi/compare/quota-axi-v0.1.24...quota-axi-v0.1.25) (2026-08-13)


### Bug Fixes

* **cursor:** report CLI Keychain quota attempts and remedies ([#87](https://github.com/kunchenguid/quota-axi/issues/87)) ([bad10f1](https://github.com/kunchenguid/quota-axi/commit/bad10f12ad60b50021243e0ab103d016ff928e32))

## [0.1.24](https://github.com/kunchenguid/quota-axi/compare/quota-axi-v0.1.23...quota-axi-v0.1.24) (2026-08-12)


### Bug Fixes

* **tui:** render unbounded providers as per-window cards ([#82](https://github.com/kunchenguid/quota-axi/issues/82)) ([7caff26](https://github.com/kunchenguid/quota-axi/commit/7caff26e9dfe86580a1d8d54371a2541c1d3076b))

## [0.1.23](https://github.com/kunchenguid/quota-axi/compare/quota-axi-v0.1.22...quota-axi-v0.1.23) (2026-08-12)


### Features

* **cursor:** detect Cursor CLI Keychain auth ([#80](https://github.com/kunchenguid/quota-axi/issues/80)) ([6b7ff55](https://github.com/kunchenguid/quota-axi/commit/6b7ff55041b3b42529639a8ee6e4365822aa542f))

## [0.1.22](https://github.com/kunchenguid/quota-axi/compare/quota-axi-v0.1.21...quota-axi-v0.1.22) (2026-08-12)


### Bug Fixes

* **tui:** align headline marker with binding window ([#78](https://github.com/kunchenguid/quota-axi/issues/78)) ([37a49dc](https://github.com/kunchenguid/quota-axi/commit/37a49dcf8a7d3f54e93787e0efdbcb8807e33e22))

## [0.1.21](https://github.com/kunchenguid/quota-axi/compare/quota-axi-v0.1.20...quota-axi-v0.1.21) (2026-08-11)


### Features

* **tui:** label headline bars with binding windows ([#75](https://github.com/kunchenguid/quota-axi/issues/75)) ([de9d0c0](https://github.com/kunchenguid/quota-axi/commit/de9d0c00ef7757244ed419bd7ef3ae3d2fef0491))

## [0.1.20](https://github.com/kunchenguid/quota-axi/compare/quota-axi-v0.1.19...quota-axi-v0.1.20) (2026-08-08)


### Bug Fixes

* **pace:** treat a missing resetsAt on a zero-use window as not-yet-triggered ([#70](https://github.com/kunchenguid/quota-axi/issues/70)) ([3ab4d12](https://github.com/kunchenguid/quota-axi/commit/3ab4d127c5adaa2768f5c2a1320cb14128ae1ad2))
* **tui:** polish --tui exhaustion notes and align two-up card rows ([#72](https://github.com/kunchenguid/quota-axi/issues/72)) ([170dd33](https://github.com/kunchenguid/quota-axi/commit/170dd33065168774ce39584a2e4110df3aa959cb))

## [0.1.19](https://github.com/kunchenguid/quota-axi/compare/quota-axi-v0.1.18...quota-axi-v0.1.19) (2026-08-08)


### Features

* **tui:** make the human report live and act on captain feedback, fix Pi Kimi OAuth ([#68](https://github.com/kunchenguid/quota-axi/issues/68)) ([fcc9aa3](https://github.com/kunchenguid/quota-axi/commit/fcc9aa3b11dab333cbcb295bbdece303b730fd4e))

## [0.1.18](https://github.com/kunchenguid/quota-axi/compare/quota-axi-v0.1.17...quota-axi-v0.1.18) (2026-08-07)


### Features

* **cli:** add human terminal quota report ([#66](https://github.com/kunchenguid/quota-axi/issues/66)) ([7c5bb5e](https://github.com/kunchenguid/quota-axi/commit/7c5bb5e538951973cc4de01a74f55cf0a9aa45a2))
* **models:** add intelligence-aware quota evidence ([#64](https://github.com/kunchenguid/quota-axi/issues/64)) ([229ad37](https://github.com/kunchenguid/quota-axi/commit/229ad37fd6ed368b08f76439c1db15959510a4f7))


### Bug Fixes

* **cli:** fast-path bare version checks ([#67](https://github.com/kunchenguid/quota-axi/issues/67)) ([f9d5b9f](https://github.com/kunchenguid/quota-axi/commit/f9d5b9f5fdd7d98817f29ef83935acd9b33093d4))

## [0.1.17](https://github.com/kunchenguid/quota-axi/compare/quota-axi-v0.1.16...quota-axi-v0.1.17) (2026-07-31)


### Features

* report effective usable runway ([#57](https://github.com/kunchenguid/quota-axi/issues/57)) ([19d0403](https://github.com/kunchenguid/quota-axi/commit/19d04035e4adc2fa8c0ec280ba40d613de56bc22))

## [0.1.16](https://github.com/kunchenguid/quota-axi/compare/quota-axi-v0.1.15...quota-axi-v0.1.16) (2026-07-28)


### Bug Fixes

* **providers:** correct Codex and Grok auth classification ([#51](https://github.com/kunchenguid/quota-axi/issues/51)) ([d4383e6](https://github.com/kunchenguid/quota-axi/commit/d4383e694472e6f689b26b636ba8a9cb15fef7f6))

## [0.1.15](https://github.com/kunchenguid/quota-axi/compare/quota-axi-v0.1.14...quota-axi-v0.1.15) (2026-07-28)


### Features

* add cycle-average quota pace signals ([#49](https://github.com/kunchenguid/quota-axi/issues/49)) ([b465eae](https://github.com/kunchenguid/quota-axi/commit/b465eaeb4050e6ae919da7832908e33a9a9e7af8))


### Bug Fixes

* **providers:** distinguish expired Grok sessions from sign-in required ([#47](https://github.com/kunchenguid/quota-axi/issues/47)) ([83ef9fd](https://github.com/kunchenguid/quota-axi/commit/83ef9fd8b643790d71913c049f7554fd2e75abfc))

## [0.1.14](https://github.com/kunchenguid/quota-axi/compare/quota-axi-v0.1.13...quota-axi-v0.1.14) (2026-07-27)


### Bug Fixes

* **claude:** pin Keychain reads to current user ([#46](https://github.com/kunchenguid/quota-axi/issues/46)) ([8f65d58](https://github.com/kunchenguid/quota-axi/commit/8f65d58aa0b0efacd0850b9107a8324b122654e3))
* **providers:** correct Claude auth and stale quota fallback ([#44](https://github.com/kunchenguid/quota-axi/issues/44)) ([8dd34ee](https://github.com/kunchenguid/quota-axi/commit/8dd34eee84da602844a8c2fac96fe71de158a514))

## [0.1.13](https://github.com/kunchenguid/quota-axi/compare/quota-axi-v0.1.12...quota-axi-v0.1.13) (2026-07-25)


### Features

* report effective quota availability ([#41](https://github.com/kunchenguid/quota-axi/issues/41)) ([4760cfd](https://github.com/kunchenguid/quota-axi/commit/4760cfd820670ac42df487b1635b535eec236897))

## [0.1.12](https://github.com/kunchenguid/quota-axi/compare/quota-axi-v0.1.11...quota-axi-v0.1.12) (2026-07-24)


### Bug Fixes

* **codex:** classify quota windows by exact duration ([1591c58](https://github.com/kunchenguid/quota-axi/commit/1591c585384fe69ac23e822d68f6b6662f6abe62))
* **codex:** derive window id/label/kind from actual window duration ([47db504](https://github.com/kunchenguid/quota-axi/commit/47db504dab7bf7f623b9e17728caaa0df4c55251))
* **codex:** identify quota windows by exact duration ([a24b1ff](https://github.com/kunchenguid/quota-axi/commit/a24b1ff246f7b958782da64fb75e07465bd5f28c))
* execute every PR body compliance event ([#37](https://github.com/kunchenguid/quota-axi/issues/37)) ([e85fdbc](https://github.com/kunchenguid/quota-axi/commit/e85fdbc0b100a1042f50935e467c0c301542e595))

## [0.1.11](https://github.com/kunchenguid/quota-axi/compare/quota-axi-v0.1.10...quota-axi-v0.1.11) (2026-07-21)


### Bug Fixes

* **providers:** clean up unread Kimi responses ([#36](https://github.com/kunchenguid/quota-axi/issues/36)) ([b106f0f](https://github.com/kunchenguid/quota-axi/commit/b106f0f2e9f167e9adf2091be25b845b4d6d71b1))
* **providers:** keep Kimi credential inspection read-only ([#33](https://github.com/kunchenguid/quota-axi/issues/33)) ([17eadc9](https://github.com/kunchenguid/quota-axi/commit/17eadc9f3366fb6ba7f027481fbd8d14755220c8))
* **providers:** parse Pi Kimi credentials directly ([#35](https://github.com/kunchenguid/quota-axi/issues/35)) ([272a7bc](https://github.com/kunchenguid/quota-axi/commit/272a7bc1e6c5edce2f689e51e337762b46160b36))

## [0.1.10](https://github.com/kunchenguid/quota-axi/compare/quota-axi-v0.1.9...quota-axi-v0.1.10) (2026-07-20)


### Features

* **providers:** add Kimi Code CLI quota fallback ([#31](https://github.com/kunchenguid/quota-axi/issues/31)) ([e21241f](https://github.com/kunchenguid/quota-axi/commit/e21241f43c2e5ccae051f6dce6e7c8901fa27046))

## [0.1.9](https://github.com/kunchenguid/quota-axi/compare/quota-axi-v0.1.8...quota-axi-v0.1.9) (2026-07-20)


### Features

* **providers:** add Kimi Code quota reporting ([#29](https://github.com/kunchenguid/quota-axi/issues/29)) ([659a2eb](https://github.com/kunchenguid/quota-axi/commit/659a2eb4148418ada055bad831114e31cd6b1ff1))

## [0.1.8](https://github.com/kunchenguid/quota-axi/compare/quota-axi-v0.1.7...quota-axi-v0.1.8) (2026-07-20)


### Bug Fixes

* **providers:** report authoritative Grok quota percentages ([#27](https://github.com/kunchenguid/quota-axi/issues/27)) ([17c4bd3](https://github.com/kunchenguid/quota-axi/commit/17c4bd38d258e63313586ac5bc1c0f9ce46fca36))

## [0.1.7](https://github.com/kunchenguid/quota-axi/compare/quota-axi-v0.1.6...quota-axi-v0.1.7) (2026-07-18)


### Features

* **providers:** isolate managed Claude and Codex profiles ([#22](https://github.com/kunchenguid/quota-axi/issues/22)) ([b81d311](https://github.com/kunchenguid/quota-axi/commit/b81d3119c4f4a0a2ef5b577dd42963aa7da5f404))

## [0.1.6](https://github.com/kunchenguid/quota-axi/compare/quota-axi-v0.1.5...quota-axi-v0.1.6) (2026-07-17)


### Features

* **cli:** migrate CLI plumbing to axi-sdk-js ([#20](https://github.com/kunchenguid/quota-axi/issues/20)) ([d59fc2a](https://github.com/kunchenguid/quota-axi/commit/d59fc2ab4e8c94fda2e38f0bbf7fecb72dc60a56))

## [0.1.5](https://github.com/kunchenguid/quota-axi/compare/quota-axi-v0.1.4...quota-axi-v0.1.5) (2026-07-08)


### Bug Fixes

* **providers:** detect Grok OIDC auth records ([#11](https://github.com/kunchenguid/quota-axi/issues/11)) ([7b33cc6](https://github.com/kunchenguid/quota-axi/commit/7b33cc65abbfb923da9fa114a77da34ada9e6079))

## [0.1.4](https://github.com/kunchenguid/quota-axi/compare/quota-axi-v0.1.3...quota-axi-v0.1.4) (2026-07-08)


### Features

* **providers:** add cursor copilot and grok quota reports ([#9](https://github.com/kunchenguid/quota-axi/issues/9)) ([1cf7fd5](https://github.com/kunchenguid/quota-axi/commit/1cf7fd5af7a376389f1943b12011e7d0c1200c55))

## [0.1.3](https://github.com/kunchenguid/quota-axi/compare/quota-axi-v0.1.2...quota-axi-v0.1.3) (2026-07-08)


### Bug Fixes

* reuse granted Claude Keychain access on plain calls ([#7](https://github.com/kunchenguid/quota-axi/issues/7)) ([029f85f](https://github.com/kunchenguid/quota-axi/commit/029f85fa1c450eaccbc64302a9c723f512081f4b))

## [0.1.2](https://github.com/kunchenguid/quota-axi/compare/quota-axi-v0.1.1...quota-axi-v0.1.2) (2026-07-07)


### Bug Fixes

* surface Claude Keychain access guidance ([#5](https://github.com/kunchenguid/quota-axi/issues/5)) ([6d25e11](https://github.com/kunchenguid/quota-axi/commit/6d25e11a3853fd55dab8a6e2668bb438c09c85e6))

## [0.1.1](https://github.com/kunchenguid/quota-axi/compare/quota-axi-v0.1.0...quota-axi-v0.1.1) (2026-07-07)


### Features

* add release automation and public skill scaffolding ([#2](https://github.com/kunchenguid/quota-axi/issues/2)) ([10b3c46](https://github.com/kunchenguid/quota-axi/commit/10b3c46b2f0a3e1d8562b2a3e1d1dbfae09cb5da))

## Changelog
