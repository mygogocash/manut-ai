# Field

A labelled text field, with one line of help or error under it.

- Always a visible label above; the placeholder is an example, never the label.
- Edge is `--aui-border-strong` (3:1 on the surface), height `size-field` (40px), radius `rad`.
- Error: the edge and the help line turn `--aui-danger`, and the help line says how to fix it in one sentence. The field keeps what was typed.
- Selects and text areas use the same box. Secrets (API keys) are never shown again after saving: the field shows "Saved in your keychain" and a Replace button.

ui-kit: `.field`, `.in`.
