# Third-party notices for Manut AI (desktop)

Manut AI's desktop app ships data taken from the projects below. Each keeps its own licence; the notices are
reproduced in full. Everything down to "Interface fonts" was shipped by omher, the Oh My Hermes desktop app this app
is a fork of, and is carried over unchanged (where the text says "omher", read "this app"); the app's own MIT
notice for Oh My Hermes is in `NOTICE.md`.

## Terminal colour themes

The terminal themes a person can pick in Settings › Terminal, other than omher's own two, are colour palettes
carried over from Orca by `scripts/import-orca-themes.mjs` into `src/sessions/term/themes-orca.ts`. Only the
palette data (theme names and colour values) is taken; no Orca code is.

### Orca (stablyai/orca)

Source: <https://github.com/stablyai/orca>, `src/shared/terminal-themes/` (`defaults.ts`, `popular-dark-core.ts`,
`popular-dark-extended.ts`, `popular-light.ts`, `classic.ts`): 31 palettes. The rule that picks the minimum
contrast from a theme's background (4.5:1 on a light background, 3:1 on a dark one) also follows Orca's.

```
MIT License

Copyright (c) 2026 Lovecast Inc.

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

### GitHub VS Code themes (Primer), as bundled with Orca

Source: `resources/plugins/launch/stablyai.orca-github-vscode-theme/terminal/` in the Orca repository, which carries
the terminal colours of GitHub's VS Code themes (<https://github.com/primer/github-vscode-theme>): 5 palettes
(GitHub Light Default, GitHub Light High Contrast, GitHub Dark Default, GitHub Dark High Contrast, GitHub Dark
Dimmed).

```
MIT License

Copyright (c) 2020 Primer

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## xterm.js add-ons

The terminal's renderer and input add-ons are separate MIT-licensed packages from the xterm.js project, the same
authors and licence as `@xterm/xterm` itself: the GPU renderer (`@xterm/addon-webgl`), character widths by grapheme
(`@xterm/addon-unicode-graphemes`; `@xterm/addon-unicode11` stays as a dependency of the tests), links in terminal
output (`@xterm/addon-web-links`), find in the terminal (`@xterm/addon-search`) and pictures a program prints
(`@xterm/addon-image`). All are pinned to the xterm.js 6.1 beta build `@xterm/xterm` 6.1.0-beta.338 comes from.

### @xterm/addon-webgl 0.20.0-beta.331

Source: <https://github.com/xtermjs/xterm.js>, npm package `@xterm/addon-webgl`. Used as a dependency (not copied into the
source tree); it loads from its own chunk the first time a terminal opens.

```
MIT License

Copyright (c) 2018, The xterm.js authors (https://github.com/xtermjs/xterm.js)

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in
all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
THE SOFTWARE.
```

### @xterm/addon-unicode11 0.10.0-beta.332

Source: <https://github.com/xtermjs/xterm.js>, npm package `@xterm/addon-unicode11`. Used as a dependency (not copied into the
source tree); only the tests load it now (the app uses the grapheme widths below).

```
MIT License

Copyright (c) 2019, The xterm.js authors (https://github.com/xtermjs/xterm.js)

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in
all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
THE SOFTWARE.
```

### @xterm/addon-web-links 0.13.0-beta.332

Source: <https://github.com/xtermjs/xterm.js>, npm package `@xterm/addon-web-links`. Used as a dependency (not copied into the
source tree); it loads from its own chunk the first time a terminal opens.

```
MIT License

Copyright (c) 2017, The xterm.js authors (https://github.com/xtermjs/xterm.js)

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in
all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
THE SOFTWARE.
```

### @xterm/addon-search 0.17.0-beta.332

Source: <https://github.com/xtermjs/xterm.js>, npm package `@xterm/addon-search`. Used as a dependency (not copied into the
source tree); it loads from its own chunk the first time a terminal opens.

```
MIT License

Copyright (c) 2017, The xterm.js authors (https://github.com/xtermjs/xterm.js)

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in
all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
THE SOFTWARE.
```

### @xterm/addon-unicode-graphemes 0.5.0-beta.332

Source: <https://github.com/xtermjs/xterm.js>, npm package `@xterm/addon-unicode-graphemes`. Used as a dependency (not copied into the
source tree); it loads from its own chunk the first time a terminal opens.

```
MIT License

Copyright (c) 2023, The xterm.js authors (https://github.com/xtermjs/xterm.js)

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in
all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
THE SOFTWARE.
```

### @xterm/addon-image 0.10.0-beta.333

Source: <https://github.com/xtermjs/xterm.js>, npm package `@xterm/addon-image`. Used as a dependency (not copied into the
source tree); it loads from its own chunk the first time a terminal wants pictures.

```
MIT License

Copyright (c) 2019, 2020, 2021, 2022, 2023 The xterm.js authors (https://github.com/xtermjs/xterm.js)

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in
all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
THE SOFTWARE.
```

## Terminal fixes, file links and file scoring

Item 148's three terminal fixes lift code from Paradev (`paradevai/paradev` at `2db3bbaf37ffbe24b78c8cdb974bf34632e6fb20`), and
the link parser in them is VS Code's, as Paradev ported it. Both licences are MIT, reproduced in full. The files and what they
came from are listed in `CREDITS.md`.

