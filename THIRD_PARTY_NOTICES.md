# Third-party components

This alpha uses Python, Qt 6, PySide6 Essentials and Shiboken6.

AI runtime components:

- Node.js 24.19.0: https://nodejs.org/ ; license in `_internal/licenses/Node-LICENSE.txt`.
- Pi coding agent / pi-ai 1.0.0 (MIT): https://github.com/earendil-works/pi ; license in `_internal/licenses/Pi-MIT.txt`.
- Pi Claude Code adapter (MIT), commit 70abb65186592ca788b29b3db22c3160d629c41f:
  https://github.com/earendil-works/pi-claude-code ; transformed JS with original license in `_internal/backend/vendor/pi-claude-code`.
- Official Claude Code 2.1.309, distributed unmodified under Anthropic's terms:
  https://code.claude.com/docs/en/legal-and-compliance ; original notice in `_internal/backend/node_modules/@anthropic-ai/claude-code`.
- Official OpenAI Codex 0.164.0 (Apache-2.0), including the Windows x64 platform runtime:
  https://github.com/openai/codex ; license in `_internal/licenses/Apache-2.0.txt`.
- Mozilla Readability 0.6.0 (Apache-2.0): https://github.com/mozilla/readability ; original notice in its npm package directory and license in `_internal/licenses/Apache-2.0.txt`.
- jsdom 30.1.3 (MIT): https://github.com/jsdom/jsdom ; license in its npm package directory.
- TypeBox 1.4.3 (MIT): https://github.com/sinclairzx81/typebox ; license in its npm package directory.
- Dependency licenses are preserved in their respective npm package directories.

Bundled JetBrainsMono Nerd Font (Regular and Bold), Nerd Fonts v3.4.0:
https://github.com/ryanoasis/nerd-fonts/tree/v3.4.0/patched-fonts/JetBrainsMono
JetBrains Mono is distributed under the SIL Open Font License 1.1;
see `_internal/licenses/JetBrainsMono-OFL.txt`.

- Python: https://docs.python.org/3/license.html
- Qt / Qt for Python: https://doc.qt.io/qtforpython-6/licenses.html
- Qt LGPL information: https://www.qt.io/licensing/open-source-lgpl-obligations
- Qt source: https://download.qt.io/official_releases/qt/
- PySide source: https://download.qt.io/official_releases/QtForPython/pyside6/
- PyInstaller (build tool, GPL with bootloader exception): https://pyinstaller.org/en/stable/license.html

Qt and PySide libraries are shipped as separate dynamic libraries inside `_internal`.
This is a local alpha candidate, not a published production release.
Bundled license texts are provided in `_internal/licenses`.