Item 154 ports Paradev's `packages/macos-process-metrics/src/addon.cc` (at `e21ae8734c81033fd9bba2458f4d50fe6d60bc13`) into
`src-tauri/src/running.rs`, for a process's memory and CPU on macOS, under the same MIT licence below.

Item 149 also lifts `packages/workspace-fs/src/fuzzy-scorer.ts` whole from Paradev at
`3b7eb11e8b5ad77e98e6e3167d67985a9a97b43c` into `src/code/fuzzy-scorer.ts`, retaining both Paradev's and Microsoft's
notices at its top. The scorer is VS Code's `src/vs/base/common/fuzzyScorer.ts` with its helpers inlined by Paradev;
`src/code/fuzzy-scorer.test.ts` ports the fuzzy and non-fuzzy cases from VS Code's
`src/vs/base/test/common/fuzzyScorer.test.ts`. These files use the two MIT licences below.

Item 155 lifts `packages/port-scanner/src/static-ports.ts` and the hint patterns and #3372 tests from
`port-manager.ts` and `port-manager.test.ts`, at `3b7eb11e8b5ad77e98e6e3167d67985a9a97b43c`, into
`src/running/staticPorts.ts`, `portHints.ts` and `portHints.test.ts`, under the same MIT licence below. Manut AI adds bounded,
masked label reads and uses its existing libproc and /proc readers instead of Paradev's lsof scanner.

Item 156 adapts the shadow-root element picker, hit test, bounded text walk, safe attributes, computed styles,
React-name traversal and limits from `apps/desktop/src/main/lib/browser/design-mode-script.ts`,
`design-mode-payload.ts` and `apps/desktop/src/shared/browser-design-mode.ts` at
`3b7eb11e8b5ad77e98e6e3167d67985a9a97b43c` into `src/code/designModeScript.js`, `designMode.ts` and
`designModePolicy.json`. It uses bounded masked postMessage data and unsent note chips, with no Electron API,
screenshot, HTML or React props. These adaptations use the same Paradev MIT licence below. See `CREDITS.md`.

Item 159 lifts `packages/shared/src/pull-request-stack/pull-request-stack.ts` and `pull-request-stack.test.ts`, at
`3b7eb11e8b5ad77e98e6e3167d67985a9a97b43c`, whole into `src/tasks/stack/pull-request-stack.ts` and `pull-request-stack.test.ts`
(the test's import changed from `bun:test` to vitest), each keeping Paradev's notice at its top, under the same MIT licence
below.

### Paradev (paradevai/paradev)

Item 153c ports `packages/pty-daemon/src/TerminalModes/{TerminalModes,types,TerminalModes.test}.ts` and
`TerminalModes/utils/ControlSequenceScanner/ControlSequenceScanner.ts` at
`3b7eb11e8b5ad77e98e6e3167d67985a9a97b43c` into `src-tauri/src/term_daemon/{modes.rs,modes/tests.rs,scanner.rs}`.
The notice below covers these ports too. See `CREDITS.md`.

Item 167c lifts `commandPalette/core/rankCommands.ts` and its tests at `b0b0cdc6bd7eadf205a3fe8c45801affefbd89c5`
into `src/palette/rankCommands.ts` and `rankCommands.test.ts`, adapting translated titles and Vitest. See `CREDITS.md`.

```
MIT License

Copyright (c) 2025-2026 Superset Inc.

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

### VS Code (microsoft/vscode), as Paradev ported it

Source: `src/vs/workbench/contrib/terminalContrib/links/browser/` (`terminalLinkParsing.ts`, `terminalLocalLinkDetector.ts`,
`terminalLinkHelpers.ts`), carried into `src/sessions/term/link-parsing.ts`, `link-fallbacks.ts` and `link-buffer.ts`.

```
MIT License

Copyright (c) 2015 - present Microsoft Corporation

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## Terminal font

The terminal's default font, as Otty draws its terminal: JetBrains Mono for text (bundled unmodified) and Symbols Nerd
Font Mono for the icon glyphs prompts draw (subset to terminal and prompt glyphs with `fontTools`, preserving its name
and licence metadata). Both sit in `src/assets/fonts/` with their licence files beside them, taken from the projects'
own releases, not from another app.

### JetBrains Mono 2.304

Source: <https://github.com/JetBrains/JetBrainsMono/releases/tag/v2.304> (`JetBrainsMono-2.304.zip`,
`fonts/webfonts/`): `JetBrainsMono-Regular.woff2`, `-Bold`, `-Italic`, `-BoldItalic`. Reserved Font Name: none.

```
Copyright 2020 The JetBrains Mono Project Authors (https://github.com/JetBrains/JetBrainsMono)

This Font Software is licensed under the SIL Open Font License, Version 1.1.
This license is copied below, and is also available with a FAQ at:
https://scripts.sil.org/OFL


-----------------------------------------------------------
SIL OPEN FONT LICENSE Version 1.1 - 26 February 2007
-----------------------------------------------------------

PREAMBLE
The goals of the Open Font License (OFL) are to stimulate worldwide
development of collaborative font projects, to support the font creation
efforts of academic and linguistic communities, and to provide a free and
open framework in which fonts may be shared and improved in partnership
with others.

The OFL allows the licensed fonts to be used, studied, modified and
redistributed freely as long as they are not sold by themselves. The
fonts, including any derivative works, can be bundled, embedded,
redistributed and/or sold with any software provided that any reserved
names are not used by derivative works. The fonts and derivatives,
however, cannot be released under any other type of license. The
requirement for fonts to remain under this license does not apply
to any document created using the fonts or their derivatives.

DEFINITIONS
"Font Software" refers to the set of files released by the Copyright
Holder(s) under this license and clearly marked as such. This may
include source files, build scripts and documentation.

"Reserved Font Name" refers to any names specified as such after the
copyright statement(s).

"Original Version" refers to the collection of Font Software components as
distributed by the Copyright Holder(s).

"Modified Version" refers to any derivative made by adding to, deleting,
or substituting -- in part or in whole -- any of the components of the
Original Version, by changing formats or by porting the Font Software to a
new environment.

"Author" refers to any designer, engineer, programmer, technical
writer or other person who contributed to the Font Software.

PERMISSION & CONDITIONS
Permission is hereby granted, free of charge, to any person obtaining
a copy of the Font Software, to use, study, copy, merge, embed, modify,
redistribute, and sell modified and unmodified copies of the Font
Software, subject to the following conditions:

1) Neither the Font Software nor any of its individual components,
in Original or Modified Versions, may be sold by itself.

2) Original or Modified Versions of the Font Software may be bundled,
redistributed and/or sold with any software, provided that each copy
contains the above copyright notice and this license. These can be
included either as stand-alone text files, human-readable headers or
in the appropriate machine-readable metadata fields within text or
binary files as long as those fields can be easily viewed by the user.

3) No Modified Version of the Font Software may use the Reserved Font
Name(s) unless explicit written permission is granted by the corresponding
Copyright Holder. This restriction only applies to the primary font name as
presented to the users.

4) The name(s) of the Copyright Holder(s) or the Author(s) of the Font
Software shall not be used to promote, endorse or advertise any
Modified Version, except to acknowledge the contribution(s) of the
Copyright Holder(s) and the Author(s) or with their explicit written
permission.

5) The Font Software, modified or unmodified, in part or in whole,
must be distributed entirely under this license, and must not be
distributed under any other license. The requirement for fonts to
remain under this license does not apply to any document created
using the Font Software.

TERMINATION
This license becomes null and void if any of the above conditions are
not met.

DISCLAIMER
THE FONT SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND,
EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO ANY WARRANTIES OF
MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT
OF COPYRIGHT, PATENT, TRADEMARK, OR OTHER RIGHT. IN NO EVENT SHALL THE
COPYRIGHT HOLDER BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY,
INCLUDING ANY GENERAL, SPECIAL, INDIRECT, INCIDENTAL, OR CONSEQUENTIAL
DAMAGES, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING
FROM, OUT OF THE USE OR INABILITY TO USE THE FONT SOFTWARE OR FROM
OTHER DEALINGS IN THE FONT SOFTWARE.
```

### Symbols Nerd Font Mono (Nerd Fonts 3.5.1)

Source: <https://github.com/ryanoasis/nerd-fonts/releases/tag/v3.5.1> (`NerdFontsSymbolsOnly.zip`,
`SymbolsNerdFontMono-Regular.ttf`), subset to terminal and prompt glyphs and compressed to WOFF2 with fontTools
(`scripts/subset-nerd-font.py`, manifest in `src/assets/fonts/SymbolsNerdFontSubset.json`), keeping all OpenType `name`
records intact. The icon sets inside it keep their own licences, listed in that release's `README.md` (MIT, CC BY 4.0,
Apache 2.0, OFL 1.1).

```
The MIT License (MIT)

Copyright (c) 2014 Ryan L McIntyre

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## Interface fonts

The fonts of Manut AI's design tokens: Geist for the interface, Geist Mono for code, IBM Plex Sans Thai for Thai
text and Source Serif 4 for what is read at length. They are bundled unmodified in `src/assets/fonts/` (subsets only, each family's licence file beside them),
taken from the Fontsource packages on the npm registry (`@fontsource-variable/geist` 5.3.0,
`@fontsource-variable/geist-mono` 5.3.0, `@fontsource/ibm-plex-sans-thai` 5.3.0,
`@fontsource-variable/source-serif-4` 5.3.1). All four are under the SIL Open Font License 1.1.

### Geist

```
Copyright 2024 The Geist Project Authors (https://github.com/vercel/geist-font) Geist-Italic[wght].ttf: Copyright 2024 The Geist Project Authors (https://github.com/vercel/geist-font)

This Font Software is licensed under the SIL Open Font License, Version 1.1.
This license is copied below, and is also available with a FAQ at:
http://scripts.sil.org/OFL


-----------------------------------------------------------
SIL OPEN FONT LICENSE Version 1.1 - 26 February 2007
-----------------------------------------------------------

PREAMBLE
The goals of the Open Font License (OFL) are to stimulate worldwide
development of collaborative font projects, to support the font creation
efforts of academic and linguistic communities, and to provide a free and
open framework in which fonts may be shared and improved in partnership
with others.

The OFL allows the licensed fonts to be used, studied, modified and
redistributed freely as long as they are not sold by themselves. The
fonts, including any derivative works, can be bundled, embedded,
redistributed and/or sold with any software provided that any reserved
names are not used by derivative works. The fonts and derivatives,
however, cannot be released under any other type of license. The
requirement for fonts to remain under this license does not apply
to any document created using the fonts or their derivatives.

DEFINITIONS
"Font Software" refers to the set of files released by the Copyright
Holder(s) under this license and clearly marked as such. This may
include source files, build scripts and documentation.

"Reserved Font Name" refers to any names specified as such after the
copyright statement(s).

"Original Version" refers to the collection of Font Software components as
distributed by the Copyright Holder(s).

"Modified Version" refers to any derivative made by adding to, deleting,
or substituting -- in part or in whole -- any of the components of the
Original Version, by changing formats or by porting the Font Software to a
new environment.

"Author" refers to any designer, engineer, programmer, technical
writer or other person who contributed to the Font Software.

PERMISSION & CONDITIONS
Permission is hereby granted, free of charge, to any person obtaining
a copy of the Font Software, to use, study, copy, merge, embed, modify,
redistribute, and sell modified and unmodified copies of the Font
Software, subject to the following conditions:

1) Neither the Font Software nor any of its individual components,
in Original or Modified Versions, may be sold by itself.

2) Original or Modified Versions of the Font Software may be bundled,
redistributed and/or sold with any software, provided that each copy
contains the above copyright notice and this license. These can be
included either as stand-alone text files, human-readable headers or
in the appropriate machine-readable metadata fields within text or
binary files as long as those fields can be easily viewed by the user.

3) No Modified Version of the Font Software may use the Reserved Font
Name(s) unless explicit written permission is granted by the corresponding
Copyright Holder. This restriction only applies to the primary font name as
presented to the users.

4) The name(s) of the Copyright Holder(s) or the Author(s) of the Font
Software shall not be used to promote, endorse or advertise any
Modified Version, except to acknowledge the contribution(s) of the
Copyright Holder(s) and the Author(s) or with their explicit written
permission.

5) The Font Software, modified or unmodified, in part or in whole,
must be distributed entirely under this license, and must not be
distributed under any other license. The requirement for fonts to
remain under this license does not apply to any document created
using the Font Software.

TERMINATION
This license becomes null and void if any of the above conditions are
not met.

DISCLAIMER
THE FONT SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND,
EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO ANY WARRANTIES OF
MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT
OF COPYRIGHT, PATENT, TRADEMARK, OR OTHER RIGHT. IN NO EVENT SHALL THE
COPYRIGHT HOLDER BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY,
INCLUDING ANY GENERAL, SPECIAL, INDIRECT, INCIDENTAL, OR CONSEQUENTIAL
DAMAGES, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING
FROM, OUT OF THE USE OR INABILITY TO USE THE FONT SOFTWARE OR FROM
OTHER DEALINGS IN THE FONT SOFTWARE.
```

### Geist Mono

Under the SIL Open Font License, Version 1.1, reproduced in full under Geist above (and in
`src/assets/fonts/GeistMono-OFL.txt`).

```
Copyright 2024 The Geist Project Authors (https://github.com/vercel/geist-font.git) GeistMono-Italic[wght].ttf: Copyright 2024 The Geist Project Authors (https://github.com/vercel/geist-font.git)
```

### IBM Plex Sans Thai

Under the SIL Open Font License, Version 1.1, reproduced in full under Geist above (and in
`src/assets/fonts/IBMPlexSansThai-OFL.txt`).

```
Copyright 2019 IBM Corp. All rights reserved. IBMPlexSansThai-ExtraLight.ttf: Copyright 2019 IBM Corp. All rights reserved. IBMPlexSansThai-Light.ttf: Copyright 2019 IBM Corp. All rights reserved. IBMPlexSansThai-Regular.ttf: Copyright 2019 IBM Corp. All rights reserved. IBMPlexSansThai-Medium.ttf: Copyright 2019 IBM Corp. All rights reserved. IBMPlexSansThai-SemiBold.ttf: Copyright 2019 IBM Corp. All rights reserved. IBMPlexSansThai-Bold.ttf: Copyright 2019 IBM Corp. All rights reserved.
```

### Source Serif 4

Under the SIL Open Font License, Version 1.1, reproduced in full under Geist above (and in
`src/assets/fonts/SourceSerif4-OFL.txt`, the licence file the Fontsource package carries, which names its source as
https://github.com/google/fonts).

```
Google Inc.
```

## Coding agents', providers' and models' marks

Each coding agent, provider and editor the app names is drawn by its own published mark (the owner's request of
26 Nov 2026), and each model by its maker's. The drawings are taken whole from the two packages below:
`scripts/import-agent-marks.mjs` writes `src/ui/agentMarks.ts` (which names every mark's file and version), and
`src/ui/modelMarks.ts` was generated from Lobe Icons the same way. Neither package is a dependency of the app. The
names and logos are their owners' trademarks; each is shown only to name that owner's own product, and Manut AI is
not affiliated with or endorsed by them. An agent with no published mark draws a monogram of its name instead.

### Lobe Icons (lobehub/lobe-icons)

Source: <https://github.com/lobehub/lobe-icons>, npm package `@lobehub/icons-static-svg` 1.106.0, `icons/`:
claude-color, codex, gemini-color, antigravity-color, qwen-color, kimi-color, grok, cursor, githubcopilot, opencode,
cline, pi, hermesagent, deepseek-color, zai, amp-color, goose, kilocode, junie-color, trae-color, roocode and
windsurf (`src/ui/agentMarks.ts`); the model makers' marks in `src/ui/modelMarks.ts`.

```
MIT License

Copyright (c) 2023 LobeHub

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

### Simple Icons (simple-icons/simple-icons)

Source: <https://github.com/simple-icons/simple-icons>, npm package `simple-icons` 16.38.1, `icons/`: zedindustries
(Zed), the editor's mark in its Open in menu. Simple Icons is dedicated to the public domain under CC0 1.0 Universal
(<https://creativecommons.org/publicdomain/zero/1.0/>); its own disclaimer says the brands' trademarks stay their
owners'. No Apple mark is taken: Xcode draws its monogram.

## The pairing code's QR image

Settings › Sharing and access draws the pairing code as a QR code with `qrcode` 1.5.4 (soldair/node-qrcode), the same
package and version the web app uses, pinned in `package.json`. Only its `create` is used (`src/remote/QrCode.tsx`), which
encodes the text and returns the modules; it draws nothing and reaches no network.

### qrcode (soldair/node-qrcode)

Source: <https://github.com/soldair/node-qrcode>, version 1.5.4.

```
The MIT License (MIT)

Copyright (c) 2012 Ryan Day

Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
```

## Android notification tones

The five selectable notification tones in Settings › General › Sounds (Heaven, Highwire, Iridium, Krypton and Kzurb Sonar) are from the Android Open Source Project (`platform/frameworks/base/data/sounds`), pinned at revision `1cdfff555f4a21f71ccc978290e2e212e2f8b168`. The source package declares `Android-Apache-2.0` in `data/sounds/Android.bp`. We took them from GoSpark (our own earlier app, at `a7537c80`), which had converted each OGG to 16-bit AIFF without musical edits; here each file was converted through 16-bit PCM WAV to 128 kbps constrained-VBR AAC-LC (`.m4a`) with macOS `afconvert`, keeping its sample rate and channels (`src/assets/sounds/`). Highwire and Kzurb Sonar credit Dr. MAD in their original metadata. The source and output SHA-256 of each file are in `src/assets/sounds/AndroidSoundSources.json`. Android and the sound names identify the source; no endorsement is implied. All five are bundled in the app; none is downloaded.

Source: https://android.googlesource.com/platform/frameworks/base/+/1cdfff555f4a21f71ccc978290e2e212e2f8b168/data/sounds/

### Apache License, Version 2.0


                                 Apache License
                           Version 2.0, January 2004
                        http://www.apache.org/licenses/

   TERMS AND CONDITIONS FOR USE, REPRODUCTION, AND DISTRIBUTION

   1. Definitions.

      "License" shall mean the terms and conditions for use, reproduction,
      and distribution as defined by Sections 1 through 9 of this document.

      "Licensor" shall mean the copyright owner or entity authorized by
      the copyright owner that is granting the License.

      "Legal Entity" shall mean the union of the acting entity and all
      other entities that control, are controlled by, or are under common
      control with that entity. For the purposes of this definition,
      "control" means (i) the power, direct or indirect, to cause the
      direction or management of such entity, whether by contract or
      otherwise, or (ii) ownership of fifty percent (50%) or more of the
      outstanding shares, or (iii) beneficial ownership of such entity.

      "You" (or "Your") shall mean an individual or Legal Entity
      exercising permissions granted by this License.

      "Source" form shall mean the preferred form for making modifications,
      including but not limited to software source code, documentation
      source, and configuration files.

      "Object" form shall mean any form resulting from mechanical
      transformation or translation of a Source form, including but
      not limited to compiled object code, generated documentation,
      and conversions to other media types.

      "Work" shall mean the work of authorship, whether in Source or
      Object form, made available under the License, as indicated by a
      copyright notice that is included in or attached to the work
      (an example is provided in the Appendix below).

      "Derivative Works" shall mean any work, whether in Source or Object
      form, that is based on (or derived from) the Work and for which the
      editorial revisions, annotations, elaborations, or other modifications
      represent, as a whole, an original work of authorship. For the purposes
      of this License, Derivative Works shall not include works that remain
      separable from, or merely link (or bind by name) to the interfaces of,
      the Work and Derivative Works thereof.

      "Contribution" shall mean any work of authorship, including
      the original version of the Work and any modifications or additions
      to that Work or Derivative Works thereof, that is intentionally
      submitted to Licensor for inclusion in the Work by the copyright owner
      or by an individual or Legal Entity authorized to submit on behalf of
      the copyright owner. For the purposes of this definition, "submitted"
      means any form of electronic, verbal, or written communication sent
      to the Licensor or its representatives, including but not limited to
      communication on electronic mailing lists, source code control systems,
      and issue tracking systems that are managed by, or on behalf of, the
      Licensor for the purpose of discussing and improving the Work, but
      excluding communication that is conspicuously marked or otherwise
      designated in writing by the copyright owner as "Not a Contribution."

      "Contributor" shall mean Licensor and any individual or Legal Entity
      on behalf of whom a Contribution has been received by Licensor and
      subsequently incorporated within the Work.

   2. Grant of Copyright License. Subject to the terms and conditions of
      this License, each Contributor hereby grants to You a perpetual,
      worldwide, non-exclusive, no-charge, royalty-free, irrevocable
      copyright license to reproduce, prepare Derivative Works of,
      publicly display, publicly perform, sublicense, and distribute the
      Work and such Derivative Works in Source or Object form.

   3. Grant of Patent License. Subject to the terms and conditions of
      this License, each Contributor hereby grants to You a perpetual,
      worldwide, non-exclusive, no-charge, royalty-free, irrevocable
      (except as stated in this section) patent license to make, have made,
      use, offer to sell, sell, import, and otherwise transfer the Work,
      where such license applies only to those patent claims licensable
      by such Contributor that are necessarily infringed by their
      Contribution(s) alone or by combination of their Contribution(s)
      with the Work to which such Contribution(s) was submitted. If You
      institute patent litigation against any entity (including a
      cross-claim or counterclaim in a lawsuit) alleging that the Work
      or a Contribution incorporated within the Work constitutes direct
      or contributory patent infringement, then any patent licenses
      granted to You under this License for that Work shall terminate
      as of the date such litigation is filed.

   4. Redistribution. You may reproduce and distribute copies of the
      Work or Derivative Works thereof in any medium, with or without
      modifications, and in Source or Object form, provided that You
      meet the following conditions:

      (a) You must give any other recipients of the Work or
          Derivative Works a copy of this License; and

      (b) You must cause any modified files to carry prominent notices
          stating that You changed the files; and

      (c) You must retain, in the Source form of any Derivative Works
          that You distribute, all copyright, patent, trademark, and
          attribution notices from the Source form of the Work,
          excluding those notices that do not pertain to any part of
          the Derivative Works; and

      (d) If the Work includes a "NOTICE" text file as part of its
          distribution, then any Derivative Works that You distribute must
          include a readable copy of the attribution notices contained
          within such NOTICE file, excluding those notices that do not
          pertain to any part of the Derivative Works, in at least one
          of the following places: within a NOTICE text file distributed
          as part of the Derivative Works; within the Source form or
          documentation, if provided along with the Derivative Works; or,
          within a display generated by the Derivative Works, if and
          wherever such third-party notices normally appear. The contents
          of the NOTICE file are for informational purposes only and
          do not modify the License. You may add Your own attribution
          notices within Derivative Works that You distribute, alongside
          or as an addendum to the NOTICE text from the Work, provided
          that such additional attribution notices cannot be construed
          as modifying the License.

      You may add Your own copyright statement to Your modifications and
      may provide additional or different license terms and conditions
      for use, reproduction, or distribution of Your modifications, or
      for any such Derivative Works as a whole, provided Your use,
      reproduction, and distribution of the Work otherwise complies with
      the conditions stated in this License.

   5. Submission of Contributions. Unless You explicitly state otherwise,
      any Contribution intentionally submitted for inclusion in the Work
      by You to the Licensor shall be under the terms and conditions of
      this License, without any additional terms or conditions.
      Notwithstanding the above, nothing herein shall supersede or modify
      the terms of any separate license agreement you may have executed
      with Licensor regarding such Contributions.

   6. Trademarks. This License does not grant permission to use the trade
      names, trademarks, service marks, or product names of the Licensor,
      except as required for reasonable and customary use in describing the
      origin of the Work and reproducing the content of the NOTICE file.

   7. Disclaimer of Warranty. Unless required by applicable law or
      agreed to in writing, Licensor provides the Work (and each
      Contributor provides its Contributions) on an "AS IS" BASIS,
      WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or
      implied, including, without limitation, any warranties or conditions
      of TITLE, NON-INFRINGEMENT, MERCHANTABILITY, or FITNESS FOR A
      PARTICULAR PURPOSE. You are solely responsible for determining the
      appropriateness of using or redistributing the Work and assume any
      risks associated with Your exercise of permissions under this License.

   8. Limitation of Liability. In no event and under no legal theory,
      whether in tort (including negligence), contract, or otherwise,
      unless required by applicable law (such as deliberate and grossly
      negligent acts) or agreed to in writing, shall any Contributor be
      liable to You for damages, including any direct, indirect, special,
      incidental, or consequential damages of any character arising as a
      result of this License or out of the use or inability to use the
      Work (including but not limited to damages for loss of goodwill,
      work stoppage, computer failure or malfunction, or any and all
      other commercial damages or losses), even if such Contributor
      has been advised of the possibility of such damages.

   9. Accepting Warranty or Additional Liability. While redistributing
      the Work or Derivative Works thereof, You may choose to offer,
      and charge a fee for, acceptance of support, warranty, indemnity,
      or other liability obligations and/or rights consistent with this
      License. However, in accepting such obligations, You may act only
      on Your own behalf and on Your sole responsibility, not on behalf
      of any other Contributor, and only if You agree to indemnify,
      defend, and hold each Contributor harmless for any liability
      incurred by, or claims asserted against, such Contributor by reason
      of your accepting any such warranty or additional liability.

   END OF TERMS AND CONDITIONS

   APPENDIX: How to apply the Apache License to your work.

      To apply the Apache License to your work, attach the following
      boilerplate notice, with the fields enclosed by brackets "[]"
      replaced with your own identifying information. (Don't include
      the brackets!)  The text should be enclosed in the appropriate
      comment syntax for the file format. We also recommend that a
      file or class name and description of purpose be included on the
      same "printed page" as the copyright notice for easier
      identification within third-party archives.

   Copyright [yyyy] [name of copyright owner]

   Licensed under the Apache License, Version 2.0 (the "License");
   you may not use this file except in compliance with the License.
   You may obtain a copy of the License at

       http://www.apache.org/licenses/LICENSE-2.0

   Unless required by applicable law or agreed to in writing, software
   distributed under the License is distributed on an "AS IS" BASIS,
   WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
   See the License for the specific language governing permissions and
   limitations under the License.

## The ACP registry on Settings › Providers

Settings › Providers › From the ACP registry (item 101c) lists the agents of one release of the Agent Client Protocol's
agent registry, whose `registry.json` the shell carries byte for byte (`src-tauri/acp-registry/registry.json`, its source,
release and SHA-256 in `pin.json` beside it) and reads to show each agent's name, description, version and how it is
installed. The agents it lists are their makers' and keep their own licences; the app installs and downloads none of
them. The list's search is lifted from T3 Code.

### ACP registry (agentclientprotocol/registry)

Source: <https://github.com/agentclientprotocol/registry>, release `v2026.11.26-3667256` (commit
`36672565f76e7fb9796eb15182e0e14fb9e77c33`), asset `registry.json`, and `quarantine.json` at that commit. No NOTICE file
is published with it. Under the Apache License, Version 2.0, reproduced in full under Android notification tones above
(the registry's own `LICENSE` is that text without its appendix).

### T3 Code (pingdotgg/t3code)

Source: <https://github.com/pingdotgg/t3code> at `ae945dd`: `searchRank` in
`packages/provider-acp-registry/src/server/AcpRegistrySupport.ts`, lifted as `searchRank` in
`src/settings/agents/acpRegistry.ts`. And at `1194aa4d` (item 110): `extractPng` in `packages/shared/src/png.ts` and
`androidShellWord` in `apps/server/src/device/DeviceActions.ts`, ported to Rust as `first_png` and `shell_word` in
`src-tauri/src/simulators.rs`.

```
MIT License

Copyright (c) 2026 T3 Tools Inc.

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## The Seatbelt spike's profile (item 224)

The Seatbelt profile around a lane's agent (`src-tauri/src/seatbelt/`, behind a switch that is off) starts from OpenAI
Codex's.

### OpenAI Codex (openai/codex)

Source: <https://github.com/openai/codex> at `1396b2e0e72648cb63530dd2e968ee8dd8508da3`, in `codex-rs/sandboxing/src/`:
`seatbelt_base_policy.sbpl`, `seatbelt_network_policy.sbpl` and `seatbelt_preferences_policy.sbpl`, copied as
`src-tauri/src/seatbelt/base_policy.sbpl`, `network_policy.sbpl` and `preferences_policy.sbpl` with a header added to each
saying so (the only change); and parts of `codex-rs/sandboxing/src/seatbelt.rs` (the write roots as `-D` parameters, the
anchor denies, the excluded subpaths, the link refusal, the fcntl deny and the full-network section), rewritten in
`src-tauri/src/seatbelt/mod.rs`, whose header says what changed. Under the Apache License, Version 2.0, reproduced in full
under Android notification tones above. Codex's `NOTICE` file, carried as Section 4(d) asks:

```
OpenAI Codex
Copyright 2025 OpenAI

This project includes code derived from [Ratatui](https://github.com/ratatui/ratatui), licensed under the MIT license.
Copyright (c) 2016-2022 Florian Dehau
Copyright (c) 2023-2025 The Ratatui Developers
```

Nothing derived from Ratatui is taken here.

## The team's mail (item 385a)

`packages/team-mail` passes messages between the members of a team. Nothing in the app uses it yet.

### OpenBot (openbot-hub/openbot)

Source: <https://github.com/openbot-hub/openbot> at `a6fe240209e58ffe5a5fc749d61f306a7218c326` (v0.1.11):
`src/backend/mailbox-store.ts`, the relay of a helper's answer in `src/backend/agent-service.ts`, and the tests of
both, rewritten in `packages/team-mail`. `src/mail.ts` there says what changed. Under the Apache License, Version 2.0,
reproduced in full under Android notification tones above. OpenBot's `NOTICE` file, carried as Section 4(d) asks:

```
OpenBot
Copyright 2026 Norbert Bodziony

This product includes software developed by Norbert Bodziony.
```

The rest of that file is about Blobatar, which draws OpenBot's faces. Nothing of it is taken here.

## Rust crates

The desktop app's Rust side (`src-tauri/Cargo.toml`) links the crates the Cargo lockfile lists, each under its own
licence. Only a crate added on purpose, and not through Tauri's own tree, is reproduced here.

### ruzstd (KillingSpark/zstd-rs)

Source: <https://github.com/KillingSpark/zstd-rs>, crate `ruzstd` 0.9.1, used without its `hash` feature. It decodes the
`rollout-*.jsonl.zst` files Codex writes, so Manut AI can read them (`src-tauri/src/zst.rs`, item 106b). Nothing is
copied from it into the source tree; it is linked as a library.

```
MIT License

Copyright (c) 2019 Moritz Borcherding

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

### vt100 (doy/vt100-rust)

Source: <https://github.com/doy/vt100-rust>, crate `vt100` 0.18.1. The terminal daemon keeps a shadow of a full-screen
program's screen in it and draws the page from that shadow with keys masked (`src-tauri/src/term_daemon/mask_screen.rs`,
item 205d). It brings `vte` and `arrayvec`, each Apache-2.0 OR MIT. Nothing is copied from it into the source tree; it
is linked as a library.

```
The MIT License (MIT)

Copyright (c) 2016 Jesse Luehrs

Permission is hereby granted, free of charge, to any person obtaining a copy of
this software and associated documentation files (the "Software"), to deal in
the Software without restriction, including without limitation the rights to
use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies
of the Software, and to permit persons to whom the Software is furnished to do
so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

### windows-sys (microsoft/windows-rs)

Source: <https://github.com/microsoft/windows-rs>, crate `windows-sys` 0.61.2 (with `windows-link` 0.2.1), dual-licensed
MIT OR Apache-2.0. Linked as a library by the standalone Windows secret store crate
(`apps/desktop/src-tauri/crates/win-secrets`, item 417) for Windows DPAPI, NTFS ACLs, reparse-point checks and atomic
file locking/replacement. Nothing is copied from it into the source tree.

```
MIT License

Copyright (c) Microsoft Corporation.

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE
```

### zeroize (RustCrypto/utils)

Source: <https://github.com/RustCrypto/utils>, crate `zeroize` 1.9.2, dual-licensed Apache-2.0 OR MIT. Linked as a
library by the desktop shell and by `apps/desktop/src-tauri/crates/win-secrets` (item 417) to wipe secret buffers in
memory. Nothing is copied from it into the source tree.

```
Copyright (c) 2018-2026 The RustCrypto Project Developers

Permission is hereby granted, free of charge, to any
person obtaining a copy of this software and associated
documentation files (the "Software"), to deal in the
Software without restriction, including without
limitation the rights to use, copy, modify, merge,
publish, distribute, sublicense, and/or sell copies of
the Software, and to permit persons to whom the Software
is furnished to do so, subject to the following
conditions:

The above copyright notice and this permission notice
shall be included in all copies or substantial portions
of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF
ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED
TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A
PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT
SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY
CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION
OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR
IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER
DEALINGS IN THE SOFTWARE.
```


## CodeMirror 6 (item 165)

The state, view, commands, language and language parser packages listed in `CREDITS.md`.

MIT License

Copyright (C) 2018-2021 by Marijn Haverbeke <marijn@haverbeke.berlin> and others

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in
all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
THE SOFTWARE.


## mdast-util-gfm-autolink-literal (item 165 compatibility patch)

(The MIT License)

Copyright (c) Titus Wormer <tituswormer@gmail.com>

Permission is hereby granted, free of charge, to any person obtaining
a copy of this software and associated documentation files (the
'Software'), to deal in the Software without restriction, including
without limitation the rights to use, copy, modify, merge, publish,
distribute, sublicense, and/or sell copies of the Software, and to
permit persons to whom the Software is furnished to do so, subject to
the following conditions:

The above copyright notice and this permission notice shall be
included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED 'AS IS', WITHOUT WARRANTY OF ANY KIND,
EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF
MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT.
IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY
CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT,
TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE
SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.



## Freefall (items 393, 407, 408 and 413)

Source: <https://github.com/walidboulanouar/freefall> at commit `b619728a38d37d1a084d00f8411d0ddbf82c67bb`.
Adapted in `apps/desktop/src-tauri/src/computer/` (`places.json`, `places.rs`, `stop.rs`, `capture.rs`, `privacy.rs`, `settle.rs`), and
read-only into `apps/desktop/src-tauri/crates/win-desk` (`src/uia.rs` from `clients/windows/src/uia.rs`,
`src/winlist.rs` from `clients/windows/src/winlist.rs`, `src/win/ax.rs` from `clients/windows/src/win/ax.rs`,
`src/win/probe.rs` from `clients/windows/src/win/probe.rs` and the read-only `GetGUIThreadInfo` helper of
`clients/windows/src/win/input.rs`, `src/win/mod.rs` from the start-up section of `clients/windows/src/win/mod.rs`,
`src/bin/fixture.rs` from `clients/windows/src/bin/fixture.rs`, and read-only types and rules into `src/privacy.rs`
and `src/types.rs` from `clients/core/src/privacy.rs`, `clients/core/src/backend.rs` and `clients/protocol/src/lib.rs`,
with all acting, input, capture, graphics, transport, protocol, runner, session and brain code omitted).

```
MIT License

Copyright (c) 2026 Freefall contributors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```


## Opensky (items 392 and 408)

Source: <https://github.com/saadkamal/opensky> at commit `6b91746`. Adapted in
`packages/step-risk/src/words.json`, `apps/desktop/src-tauri/src/computer/risk.rs`, and
`apps/desktop/src-tauri/src/computer/outcome.rs`.

```
MIT License

Copyright (c) 2026 Saad Kamal and Opensky contributors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```
